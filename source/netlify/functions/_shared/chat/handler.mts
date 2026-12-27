/**
 * POST /api/chat: the assistant on a business's website.
 *
 *   { business | host, session?, message }  ->  { session, reply, verified }
 *
 * In order, for every message:
 *
 *   1. Which business, and has it turned the assistant on (Settings › Chat
 *      assistant). Or, with `preview`, the signed-in coach trying their own:
 *      on or off, and with the notes on their screen rather than the saved ones.
 *   2. The ceilings: per visitor, per business a minute, per business a day.
 *      Anyone can type into this, and every message costs money.
 *   3. The conversation the browser's token names, or a new one.
 *   4. Claude, with the tools (engine.mts, tools.mts).
 *
 * Docs: docs/website-chat.md.
 */
import Anthropic from "@anthropic-ai/sdk";

import { readPlayerSession } from "../../booking-core.mts";
import { requireCoachActor, resolvePublicAccount } from "../coach-auth.mts";
import { coachAccountFromSettings } from "../coach-account.mts";
import { deliverEmail } from "../email-delivery.mts";
import { json, visitorKey } from "../http.mts";
import { resolveMarket } from "../market-profile.mts";
import { callRoute } from "../public-api/handler.mts";
import { checkRateLimit } from "../public-api/http.mts";
import type { ApiPrincipal } from "../public-api/keys.mts";
import { coachObject, loadCatalog, locationObject, serviceObject, type Catalog } from "../public-api/serialize.mts";
import { playerSessionTokenFromRequest } from "../session-tokens.mts";
import { readSettingsMap } from "../settings-store.mts";
import { HOME_PAGE_SLUG, type SitePage } from "../site/document.mts";
import { cleanSiteSlug, listPublishedPages, mainSiteId, siteForHostname, siteIdForSlug } from "../site/store.mts";
import { cleanEmail, cleanString, env } from "../values.mts";
import { listChatDocuments, readChatDocuments } from "./documents.mts";
import { answer, type BusinessFacts, type CreateMessage } from "./engine.mts";
import { pageText, searchReading, type ReadingSource } from "./reading.mts";
import {
  CODE_MINUTES,
  MAX_MESSAGES_PER_CHAT,
  claimSession,
  countMessage,
  createSession,
  issueCode,
  markVerified,
  readSession,
  recordTokens,
  redeemCode,
  releaseSession,
  saveBookings,
  saveConversation,
  type ChatSession,
} from "./session.mts";
import { chatAssistantFrom, cleanChatAssistant } from "./settings.mts";
import type { ChatToolContext } from "./tools.mts";

export const CHAT_PATH = "/api/chat";

const MAX_MESSAGE_LENGTH = 1000;
/** Messages a minute from one visitor, and to one business from everyone. */
const VISITOR_PER_MINUTE = 12;
const BUSINESS_PER_MINUTE = 120;
/** Messages a day one business's chat will answer. CHAT_DAILY_MESSAGES overrides it. */
const DEFAULT_DAILY_MESSAGES = 500;

const refuse = (status: number, error: string, message: string) => json({ error, message }, status);

/** The business a message is for: named by its slug on Clarity's hosts, or by the hostname on its own domain. */
async function resolveBusiness(req: Request, body: Record<string, unknown>) {
  const business = cleanString(body.business, "", 120);
  if (business) {
    const account = await resolvePublicAccount(business);
    if (!account) return null;
    // The website the chat is on: one of the business's others when named, else its main one.
    const siteSlug = cleanSiteSlug(body.site);
    const siteId = await siteIdForSlug(account.id, siteSlug);
    return siteId ? { accountId: account.id, siteId, siteSlug, slug: account.slug || business, host: "" } : null;
  }
  const host = cleanString(body.host || req.headers.get("host") || "", "", 253).toLowerCase().replace(/:\d+$/, "");
  const found = host ? await siteForHostname(host) : null;
  if (!found) return null;
  const account = await resolvePublicAccount(found.accountId);
  return account ? { accountId: account.id, siteId: found.siteId, siteSlug: "", slug: account.slug || found.accountId, host } : null;
}

/** The coach's own business, for a preview. Null for anyone who is not signed in as one of its admins. */
async function resolveOwnBusiness(req: Request) {
  const actor = await requireCoachActor(req).catch(() => null);
  if (!actor?.isAdmin) return null;
  const account = await resolvePublicAccount(actor.accountId);
  return { accountId: actor.accountId, siteId: mainSiteId(actor.accountId), siteSlug: "", slug: account?.slug || actor.accountId, host: "" };
}

type SiteAddress = { origin: string; slug: string; host: string; siteSlug?: string };

/** Where a page of the site is read: on the business's own domain, or its site on Clarity's. */
function pageAddress(pageSlug: string, site: SiteAddress) {
  const home = pageSlug === HOME_PAGE_SLUG;
  if (site.host) return `https://${site.host}${home ? "/" : `/${pageSlug}`}`;
  return `${site.origin}/${site.slug}/${site.siteSlug ? `sites/${site.siteSlug}` : "site"}${home ? "" : `/${pageSlug}`}`;
}

