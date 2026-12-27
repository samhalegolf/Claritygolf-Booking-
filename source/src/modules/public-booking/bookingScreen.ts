// Where a public booking URL points: which business, and which of its screens.
//
// Kept as a small shared public-booking concern rather than importing App.
// Legacy rows without bookingScreenIds default to main; an explicit empty list
// means the service is not shown anywhere.
//
// The URL is /<business>/<screen>. The business used to be absent: the path
// only picked a screen, and the server answered every public call with "the
// only live business". That made the original workspace's slug the one every
// tenant's embed code carried, and gave no other tenant a booking page at all.
// Bare legacy links (/, /group-lessons, /private-lessons) still mean "no
// business named", which the server resolves exactly as before.
import { MAX_SLUG_DEPTH } from "../../../netlify/functions/_shared/site/document.mts";
import { activeTerminology } from "../../lib/activeMarket";
import { isBookingEmbedMode } from "../shared/bookingHandoff";

const SCREEN_SEGMENTS = new Set<string>(["group-lessons", "private-lessons"]);

// The same two screens under addresses that do not say "lessons", for a
// business that does not give them: /<business>/group and /<business>/private.
// Only after a business's name -- a bare /group would be a business called
// "group". The screen's id, which is what is stored, stays as it was.
const NEUTRAL_SCREEN_SEGMENTS: Record<string, string> = { group: "group-lessons", private: "private-lessons" };

function pathSegments(pathname = "") {
  return pathname
    .trim()
    .toLowerCase()
    .split("/")
    .map((segment) => segment.trim())
    .filter(Boolean);
}

/** The business and screen a public booking path names. */
export function publicBookingRoute(pathname = window.location.pathname): { business: string; screenId: string } {
  const [first = "", second = ""] = pathSegments(pathname);
  if (!first) return { business: "", screenId: "main" };
  if (SCREEN_SEGMENTS.has(first)) return { business: "", screenId: first };
  return { business: first, screenId: SCREEN_SEGMENTS.has(second) ? second : NEUTRAL_SCREEN_SEGMENTS[second] ?? "main" };
}

/**
 * The business whose shop this path is, or "". The shop sits beside the
 * booking page at /<business>/shop. It needs the business named: it takes
 * money, and there is no "the only business" guess for that.
 */
export function publicShopBusiness(pathname = window.location.pathname) {
  const [first = "", second = "", third = ""] = pathSegments(pathname);
  return first && !SCREEN_SEGMENTS.has(first) && second === "shop" && !third ? first : "";
}

/** The business whose hire page this path is, or "": /<business>/hire, beside the shop. */
export function publicHireBusiness(pathname = window.location.pathname) {
  const [first = "", second = "", third = ""] = pathSegments(pathname);
  return first && !SCREEN_SEGMENTS.has(first) && second === "hire" && !third ? first : "";
}

/**
 * The business website page this path names, or null. The site sits beside
 * the booking page and the shop on Clarity's own hosts: /<business>/site is
 * its home page and /<business>/site/<page> any other page. A business's own
 * domain serves the same pages from its root (customDomainPageSlug). A page's
 * address may be nested up to three parts deep ("articles/how-to-practice").
 *
 * A business may have more websites than its main one. Each of the others
 * lives at /<business>/sites/<name>, its pages under that; `site` is that
 * name, or "" for the main website.
 */
export function publicSiteRoute(pathname = window.location.pathname): { business: string; site: string; slug: string } | null {
  const [first = "", second = "", ...after] = pathSegments(pathname);
  if (!first || SCREEN_SEGMENTS.has(first) || (second !== "site" && second !== "sites")) return null;
  const site = second === "sites" ? after[0] || "" : "";
  if (second === "sites" && !site) return null;
  const rest = second === "sites" ? after.slice(1) : after;
  if (rest.length > MAX_SLUG_DEPTH) return null;
  return { business: first, site, slug: rest.join("/") || "home" };
}

/**
 * On a business's own domain the whole host is the site: / is the home page
 * and /<page> another page. "" for a deeper path, which is no page at all.
 */
export function customDomainPageSlug(pathname = window.location.pathname): string {
  const parts = pathSegments(pathname);
  if (!parts.length) return "home";
  return parts.length <= MAX_SLUG_DEPTH ? parts.join("/") : "";
}

/** The shop's path, keeping whatever query the page was opened with (?embed=booking). */
export function publicShopHref(business: string, search = typeof window === "undefined" ? "" : window.location.search) {
  return `/${business}/shop${search}`;
}

/** The hire page's path, keeping the query the page was opened with, as the shop's does. */
export function publicHireHref(business: string, search = typeof window === "undefined" ? "" : window.location.search) {
  return `/${business}/hire${search}`;
}

/**
 * The path a business's booking screen lives at. A business that gives
 * lessons keeps the addresses it has always had; any other gets the ones
 * that do not mention them. Both answer for every business, so a link
 * already shared keeps working.
 */
export function publicBookingPath(business: string, screenId: string) {
  const base = business ? `/${business}` : "";
  if (screenId === "main") return base || "/";
  const neutral = Object.keys(NEUTRAL_SCREEN_SEGMENTS).find((segment) => NEUTRAL_SCREEN_SEGMENTS[segment] === screenId);
  const givesLessons = activeTerminology().servicePlural.toLowerCase() === "lessons";
  return `${base}/${business && neutral && !givesLessons ? neutral : screenId}`;
}

export function currentPublicBookingScreenId(pathname = window.location.pathname) {
  return publicBookingRoute(pathname).screenId;
}

export function appearsOnCurrentPublicBookingScreen(service: { bookingScreenIds?: string[] }, pathname = window.location.pathname) {
  return (service.bookingScreenIds ?? ["main"]).includes(currentPublicBookingScreenId(pathname));
}

/**
 * A public API path, carrying the business this booking page belongs to.
 *
 * Only on the booking page itself: the coach app has its own routes (/settings
 * and so on) that are not business slugs, and it resolves its account from the
 * session anyway.
 */
export function publicApi(path: string, pathname = typeof window === "undefined" ? "/" : window.location.pathname) {
  if (typeof window === "undefined" || !isBookingEmbedMode()) return path;
  const { business } = publicBookingRoute(pathname);
  return business ? withBusiness(path, business) : path;
}

/**
 * A public API path naming its business outright. The Player Portal uses this:
 * it is not on a business's booking URL, but its session already knows which
 * business the player belongs to.
 */
export function withBusiness(path: string, business: string) {
  const [base, query = ""] = path.split("?");
  const params = new URLSearchParams(query);
  params.set("business", business);
  return `${base}?${params.toString()}`;
}
