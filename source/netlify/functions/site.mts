import type { Config } from "@netlify/functions";
import { purgeCache } from "@netlify/functions";

import { requireCoachActor, resolvePublicAccount } from "./_shared/coach-auth.mts";
import { coachAccountFromSettings } from "./_shared/coach-account.mts";
import { ChatDocumentError, addChatDocument, deleteChatDocument, listChatDocuments } from "./_shared/chat/documents.mts";
import { CHAT_ASSISTANT_SETTING, chatAssistantFrom, cleanChatAssistant } from "./_shared/chat/settings.mts";
import { json } from "./_shared/http.mts";
import { createLead } from "./_shared/leads.mts";
import { cleanMessageLanguage, messageText } from "./_shared/message-language.mts";
import { sendCoachPush } from "./_shared/push-notify.mts";
import { readSandboxAccount } from "./_shared/sandbox.mts";
import { deliverEmail } from "./_shared/email-delivery.mts";
import { db, readSettingsMap, setSetting } from "./_shared/settings-store.mts";
import { cleanEmail, cleanString } from "./_shared/values.mts";
import type { BusinessTerminology } from "./_shared/business-terminology.mts";
import { marketProfileFor } from "./_shared/market-profile.mts";
import { BUSINESS_ONLY_PRESETS, HOME_PAGE_SLUG, SITE_PAGE_PRESETS, chooserCard, cleanPageSlug, fillSiteNames, sitePageFaqSchema, sitePageMeta, siteWordsFor } from "./_shared/site/document.mts";
import { bringPictures, importSquarespaceSite, replacePictureUrls } from "./_shared/site/import-squarespace.mts";
import {
  attachDomainToSite,
  checkDomainDns,
  cleanHostname,
  cnameTarget,
  customDomainsConfigured,
  detachDomainFromSite,
  dnsInstructions,
  NETLIFY_APEX_IPS,
} from "./_shared/site/domains.mts";
import { DOMAIN_CONNECT_RETURN_PATH, discoverDomainConnect, domainConnectApplyUrl, domainConnectConfigured } from "./_shared/site/domain-connect.mts";
import { sweepUnusedSiteImages, uploadSiteImage } from "./_shared/site/media.mts";
import {
  claimSiteDomain,
  createSite,
  deleteSite,
  deleteSiteDomain,
  findSite,
  listSiteDomains,
  listSites,
  mainSiteId,
  MAX_SITES,
  cleanSiteSlug,
  siteForHostname,
  siteIdForSlug,
  updateSite,
  listSitePages,
  markSiteFormMessageEmailed,
  publishSite,
  readPublishedSite,
  readSite,
  readSiteDomain,
  saveSite,
  saveSiteFormMessage,
  siteImageUrlsInUse,
  unpublishSite,
  updateSiteDomainStatus,
  type SiteDomainRecord,
  type SitePageRecord,
  type SiteRecord,
  type SiteSummary,
} from "./_shared/site/store.mts";
import { HOUSE_SITE_ROLES, listHouseAccounts, readHouseAccount, requireStudioAdmin, type HouseAccount } from "./_shared/site/house.mts";
import { HOUSE_SITE_TEMPLATES } from "./_shared/site/house-templates.mts";
import { SITE_TEMPLATES, houseSiteTemplate, type SiteTemplate } from "./_shared/site/templates.mts";