/** The site's published articles as the assistant searches them, each with the address it is read at. */
export function articleSources(pages: SitePage[], site: SiteAddress): ReadingSource[] {
  return pages
    .filter((page) => page.kind === "article")
    .map((page): ReadingSource => ({ kind: "article", title: page.title, link: pageAddress(page.slug, site), text: pageText(page) }))
    .filter((source) => source.text);
}

/** The site's own pages the assistant can point to, in or out of the menu. Articles and videos are found by searching. */
export function sitePages(pages: SitePage[], site: SiteAddress): BusinessFacts["pages"] {
  return pages
    .filter((page) => page.kind === "page" && page.title)
    .map((page) => ({ title: page.title, link: pageAddress(page.slug, site) }));
}

function priceText(service: ReturnType<typeof serviceObject>) {
  if (service.price_mode === "free" || !service.price || service.price.amount <= 0) return "Free";
  return `${(service.price.amount / 100).toFixed(2)} ${service.price.currency.toUpperCase()}`.trim();
}

/** What the assistant is told about the business: only what its booking page already shows. */
export function businessFacts(catalog: Catalog, account: Record<string, any>, slug: string, notes: string, reading: BusinessFacts["reading"] = { articles: 0, privateTitles: [] }, pages: BusinessFacts["pages"] = []): BusinessFacts {
  const lessonTypes = catalog.services
    .map((service) => serviceObject(service, catalog))
    .filter((service) => service.bookable_online)
    .map((service) => ({
      lesson_type_id: service.id,
      name: service.name,
      minutes: service.duration_minutes,
      price: priceText(service),
      format: service.format,
      description: service.description.slice(0, 400),
      coach_ids: service.coach_ids,
    }));
  const teaching = new Set(lessonTypes.flatMap((entry) => entry.coach_ids));
  const market = resolveMarket(account.market, account.terminology);
  return {
    name: cleanString(account.businessName, catalog.name, 160) || "this business",
    timeZone: catalog.timezone,
    contactEmail: cleanEmail(account.contactEmail, ""),
    // The booking page's own address (the same one a site's booking block frames).
    bookingPageUrl: cleanString(account.bookingUrl, "", 400) || `https://book.claritygolf.app/${slug}`,
    asksHandedness: market.capabilities.handedness === true,
    words: {
      service: market.terminology.serviceSingular.toLowerCase(),
      services: market.terminology.servicePlural.toLowerCase(),
      staff: market.terminology.staffSingular.toLowerCase(),
    },
    advice: market.presentation.bookingMessages,
    lessonTypes,
    coaches: catalog.coaches
      .map(coachObject)
      .filter((coach) => coach.active && coach.bookable && (!teaching.size || teaching.has(coach.id)))
      .map((coach) => ({ coach_id: coach.id, name: coach.name, bio: coach.bio.slice(0, 400) })),
    locations: catalog.locations
      .map((location) => locationObject(location, catalog))
      .filter((location) => location.active)
      .map((location) => ({ name: location.name, address: location.address })),
    pages,
    notes,
    reading,
  };
}

/** The chat as a caller of the public API: the business's own website, with the public's rules. */
function websitePrincipal(accountId: string): ApiPrincipal {
  return {
    keyId: "website-chat",
    accountId,
    mode: "live",
    // No bookings:coach, so no tool can lift the booking page's rules.
    scopes: new Set(["catalog:read", "bookings:read", "bookings:write"]),
    source: "the website chat",
  };
}

async function sendCodeEmail(accountId: string, businessName: string, session: ChatSession, raw: string) {
  const email = cleanEmail(raw, "");
  if (!email) return { sent: false, reason: "invalid_email" as const };
  const code = await issueCode(session, email);
  if (!code) return { sent: false, reason: "too_many" as const };
  const result = await deliverEmail({
    accountId,
    to: email,
    subject: `${code} is your code for ${businessName}`,
    text: [
      `Your code is ${code}`,
      "",
      `Type it into the chat on the ${businessName} website to confirm this is your email address. It lasts ${CODE_MINUTES} minutes.`,
      "",
      "If you did not ask for this, you can ignore it. Nothing has been booked.",
    ].join("\n"),
    idempotencyKey: `chat-code-${session.id}-${session.codesSent}`,
  });
  if (!result.sent) {
    console.warn("chat:code_not_sent", accountId, result.reason, result.error);
    return { sent: false, reason: "not_sent" as const };
  }
  return { sent: true };
}

let client: Anthropic | null = null;
const liveCreate: CreateMessage = (params) => {
  client ||= new Anthropic({ apiKey: env("ANTHROPIC_API_KEY"), maxRetries: 1, timeout: 25_000 });
  return client.messages.create(params);
};

