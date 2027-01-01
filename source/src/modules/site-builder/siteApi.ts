// The client half of Settings › Website, the public page's reads, and the
// shop and hire blocks' calls. Every editing call goes to the editor's target: by
// default /api/site with the coach's own session, or, when the builder is
// opened from Clarity Studio for one of Clarity's own sites, /api/studio-sites
// with a Studio pass (see setSiteEditorTarget). The builder itself does not
// know which; the public and shop calls carry no session at all.

import { apiFetch } from "../auth/apiFetch";
import { t } from "../../lib/i18n";
import type { SitePage, SitePageCard, SitePageContent, SitePageMeta, SiteSettings, SiteWords } from "../../../netlify/functions/_shared/site/document.mts";
import type { ChatAssistant } from "../../../netlify/functions/_shared/chat/settings.mts";
import type { OnlineGiftCard } from "../../../netlify/functions/_shared/online-shop.mts";
import type { HireExtraChoice } from "../../../netlify/functions/_shared/hire-extras.mts";
import type { HireBooked, HirePublicPage } from "../hire/hireModel";

export type SiteDomainView = {
  id: string;
  hostname: string;
  status: "pending" | "verified" | "active" | "failed";
  lastCheckedAt: string | null;
  lastError: string;
  attachedAt: string | null;
  records: Array<{ type: "TXT" | "CNAME" | "A"; name: string; value: string }>;
};

/** A domain provider's own window for adding the records, where it has one. */
export type SiteDomainConnect = { providerName: string; url: string; width: number; height: number };

export type SiteView = {
  settings: SiteSettings;
  isPublished: boolean;
  publishedAt: string | null;
  updatedAt: string;
};

export type SitePageView = SitePageMeta & { content: SitePageContent; isPublished: boolean; updatedAt: string };

/** One of a business's websites, as the list of them shows it. */
export type WebsiteSummary = {
  id: string;
  /** "" for a main website nobody has named. */
  name: string;
  /** The address part after /sites/; "" for the main website. */
  slug: string;
  isMain: boolean;
  started: boolean;
  isPublished: boolean;
  publishedAt: string | null;
  updatedAt: string | null;
  domains: string[];
};

export type SiteState = {
  /** Which of the business's websites this is. */
  website: { id: string; name: string; slug: string; isMain: boolean };
  business: { slug: string; name: string; coachName: string; venueName: string; email: string; words: SiteWords };
  /** False for one of Clarity's own sites: it has no booking page and no shop, so the editor offers neither. */
  forBusiness: boolean;
  site: SiteView | null;
  pages: SitePageView[];
  domains: SiteDomainView[];
  dns: { cnameTarget: string; apexIp: string };
  customDomainsConfigured: boolean;
  templates: Array<{ id: string; label: string; summary: string; preset: string }>;
  presets: Array<{ id: string; label: string; summary: string }>;
};

export type SavedSite = { site: SiteView; pages: SitePageView[] };

export type PublicSite = {
  settings: SiteSettings;
  page: SitePage;
  pages: SitePageCard[];
  business: { slug: string; name: string; logo: string; showLogo: boolean };
  /** Whether the page shows the chat bubble, and how it says hello. */
  assistant: { enabled: boolean; greeting: string };
};

async function readJson<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw Object.assign(new Error((data as { message?: string })?.message || t("That did not work. Try again in a moment.")), {
      status: response.status,
      code: (data as { error?: string })?.error || "",
    });
  }
  return data as T;
}

const jsonInit = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body),
});

/** Where editing calls go, and how they prove who is asking. */
export type SiteEditorTarget = {
  /** "/api/site" or "/api/studio-sites". */
  base: string;
  /** Added to every call: "site=<id>" for a Studio target. */
  query: string;
  send: (input: string, init?: RequestInit) => Promise<Response>;
};