/**
 * Settings › Website, and the public site it publishes.
 *
 * The coach's routes, all behind their own login (owners and admins only --
 * this is the business's public face):
 *
 *   GET    /api/site/sites             every website the business has
 *   POST   /api/site/sites             add a website             { name }
 *   PUT    /api/site/sites?website=    rename it, change its address   { name, slug }
 *   DELETE /api/site/sites?website=    delete it (never the main one)
 *
 * and, for one website, named by ?website=<id> (the main one when absent):
 *
 *   GET    /api/site                   the draft site, its pages, domains, what to start from
 *   PUT    /api/site/site              save the whole draft       { settings, pages, live? }
 *                                       live: a public site takes it at once
 *   POST   /api/site/publish           make the draft public, every page at once
 *   POST   /api/site/unpublish         take the site down (the drafts stay)
 *   POST   /api/site/media             store a picture           { type, dataBase64 }
 *   POST   /api/site/domains           claim a hostname          { hostname }
 *   POST   /api/site/domains/check     look the DNS records up, attach when right   { id }
 *   POST   /api/site/domains/connect   the provider's one-click setup window, if it has one   { id }
 *   DELETE /api/site/domains?id=       release a hostname
 *
 * Clarity's own sites (house sites, _shared/site/house.mts) are edited from
 * Clarity Studio through the same routes under /api/studio-sites, with a
 * Studio pass instead of a coach's session and the site named by ?site=:
 *
 *   GET    /api/studio-sites                   every house site
 *   GET    /api/studio-sites?site=<id>         that site's draft, as GET /api/site
 *   ...    /api/studio-sites/<action>?site=    every coach action above, unchanged
 *
 * One set of actions answers both, so the builder is the same builder
 * wherever it is opened.
 *
 * And the strangers' routes. The read is cached at the CDN and purged on
 * publish; the form is never cached:
 *
 *   GET    /api/site/public?host=  |  ?business= [&site=<slug>]   [&page=<slug>]   one published page
 *   POST   /api/site/public/form                                     a message from the contact form
 *
 * The pages are drawn by the browser (src/modules/site-builder), which is
 * why this answers with documents rather than HTML.
 */

const PUBLIC_CACHE_SECONDS = 60;
const PUBLIC_STALE_SECONDS = 600;

function publicCacheTag(accountId: string) {
  return `public-site-${accountId}`;
}

/** Drop the CDN's copies of a business's pages. Best effort, like the booking page's. */
async function purgePublicSite(accountId: string) {
  if (!accountId || !process.env.NETLIFY_PURGE_API_TOKEN) return;
  try {
    await purgeCache({ tags: [publicCacheTag(accountId)] });
  } catch (error) {
    console.error("public_site_cache_purge_failed", accountId, error);
  }
}

/** When the browser last saw the site saved, sent with a save or publish so a stale copy cannot write over newer work. */
const lastSeen = (body: Record<string, unknown>) => cleanString(body.updatedAt, "", 40) || null;