export async function handleChatRequest(req: Request, netlifyContext: { ip?: string } | null = null): Promise<Response> {
  if (req.method !== "POST") return refuse(405, "method_not_allowed", "Send a message with POST.");
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return refuse(400, "invalid", "The message could not be read.");
  }
  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (!message) return refuse(400, "invalid", "Type a message first.");
  if (message.length > MAX_MESSAGE_LENGTH) return refuse(400, "too_long", "That message is too long. Please shorten it.");

  const preview = body.preview === true;
  const business = preview ? await resolveOwnBusiness(req) : await resolveBusiness(req, body);
  if (!business) {
    return preview ? refuse(401, "unauthorized", "Sign in to try the chat.") : refuse(404, "not_found", "There is no chat at this address.");
  }
  const { accountId, siteId, siteSlug, slug, host } = business;
  const settings = await readSettingsMap(accountId);
  const saved = chatAssistantFrom(settings);
  if (!preview && !saved.enabled) return refuse(404, "chat_off", "There is no chat at this address.");
  // A preview answers from what the coach has typed, saved or not.
  const notes = preview && typeof body.notes === "string" ? cleanChatAssistant({ notes: body.notes }).notes : saved.notes;
  if (!env("ANTHROPIC_API_KEY")) {
    console.error("chat:missing_anthropic_key");
    return refuse(503, "unavailable", "The chat is not available just now.");
  }

  const visitor = visitorKey(req, netlifyContext);
  const [visitorLimit, businessLimit] = await Promise.all([
    checkRateLimit(`chat-visitor:${visitor}`, VISITOR_PER_MINUTE),
    checkRateLimit(`chat-business:${accountId}`, BUSINESS_PER_MINUTE),
  ]);
  if (!visitorLimit.allowed || !businessLimit.allowed) {
    return refuse(429, "slow_down", "That is a lot of messages. Give it a minute and try again.");
  }
  const dailyLimit = Number(env("CHAT_DAILY_MESSAGES", "")) || DEFAULT_DAILY_MESSAGES;
  if (!(await countMessage(accountId, dailyLimit))) {
    return refuse(429, "day_full", "The chat has had a very busy day and is resting. Please use the booking page, or try again tomorrow.");
  }

  let token = cleanString(body.session, "", 100);
  let session = await readSession(token, accountId);
  if (!session) ({ session, token } = await createSession(accountId));
  if (session.messageCount >= MAX_MESSAGES_PER_CHAT) {
    return refuse(409, "chat_full", "This chat has got long. Please start a new one.");
  }
  if (!(await claimSession(session.id))) {
    return refuse(409, "busy", "Still answering your last message. One moment.");
  }

  try {
    // A player signed in to their portal on this address has nothing to prove.
    if (!session.verifiedEmail) {
      const player = await readPlayerSession(playerSessionTokenFromRequest(req)).catch(() => null);
      const email = player?.accountId === accountId ? cleanEmail(player.email, "") : "";
      if (email) {
        await markVerified(session.id, email);
        session.verifiedEmail = email;
      }
    }

    const principal = websitePrincipal(accountId);
    let catalogPromise: Promise<Catalog> | null = null;
    const catalog = () => (catalogPromise ||= loadCatalog(accountId, true));
    const [loaded, pages, documents] = await Promise.all([
      catalog(),
      listPublishedPages(accountId, siteId),
      listChatDocuments(accountId),
    ]);
    const account = coachAccountFromSettings(settings, accountId) as Record<string, any>;
    const address = { origin: new URL(req.url).origin, slug, host, siteSlug };
    const articles = articleSources(pages, address);
    const facts = businessFacts(
      loaded,
      account,
      slug,
      notes,
      { articles: articles.length, privateTitles: documents.map((document) => document.title) },
      sitePages(pages, address),
    );
    const locationNames = new Map(loaded.locations.map((location: any) => [String(location.id), String(location.name || "")]));
    const current = session;

    const tools: ChatToolContext = {
      call: (method, path, options = {}) =>
        callRoute(principal, { method, path, query: options.query, body: options.body }, { origin: new URL(req.url).origin, netlifyContext, catalog }),
      timeZone: facts.timeZone,
      locationName: (id) => locationNames.get(id) || "",
      asksHandedness: facts.asksHandedness,
      verifiedEmail: () => current.verifiedEmail,
      sendCode: (email) => sendCodeEmail(accountId, facts.name, current, email),
      checkCode: (code) => redeemCode(current, code),
      bookings: () => current.bookings,
      saveBookings: async (bookings) => {
        current.bookings = bookings;
        await saveBookings(current.id, bookings);
      },
      // The private reading's words are only fetched when a question needs them.
      searchReading: async (query) => {
        const reading = documents.length ? await readChatDocuments(accountId) : [];
        const sources = [...articles, ...reading.map((entry): ReadingSource => ({ kind: "private", title: entry.title, link: entry.link, text: entry.body }))];
        return searchReading(sources, query);
      },
    };

    const turn = await answer({ history: session.messages as Anthropic.MessageParam[], message, facts, tools, create: liveCreate });
    await saveConversation(session.id, turn.messages);
    await recordTokens(accountId, turn.inputTokens, turn.outputTokens).catch(() => undefined);
    return json({ session: token, reply: turn.reply, verified: Boolean(session.verifiedEmail) });
  } catch (error) {
    console.error("chat:failed", accountId, error);
    await releaseSession(session.id).catch(() => undefined);
    return refuse(502, "failed", "Sorry, the chat could not answer just now. Please try again in a moment.");
  }
}