const COACH_TARGET: SiteEditorTarget = { base: "/api/site", query: "", send: (input, init) => apiFetch(input, init) };
let editorTarget: SiteEditorTarget = COACH_TARGET;

/**
 * Point the coach's editor at one of their websites, before it mounts. ""
 * is the main website, which is also where picture uploads from outside the
 * editor (a product photo, the gift card) are sent.
 */
export function setCoachWebsite(websiteId: string) {
  editorTarget = { ...COACH_TARGET, query: websiteId ? `website=${encodeURIComponent(websiteId)}` : "" };
}

// --- The business's websites (the list before the editor) ----------------------
//
// The coach's own business, always: Clarity's own sites are listed by Studio.

export async function fetchWebsites(): Promise<{ sites: WebsiteSummary[]; limit: number; businessSlug: string }> {
  return readJson(await apiFetch("/api/site/sites"));
}

export async function createWebsite(name: string): Promise<WebsiteSummary> {
  return (await readJson<{ site: WebsiteSummary }>(await apiFetch("/api/site/sites", jsonInit("POST", { name })))).site;
}

/** Rename a website; `slug` changes the address of one that is not the main website. */
export async function updateWebsite(id: string, changes: { name: string; slug?: string }): Promise<WebsiteSummary> {
  return (await readJson<{ site: WebsiteSummary }>(await apiFetch(`/api/site/sites?website=${encodeURIComponent(id)}`, jsonInit("PUT", changes)))).site;
}

export async function deleteWebsite(id: string): Promise<void> {
  await readJson(await apiFetch(`/api/site/sites?website=${encodeURIComponent(id)}`, { method: "DELETE" }));
}

/** Point the editor somewhere other than the signed-in coach's own site. Studio's host page does this once, before the editor mounts. */
export function setSiteEditorTarget(target: SiteEditorTarget | null) {
  editorTarget = target || COACH_TARGET;
}

function editorCall(path: string, init?: RequestInit): Promise<Response> {
  const query = editorTarget.query ? `${path.includes("?") ? "&" : "?"}${editorTarget.query}` : "";
  return editorTarget.send(`${editorTarget.base}${path}${query}`, init);
}

export async function fetchSiteState(): Promise<SiteState> {
  return readJson(await editorCall(""));
}

/**
 * The whole draft: the settings and every page, in menu order. `updatedAt` is
 * when the site was last seen saved; the server refuses the save if it has
 * been saved since, so a stale tab never writes over newer work. `live` is
 * the editor's Save: on a site that is already public, the changes go live.
 */
export async function saveSite(settings: SiteSettings, pages: Array<SitePageMeta & { content: SitePageContent }>, updatedAt: string | null, live = false): Promise<SavedSite> {
  return readJson(await editorCall("/site", jsonInit("PUT", { settings, pages, updatedAt, live })));
}

/** Bring a Squarespace site over. The report says what was found and what could not be; the pictures are brought next, in batches. */
export async function importSite(url: string, preset: string, updatedAt: string | null): Promise<SavedSite & { pictures: string[]; report: string[] }> {
  return readJson(await editorCall("/import", jsonInit("POST", { url, preset, updatedAt })));
}

/** One batch of an imported site's pictures, into the bucket and into every page of the draft. */
export async function importPictures(urls: string[]): Promise<SavedSite & { moved: Record<string, string>; report: string[] }> {
  return readJson(await editorCall("/import/pictures", jsonInit("POST", { urls })));
}

export async function publishSite(updatedAt: string | null): Promise<SavedSite> {
  return readJson(await editorCall("/publish", jsonInit("POST", { updatedAt })));
}

export async function unpublishSite(): Promise<SavedSite> {
  return readJson(await editorCall("/unpublish", jsonInit("POST")));
}

export async function uploadSiteImage(type: string, dataBase64: string): Promise<string> {
  return (await readJson<{ url: string }>(await editorCall("/media", jsonInit("POST", { type, dataBase64 })))).url;
}