async function readBody(req: Request): Promise<Record<string, unknown>> {
  try {
    const raw = await req.text();
    return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

async function readAccountIdentity(accountId: string): Promise<{ slug: string; businessName: string }> {
  const rows = (await db().sql`
    SELECT slug, business_name FROM accounts WHERE id = ${accountId} LIMIT 1
  `) as Array<{ slug: string; business_name: string }>;
  return { slug: cleanString(rows[0]?.slug, accountId), businessName: cleanString(rows[0]?.business_name, "") };
}

function domainView(domain: SiteDomainRecord) {
  return {
    id: domain.id,
    hostname: domain.hostname,
    status: domain.status,
    lastCheckedAt: domain.lastCheckedAt,
    lastError: domain.lastError,
    attachedAt: domain.attachedAt,
    records: dnsInstructions(domain.hostname, domain.verificationToken),
  };
}

function siteView(site: SiteRecord | null) {
  return site ? { settings: site.settings, isPublished: Boolean(site.publishedSettings), publishedAt: site.publishedAt, updatedAt: site.updatedAt } : null;
}

function pageView(page: SitePageRecord) {
  return {
    id: page.id,
    slug: page.slug,
    title: page.title,
    kind: page.kind,
    inNav: page.inNav,
    sortOrder: page.sortOrder,
    content: page.content,
    isPublished: Boolean(page.publishedContent),
    updatedAt: page.updatedAt,
  };
}

async function coachState(accountId: string, website: SiteSummary, templates: readonly SiteTemplate[], forBusiness: boolean) {
  const siteId = website.id;
  const [site, pages, domains, settings, identity] = await Promise.all([
    readSite(accountId, siteId),
    listSitePages(accountId, siteId),
    listSiteDomains(accountId, siteId),
    readSettingsMap(accountId),
    readAccountIdentity(accountId),
  ]);
  const account = coachAccountFromSettings(settings, accountId) as {
    businessName?: string;
    coachName?: string;
    venueName?: string;
    contactEmail?: string;
    terminology: BusinessTerminology;
    market: { profileId: string };
  };
  // Golf copy for a business whose booking messages are the golf ones; plain words for the rest.
  const words = siteWordsFor(account.terminology, marketProfileFor(account.market.profileId).presentation.bookingMessages === "golf");
  return {
    business: {
      slug: identity.slug,
      name: cleanString(account.businessName, identity.businessName),
      coachName: cleanString(account.coachName, ""),
      venueName: cleanString(account.venueName, ""),
      email: cleanString(account.contactEmail, ""),
      words,
    },
    // Which of the business's websites this is, and the address part it is served under ("" for the main one).
    website: { id: website.id, name: website.name, slug: website.slug, isMain: website.isMain },
    // A website with no pages yet is not started: the editor offers the templates.
    site: pages.length ? siteView(site) : null,
    pages: pages.map(pageView),
    domains: domains.map(domainView),
    dns: { cnameTarget: cnameTarget(), apexIp: NETLIFY_APEX_IPS[0] },
    customDomainsConfigured: customDomainsConfigured(),
    templates: templates.map((template) => ({ ...chooserCard(template, words), preset: template.preset })),
    presets: SITE_PAGE_PRESETS.filter((preset) => forBusiness || !BUSINESS_ONLY_PRESETS.includes(preset.id)).map((preset) => chooserCard(preset, words)),
    // False for one of Clarity's own sites: no booking page, no shop.
    forBusiness,
  };
}

/**
 * The business a public request is about: named by ?business= on Clarity's
 * own hosts, or by the hostname on the business's own domain (only once that
 * domain is live). Nothing for neither.
 */
async function resolvePublicBusiness(
  req: Request,
  business: string,
  hostParam: string,
  siteParam = "",
): Promise<{ accountId: string; siteId: string; siteSlug: string; slug: string; businessName: string } | null> {
  const host = cleanString(hostParam || req.headers.get("host") || "", "", 253)
    .toLowerCase()
    .replace(/:\d+$/, "");
  if (business) {
    const account = await resolvePublicAccount(business);
    if (account) {
      // /<business>/sites/<name> is one of its other websites; without a name, the main one.
      const siteSlug = cleanSiteSlug(siteParam);
      const siteId = await siteIdForSlug(account.id, siteSlug);
      return siteId ? { accountId: account.id, siteId, siteSlug, slug: account.slug || business, businessName: account.businessName } : null;
    }
    // One of Clarity's own sites: no booking page, but a site like any other.
    const house = await readHouseAccount(business);
    return house ? { accountId: house.id, siteId: mainSiteId(house.id), siteSlug: "", slug: house.slug, businessName: house.name } : null;
  }
  if (!host) return null;
  const found = await siteForHostname(host);
  if (!found) return null;
  const identity = await readAccountIdentity(found.accountId);
  return { ...found, siteSlug: "", slug: identity.slug, businessName: identity.businessName };
}

/** The honeypot and the caps are the whole of the spam defence: a form, not a fortress. */
async function handlePublicForm(req: Request) {
  const body = await readBody(req);
  const resolved = await resolvePublicBusiness(req, cleanString(body.business, "", 120), cleanString(body.host, "", 253));
  if (!resolved) return json({ error: "not_found", message: "There is no page at this address." }, 404);
  // A field people never see, filled in by things that are not people.
  if (cleanString(body.website, "", 10)) return json({ ok: true });
  const name = cleanString(body.name, "", 120);
  const email = cleanEmail(body.email, "");
  const phone = cleanString(body.phone, "", 40);
  const message = cleanString(body.message, "", 4000);
  if (!name || !email || !message) return json({ error: "invalid", message: "Your name, email and a message are needed." }, 400);
  const pageSlug = cleanPageSlug(body.page, "home");
  const accountId = resolved.accountId;
  const id = await saveSiteFormMessage(accountId, { name, email, phone, message, pageSlug });

  const settings = await readSettingsMap(accountId);
  // Into the leads inbox, with a pop-up on the business's devices. Neither is
  // allowed to lose the message: the row above and the email below still happen.
  try {
    const lead = await createLead(accountId, { name, email, phone, message }, "website", id);
    if (lead) {
      await sendCoachPush(
        accountId,
        (language) => {
          const mt = messageText(language);
          return { title: mt("New enquiry from {name}", { name }), body: message.slice(0, 180), url: "/?view=leads", tag: `lead-${lead.id}` };
        },
        cleanMessageLanguage(settings.accountMessageLanguage),
      );
    }
  } catch (error) {
    console.error("site_form:lead_not_saved", accountId, error);
  }
  const account = coachAccountFromSettings(settings, accountId) as { businessName?: string; contactEmail?: string };
  const to = cleanEmail(account.contactEmail, "") || cleanEmail(settings.notificationEmail, "") || cleanEmail(process.env.CLARITY_NOTIFICATION_EMAIL, "");
  if (to) {
    const lines = [`From: ${name} <${email}>`, phone ? `Phone: ${phone}` : "", `Page: ${pageSlug}`, "", message];
    const result = await deliverEmail({
      accountId,
      to,
      subject: `Website message from ${name}`,
      text: lines.filter((line, index) => line || index > 2).join("\n"),
      replyTo: email,
      idempotencyKey: `site-form-${id}`,
    });
    if (result.sent) await markSiteFormMessageEmailed(accountId, id);
    else console.warn("site_form:email_not_sent", accountId, result.reason, result.error);
  }
  return json({ ok: true });
}

/** The pages of a published site on its own domain, for search engines. */
async function handleSitemap(req: Request) {
  const url = new URL(req.url);
  const host = cleanString(url.searchParams.get("host"), "", 253).toLowerCase();
  const resolved = await resolvePublicBusiness(req, "", host);
  const site = resolved ? await readPublishedSite(resolved.accountId, resolved.siteId, HOME_PAGE_SLUG) : null;
  if (!resolved || !site) return new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain" } });
  const origin = `https://${host}`;
  const entries = site.pages
    .map((page) => `  <url><loc>${origin}${page.slug === HOME_PAGE_SLUG ? "/" : `/${page.slug}`}</loc></url>`)
    .join("\n");
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries}\n</urlset>\n`;
  return new Response(xml, {
    status: 200,
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Netlify-CDN-Cache-Control": `public, durable, max-age=${PUBLIC_CACHE_SECONDS}, stale-while-revalidate=${PUBLIC_STALE_SECONDS}`,
      "Cache-Control": "public, max-age=0, must-revalidate",
      "Netlify-Cache-Tag": publicCacheTag(resolved.accountId),
    },
  });
}

async function handlePublic(req: Request) {
  const url = new URL(req.url);
  const slug = cleanPageSlug(url.searchParams.get("page"), "home");
  const resolved = await resolvePublicBusiness(
    req,
    cleanString(url.searchParams.get("business"), "", 120),
    cleanString(url.searchParams.get("host"), "", 253),
    cleanString(url.searchParams.get("site"), "", 60),
  );
  if (!resolved) return json({ error: "not_found", message: "There is no page at this address." }, 404);
  const accountId = resolved.accountId;
  const identity = { slug: resolved.slug, businessName: resolved.businessName };

  const site = await readPublishedSite(accountId, resolved.siteId, slug);
  if (!site) return json({ error: "not_published", message: "This site is not published yet." }, 404);
  if (!site.page) return json({ error: "no_page", message: "There is no page at this address." }, 404);

  const settings = await readSettingsMap(accountId);
  const logo = settings.brandLogoPreview || "";
  const account = coachAccountFromSettings(settings, accountId) as { businessName?: string; coachName?: string };
  const business = {
    slug: identity.slug,
    name: cleanString(account.businessName, identity.businessName),
    logo: logo.startsWith("data:image/") && logo.length < 400_000 ? logo : "",
    showLogo: settings.brandShowLogo !== "false",
  };
  // The site's text names the business by marker; the page leaves here with the names written in.
  const filled = fillSiteNames({ settings: site.settings, page: site.page, pages: site.pages }, { business: business.name, staff: cleanString(account.coachName, "") });
  const assistant = chatAssistantFrom(settings);
  const body = {
    ...filled,
    business,
    // Whether the page shows the chat bubble, and how it says hello. What the coach told it stays on the server.
    assistant: { enabled: assistant.enabled, greeting: assistant.greeting },
    // What the edge writes into the served HTML for crawlers and link previews.
    meta: { ...sitePageMeta({ page: filled.page, business }), kind: filled.page.kind, faqSchema: sitePageFaqSchema(filled.page) },
  };
  return json(body, 200, {
    "Netlify-CDN-Cache-Control": `public, durable, max-age=${PUBLIC_CACHE_SECONDS}, stale-while-revalidate=${PUBLIC_STALE_SECONDS}`,
    "Cache-Control": "public, max-age=0, must-revalidate",
    "Netlify-Cache-Tag": publicCacheTag(accountId),
  });
}

async function checkDomain(accountId: string, id: string) {
  const domain = await readSiteDomain(accountId, id);
  if (!domain) return null;
  if (domain.status === "active") return domain;
  let check: Awaited<ReturnType<typeof checkDomainDns>>;
  try {
    check = await checkDomainDns(domain.hostname, domain.verificationToken);
  } catch (error) {
    return updateSiteDomainStatus(accountId, id, {
      status: domain.status === "verified" ? "verified" : "pending",
      error: `The DNS lookup did not answer. Try again in a moment. (${error instanceof Error ? error.message : "lookup failed"})`,
    });
  }
  if (!check.verified || !check.pointed) {
    return updateSiteDomainStatus(accountId, id, { status: "pending", error: check.problem });
  }
  try {
    await attachDomainToSite(domain.hostname);
  } catch (error) {
    // Verified is worth recording even when hosting said no: the coach's
    // records are right, and the next check only has the attach left to do.
    return updateSiteDomainStatus(accountId, id, {
      status: "verified",
      error: error instanceof Error ? error.message : "Attaching the domain failed.",
    });
  }
  const active = await updateSiteDomainStatus(accountId, id, { status: "active", attached: true });
  await purgePublicSite(accountId);
  return active;
}


/**
 * Every editing action, for one site. The coach's routes and Studio's both
 * end here; they differ only in who is asking and which account they may
 * name. Null for an action this does not know.
 */
async function editorAction(accountId: string, website: SiteSummary, action: string, req: Request, url: URL, templates: readonly SiteTemplate[], forBusiness: boolean): Promise<Response | null> {
  const siteId = website.id;
  if (!action && req.method === "GET") return json(await coachState(accountId, website, templates, forBusiness));

  // Save, the way Squarespace saves: with `live`, a site that is already
  // public takes the changes at once. A site that has never been published
  // only keeps them, until the first Publish makes it public.
  if (action === "site" && req.method === "PUT") {
    const body = await readBody(req);
    const saved = await saveSite(accountId, siteId, { settings: body.settings, pages: body.pages }, lastSeen(body));
    await sweepUnusedSiteImages(accountId, await siteImageUrlsInUse(accountId));
    if (body.live === true && saved.site.publishedSettings) {
      await publishSite(accountId, siteId, saved.site.updatedAt);
      await purgePublicSite(accountId);
      const [site, pages] = await Promise.all([readSite(accountId, siteId), listSitePages(accountId, siteId)]);
      return json({ site: siteView(site), pages: pages.map(pageView) });
    }
    return json({ site: siteView(saved.site), pages: saved.pages.map(pageView) });
  }

  if (action === "publish" && req.method === "POST") {
    if (!(await publishSite(accountId, siteId, lastSeen(await readBody(req))))) return json({ error: "not_found", message: "Save the site before publishing it." }, 404);
    await purgePublicSite(accountId);
    const [site, pages] = await Promise.all([readSite(accountId, siteId), listSitePages(accountId, siteId)]);
    return json({ site: siteView(site), pages: pages.map(pageView) });
  }

  if (action === "unpublish" && req.method === "POST") {
    if (!(await unpublishSite(accountId, siteId))) return json({ error: "not_found", message: "There is no site to take down." }, 404);
    await purgePublicSite(accountId);
    const [site, pages] = await Promise.all([readSite(accountId, siteId), listSitePages(accountId, siteId)]);
    return json({ site: siteView(site), pages: pages.map(pageView) });
  }

  if (action === "media" && req.method === "POST") {
    const body = await readBody(req);
    const uploaded = await uploadSiteImage(accountId, { type: body.type, dataBase64: body.dataBase64 });
    return json({ url: uploaded.url, bytes: uploaded.bytes }, 201);
  }

  // Bring a site over from Squarespace: its pages, articles, videos and
  // words, at the same addresses. The result replaces the draft; nothing is
  // published until the coach presses Publish.
  if (action === "import" && req.method === "POST") {
    const body = await readBody(req);
    const current = await readSite(accountId, siteId);
    const imported = await importSquarespaceSite({
      url: cleanString(body.url, "", 300),
      preset: cleanString(body.preset, "", 40) || current?.settings.theme.preset || "classic",
      bookingSlug: (await readAccountIdentity(accountId)).slug,
    });
    const saved = await saveSite(accountId, siteId, { settings: imported.settings, pages: imported.pages }, lastSeen(body));
    return json({ site: siteView(saved.site), pages: saved.pages.map(pageView), pictures: imported.pictures, report: imported.report });
  }

  // One batch of an imported site's pictures, brought into the bucket and
  // swapped into every page of the draft. The browser calls this until the
  // list the import returned is done, so no call runs long.
  if (action === "import/pictures" && req.method === "POST") {
    const body = await readBody(req);
    const urls = (Array.isArray(body.urls) ? body.urls : []).map((url) => cleanString(url, "", 600)).filter(Boolean).slice(0, 8);
    const brought = await bringPictures(urls, async (type, dataBase64) => (await uploadSiteImage(accountId, { type, dataBase64 })).url);
    const [site, pages] = await Promise.all([readSite(accountId, siteId), listSitePages(accountId, siteId)]);
    if (!site) return json({ error: "not_found", message: "Save the site before bringing its pictures over." }, 404);
    const saved = await saveSite(accountId, siteId, {
      settings: site.settings,
      pages: pages.map((page) => ({ ...page, content: replacePictureUrls(page.content, brought.moved) })),
    });
    await sweepUnusedSiteImages(accountId, await siteImageUrlsInUse(accountId));
    return json({ site: siteView(saved.site), pages: saved.pages.map(pageView), moved: brought.moved, report: brought.report });
  }

  // The chat assistant (Settings › Chat assistant). Not part of the site's
  // draft: what is saved here is how the chat behaves from then on.
  if (forBusiness && action === "assistant") {
    if (req.method === "GET") {
      const [settings, documents] = await Promise.all([readSettingsMap(accountId), listChatDocuments(accountId)]);
      return json({ assistant: chatAssistantFrom(settings), documents });
    }
    if (req.method === "PUT") {
      const assistant = cleanChatAssistant((await readBody(req)).assistant);
      await setSetting(accountId, CHAT_ASSISTANT_SETTING, JSON.stringify(assistant));
      // The page says whether to show the bubble, and the page is cached.
      await purgePublicSite(accountId);
      return json({ assistant });
    }
  }

  // Its private reading: read by the assistant as soon as it is added.
  if (forBusiness && action === "assistant/documents") {
    try {
      if (req.method === "POST") {
        const body = await readBody(req);
        return json({ document: await addChatDocument(accountId, { title: body.title, link: body.link, text: body.text }) }, 201);
      }
      if (req.method === "DELETE") {
        await deleteChatDocument(accountId, cleanString(url.searchParams.get("id"), "", 80));
        return json({ ok: true });
      }
    } catch (error) {
      if (error instanceof ChatDocumentError) return json({ error: "invalid", message: error.message }, 400);
      throw error;
    }
  }

  if (action === "domains" && req.method === "POST") {
    if (await readSandboxAccount(accountId)) {
      return json({ error: "sandbox", message: "A sandbox cannot have its own domain. Switch to your live business to add one." }, 400);
    }
    const body = await readBody(req);
    const hostname = cleanHostname(body.hostname);
    const domain = await claimSiteDomain(accountId, siteId, hostname);
    return json({ domain: domainView(domain) }, 201);
  }

  if (action === "domains/check" && req.method === "POST") {
    const body = await readBody(req);
    const id = cleanString(body.id, "", 80);
    const domain = (await readSiteDomain(accountId, id))?.siteId === siteId ? await checkDomain(accountId, id) : null;
    if (!domain) return json({ error: "not_found", message: "That domain is no longer listed. Refresh and try again." }, 404);
    return json({ domain: domainView(domain) });
  }

  // Asked when the panel opens, not stored: a coach who moves their DNS to
  // another provider gets the right answer the next time they look.
  if (action === "domains/connect" && req.method === "POST") {
    const body = await readBody(req);
    const domain = await readSiteDomain(accountId, cleanString(body.id, "", 80));
    if (!domain) return json({ error: "not_found", message: "That domain is no longer listed. Refresh and try again." }, 404);
    if (domain.status === "active" || !domainConnectConfigured()) return json({ connect: null });
    const provider = await discoverDomainConnect(domain.hostname);
    if (!provider) return json({ connect: null });
    return json({
      connect: {
        providerName: provider.name,
        url: domainConnectApplyUrl(provider, domain.hostname, domain.verificationToken, `${url.origin}${DOMAIN_CONNECT_RETURN_PATH}`),
        width: provider.width,
        height: provider.height,
      },
    });
  }

  if (action === "domains" && req.method === "DELETE") {
    const id = cleanString(url.searchParams.get("id"), "", 80);
    const domain = await readSiteDomain(accountId, id);
    if (!domain || domain.siteId !== siteId) return json({ error: "not_found", message: "That domain is no longer listed. Refresh and try again." }, 404);
    if (domain.status === "active") {
      try {
        await detachDomainFromSite(domain.hostname);
      } catch (error) {
        console.error("site_domain:detach_failed", domain.hostname, error);
      }
    }
    await deleteSiteDomain(accountId, id);
    await purgePublicSite(accountId);
    return json({ ok: true });
  }
  return null;
}

/**
 * The list of a business's websites, and adding, renaming and deleting one.
 * Null for anything else.
 */
async function websitesAction(accountId: string, req: Request, url: URL): Promise<Response | null> {
  const websiteId = cleanString(url.searchParams.get("website"), "", 80);
  if (req.method === "GET") {
    const [sites, identity] = await Promise.all([listSites(accountId), readAccountIdentity(accountId)]);
    return json({ sites, limit: MAX_SITES, businessSlug: identity.slug });
  }
  if (req.method === "POST") return json({ site: await createSite(accountId, (await readBody(req)).name) }, 201);
  if (req.method === "PUT") {
    const body = await readBody(req);
    const site = await updateSite(accountId, websiteId || mainSiteId(accountId), { name: body.name, slug: body.slug });
    await purgePublicSite(accountId);
    return json({ site });
  }
  if (req.method === "DELETE") {
    const site = await findSite(accountId, websiteId);
    if (!site) return json({ error: "not_found", message: "That website is no longer here." }, 404);
    if (site.isMain) return json({ error: "invalid", message: "The main website cannot be deleted. You can take it down instead." }, 400);
    // Its live domains stop pointing here before it goes.
    for (const domain of await listSiteDomains(accountId, site.id)) {
      if (domain.status !== "active") continue;
      try {
        await detachDomainFromSite(domain.hostname);
      } catch (error) {
        console.error("site_domain:detach_failed", domain.hostname, error);
      }
    }
    await deleteSite(accountId, site.id);
    await sweepUnusedSiteImages(accountId, await siteImageUrlsInUse(accountId));
    await purgePublicSite(accountId);
    return json({ ok: true });
  }
  return null;
}

/**
 * A house site starts from its own template. The coaches' templates are not
 * offered: every one of them is built around a booking page it does not have.
 */
function houseTemplates(house: HouseAccount): readonly SiteTemplate[] {
  const own = houseSiteTemplate(HOUSE_SITE_ROLES[house.id]?.template || "");
  return own ? [own] : HOUSE_SITE_TEMPLATES;
}

async function houseSitesView() {
  const houses = await listHouseAccounts();
  return Promise.all(
    houses.map(async (house) => {
      const [site, domains] = await Promise.all([readSite(house.id, mainSiteId(house.id)), listSiteDomains(house.id, mainSiteId(house.id))]);
      return {
        id: house.id,
        slug: house.slug,
        name: house.name,
        note: HOUSE_SITE_ROLES[house.id]?.note || "",
        started: Boolean(site),
        isPublished: Boolean(site?.publishedSettings),
        publishedAt: site?.publishedAt || null,
        domains: domains.filter((domain) => domain.status === "active").map((domain) => domain.hostname),
      };
    }),
  );
}

export default async function handler(req: Request) {
  const url = new URL(req.url);
  const studio = /^\/api\/studio-sites(\/|$)/.test(url.pathname);
  const action = url.pathname.replace(/^\/api\/(site|studio-sites)\/?/, "").replace(/\/$/, "");
  try {
    if (!studio && action === "public") {
      if (req.method !== "GET") return json({ error: "method_not_allowed" }, 405);
      return await handlePublic(req);
    }
    if (!studio && action === "public/form") {
      if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
      return await handlePublicForm(req);
    }
    if (!studio && action === "public/sitemap") {
      if (req.method !== "GET") return json({ error: "method_not_allowed" }, 405);
      return await handleSitemap(req);
    }

    if (studio) {
      requireStudioAdmin(req);
      const siteParam = cleanString(url.searchParams.get("site"), "", 80);
      if (!action && !siteParam && req.method === "GET") return json({ sites: await houseSitesView() });
      const house = await readHouseAccount(siteParam);
      if (!house) return json({ error: "not_found", message: "That is not one of Clarity's sites." }, 404);
      // One of Clarity's own sites is one site: its account's main one.
      const website = (await findSite(house.id, mainSiteId(house.id)))!;
      return (await editorAction(house.id, website, action, req, url, houseTemplates(house), false)) || json({ error: "not_found" }, 404);
    }

    const actor = await requireCoachActor(req);
    if (!actor.isAdmin) {
      return json({ error: "forbidden", message: "Only the business owner or an admin can edit the website." }, 403);
    }
    if (action === "sites") return (await websitesAction(actor.accountId, req, url)) || json({ error: "method_not_allowed" }, 405);
    // The website the call is about must be one of the asker's own; without one named, the main site.
    const website = await findSite(actor.accountId, cleanString(url.searchParams.get("website"), "", 80) || mainSiteId(actor.accountId));
    if (!website) return json({ error: "site_not_found", message: "That website is no longer here. Go back to your websites and try again." }, 404);
    return (await editorAction(actor.accountId, website, action, req, url, SITE_TEMPLATES, true)) || json({ error: "not_found" }, 404);
  } catch (error) {
    const status = Number((error as { status?: unknown })?.status);
    const httpStatus = Number.isInteger(status) && status >= 400 && status <= 599 ? status : 500;
    if (httpStatus >= 500) console.error("site:failed", action, error);
    return json(
      {
        error: (error as { code?: string })?.code || "site_error",
        message: httpStatus < 500 && error instanceof Error ? error.message : "Something went wrong. Please try again in a moment.",
      },
      httpStatus,
    );
  }
}

export const config: Config = {
  path: ["/api/site", "/api/site/*", "/api/studio-sites", "/api/studio-sites/*"],
};
