// How a page's theme becomes CSS, and where its booking links point.
//
// The stylesheet (site.css) reads --site-* custom properties and nothing
// else, so the whole look of a page is this one style object on its root.
// The same object drives the editor's preview and the public page.

import type { CSSProperties } from "react";
import { BOOKING_HOUSE_ROOT_PAGES, BOOKING_HOUSE_SITE, HOME_PAGE_SLUG, googleFontsUrl, siteFont, type SiteBlockStyle, type SiteBookingScreen, type SiteTheme } from "../../../netlify/functions/_shared/site/document.mts";
import { BOOKING_EMBED_PARAM, BOOKING_EMBED_VALUE, PUBLIC_BOOKING_HOST } from "../shared/bookingHandoff";
import { publicBookingPath } from "../public-booking/bookingScreen";

const RADIUS = { sharp: "2px", soft: "12px", round: "24px" } as const;
const WIDTH = { narrow: "860px", regular: "1120px", wide: "1360px" } as const;
const SECTION_GAP = { compact: "40px", regular: "72px", airy: "112px" } as const;

/** sRGB luminance, enough to decide whether a surface is light or dark. */
function luminance(hex: string): number {
  const value = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((offset) => parseInt(value.slice(offset, offset + 2), 16) / 255);
  const channel = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** Words that read on a given surface: the site's own text colour when it does, else near-black or white. */
function wordsOn(surface: string, text: string): { text: string; muted: string } {
  const lightSurface = luminance(surface) >= 0.4;
  const lightText = luminance(text) >= 0.5;
  if (lightSurface === !lightText) return { text, muted: lightText ? "rgba(255, 255, 255, 0.74)" : "#5c6066" };
  return lightSurface ? { text: "#171717", muted: "#5c6066" } : { text: "#ffffff", muted: "rgba(255, 255, 255, 0.74)" };
}

/** The custom properties site.css reads, as an inline style for the page root. */
export function siteThemeStyle(theme: SiteTheme): CSSProperties {
  const dark = luminance(theme.colors.background) < 0.3;
  const onSurface = wordsOn(theme.colors.surface, theme.colors.text);
  return {
    "--site-bg": theme.colors.background,
    "--site-surface": theme.colors.surface,
    "--site-text": theme.colors.text,
    "--site-muted": theme.colors.muted,
    "--site-primary": theme.colors.primary,
    "--site-on-primary": theme.colors.onPrimary,
    "--site-accent": theme.colors.accent,
    "--site-heading": theme.colors.heading,
    // Cards and panels sit on the surface colour; their words must read on it
    // even when the page's words would not (a light panel on a dark site).
    "--site-surface-text": onSurface.text,
    "--site-surface-muted": onSurface.muted,
    // What a backdrop is darkened with; a light block lightens instead.
    "--site-overlay": "#000000",
    // A hairline that reads on the page's own background, light or dark.
    "--site-line": dark ? "rgba(255, 255, 255, 0.14)" : "rgba(0, 0, 0, 0.1)",
    "--site-heading-font": siteFont(theme.headingFont).family,
    "--site-body-font": siteFont(theme.bodyFont).family,
    "--site-radius": RADIUS[theme.corners],
    "--site-max-width": WIDTH[theme.width],
    "--site-section-gap": SECTION_GAP[theme.spacing],
    colorScheme: dark ? "dark" : "light",
  } as CSSProperties;
}

/**
 * One block's own colours, over the site's. A themed block re-declares the
 * same --site-* properties on itself, so everything inside it reads them
 * without knowing. A picture or video behind the block means light text
 * over the darkening overlay unless the block asked for a light theme.
 */
export function blockStyleVars(theme: SiteTheme, style: SiteBlockStyle): CSSProperties {
  const colors = theme.colors;
  const vars: Record<string, string> = {};
  const lightOnDark = () => {
    vars["--site-text"] = "#ffffff";
    vars["--site-muted"] = "rgba(255, 255, 255, 0.74)";
    vars["--site-surface"] = "rgba(255, 255, 255, 0.1)";
    vars["--site-surface-text"] = "#ffffff";
    vars["--site-surface-muted"] = "rgba(255, 255, 255, 0.74)";
    vars["--site-line"] = "rgba(255, 255, 255, 0.2)";
    vars.colorScheme = "dark";
  };
  // A light panel on a dark site needs dark words, whatever the site's text colour.
  const darkOnLight = () => {
    if (luminance(colors.text) >= 0.5) {
      vars["--site-text"] = "#171717";
      vars["--site-muted"] = "#4a5057";
      vars["--site-line"] = "rgba(0, 0, 0, 0.1)";
      vars.colorScheme = "light";
    }
    vars["--site-overlay"] = "#ffffff";
  };
  // Cards inside a light panel: white on a dark site (the page colour would be a dark box), else the page colour.
  const cardsOnLight = () => {
    const surface = luminance(colors.background) < 0.4 ? "#ffffff" : colors.background;
    const words = wordsOn(surface, colors.text);
    vars["--site-surface"] = surface;
    vars["--site-surface-text"] = words.text;
    vars["--site-surface-muted"] = words.muted;
  };
  switch (style.theme) {
    case "light":
      vars["--site-bg"] = colors.surface;
      cardsOnLight();
      darkOnLight();
      break;
    case "white":
      vars["--site-bg"] = "#ffffff";
      if (colors.surface.toLowerCase() === "#ffffff") cardsOnLight();
      darkOnLight();
      break;
    case "dark":
      vars["--site-bg"] = luminance(colors.text) < 0.3 ? colors.text : "#161616";
      lightOnDark();
      break;
    case "accent":
      vars["--site-bg"] = colors.primary;
      vars["--site-text"] = colors.onPrimary;
      vars["--site-muted"] = `color-mix(in srgb, ${colors.onPrimary} 78%, transparent)`;
      vars["--site-surface"] = "rgba(0, 0, 0, 0.12)";
      vars["--site-surface-text"] = colors.onPrimary;
      vars["--site-surface-muted"] = `color-mix(in srgb, ${colors.onPrimary} 78%, transparent)`;
      vars["--site-line"] = `color-mix(in srgb, ${colors.onPrimary} 30%, transparent)`;
      // Buttons swap, or a filled button would vanish into the band.
      vars["--site-primary"] = colors.onPrimary;
      vars["--site-on-primary"] = colors.primary;
      break;
    default:
      break;
  }
  if ((style.background || style.video) && (style.theme === "default" || style.theme === "dark")) {
    vars["--site-bg"] = vars["--site-bg"] || "#161616";
    lightOnDark();
  }
  if (style.width !== "inherit") vars["--site-max-width"] = WIDTH[style.width];
  return vars as CSSProperties;
}

/** The classes the root wears for the theme's choices that are not plain values. */
export function siteThemeClassName(theme: SiteTheme): string {
  return `site-root site-buttons-${theme.buttons}`;
}

export { googleFontsUrl };

/**
 * The business's booking page, for every "Book" button and the booking
 * block's frame. Always the booking host: a page on the business's own domain
 * cannot serve the widget itself, and a page previewed inside the coach app
 * must not point at the coach app.
 */
export { jsonLdText, sitePageFaqSchema, sitePageMeta } from "../../../netlify/functions/_shared/site/document.mts";

export function bookingPageUrl(businessSlug: string, screen: SiteBookingScreen = "main"): string {
  const url = new URL(`https://${PUBLIC_BOOKING_HOST}${publicBookingPath(businessSlug, screen)}`);
  url.searchParams.set(BOOKING_EMBED_PARAM, BOOKING_EMBED_VALUE);
  return url.toString();
}

/** The business's shop page on Clarity's own address, for a shop block that frames it. */
export function shopPageUrl(businessSlug: string): string {
  const url = new URL(`https://${PUBLIC_BOOKING_HOST}/${businessSlug}/shop`);
  url.searchParams.set(BOOKING_EMBED_PARAM, BOOKING_EMBED_VALUE);
  return url.toString();
}

/**
 * Where a published page can be seen on Clarity's own address. `siteSlug`
 * names one of the business's other websites; "" is its main one.
 */
export function publicSitePath(businessSlug: string, pageSlug = HOME_PAGE_SLUG, siteSlug = ""): string {
  const base = siteSlug ? `/${businessSlug}/sites/${siteSlug}` : `/${businessSlug}/site`;
  return pageSlug === HOME_PAGE_SLUG ? base : `${base}/${pageSlug}`;
}

/** Where a page lives on the business's own domain: the root, or one segment. */
export function customDomainPagePath(pageSlug: string): string {
  return pageSlug === HOME_PAGE_SLUG ? "/" : `/${pageSlug}`;
}

/**
 * Where a page of Clarity Booking's own site lives on Clarity's hosts: Home,
 * Privacy, Terms and Support at the root, every other page under
 * /clarity-booking/site/ like any site's.
 */
export function bookingHousePagePath(pageSlug: string): string {
  if (pageSlug === HOME_PAGE_SLUG || BOOKING_HOUSE_ROOT_PAGES.includes(pageSlug)) return customDomainPagePath(pageSlug);
  return publicSitePath(BOOKING_HOUSE_SITE, pageSlug);
}

/** The page of Clarity Booking's own site a root path shows, or "" for a path that is not one of its root pages. */
export function bookingHouseRootSlug(pathname: string): string {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (path === "/") return HOME_PAGE_SLUG;
  const slug = path.slice(1);
  return BOOKING_HOUSE_ROOT_PAGES.includes(slug) ? slug : "";
}