export async function addSiteDomain(hostname: string): Promise<SiteDomainView> {
  return (await readJson<{ domain: SiteDomainView }>(await editorCall("/domains", jsonInit("POST", { hostname })))).domain;
}

export async function checkSiteDomain(id: string): Promise<SiteDomainView> {
  return (await readJson<{ domain: SiteDomainView }>(await editorCall("/domains/check", jsonInit("POST", { id })))).domain;
}

/** Null when the domain's provider has no one-click setup: the coach adds the records by hand. */
export async function readSiteDomainConnect(id: string): Promise<SiteDomainConnect | null> {
  return (await readJson<{ connect: SiteDomainConnect | null }>(await editorCall("/domains/connect", jsonInit("POST", { id })))).connect;
}

export async function removeSiteDomain(id: string): Promise<void> {
  await readJson(await editorCall(`/domains?id=${encodeURIComponent(id)}`, { method: "DELETE" }));
}

/** The stranger's read. No session, cached at the CDN. */
// --- The chat assistant (Settings › Chat assistant) -----------------------------
//
// The coach's own business, always: these never go to a Studio target.

/** What the coach sees of a document: never its words. */
export type AssistantDocument = { id: string; title: string; link: string; characters: number; createdAt: string };

export async function fetchAssistant(): Promise<{ assistant: ChatAssistant; documents: AssistantDocument[] }> {
  return readJson(await apiFetch("/api/site/assistant"));
}

export async function saveAssistant(assistant: ChatAssistant): Promise<ChatAssistant> {
  return (await readJson<{ assistant: ChatAssistant }>(await apiFetch("/api/site/assistant", jsonInit("PUT", { assistant })))).assistant;
}

export async function addAssistantDocument(input: { title: string; link: string; text: string }): Promise<AssistantDocument> {
  return (await readJson<{ document: AssistantDocument }>(await apiFetch("/api/site/assistant/documents", jsonInit("POST", input)))).document;
}

export async function removeAssistantDocument(id: string): Promise<void> {
  await readJson(await apiFetch(`/api/site/assistant/documents?id=${encodeURIComponent(id)}`, { method: "DELETE" }));
}

/**
 * One message to the coach's own assistant, to try it: answered whether or
 * not the site shows the chat, and from `notes` as they are on screen.
 */
export async function sendChatPreview(input: { session: string; message: string; notes: string }): Promise<{ session: string; reply: string }> {
  return readJson(await apiFetch("/api/chat", jsonInit("POST", { ...input, preview: true })));
}

export async function fetchPublicSite(query: { host?: string; business?: string; site?: string; page: string }): Promise<PublicSite> {
  const params = new URLSearchParams();
  if (query.business) {
    params.set("business", query.business);
    // One of the business's other websites; its main one needs no name.
    if (query.site) params.set("site", query.site);
  } else if (query.host) params.set("host", query.host);
  params.set("page", query.page);
  const response = await fetch(`/api/site/public?${params.toString()}`, { credentials: "omit" });
  return readJson(response);
}

/** A message from the contact form. No session; the business is named by its slug. */
export async function sendSiteForm(input: { business: string; page: string; name: string; email: string; phone: string; message: string; website: string }): Promise<void> {
  await readJson(await fetch("/api/site/public/form", { credentials: "omit", ...jsonInit("POST", input) }));
}

/**
 * One message to the site's chat assistant, and its reply. `session` is the
 * token the last reply came with (empty for a new conversation). Same-origin
 * credentials, so a player signed in to their portal is known without a code.
 */
export async function sendChatMessage(input: { business: string; site?: string; host?: string; session: string; message: string }): Promise<{ session: string; reply: string; verified: boolean }> {
  return readJson(await fetch("/api/chat", { credentials: "same-origin", ...jsonInit("POST", input) }));
}

// --- The shop ------------------------------------------------------------------
//
// The same four calls the shop page makes (public-shop.mts), from a page of
// the site. The business is always named: the shop takes money.

export type ShopVariant = { id: string; name: string; price: number | null; description: string };

export type ShopItem = {
  id: string;
  kind: "package" | "voucher" | "product";
  name: string;
  description: string;
  price: number;
  currency: string;
  credits: number;
  includes: string[];
  /** A product's photos, in order: the first is the one on the shelf. */
  images: string[];
  /** The longer write-up on the product's own page, or "". */
  details: string;
  /** How a product reaches its buyer. "" for a package or voucher: they go by email. */
  fulfilment: "collect" | "ship" | "download" | "";
  /** What a download comes as: ["PDF", "EPUB"]. Empty on anything else. */
  formats: string[];
  variants: ShopVariant[];
  /** How many are left when the product counts stock; null when it does not. */
  stock: number | null;
  /** A voucher's gift card, to preview. Null when it has none, and on anything else. */
  giftCard: OnlineGiftCard | null;
};

export type ShopShelf = { open: boolean; items: ShopItem[]; currency: string; shipping: number };

export type ShopOrderLine = { itemId: string; variantId: string; quantity: number };

export type ShopOrder = {
  status: string;
  receiptNumber: string;
  description: string;
  amount: number;
  email: string;
  recipientName: string;
  vouchers: Array<{ code: string; value: number }>;
  downloads: Array<{ name: string; url: string }>;
  shippingAddress: string;
};

async function shopCall<T>(business: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api/public-shop${path}?business=${encodeURIComponent(business)}`, {
    credentials: "omit",
    ...(body === undefined ? {} : jsonInit("POST", body)),
  });
  return readJson(response);
}

export async function fetchShop(business: string): Promise<ShopShelf> {
  return shopCall(business, "");
}

export async function startShopCheckout(
  business: string,
  order: { lines: ShopOrderLine[]; name: string; email: string; recipientName: string; message: string; returnPath: string },
): Promise<string> {
  return (await shopCall<{ url: string }>(business, "/checkout", order)).url;
}

export async function confirmShopOrder(business: string, orderId: string): Promise<ShopOrder> {
  return shopCall(business, "/order", { orderId });
}

export async function cancelShopOrder(business: string, orderId: string): Promise<void> {
  await shopCall(business, "/cancel", { orderId });
}

// --- Hire ----------------------------------------------------------------------
//
// The hire page's own two calls (public-hire.mts), from a page of the site.

async function hireCall<T>(business: string, body?: unknown): Promise<T> {
  return readJson(await apiFetch(`/api/public-hire?business=${encodeURIComponent(business)}`, body === undefined ? undefined : jsonInit("POST", body)));
}

/** What can be hired, what it costs and the days already gone. */
export async function fetchHire(business: string): Promise<HirePublicPage> {
  return hireCall(business);
}

export type SiteHireRequest = {
  itemId: string;
  startDate: string;
  endDate: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  licenceNumber: string;
  note: string;
  extras: HireExtraChoice[];
  /** This page's path, where the hirer comes back to after paying. */
  returnPath: string;
};

/** Book it. The days are held from here on, paid for or not. */
export async function bookSiteHire(business: string, request: SiteHireRequest): Promise<HireBooked> {
  return hireCall(business, request);
}

/** Whether the shop can sell, and its shipping fee: Settings › Website edits the fee from the shop block. */
export type CoachShop = { open: boolean; blocker: string; items: ShopItem[]; shippingFee: number };

/** Told to the window when the coach changes what the shop sells, so a shop drawn in the editor reads it again. */
export const SHOP_CHANGED_EVENT = "clarity:shop-changed";

export async function fetchCoachShop(): Promise<CoachShop> {
  return readJson(await apiFetch("/api/billing/online-shop"));
}

export async function updateCoachShop(patch: { shippingFee: number }): Promise<CoachShop> {
  return readJson(await apiFetch("/api/billing/online-shop", jsonInit("PUT", patch)));
}
