/**
 * The shape of a business's website.
 *
 * Shared by the server (which cleans every write with these functions), the
 * editor in Settings › Website (which builds pages out of these blocks) and
 * the public page (which renders them), so no end can disagree about what a
 * block is. Same bargain as _shared/review-document.mts.
 *
 * A site is its settings (theme, header, footer) and a set of pages. A page
 * is a slug, a title, whether it sits in the menu, and an ordered list of
 * blocks. Every string that reaches a stranger's browser passes through here
 * first: unknown block types are dropped, every link is http(s)/mailto/tel,
 * an anchor or another page of the site, and every list is capped. Nothing
 * here touches the network or the database.
 */

const text = (value: unknown, max = 600) => String(value ?? "").trim().slice(0, max);

export const SITE_DOCUMENT_VERSION = 1;

/**
 * The hosts Clarity itself answers on. A coach cannot claim one of these as
 * their domain, and the page entry point treats any hostname outside them as
 * a business's own domain serving its page.
 */
export const CLARITY_HOST_SUFFIXES = ["claritygolf.app", "netlify.app", "localhost"];

/** True for Clarity's own hosts, a local run, and anything that is not a domain name at all. */
export function isClarityHost(hostname: string): boolean {
  const host = String(hostname || "").trim().toLowerCase();
  if (!host || !host.includes(".")) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith("[")) return true;
  return CLARITY_HOST_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
}
/** Generous, but bounded: the page is one JSON column. */
export const MAX_SITE_BLOCKS = 40;

// --- Fonts ------------------------------------------------------------------

export type SiteFontId =
  | "system"
  | "inter"
  | "dm-sans"
  | "manrope"
  | "nunito"
  | "poppins"
  | "montserrat"
  | "space-grotesk"
  | "oswald"
  | "playfair"
  | "lora"
  | "merriweather"
  | "cormorant";

export type SiteFont = {
  id: SiteFontId;
  label: string;
  /** The CSS font-family value, fallbacks included. */
  family: string;
  /** The Google Fonts css2 `family=` fragment, or null for a system font. */
  google: string | null;
};

export const SITE_FONTS: readonly SiteFont[] = [
  { id: "system", label: "System", family: "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif", google: null },
  { id: "inter", label: "Inter", family: "'Inter', ui-sans-serif, system-ui, sans-serif", google: "Inter:wght@400;500;600;700" },
  { id: "dm-sans", label: "DM Sans", family: "'DM Sans', ui-sans-serif, system-ui, sans-serif", google: "DM+Sans:wght@400;500;600;700" },
  { id: "manrope", label: "Manrope", family: "'Manrope', ui-sans-serif, system-ui, sans-serif", google: "Manrope:wght@400;500;600;700;800" },
  { id: "nunito", label: "Nunito", family: "'Nunito', ui-sans-serif, system-ui, sans-serif", google: "Nunito:wght@400;600;700;800" },
  { id: "poppins", label: "Poppins", family: "'Poppins', ui-sans-serif, system-ui, sans-serif", google: "Poppins:wght@400;500;600;700" },
  { id: "montserrat", label: "Montserrat", family: "'Montserrat', ui-sans-serif, system-ui, sans-serif", google: "Montserrat:wght@400;500;600;700;800" },
  { id: "space-grotesk", label: "Space Grotesk", family: "'Space Grotesk', ui-sans-serif, system-ui, sans-serif", google: "Space+Grotesk:wght@400;500;600;700" },
  { id: "oswald", label: "Oswald", family: "'Oswald', ui-sans-serif, system-ui, sans-serif", google: "Oswald:wght@400;500;600;700" },
  { id: "playfair", label: "Playfair Display", family: "'Playfair Display', ui-serif, Georgia, serif", google: "Playfair+Display:wght@400;600;700;800" },
  { id: "lora", label: "Lora", family: "'Lora', ui-serif, Georgia, serif", google: "Lora:wght@400;500;600;700" },
  { id: "merriweather", label: "Merriweather", family: "'Merriweather', ui-serif, Georgia, serif", google: "Merriweather:wght@300;400;700" },
  { id: "cormorant", label: "Cormorant Garamond", family: "'Cormorant Garamond', ui-serif, Georgia, serif", google: "Cormorant+Garamond:wght@400;500;600;700" },
];

const FONT_IDS = new Set<string>(SITE_FONTS.map((font) => font.id));

export function siteFont(id: string): SiteFont {
  return SITE_FONTS.find((font) => font.id === id) || SITE_FONTS[0];
}

/** The Google Fonts stylesheet for a theme's two fonts, or "" when both are system. */
export function googleFontsUrl(theme: Pick<SiteTheme, "headingFont" | "bodyFont">): string {
  const families = [...new Set([siteFont(theme.headingFont).google, siteFont(theme.bodyFont).google].filter(Boolean))];
  if (!families.length) return "";
  return `https://fonts.googleapis.com/css2?${families.map((family) => `family=${family}`).join("&")}&display=swap`;
}

// --- Theme ------------------------------------------------------------------

export type SiteColors = {
  background: string;
  surface: string;
  text: string;
  muted: string;
  primary: string;
  onPrimary: string;
  accent: string;
  /** Large headings. Usually the text colour; a site may pick its accent. */
  heading: string;
};

export type SiteTheme = {
  /** The preset this started from. Informational: the colours are the truth. */
  preset: string;
  headingFont: SiteFontId;
  bodyFont: SiteFontId;
  colors: SiteColors;
  corners: "sharp" | "soft" | "round";
  width: "narrow" | "regular" | "wide";
  buttons: "filled" | "outline" | "pill";
  spacing: "compact" | "regular" | "airy";
};

export type SiteThemePreset = {
  id: string;
  label: string;
  theme: Omit<SiteTheme, "preset">;
};

export const SITE_THEME_PRESETS: readonly SiteThemePreset[] = [
  {
    id: "fairway",
    label: "Fairway",
    theme: {
      headingFont: "playfair",
      bodyFont: "inter",
      colors: { background: "#f6f7f2", surface: "#ffffff", text: "#14201a", muted: "#5d6b63", primary: "#1f6f43", onPrimary: "#ffffff", accent: "#c9a227", heading: "#14201a" },
      corners: "soft",
      width: "regular",
      buttons: "filled",
      spacing: "regular",
    },
  },
  {
    id: "slate",
    label: "Slate",
    theme: {
      headingFont: "manrope",
      bodyFont: "inter",
      colors: { background: "#ffffff", surface: "#f4f5f7", text: "#111827", muted: "#6b7280", primary: "#111827", onPrimary: "#ffffff", accent: "#2563eb", heading: "#111827" },
      corners: "sharp",
      width: "regular",
      buttons: "filled",
      spacing: "regular",
    },
  },
  {
    id: "sand",
    label: "Sand",
    theme: {
      headingFont: "cormorant",
      bodyFont: "nunito",
      colors: { background: "#faf6ef", surface: "#ffffff", text: "#2b2419", muted: "#7a6e5f", primary: "#b4532a", onPrimary: "#ffffff", accent: "#2d6a4f", heading: "#2b2419" },
      corners: "round",
      width: "regular",
      buttons: "pill",
      spacing: "airy",
    },
  },
  {
    id: "midnight",
    label: "Midnight",
    theme: {
      headingFont: "space-grotesk",
      bodyFont: "inter",
      colors: { background: "#0f1a14", surface: "#16241c", text: "#f3f6f1", muted: "#a8b3aa", primary: "#58c48a", onPrimary: "#0b140f", accent: "#e9c46a", heading: "#f3f6f1" },
      corners: "soft",
      width: "wide",
      buttons: "filled",
      spacing: "regular",
    },
  },
  {
    id: "ivory",
    label: "Ivory",
    theme: {
      headingFont: "playfair",
      bodyFont: "lora",
      colors: { background: "#fffdf8", surface: "#f6f1e7", text: "#1f1d1a", muted: "#6f6861", primary: "#1f1d1a", onPrimary: "#ffffff", accent: "#8c6a3f", heading: "#1f1d1a" },
      corners: "sharp",
      width: "narrow",
      buttons: "outline",
      spacing: "airy",
    },
  },
  {
    id: "ember",
    label: "Ember",
    theme: {
      headingFont: "manrope",
      bodyFont: "poppins",
      colors: { background: "#4a5057", surface: "#dfe7f7", text: "#dfe7f7", muted: "#b9c2d1", primary: "#fe914d", onPrimary: "#ffffff", accent: "#282d30", heading: "#fe914d" },
      corners: "sharp",
      width: "wide",
      buttons: "filled",
      spacing: "regular",
    },
  },
  {
    id: "coastal",
    label: "Coastal",
    theme: {
      headingFont: "montserrat",
      bodyFont: "dm-sans",
      colors: { background: "#f3f8fa", surface: "#ffffff", text: "#0f2a3a", muted: "#587283", primary: "#0f6e8c", onPrimary: "#ffffff", accent: "#f2a541", heading: "#0f2a3a" },
      corners: "round",
      width: "regular",
      buttons: "pill",
      spacing: "regular",
    },
  },
];

export function themeFromPreset(id: string): SiteTheme {
  const preset = SITE_THEME_PRESETS.find((candidate) => candidate.id === id) || SITE_THEME_PRESETS[0];
  return { preset: preset.id, ...structuredClone(preset.theme) };
}

/** A six-digit hex colour, or the fallback. The one colour format the theme speaks. */
export function cleanColor(value: unknown, fallback: string): string {
  const raw = text(value, 9).toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(raw)) return raw;
  if (/^#[0-9a-f]{3}$/.test(raw)) return `#${raw[1]}${raw[1]}${raw[2]}${raw[2]}${raw[3]}${raw[3]}`;
  return fallback;
}

function oneOf<T extends string>(value: unknown, options: readonly T[], fallback: T): T {
  return (options as readonly string[]).includes(String(value)) ? (value as T) : fallback;
}

export function cleanTheme(value: unknown): SiteTheme {
  const input = (value || {}) as Record<string, unknown>;
  const base = themeFromPreset(text(input.preset, 40));
  const colors = (input.colors || {}) as Record<string, unknown>;
  return {
    preset: base.preset,
    headingFont: FONT_IDS.has(String(input.headingFont)) ? (input.headingFont as SiteFontId) : base.headingFont,
    bodyFont: FONT_IDS.has(String(input.bodyFont)) ? (input.bodyFont as SiteFontId) : base.bodyFont,
    colors: {
      background: cleanColor(colors.background, base.colors.background),
      surface: cleanColor(colors.surface, base.colors.surface),
      text: cleanColor(colors.text, base.colors.text),
      muted: cleanColor(colors.muted, base.colors.muted),
      primary: cleanColor(colors.primary, base.colors.primary),
      onPrimary: cleanColor(colors.onPrimary, base.colors.onPrimary),
      accent: cleanColor(colors.accent, base.colors.accent),
      heading: cleanColor(colors.heading, base.colors.heading),
    },
    corners: oneOf(input.corners, ["sharp", "soft", "round"], base.corners),
    width: oneOf(input.width, ["narrow", "regular", "wide"], base.width),
    buttons: oneOf(input.buttons, ["filled", "outline", "pill"], base.buttons),
    spacing: oneOf(input.spacing, ["compact", "regular", "airy"], base.spacing),
  };
}

// --- Links, images, buttons -------------------------------------------------

/** A link to another page of the site: page:<slug>. Resolved to a path where it is drawn. */
export const PAGE_HREF_PREFIX = "page:";

export function pageHref(slug: string): string {
  return `${PAGE_HREF_PREFIX}${slug}`;
}

/** The page a page: link names, or "" for any other kind of link. */
export function pageSlugFromHref(href: string): string {
  return href.startsWith(PAGE_HREF_PREFIX) ? href.slice(PAGE_HREF_PREFIX.length) : "";
}

/**
 * A link a stranger will click. http(s), mailto: and tel: pass; a bare domain
 * is given https; an in-page anchor (#contact) and a page of the site
 * (page:about) pass as they are. Anything else -- javascript:, data:, a
 * relative path that means nothing on another domain -- is dropped.
 */
export function cleanSiteHref(input: unknown): string {
  const value = text(input, 2000);
  if (!value) return "";
  if (/^#[A-Za-z0-9_-]{1,80}$/.test(value)) return value;
  if (value.startsWith(PAGE_HREF_PREFIX)) {
    const slug = cleanPageSlug(value.slice(PAGE_HREF_PREFIX.length));
    return slug ? pageHref(slug) : "";
  }
  if (/^mailto:[^\s@]+@[^\s@]+$/i.test(value)) return value;
  if (/^tel:\+?[0-9() .-]{3,30}$/i.test(value)) return value;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(value) ? value : `https://${value}`;
  try {
    const url = new URL(withScheme);
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    if (!url.hostname.includes(".")) return "";
    return url.toString();
  } catch {
    return "";
  }
}

/**
 * An image address: https only, since the page itself is served over https
 * and a plain-http picture would be blocked as mixed content. Uploads land as
 * https URLs on the storage bucket; a coach may also paste one.
 */
export function cleanImageUrl(input: unknown): string {
  const value = text(input, 2000);
  if (!value) return "";
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.toString() : "";
  } catch {
    return "";
  }
}

export type SiteImage = { url: string; alt: string };

export function cleanImage(value: unknown): SiteImage | null {
  const input = (value || {}) as Record<string, unknown>;
  const url = cleanImageUrl(input.url);
  return url ? { url, alt: text(input.alt, 200) } : null;
}

function cleanImages(value: unknown, max: number): SiteImage[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, max).map(cleanImage).filter((image): image is SiteImage => Boolean(image));
}

export type SiteButton = { label: string; href: string; style: "primary" | "secondary" };

/**
 * A button is kept while it has a label: the coach has just added it and is
 * about to type the address. The page skips a button with no address.
 */
export function cleanButton(value: unknown): SiteButton | null {
  const input = (value || {}) as Record<string, unknown>;
  const label = text(input.label, 60);
  if (!label) return null;
  return { label, href: cleanSiteHref(input.href), style: oneOf(input.style, ["primary", "secondary"], "primary") };
}

function cleanButtons(value: unknown, max: number): SiteButton[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, max).map(cleanButton).filter((button): button is SiteButton => Boolean(button));
}

export type SiteLink = { label: string; href: string };

function cleanLinks(value: unknown, max: number): SiteLink[] {
  if (!Array.isArray(value)) return [];
  return value
    .slice(0, max)
    .map((entry) => {
      const input = (entry || {}) as Record<string, unknown>;
      return { label: text(input.label, 60), href: cleanSiteHref(input.href) };
    })
    .filter((link) => link.label);
}

function cleanList<T>(value: unknown, max: number, clean: (entry: Record<string, unknown>, index: number) => T | null): T[] {
  if (!Array.isArray(value)) return [];
  return value
    .slice(0, max)
    .map((entry, index) => clean((entry || {}) as Record<string, unknown>, index))
    .filter((entry): entry is T => entry !== null);
}

// --- Section style ----------------------------------------------------------

/**
 * How a block sits on the page: its own colour theme, a picture or a video
 * behind it with a darkening overlay, a minimum height, and a content width.
 * Every block has one; the defaults are "nothing special".
 */
export type SiteBlockStyle = {
  theme: "default" | "light" | "white" | "dark" | "accent";
  background: SiteImage | null;
  /** An https address of an mp4 or webm, played muted on a loop behind the block. */
  video: string;
  /** How much the picture or video is darkened, 0 to 90 percent. */
  overlay: number;
  height: "auto" | "small" | "medium" | "large";
  width: "inherit" | "narrow" | "regular" | "wide";
  /** A line along the block's top edge, in the button colour. */
  divider: "none" | "wave";
};

export function defaultBlockStyle(): SiteBlockStyle {
  return { theme: "default", background: null, video: "", overlay: 30, height: "auto", width: "inherit", divider: "none" };
}

function cleanVideoUrl(input: unknown): string {
  const url = cleanImageUrl(input);
  return /\.(mp4|webm|mov)(\?|$)/i.test(url) ? url : "";
}

export function cleanBlockStyle(value: unknown): SiteBlockStyle {
  const input = (value || {}) as Record<string, unknown>;
  const overlay = Number(input.overlay);
  return {
    theme: oneOf(input.theme, ["default", "light", "white", "dark", "accent"], "default"),
    background: cleanImage(input.background),
    video: cleanVideoUrl(input.video),
    overlay: Number.isFinite(overlay) ? Math.min(90, Math.max(0, Math.round(overlay))) : 30,
    height: oneOf(input.height, ["auto", "small", "medium", "large"], "auto"),
    width: oneOf(input.width, ["inherit", "narrow", "regular", "wide"], "inherit"),
    divider: oneOf(input.divider, ["none", "wave"], "none"),
  };
}

/** True when the style changes anything about how the block is drawn. */
export function blockStyleIsPlain(style: SiteBlockStyle): boolean {
  return style.theme === "default" && !style.background && !style.video && style.height === "auto" && style.width === "inherit" && style.divider === "none";
}

/** An address a page may frame: https only. Pasted iframe code gives up its src. */
export function cleanEmbedUrl(input: unknown): string {
  return cleanImageUrl(embedSource(input).url || input);
}

export const MAX_EMBED_CODE = 12_000;

/**
 * What a coach pasted into an embed field: an address, an <iframe> snippet
 * (its src and height are taken, the rest dropped), or any other HTML, kept
 * as code to draw in a sandboxed frame. A pasted <iframe> with an http src is
 * refused: the page is https and the browser would block it anyway.
 */
export function embedSource(input: unknown): { url: string; code: string; height: number } {
  const value = String(input ?? "").trim().slice(0, MAX_EMBED_CODE);
  if (!value) return { url: "", code: "", height: 0 };
  const iframe = value.match(/<iframe\b[^>]*>/i);
  if (iframe) {
    const src = iframe[0].match(/\bsrc\s*=\s*["']([^"']+)["']/i)?.[1] || "";
    const height =
      Number(iframe[0].match(/\bheight\s*=\s*["']?(\d{2,5})/i)?.[1]) ||
      Number(iframe[0].match(/min-height\s*:\s*(\d{2,5})px/i)?.[1]) ||
      Number(iframe[0].match(/height\s*:\s*(\d{2,5})px/i)?.[1]) ||
      0;
    const url = cleanImageUrl(src);
    // One iframe is an address; more than one, or a script beside it, is code.
    if (url && !/<script\b/i.test(value) && (value.match(/<iframe\b/gi) || []).length === 1) return { url, code: "", height };
  }
  if (/^https?:\/\//i.test(value) && !/\s|</.test(value)) return { url: cleanImageUrl(value), code: "", height: 0 };
  if (/<[a-z][\s\S]*>/i.test(value)) return { url: "", code: value, height: 0 };
  return { url: cleanImageUrl(value), code: "", height: 0 };
}

/** An Instagram username, with or without its @ or address: letters, digits, dots and underscores. */
export function cleanInstagramHandle(input: unknown): string {
  const value = text(input, 120).replace(/^https?:\/\/(www\.)?instagram\.com\//i, "").replace(/^@/, "").replace(/[/?#].*$/, "");
  return /^[A-Za-z0-9._]{1,30}$/.test(value) ? value : "";
}

export function instagramUrl(handle: string): string {
  return handle ? `https://www.instagram.com/${handle}/` : "";
}

// --- Blocks -----------------------------------------------------------------

/** The icons a feature may wear. Rendered by name from the lucide set. */
export const SITE_FEATURE_ICONS = [
  "flag",
  "target",
  "trophy",
  "users",
  "video",
  "calendar",
  "map-pin",
  "star",
  "clock",
  "heart",
  "zap",
  "award",
  "graduation-cap",
  "line-chart",
  "shield",
  "sun",
] as const;
export type SiteFeatureIcon = (typeof SITE_FEATURE_ICONS)[number];

/** The booking screens a booking block can point at. Mirrors BOOKING_SCREENS. */
export const SITE_BOOKING_SCREENS = ["main", "group-lessons", "private-lessons"] as const;
export type SiteBookingScreen = (typeof SITE_BOOKING_SCREENS)[number];

export const SITE_SOCIAL_KINDS = ["instagram", "facebook", "youtube", "tiktok", "x", "linkedin"] as const;
export type SiteSocialKind = (typeof SITE_SOCIAL_KINDS)[number];

/** What every block carries besides its own fields. */
type BlockBase = { id: string; style: SiteBlockStyle };

/** Omit that keeps a union a union: Omit<A | B, K> would collapse it to their common keys. */
export type DistributiveOmit<T, K extends keyof never> = T extends unknown ? Omit<T, K> : never;

/** A block as a template or preset writes it: everything but its style, which cleaning adds. */
export type SiteBlockInput = DistributiveOmit<SiteBlock, "style">;

/** How a picture is cut: as it is, with deep rounded corners, or as a circle. */
export type SitePictureShape = "square" | "rounded" | "circle";
export const SITE_PICTURE_SHAPES: SitePictureShape[] = ["square", "rounded", "circle"];

export type SiteHeroBlock = BlockBase & {
  type: "hero";
  eyebrow: string;
  heading: string;
  text: string;
  image: SiteImage | null;
  shape: SitePictureShape;
  layout: "centre" | "left" | "split" | "split-left" | "cover";
  height: "regular" | "tall";
  buttons: SiteButton[];
};
export type SiteTextBlock = BlockBase & { type: "text"; heading: string; body: string; align: "left" | "centre"; columns: 1 | 2 };
export type SiteImageBlock = BlockBase & { type: "image"; image: SiteImage | null; shape: SitePictureShape; caption: string; size: "inset" | "wide" | "full" };
export type SiteGalleryBlock = BlockBase & { type: "gallery"; heading: string; images: SiteImage[]; columns: 2 | 3 | 4; button: SiteButton | null };
export type SiteFeatureItem = { id: string; icon: SiteFeatureIcon; title: string; text: string };
export type SiteFeaturesBlock = BlockBase & { type: "features"; heading: string; intro: string; items: SiteFeatureItem[]; columns: 2 | 3 };
/** A card: a picture, a heading, a line and a button. The home page's "what we offer" tiles. */
export type SiteCardItem = { id: string; image: SiteImage | null; title: string; text: string; button: SiteButton | null };
export type SiteCardsBlock = BlockBase & { type: "cards"; heading: string; intro: string; items: SiteCardItem[]; columns: 2 | 3 | 4 };
/** Small pictures in a row with a caption each: certifications, partners, press. */
export type SiteLogoItem = { id: string; image: SiteImage | null; caption: string; href: string };
export type SiteLogosBlock = BlockBase & { type: "logos"; heading: string; intro: string; items: SiteLogoItem[]; size: "small" | "regular" };
export type SitePriceItem = { id: string; name: string; price: string; detail: string; features: string; button: SiteButton | null; highlighted: boolean };
export type SitePricingBlock = BlockBase & { type: "pricing"; heading: string; intro: string; items: SitePriceItem[] };
export type SiteTestimonial = { id: string; quote: string; name: string; role: string; image: SiteImage | null };
export type SiteTestimonialsBlock = BlockBase & { type: "testimonials"; heading: string; intro: string; items: SiteTestimonial[]; button: SiteButton | null };
export type SiteFaqItem = { id: string; question: string; answer: string };
export type SiteFaqBlock = BlockBase & { type: "faq"; heading: string; intro: string; items: SiteFaqItem[] };
export type SiteCtaBlock = BlockBase & { type: "cta"; heading: string; text: string; button: SiteButton | null; tone: "primary" | "surface" };
export type SiteVideoBlock = BlockBase & { type: "video"; heading: string; youtubeId: string; caption: string };
/** Anything else that lives in a frame: another booking system, a form, a map, a player. */
/** Another site's thing, framed: by address, or as pasted embed code drawn in a sandboxed frame of its own. */
export type SiteEmbedBlock = BlockBase & { type: "embed"; heading: string; text: string; url: string; code: string; height: number };
/** One place lessons happen: where it is, when, and how to book there. */
export type SiteVenue = {
  id: string;
  name: string;
  address: string;
  hours: string;
  text: string;
  showMap: boolean;
  booking: "none" | SiteBookingScreen;
  /** Another system's booking form for this venue, framed. Ignored when booking is set. */
  embedUrl: string;
  height: number;
};
export type SiteVenuesBlock = BlockBase & { type: "venues"; heading: string; intro: string; items: SiteVenue[]; columns: 1 | 2 };
/** A message to the business: name, email, optional phone, and the message. Emailed to the business and kept. */
export type SiteFormBlock = BlockBase & { type: "form"; heading: string; text: string; askPhone: boolean; buttonLabel: string; thanks: string };
export type SiteBookingBlock = BlockBase & {
  type: "booking";
  heading: string;
  text: string;
  screen: SiteBookingScreen;
  mode: "embed" | "button";
  buttonLabel: string;
  height: number;
};
export type SiteContactBlock = BlockBase & {
  type: "contact";
  heading: string;
  text: string;
  email: string;
  phone: string;
  address: string;
  hours: string;
  showMap: boolean;
};
export type SiteDividerBlock = BlockBase & { type: "divider"; line: "line" | "space"; size: "small" | "regular" | "large" };
/** The site's article pages, newest first, as cards. */
export type SiteArticlesBlock = BlockBase & { type: "articles"; heading: string; intro: string; limit: number };
/** The site's video pages, newest first: a cover or the video's own thumbnail, title and summary each. */
export type SiteVideosBlock = BlockBase & { type: "videos"; heading: string; intro: string; limit: number; layout: "grid" | "list" };
export type SiteInstagramItem = { id: string; image: SiteImage | null; href: string };
/** A hand-picked grid of posts and a Follow button. Instagram's own feed needs an app review, so the pictures are the coach's. */
export type SiteInstagramBlock = BlockBase & { type: "instagram"; heading: string; handle: string; items: SiteInstagramItem[]; columns: 3 | 4 | 6 };
/**
 * The business's online shop (packages and gift vouchers), on the page.
 * "cards" draws what is for sale in the site's own look and takes the order
 * here; "embed" frames Clarity's shop page instead.
 */
export type SiteShopBlock = BlockBase & { type: "shop"; heading: string; intro: string; mode: "cards" | "embed"; height: number };
/**
 * What the business hires out by the day, on the page: the things as cards,
 * then the days, the hirer's details and the payment, all without leaving it.
 */
export type SiteHireBlock = BlockBase & { type: "hire"; heading: string; intro: string };

// --- Free layout ---------------------------------------------------------------

/**
 * A section where things sit where the coach puts them: text, pictures,
 * buttons and shapes on a grid, dragged into place and stretched to size in
 * the editor, the way Squarespace's Fluid Engine works. The grid is
 * CANVAS_COLUMNS columns across the content width and `rows` rows of
 * CANVAS_ROW_PX each; an item covers the cells from (x, y), w across and h
 * down. Later items are drawn over earlier ones. On a phone the items stack
 * in reading order (top to bottom, then left to right).
 */
export const CANVAS_COLUMNS = 24;
export const CANVAS_ROW_PX = 16;
export const CANVAS_MIN_ROWS = 4;
export const CANVAS_MAX_ROWS = 160;
export const MAX_CANVAS_ITEMS = 40;

export const SITE_CANVAS_ITEM_KINDS = ["text", "image", "button", "shape"] as const;
export type SiteCanvasItemKind = (typeof SITE_CANVAS_ITEM_KINDS)[number];
/** How big the words are: three heading sizes and three text sizes. */
export const SITE_CANVAS_TEXT_SIZES = ["h1", "h2", "h3", "lead", "body", "small"] as const;
export type SiteCanvasTextSize = (typeof SITE_CANVAS_TEXT_SIZES)[number];
/** What fills an item's box, from the site's own colours. */
export const SITE_CANVAS_FILLS = ["none", "surface", "primary", "accent", "text", "background"] as const;
export type SiteCanvasFill = (typeof SITE_CANVAS_FILLS)[number];
/** The box's corners: square, rounded, an ellipse filling the box, or a pill. */
export const SITE_CANVAS_CORNERS = ["square", "rounded", "circle", "pill"] as const;
export type SiteCanvasCorners = (typeof SITE_CANVAS_CORNERS)[number];

export type SiteCanvasItem = {
  id: string;
  kind: SiteCanvasItemKind;
  x: number;
  y: number;
  w: number;
  h: number;
  /** The words of a text item, or a button's label. */
  text: string;
  size: SiteCanvasTextSize;
  align: "left" | "centre" | "right";
  image: SiteImage | null;
  /** Where a button, or a picture, goes when pressed. */
  href: string;
  buttonStyle: "primary" | "secondary";
  fill: SiteCanvasFill;
  corners: SiteCanvasCorners;
};

export type SiteCanvasBlock = BlockBase & { type: "canvas"; rows: number; items: SiteCanvasItem[] };

const whole = (value: unknown, min: number, max: number, fallback: number) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, Math.round(number))) : fallback;
};

/** One item, cleaned and kept inside the grid. */
export function cleanCanvasItem(input: Record<string, unknown>, index: number): SiteCanvasItem | null {
  const kind = SITE_CANVAS_ITEM_KINDS.find((known) => known === input.kind);
  if (!kind) return null;
  const w = whole(input.w, 1, CANVAS_COLUMNS, 8);
  const h = whole(input.h, 1, CANVAS_MAX_ROWS, 4);
  return {
    id: blockId(input.id, index, "item"),
    kind,
    x: whole(input.x, 0, CANVAS_COLUMNS - w, 0),
    y: whole(input.y, 0, CANVAS_MAX_ROWS - h, 0),
    w,
    h,
    text: text(input.text, kind === "button" ? 60 : 4000),
    size: oneOf(input.size, SITE_CANVAS_TEXT_SIZES, "body"),
    align: oneOf(input.align, ["left", "centre", "right"], "left"),
    image: cleanImage(input.image),
    href: cleanSiteHref(input.href),
    buttonStyle: oneOf(input.buttonStyle, ["primary", "secondary"], "primary"),
    fill: oneOf(input.fill, SITE_CANVAS_FILLS, kind === "shape" ? "primary" : "none"),
    corners: oneOf(input.corners, SITE_CANVAS_CORNERS, "square"),
  };
}

/** The rows a free layout needs: its own height, and never less than reaches its lowest item. */
export function canvasRowsNeeded(items: readonly Pick<SiteCanvasItem, "y" | "h">[], rows = CANVAS_MIN_ROWS): number {
  const lowest = items.reduce((bottom, item) => Math.max(bottom, item.y + item.h), 0);
  return Math.min(CANVAS_MAX_ROWS, Math.max(CANVAS_MIN_ROWS, rows, lowest));
}

/** A fresh item of a kind, starting at row `y`. */
export function newCanvasItem(kind: SiteCanvasItemKind, y = 0, words: { text?: string; button?: string } = {}): SiteCanvasItem {
  const base = { id: siteId("item"), kind, x: 0, y, text: "", size: "body" as const, align: "left" as const, image: null, href: "", buttonStyle: "primary" as const, fill: "none" as const, corners: "square" as const };
  switch (kind) {
    case "text":
      return { ...base, w: 12, h: 4, text: words.text ?? "Write something here." };
    case "image":
      return { ...base, w: 8, h: 14 };
    case "button":
      return { ...base, w: 5, h: 3, text: words.button ?? "Find out more" };
    case "shape":
      return { ...base, w: 6, h: 8, fill: "primary", corners: "rounded" };
  }
}

export type SiteBlock =
  | SiteHeroBlock
  | SiteTextBlock
  | SiteImageBlock
  | SiteGalleryBlock
  | SiteFeaturesBlock
  | SiteCardsBlock
  | SiteLogosBlock
  | SitePricingBlock
  | SiteTestimonialsBlock
  | SiteFaqBlock
  | SiteCtaBlock
  | SiteVideoBlock
  | SiteEmbedBlock
  | SiteVenuesBlock
  | SiteFormBlock
  | SiteBookingBlock
  | SiteContactBlock
  | SiteDividerBlock
  | SiteArticlesBlock
  | SiteShopBlock
  | SiteHireBlock
  | SiteVideosBlock
  | SiteInstagramBlock
  | SiteCanvasBlock;
export type SiteBlockType = SiteBlock["type"];

export const SITE_BLOCK_TYPES: readonly SiteBlockType[] = [
  "hero",
  "text",
  "image",
  "gallery",
  "features",
  "cards",
  "logos",
  "pricing",
  "testimonials",
  "faq",
  "cta",
  "video",
  "embed",
  "booking",
  "venues",
  "contact",
  "form",
  "divider",
  "articles",
  "videos",
  "instagram",
  "shop",
  "hire",
  "canvas",
];

export type SiteSocialLink = { kind: SiteSocialKind; url: string };

export type SiteHeader = {
  showLogo: boolean;
  /** A logo of this website's own. Empty means the business's logo, which it follows. */
  logo: string;
  /** The words beside the logo: a new site starts with its own name here. Empty means none, unless there is no logo to stand alone. */
  name: string;
  links: SiteLink[];
  button: SiteButton | null;
  sticky: boolean;
  /** Icons beside the button. */
  social: SiteSocialLink[];
  /** Drawn over the first block rather than above it, with no background of its own. */
  transparent: boolean;
  /** A strip above the header. Empty means none. */
  announcement: string;
  announcementHref: string;
  /** The page a bag icon opens, with how many things are in the visitor's cart. Empty means no icon. */
  shopPage: string;
};

export type SiteFooter = {
  text: string;
  links: SiteLink[];
  social: SiteSocialLink[];
  showCredit: boolean;
};

/** The parts of a site every page shares. */
export type SiteSettings = {
  version: number;
  theme: SiteTheme;
  header: SiteHeader;
  footer: SiteFooter;
};

/**
 * What only a business's site can carry: blocks and page presets that draw
 * its booking page, its shop or what it hires out. One of Clarity's own sites
 * (a house site) has none of them, so its editor does not offer them.
 */
export const BUSINESS_ONLY_BLOCKS: readonly string[] = ["booking", "venues", "shop", "hire"];
export const BUSINESS_ONLY_PRESETS: readonly string[] = ["venues", "lessons", "book", "shop", "hire"];

/**
 * Clarity Booking's own site (a house site, see site/house.mts). Its Home,
 * Privacy, Terms and Support pages answer at the root of Clarity's own hosts
 * (claritygolf.app/, /privacy, /terms, /support); its other pages live at
 * /clarity-booking/site/<page> like any site's.
 */
export const BOOKING_HOUSE_SITE = "clarity-booking";
export const BOOKING_HOUSE_ROOT_PAGES: readonly string[] = ["privacy", "terms", "support"];

/** The root page. Cannot be renamed or removed: it is what the domain lands on. */
export const HOME_PAGE_SLUG = "home";

/**
 * Slugs a page may not take: paths Clarity's own hosts and the functions
 * answer at, and the booking screens, so a page can never shadow them.
 *
 * privacy, terms and support are not here. On Clarity's own hosts a site's
 * pages live under /<business>/site/, where they shadow nothing, and on a
 * business's own domain the site answers every path. A site needs those
 * three pages more than most (Clarity's own sites are made of little else).
 */
export const RESERVED_PAGE_SLUGS = [
  "api",
  "assets",
  "site",
  "shop",
  "admin",
  "login",
  "terminal",
  "pos-paid",
  "pos-cancelled",
  "group-lessons",
  "private-lessons",
];

/** How deep a page's address may go: "articles/how-to-practice" is two parts, "videos/v/flow" three. */
export const MAX_SLUG_DEPTH = 3;

function cleanSlugPart(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

/**
 * A page's address: lower-case letters, digits and hyphens, in up to three
 * parts separated by slashes ("articles/how-to-practice"), so a site moved
 * from elsewhere keeps the addresses search engines and old links know. The
 * first part is never one of Clarity's own paths.
 */
export function cleanPageSlug(value: unknown, fallback = ""): string {
  const parts = String(value ?? "")
    .trim()
    .split("/")
    .map(cleanSlugPart)
    .filter(Boolean)
    .slice(0, MAX_SLUG_DEPTH);
  const slug = parts.join("/").slice(0, 120);
  if (!slug || RESERVED_PAGE_SLUGS.includes(parts[0])) return fallback;
  return slug;
}

/** `wanted`, or wanted-2, wanted-3 … until it is not among `taken`. A nested address counts up its last part. */
export function uniquePageSlug(wanted: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  const base = cleanPageSlug(wanted, "page");
  if (!used.has(base)) return base;
  const parts = base.split("/");
  const last = parts.pop() || "page";
  const prefix = parts.length ? `${parts.join("/")}/` : "";
  for (let n = 2; n < 1000; n += 1) {
    const candidate = `${prefix}${last.slice(0, 56)}-${n}`;
    if (!used.has(candidate)) return candidate;
  }
  return `${prefix}${last.slice(0, 48)}-${Date.now().toString(36)}`;
}

export type SitePageKind = "page" | "article" | "video";
export const SITE_PAGE_KINDS: readonly SitePageKind[] = ["page", "article", "video"];

/** What the menu and the page list know about a page, without its blocks. */
export type SitePageMeta = {
  id: string;
  slug: string;
  title: string;
  kind: SitePageKind;
  /** Shown in the header menu. A page left out is still reachable by its address. */
  inNav: boolean;
  sortOrder: number;
};

/** A page's own content. Summary, cover and date are what an article shows on an index. */
export type SitePageContent = {
  version: number;
  /** The meta description search engines quote. */
  description: string;
  /** The browser tab and search result title. Empty: the page's name and the business's. */
  seoTitle: string;
  /** The picture shown when the page is shared (og:image). Empty: the cover, or the business's logo. */
  socialImage: SiteImage | null;
  summary: string;
  cover: SiteImage | null;
  /** YYYY-MM-DD, or "". */
  date: string;
  /** A video page's YouTube id, played above its blocks and listed by a Videos block. */
  video: string;
  blocks: SiteBlock[];
};

export type SitePage = SitePageMeta & { content: SitePageContent };

/** What an article index needs of each page: its meta plus the fields the card shows. */
export type SitePageCard = SitePageMeta & Pick<SitePageContent, "summary" | "cover" | "date" | "video">;

/** What an index shows of a page: its meta and the fields a card draws. */
export function sitePageCard<T extends SitePageMeta & { content: SitePageContent }>({ content, ...meta }: T): SitePageCard {
  return { ...meta, summary: content.summary, cover: content.cover, date: content.date, video: content.video };
}

/** What the page tree needs of a page: its address and kind, and its blocks when it has them. */
export type SiteTreePage = Pick<SitePageMeta, "slug" | "kind"> & { content?: { blocks: ReadonlyArray<{ type: string }> } };

/**
 * The page a page sits inside: the nearest page up its address, so
 * "articles/tips" sits in "articles" and "videos/v/flow" in "videos". An
 * article or video with no page up its address sits in the page that lists
 * it (the one with the Articles or Videos block). Null for a page at the top.
 */
export function sitePageParent<T extends SiteTreePage>(page: T, pages: readonly T[]): T | null {
  const parts = page.slug.split("/");
  for (let depth = parts.length - 1; depth > 0; depth--) {
    const slug = parts.slice(0, depth).join("/");
    const parent = pages.find((candidate) => candidate.slug === slug);
    if (parent) return parent;
  }
  const lists = page.kind === "article" ? "articles" : page.kind === "video" ? "videos" : "";
  if (!lists) return null;
  return pages.find((candidate) => candidate.kind === "page" && candidate.content?.blocks.some((block) => block.type === lists)) || null;
}

/** The pages at the top, each with every page inside it (however deep), all in the order given. */
export function sitePageTree<T extends SiteTreePage>(pages: readonly T[]): Array<{ page: T; inside: T[] }> {
  const topOf = (page: T): T => {
    let top = page;
    for (let parent = sitePageParent(top, pages); parent; parent = sitePageParent(top, pages)) top = parent;
    return top;
  };
  const groups = new Map<T, T[]>();
  for (const page of pages) {
    const top = topOf(page);
    const inside = groups.get(top) || [];
    if (top !== page) inside.push(page);
    groups.set(top, inside);
  }
  return pages.filter((page) => topOf(page) === page).map((page) => ({ page, inside: groups.get(page) || [] }));
}

/**
 * What a page says about itself to search engines and link previews: its
 * title, description and picture, with the fallbacks every page gets. The
 * public page sets these in the browser and the edge function writes them
 * into the HTML it serves, from this one place.
 */
export function sitePageMeta(site: {
  page: Pick<SitePageMeta, "slug" | "title"> & { content: Pick<SitePageContent, "seoTitle" | "description" | "summary" | "socialImage" | "cover" | "video"> };
  business: { name: string; logo?: string };
}): { title: string; description: string; image: string } {
  const { page, business } = site;
  const own = page.content.seoTitle;
  const title = own
    ? own.toLowerCase().includes(business.name.toLowerCase()) ? own : `${own} · ${business.name}`
    : page.slug === HOME_PAGE_SLUG ? business.name : `${page.title || page.slug} · ${business.name}`;
  const description = page.content.description || page.content.summary;
  const logo = business.logo && /^https?:/.test(business.logo) ? business.logo : "";
  const image = page.content.socialImage?.url || page.content.cover?.url || youtubeThumbnail(page.content.video) || logo;
  return { title: title.slice(0, 200), description: description.slice(0, 500), image };
}

/**
 * A page's questions and answers in the form search engines and AI tools read
 * (schema.org FAQPage), built from its FAQ blocks. Null for a page with none.
 * Like sitePageMeta, the public page sets it in the browser and the edge
 * function writes it into the HTML it serves.
 */
export function sitePageFaqSchema(page: { content: { blocks: ReadonlyArray<SiteBlock> } }): Record<string, unknown> | null {
  const questions = page.content.blocks
    .flatMap((block) => (block.type === "faq" ? block.items : []))
    .filter((item) => item.question.trim() && item.answer.trim())
    .map((item) => ({
      "@type": "Question",
      name: item.question.trim(),
      acceptedAnswer: { "@type": "Answer", text: item.answer.trim() },
    }));
  return questions.length ? { "@context": "https://schema.org", "@type": "FAQPage", mainEntity: questions } : null;
}

/** JSON for a <script type="application/ld+json">: no "<", so nothing in it can close the tag. */
export function jsonLdText(schema: Record<string, unknown>): string {
  return JSON.stringify(schema).replace(/</g, "\\u003c");
}

/** The picture YouTube keeps for a video, for a card with no cover of its own. */
export function youtubeThumbnail(videoId: string): string {
  return videoId ? `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/hqdefault.jpg` : "";
}

const blockId = (value: unknown, index: number, prefix = "block") =>
  text(value, 80).replace(/[^A-Za-z0-9_-]/g, "") || `${prefix}-${index}`;

/**
 * The 11-character YouTube id out of anything a coach is likely to paste: a
 * watch URL, a youtu.be link, a Shorts or embed link, or the bare id.
 */
export function siteYoutubeId(input: unknown): string {
  const value = text(input, 400);
  if (!value) return "";
  if (/^[A-Za-z0-9_-]{11}$/.test(value)) return value;
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
  } catch {
    return "";
  }
  const host = url.hostname.replace(/^www\.|^m\.|^music\./, "").toLowerCase();
  let candidate = "";
  if (host === "youtu.be") {
    candidate = url.pathname.split("/")[1] || "";
  } else if (host === "youtube.com" || host === "youtube-nocookie.com") {
    const [first, second] = url.pathname.split("/").filter(Boolean);
    if (first === "watch") candidate = url.searchParams.get("v") || "";
    else if (first === "shorts" || first === "embed" || first === "live" || first === "v") candidate = second || "";
  }
  return /^[A-Za-z0-9_-]{11}$/.test(candidate) ? candidate : "";
}

const MIN_BOOKING_HEIGHT = 480;
const MAX_BOOKING_HEIGHT = 1600;

/**
 * One block, cleaned, or null when it is not a block this page knows.
 * Unknown types are dropped rather than passed through: whatever is stored
 * here is rendered on a page strangers open.
 */
export function cleanSiteBlock(value: unknown, index = 0): SiteBlock | null {
  const input = (value || {}) as Record<string, unknown>;
  const fields = cleanBlockFields(input, blockId(input.id, index));
  return fields ? { ...fields, style: cleanBlockStyle(input.style) } : null;
}

function cleanSocial(value: unknown): SiteSocialLink[] {
  return cleanList(value, 6, (entry) => {
    const url = cleanSiteHref(entry.url);
    const kind = SITE_SOCIAL_KINDS.find((known) => known === entry.kind);
    return kind && url && /^https?:/.test(url) ? { kind, url } : null;
  });
}

function cleanBlockFields(input: Record<string, unknown>, id: string): SiteBlockInput | null {
  switch (input.type) {
    case "hero":
      return {
        id,
        type: "hero",
        eyebrow: text(input.eyebrow, 80),
        heading: text(input.heading, 160),
        text: text(input.text, 1000),
        image: cleanImage(input.image),
        shape: oneOf(input.shape, SITE_PICTURE_SHAPES, "square"),
        layout: oneOf(input.layout, ["centre", "left", "split", "split-left", "cover"], "centre"),
        height: oneOf(input.height, ["regular", "tall"], "regular"),
        buttons: cleanButtons(input.buttons, 2),
      };
    case "text":
      return {
        id,
        type: "text",
        heading: text(input.heading, 160),
        body: text(input.body, 8000),
        align: oneOf(input.align, ["left", "centre"], "left"),
        columns: Number(input.columns) === 2 ? 2 : 1,
      };
    case "image":
      return {
        id,
        type: "image",
        image: cleanImage(input.image),
        shape: oneOf(input.shape, SITE_PICTURE_SHAPES, "square"),
        caption: text(input.caption, 300),
        size: oneOf(input.size, ["inset", "wide", "full"], "wide"),
      };
    case "gallery":
      return {
        id,
        type: "gallery",
        heading: text(input.heading, 160),
        images: cleanImages(input.images, 24),
        columns: ([2, 3, 4] as const).find((count) => count === Number(input.columns)) ?? 3,
        button: cleanButton(input.button),
      };
    case "cards":
      return {
        id,
        type: "cards",
        heading: text(input.heading, 160),
        intro: text(input.intro, 600),
        columns: ([2, 3, 4] as const).find((count) => count === Number(input.columns)) ?? 4,
        items: cleanList(input.items, 8, (item, itemIndex) => ({
          id: blockId(item.id, itemIndex, "item"),
          image: cleanImage(item.image),
          title: text(item.title, 80),
          text: text(item.text, 400),
          button: cleanButton(item.button),
        })),
      };
    case "logos":
      return {
        id,
        type: "logos",
        heading: text(input.heading, 160),
        intro: text(input.intro, 600),
        size: oneOf(input.size, ["small", "regular"], "regular"),
        items: cleanList(input.items, 8, (item, itemIndex) => ({
          id: blockId(item.id, itemIndex, "item"),
          image: cleanImage(item.image),
          caption: text(item.caption, 80),
          href: cleanSiteHref(item.href),
        })),
      };
    case "features":
      return {
        id,
        type: "features",
        heading: text(input.heading, 160),
        intro: text(input.intro, 600),
        items: cleanList(input.items, 9, (item, itemIndex) => ({
          id: blockId(item.id, itemIndex, "item"),
          icon: oneOf(item.icon, SITE_FEATURE_ICONS, "flag"),
          title: text(item.title, 80),
          text: text(item.text, 400),
        })),
        columns: Number(input.columns) === 2 ? 2 : 3,
      };
    case "pricing":
      return {
        id,
        type: "pricing",
        heading: text(input.heading, 160),
        intro: text(input.intro, 600),
        items: cleanList(input.items, 6, (item, itemIndex) => ({
          id: blockId(item.id, itemIndex, "item"),
          name: text(item.name, 80),
          price: text(item.price, 40),
          detail: text(item.detail, 120),
          features: text(item.features, 800),
          button: cleanButton(item.button),
          highlighted: item.highlighted === true,
        })),
      };
    case "testimonials":
      return {
        id,
        type: "testimonials",
        heading: text(input.heading, 160),
        intro: text(input.intro, 600),
        items: cleanList(input.items, 12, (item, itemIndex) => ({
          id: blockId(item.id, itemIndex, "item"),
          quote: text(item.quote, 600),
          name: text(item.name, 80),
          role: text(item.role, 80),
          image: cleanImage(item.image),
        })),
        button: cleanButton(input.button),
      };
    case "faq":
      return {
        id,
        type: "faq",
        heading: text(input.heading, 160),
        intro: text(input.intro, 600),
        items: cleanList(input.items, 20, (item, itemIndex) => ({
          id: blockId(item.id, itemIndex, "item"),
          question: text(item.question, 200),
          answer: text(item.answer, 1500),
        })),
      };
    case "cta":
      return {
        id,
        type: "cta",
        heading: text(input.heading, 160),
        text: text(input.text, 600),
        button: cleanButton(input.button),
        tone: oneOf(input.tone, ["primary", "surface"], "primary"),
      };
    case "video":
      return {
        id,
        type: "video",
        heading: text(input.heading, 160),
        youtubeId: siteYoutubeId(input.youtubeId ?? input.youtubeUrl),
        caption: text(input.caption, 300),
      };
    case "embed": {
      // A url and code are both read through embedSource, so pasting iframe
      // code into either field lands the same way.
      const source = embedSource(input.url);
      const code = source.url ? "" : embedSource(input.code).code || source.code;
      const height = Number(input.height) || source.height;
      return {
        id,
        type: "embed",
        heading: text(input.heading, 160),
        text: text(input.text, 600),
        url: source.url,
        code: String(code || "").slice(0, MAX_EMBED_CODE),
        height: Number.isFinite(height) && height > 0 ? Math.min(MAX_BOOKING_HEIGHT, Math.max(200, Math.round(height))) : 600,
      };
    }
    case "venues":
      return {
        id,
        type: "venues",
        heading: text(input.heading, 160),
        intro: text(input.intro, 600),
        columns: Number(input.columns) === 1 ? 1 : 2,
        items: cleanList(input.items, 6, (item, itemIndex) => {
          const height = Number(item.height);
          return {
            id: blockId(item.id, itemIndex, "item"),
            name: text(item.name, 120),
            address: text(item.address, 300),
            hours: text(item.hours, 600),
            text: text(item.text, 600),
            showMap: item.showMap !== false,
            booking: oneOf(item.booking, ["none", ...SITE_BOOKING_SCREENS], "none"),
            embedUrl: cleanEmbedUrl(item.embedUrl),
            height: Number.isFinite(height) ? Math.min(MAX_BOOKING_HEIGHT, Math.max(MIN_BOOKING_HEIGHT, Math.round(height))) : 760,
          };
        }),
      };
    case "form":
      return {
        id,
        type: "form",
        heading: text(input.heading, 160),
        text: text(input.text, 600),
        askPhone: input.askPhone !== false,
        buttonLabel: text(input.buttonLabel, 60),
        thanks: text(input.thanks, 300),
      };
    case "booking": {
      const height = Number(input.height);
      return {
        id,
        type: "booking",
        heading: text(input.heading, 160),
        text: text(input.text, 600),
        screen: oneOf(input.screen, SITE_BOOKING_SCREENS, "main"),
        mode: oneOf(input.mode, ["embed", "button"], "embed"),
        buttonLabel: text(input.buttonLabel, 60),
        height: Number.isFinite(height) ? Math.min(MAX_BOOKING_HEIGHT, Math.max(MIN_BOOKING_HEIGHT, Math.round(height))) : 760,
      };
    }
    case "contact":
      return {
        id,
        type: "contact",
        heading: text(input.heading, 160),
        text: text(input.text, 600),
        email: text(input.email, 180),
        phone: text(input.phone, 40),
        address: text(input.address, 300),
        hours: text(input.hours, 600),
        showMap: input.showMap === true,
      };
    case "divider":
      return {
        id,
        type: "divider",
        line: oneOf(input.line ?? input.style, ["line", "space"], "line"),
        size: oneOf(input.size, ["small", "regular", "large"], "regular"),
      };
    case "articles": {
      const limit = Number(input.limit);
      return {
        id,
        type: "articles",
        heading: text(input.heading, 160),
        intro: text(input.intro, 600),
        limit: Number.isFinite(limit) ? Math.min(24, Math.max(1, Math.round(limit))) : 6,
      };
    }
    case "videos": {
      const limit = Number(input.limit);
      return {
        id,
        type: "videos",
        heading: text(input.heading, 160),
        intro: text(input.intro, 600),
        limit: Number.isFinite(limit) ? Math.min(24, Math.max(1, Math.round(limit))) : 6,
        layout: oneOf(input.layout, ["grid", "list"], "grid"),
      };
    }
    case "instagram":
      return {
        id,
        type: "instagram",
        heading: text(input.heading, 160),
        handle: cleanInstagramHandle(input.handle),
        columns: ([3, 4, 6] as const).find((count) => count === Number(input.columns)) ?? 4,
        items: cleanList(input.items, 12, (item, itemIndex) => ({
          id: blockId(item.id, itemIndex, "item"),
          image: cleanImage(item.image),
          href: cleanSiteHref(item.href),
        })),
      };
    case "shop": {
      const height = Number(input.height);
      return {
        id,
        type: "shop",
        heading: text(input.heading, 160),
        intro: text(input.intro, 600),
        mode: oneOf(input.mode, ["cards", "embed"], "cards"),
        height: Number.isFinite(height) ? Math.min(MAX_BOOKING_HEIGHT, Math.max(MIN_BOOKING_HEIGHT, Math.round(height))) : 900,
      };
    }
    case "hire":
      return { id, type: "hire", heading: text(input.heading, 160), intro: text(input.intro, 600) };
    case "canvas": {
      const seen = new Set<string>();
      const items = cleanList(input.items, MAX_CANVAS_ITEMS, cleanCanvasItem).map((item, itemIndex) => {
        const unique = seen.has(item.id) ? { ...item, id: `${item.id}-${itemIndex}` } : item;
        seen.add(unique.id);
        return unique;
      });
      return { id, type: "canvas", rows: canvasRowsNeeded(items, whole(input.rows, CANVAS_MIN_ROWS, CANVAS_MAX_ROWS, 24)), items };
    }
    default:
      return null;
  }
}

/** Every block, cleaned, in order, with ids made unique and the list capped. */
export function cleanSiteBlocks(value: unknown): SiteBlock[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const blocks: SiteBlock[] = [];
  for (const [index, entry] of value.slice(0, MAX_SITE_BLOCKS).entries()) {
    const block = cleanSiteBlock(entry, index);
    if (!block) continue;
    if (seen.has(block.id)) block.id = `${block.id}-${index}`;
    seen.add(block.id);
    blocks.push(block);
  }
  return blocks;
}

export function cleanHeader(value: unknown): SiteHeader {
  const input = (value || {}) as Record<string, unknown>;
  return {
    showLogo: input.showLogo !== false,
    logo: cleanImageUrl(input.logo),
    name: text(input.name, 80),
    links: cleanLinks(input.links, 6),
    button: cleanButton(input.button),
    sticky: input.sticky !== false,
    social: cleanSocial(input.social),
    transparent: input.transparent === true,
    announcement: text(input.announcement, 160),
    announcementHref: cleanSiteHref(input.announcementHref),
    shopPage: cleanPageSlug(input.shopPage, ""),
  };
}

export function cleanFooter(value: unknown): SiteFooter {
  const input = (value || {}) as Record<string, unknown>;
  return {
    text: text(input.text, 300),
    links: cleanLinks(input.links, 6),
    social: cleanSocial(input.social),
    showCredit: input.showCredit !== false,
  };
}

/** The site's settings, cleaned. */
export function cleanSiteSettings(value: unknown): SiteSettings {
  const input = (value || {}) as Record<string, unknown>;
  return {
    version: SITE_DOCUMENT_VERSION,
    theme: cleanTheme(input.theme),
    header: cleanHeader(input.header),
    footer: cleanFooter(input.footer),
  };
}

/** A page's content, cleaned. The shape every write is stored in and every read returns. */
export function cleanSitePageContent(value: unknown): SitePageContent {
  const input = (value || {}) as Record<string, unknown>;
  const date = text(input.date, 10);
  return {
    version: SITE_DOCUMENT_VERSION,
    description: text(input.description, 500),
    seoTitle: text(input.seoTitle, 120),
    socialImage: cleanImage(input.socialImage),
    summary: text(input.summary, 400),
    cover: cleanImage(input.cover),
    date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : "",
    video: siteYoutubeId(input.video),
    blocks: cleanSiteBlocks(input.blocks),
  };
}

/** A page's meta, cleaned. The id is the server's; a page without one is new. */
export function cleanSitePageMeta(value: unknown, index = 0): SitePageMeta {
  const input = (value || {}) as Record<string, unknown>;
  const sortOrder = Number(input.sortOrder);
  return {
    id: text(input.id, 80).replace(/[^A-Za-z0-9_-]/g, ""),
    slug: cleanPageSlug(input.slug, `page-${index + 1}`),
    title: text(input.title, 120),
    kind: oneOf(input.kind, SITE_PAGE_KINDS, "page"),
    inNav: input.inNav !== false,
    sortOrder: Number.isFinite(sortOrder) ? Math.round(sortOrder) : index,
  };
}

/** The image addresses a page shows. Used to find uploads nothing refers to any more. */
export function sitePageImageUrls(content: SitePageContent): string[] {
  const urls: string[] = [];
  if (content.cover) urls.push(content.cover.url);
  if (content.socialImage) urls.push(content.socialImage.url);
  for (const block of content.blocks) {
    if (block.style.background) urls.push(block.style.background.url);
    if (block.type === "hero" && block.image) urls.push(block.image.url);
    if (block.type === "image" && block.image) urls.push(block.image.url);
    if (block.type === "gallery") urls.push(...block.images.map((image) => image.url));
    if (block.type === "cards" || block.type === "logos") urls.push(...block.items.flatMap((item) => (item.image ? [item.image.url] : [])));
    if (block.type === "testimonials" || block.type === "instagram" || block.type === "canvas") urls.push(...block.items.flatMap((item) => (item.image ? [item.image.url] : [])));
  }
  return urls;
}

/** Twelve URL-safe characters. Enough for block ids that only need to be unique on one page. */
export function siteId(prefix: string): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  let out = "";
  const bytes = new Uint8Array(12);
  globalThis.crypto.getRandomValues(bytes);
  for (const byte of bytes) out += alphabet[byte % alphabet.length];
  return `${prefix}-${out}`;
}

/** A fresh block of a type, with sensible starting content. */
// --- The business's own names and words --------------------------------------

/**
 * The business's name and its main person's name, as written in a site's text.
 * A template writes these markers rather than the names themselves, so a
 * business that is renamed has its site follow. They are filled in when the
 * site is shown (fillSiteNames): by the server for the public page, and by the
 * renderer for the editor's preview. Typed-over text is just text.
 */
export const BUSINESS_NAME = "{business}";
export const STAFF_NAME = "{staff}";

export type SiteNames = { business: string; staff: string };

/** Every piece of text in `value` with the name markers filled in. No main person named: the business's name stands in. */
export function fillSiteNames<T>(value: T, names: SiteNames): T {
  if (typeof value === "string") {
    if (!value.includes("{")) return value;
    return value.replaceAll(BUSINESS_NAME, names.business).replaceAll(STAFF_NAME, names.staff || names.business) as T;
  }
  if (Array.isArray(value)) return value.map((item) => fillSiteNames(item, names)) as T;
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, fillSiteNames(item, names)])) as T;
  }
  return value;
}

/**
 * The words a site's starting text is written in. A golf business gets the
 * golf copy; any other business gets the same layouts in plain words built
 * from its own terms (business-terminology.mts), in lower case.
 */
export type SiteWords = {
  golf: boolean;
  service: string;
  services: string;
  customer: string;
  customers: string;
};

export const GOLF_SITE_WORDS: SiteWords = { golf: true, service: "lesson", services: "lessons", customer: "player", customers: "players" };

export function siteWordsFor(
  terminology: { serviceSingular: string; servicePlural: string; customerSingular: string; customerPlural: string },
  golf: boolean,
): SiteWords {
  return {
    golf,
    service: terminology.serviceSingular.toLowerCase(),
    services: terminology.servicePlural.toLowerCase(),
    customer: terminology.customerSingular.toLowerCase(),
    customers: terminology.customerPlural.toLowerCase(),
  };
}

const cap = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/** The words on a button that books. */
export const bookLabel = (words: SiteWords) => (words.golf ? "Book a lesson" : "Book now");

export function newSiteBlock(type: SiteBlockType, words: SiteWords): SiteBlock {
  return { ...newBlockFields(type, words), style: defaultBlockStyle() } as SiteBlock;
}

function newBlockFields(type: SiteBlockType, words: SiteWords): SiteBlockInput {
  const id = siteId("block");
  const { golf } = words;
  switch (type) {
    case "hero":
      return { id, type, eyebrow: "", heading: "A heading that says what you do", text: "A sentence or two about who this is for and why they should book.", image: null, shape: "square", layout: "centre", height: "regular", buttons: [{ label: bookLabel(words), href: "", style: "primary" }] };
    case "text":
      return { id, type, heading: "About", body: "Tell your story here. Blank lines start new paragraphs.", align: "left", columns: 1 };
    case "image":
      return { id, type, image: null, shape: "square", caption: "", size: "wide" };
    case "gallery":
      return { id, type, heading: "", images: [], columns: 3, button: null };
    case "cards":
      return {
        id,
        type,
        heading: "What we offer",
        intro: "",
        columns: 4,
        items: golf
          ? [
              { id: siteId("item"), image: null, title: "Private lessons", text: "One-to-one coaching with a truly customised approach.", button: { label: "Book now", href: "", style: "primary" } },
              { id: siteId("item"), image: null, title: "Group classes", text: "Learn with friends; suitable for all levels.", button: { label: "Find out more", href: "", style: "primary" } },
              { id: siteId("item"), image: null, title: "Gift vouchers", text: "Lessons make a great gift.", button: { label: "Buy a voucher", href: "", style: "primary" } },
            ]
          : [
              { id: siteId("item"), image: null, title: "Our main service", text: "A line on what it is and who it is for.", button: { label: "Book now", href: "", style: "primary" } },
              { id: siteId("item"), image: null, title: "Another service", text: "A line on what it is and who it is for.", button: { label: "Find out more", href: "", style: "primary" } },
              { id: siteId("item"), image: null, title: "Gift vouchers", text: "A voucher makes a great gift.", button: { label: "Buy a voucher", href: "", style: "primary" } },
            ],
      };
    case "logos":
      return { id, type, heading: "Certifications", intro: "", size: "regular", items: [{ id: siteId("item"), image: null, caption: golf ? "Certified PGA Professional" : "A certification or membership", href: "" }] };
    case "features":
      return {
        id,
        type,
        heading: "What you get",
        intro: "",
        columns: 3,
        items: [
          ...(golf
            ? [
                { id: siteId("item"), icon: "target" as const, title: "Clear goals", text: "Every lesson starts with what you want to change." },
                { id: siteId("item"), icon: "video" as const, title: "Video analysis", text: "See your swing, not just hear about it." },
              ]
            : [
                { id: siteId("item"), icon: "target" as const, title: "Clear from the start", text: "You know what happens and what it costs before you book." },
                { id: siteId("item"), icon: "star" as const, title: "Done properly", text: "A line on what makes your work worth coming back for." },
              ]),
          { id: siteId("item"), icon: "calendar", title: "Easy booking", text: "Book online, any time, and get reminders." },
        ],
      };
    case "pricing":
      return {
        id,
        type,
        heading: golf ? "Lessons and packages" : "Prices",
        intro: "",
        items: golf
          ? [
              { id: siteId("item"), name: "Single lesson", price: "", detail: "60 minutes", features: "One-to-one coaching\nVideo analysis\nPractice plan", button: { label: "Book", href: "", style: "primary" }, highlighted: false },
              { id: siteId("item"), name: "Five-lesson package", price: "", detail: "Save on five", features: "Everything in a single lesson\nPriority booking", button: { label: "Book", href: "", style: "primary" }, highlighted: true },
            ]
          : [
              { id: siteId("item"), name: "Standard", price: "", detail: "Most popular", features: "What is included\nHow long it takes", button: { label: "Book", href: "", style: "primary" }, highlighted: false },
              { id: siteId("item"), name: "Package", price: "", detail: "Best value", features: `A set of ${words.services}\nPriority booking`, button: { label: "Book", href: "", style: "primary" }, highlighted: true },
            ],
      };
    case "testimonials":
      return { id, type, heading: `What ${words.customers} say`, intro: "", items: [{ id: siteId("item"), quote: "", name: "", role: "", image: null }], button: null };
    case "faq":
      return { id, type, heading: "Questions", intro: "", items: [{ id: siteId("item"), question: "What should I bring?", answer: "" }] };
    case "cta":
      return { id, type, heading: golf ? "Ready to play better golf?" : "Ready when you are", text: "", button: { label: bookLabel(words), href: "", style: "primary" }, tone: "primary" };
    case "video":
      return { id, type, heading: "", youtubeId: "", caption: "" };
    case "embed":
      return { id, type, heading: "", text: "", url: "", code: "", height: 600 };
    case "venues":
      return {
        id,
        type,
        heading: golf ? "Where we coach" : "Where to find us",
        intro: "",
        columns: 2,
        items: [{ id: siteId("item"), name: golf ? "Main venue" : "Main location", address: "", hours: "Mon 9:00am - 5:00pm", text: "", showMap: true, booking: "main", embedUrl: "", height: 760 }],
      };
    case "form":
      return { id, type, heading: "Send a message", text: "", askPhone: true, buttonLabel: "Send", thanks: "Thanks, your message is on its way. We will be in touch soon." };
    case "booking":
      return { id, type, heading: golf ? "Book a lesson" : "Book online", text: "", screen: "main", mode: "embed", buttonLabel: "Book now", height: 760 };
    case "contact":
      return { id, type, heading: "Find us", text: "", email: "", phone: "", address: "", hours: "", showMap: false };
    case "divider":
      return { id, type, line: "line", size: "regular" };
    case "articles":
      return { id, type, heading: "Latest articles", intro: "", limit: 6 };
    case "videos":
      return { id, type, heading: "Videos", intro: "", limit: 6, layout: "grid" };
    case "instagram":
      return { id, type, heading: "Follow on Instagram", handle: "", items: [], columns: 4 };
    case "shop":
      return { id, type, heading: "Shop", intro: golf ? "Lesson packages, gift vouchers and gear." : "Packages, gift vouchers and products.", mode: "cards", height: 900 };
    case "hire":
      return { id, type, heading: "Hire", intro: "Pick what you need and the days you need it." };
    case "canvas": {
      const heading = { ...newCanvasItem("text", 2, { text: "A heading you can move" }), x: 2, w: 14, h: 6, size: "h2" as const };
      const lede = { ...newCanvasItem("text", 9, { text: "Drag anything to move it, and pull its edges to make it bigger or smaller." }), x: 2, w: 10, h: 4 };
      const button = { ...newCanvasItem("button", 15, { button: bookLabel(words) }), x: 2 };
      const picture = { ...newCanvasItem("image", 2), x: 16, w: 7, h: 16, corners: "rounded" as const };
      return { id, type, rows: 20, items: [heading, lede, button, picture] };
    }
  }
}

// --- Page presets ----------------------------------------------------------

export type SitePagePresetInput = {
  /** The business's public booking page, used for every "Book" button. */
  bookingHref: string;
  venueName: string;
  email: string;
  phone: string;
  words: SiteWords;
};

export type SitePagePreset = {
  id: string;
  label: string;
  /** One line on the chooser card. */
  summary: string;
  /** The card's words for a business that is not a golf one, where they differ. */
  general?: { label?: string; summary?: string };
  build: (input: SitePagePresetInput) => Omit<SitePage, "id" | "sortOrder">;
};

const book = (label: string, href: string, style: "primary" | "secondary" = "primary"): SiteButton => ({ label, href, style });

const page = (slug: string, title: string, blocks: SiteBlockInput[], extra: Partial<Omit<SitePageContent, "blocks">> & { kind?: SitePageKind; inNav?: boolean } = {}): Omit<SitePage, "id" | "sortOrder"> => {
  const { kind = "page", inNav = true, ...content } = extra;
  return { slug, title, kind, inNav, content: cleanSitePageContent({ ...content, blocks }) };
};

/** A chooser card (a page preset's or a template's) in the business's own kind of words. */
export function chooserCard<T extends { id: string; label: string; summary: string; general?: { label?: string; summary?: string } }>(choice: T, words: SiteWords) {
  const general = words.golf ? undefined : choice.general;
  return { id: choice.id, label: general?.label ?? choice.label, summary: general?.summary ?? choice.summary };
}

/**
 * The pages a coach can add. Each is a whole page with its blocks filled in
 * for the business, then forgotten: the coach changes anything afterwards.
 * The home page is not here; it comes from a template (templates.mts).
 */
export const SITE_PAGE_PRESETS: readonly SitePagePreset[] = [
  {
    id: "blank",
    label: "Blank page",
    summary: "A heading and some text. Add blocks from there.",
    build: () => page("new-page", "New page", [{ id: "intro", type: "text", heading: "New page", body: "Write something here.", align: "left", columns: 1 }]),
  },
  {
    id: "about",
    label: "About",
    summary: "Who you are, how you coach, and a picture.",
    general: { summary: "Who you are, how you work, and a picture." },
    build: ({ words, ...input }) =>
      page("about", "About", [
        {
          id: "hero",
          type: "hero",
          eyebrow: "About",
          heading: STAFF_NAME,
          text: words.golf ? "A line or two on who you coach and what players can expect." : `A line or two on who you work with and what ${words.customers} can expect.`,
          image: null,
          shape: "square",
          layout: "split",
          height: "regular",
          buttons: [book(bookLabel(words), input.bookingHref)],
        },
        {
          id: "story",
          type: "text",
          heading: words.golf ? "How I coach" : "How we work",
          body: "Write a few paragraphs about your background, how you work and who you work with.\n\nBlank lines start new paragraphs.",
          align: "left",
          columns: 1,
        },
        { id: "picture", type: "image", image: null, shape: "square", caption: "", size: "wide" },
        { id: "cta", type: "cta", heading: "Ready when you are", text: "", button: book(bookLabel(words), input.bookingHref), tone: "primary" },
      ]),
  },
  {
    id: "location",
    label: "Find us",
    summary: "Address, hours, a map and how to get in touch.",
    build: (input) =>
      page("find-us", "Find us", [
        {
          id: "contact",
          type: "contact",
          heading: input.venueName ? `We are at ${input.venueName}` : "Find us",
          text: "Add the address below and switch the map on.",
          email: input.email,
          phone: input.phone,
          address: "",
          hours: "",
          showMap: true,
        },
        { id: "directions", type: "text", heading: "Getting here", body: "Parking, which entrance to use, and where to meet.", align: "left", columns: 1 },
        { id: "message", type: "form", heading: "Send a message", text: "", askPhone: true, buttonLabel: "Send", thanks: "Thanks, your message is on its way. We will be in touch soon." },
      ]),
  },
  {
    id: "venues",
    label: "Book a lesson (venues)",
    summary: "Each place you coach, with a map, hours and its booking form side by side.",
    general: { label: "Book online (locations)", summary: "Each place you work, with a map, hours and its booking form side by side." },
    build: ({ words, ...input }) =>
      page(words.golf ? "book-a-lesson" : "book-online", words.golf ? "Book a Lesson" : "Book Online", [
        {
          id: "venues",
          type: "venues",
          heading: "Locations",
          intro: "",
          columns: 2,
          items: [
            { id: "venue-1", name: input.venueName || (words.golf ? "Main venue" : "Main location"), address: "", hours: "Mon 9:00am - 5:00pm\nSat 8:00am - 1:00pm", text: "", showMap: true, booking: "main", embedUrl: "", height: 760 },
            { id: "venue-2", name: words.golf ? "Second venue" : "Second location", address: "", hours: "", text: "", showMap: true, booking: words.golf ? "private-lessons" : "main", embedUrl: "", height: 760 },
          ],
        },
      ]),
  },
  {
    id: "lessons",
    label: "Lessons & prices",
    summary: "What you offer, what it costs, and the usual questions.",
    general: { label: "Services & prices" },
    build: ({ words, ...input }) =>
      page(words.golf ? "lessons" : "services", words.golf ? "Lessons" : cap(words.services), [
        {
          id: "prices",
          type: "pricing",
          heading: words.golf ? "Lessons and packages" : `${cap(words.services)} and prices`,
          intro: "Prices are shown on the booking page.",
          items: words.golf
            ? [
                { id: "single", name: "Private lesson", price: "", detail: "One-to-one", features: "Video analysis\nA practice plan to take away", button: book("Book", input.bookingHref), highlighted: false },
                { id: "package", name: "Lesson package", price: "", detail: "Best value", features: "A series of lessons\nPriority booking", button: book("Book", input.bookingHref), highlighted: true },
              ]
            : [
                { id: "single", name: "Standard", price: "", detail: "Most popular", features: "What is included\nHow long it takes", button: book("Book", input.bookingHref), highlighted: false },
                { id: "package", name: "Package", price: "", detail: "Best value", features: `A set of ${words.services}\nPriority booking`, button: book("Book", input.bookingHref), highlighted: true },
              ],
        },
        {
          id: "faq",
          type: "faq",
          heading: "Questions",
          intro: "",
          items: words.golf
            ? [
                { id: "clubs", question: "Do I need my own clubs?", answer: "Bring them if you have them. If not, say so when you book." },
                { id: "cancel", question: "Can I cancel or move a lesson?", answer: "Yes. The confirmation email has a link to move or cancel your booking." },
              ]
            : [
                { id: "ready", question: "What do I need to have ready?", answer: "Nothing special. If there is anything to prepare, we will tell you when you book." },
                { id: "cancel", question: "Can I cancel or move my booking?", answer: "Yes. The confirmation email has a link to move or cancel your booking." },
              ],
        },
        { id: "cta", type: "cta", heading: words.golf ? "Book a lesson" : "Book online", text: "", button: book("Book now", input.bookingHref), tone: "primary" },
      ]),
  },
  {
    id: "book",
    label: "Booking page",
    summary: "Your Clarity booking page, as a page of the site.",
    build: ({ words }) => page("book", "Book", [{ id: "book", type: "booking", heading: words.golf ? "Book a lesson" : "Book online", text: "", screen: "main", mode: "embed", buttonLabel: "Book now", height: 900 }]),
  },
  {
    id: "articles",
    label: "Articles",
    summary: "A list of your articles, newest first. Add articles as pages.",
    build: ({ words }) =>
      page("articles", "Articles", [
        { id: "intro", type: "text", heading: "Articles", body: words.golf ? "Tips, drills and news." : "Tips and news.", align: "left", columns: 1 },
        { id: "list", type: "articles", heading: "", intro: "", limit: 12 },
      ]),
  },
  {
    id: "article",
    label: "Article",
    summary: "One article: a title, a date, a picture and the text. Shown on your Articles page.",
    build: () =>
      page(
        "new-article",
        "New article",
        [
          { id: "title", type: "hero", eyebrow: "", heading: "New article", text: "", image: null, shape: "square", layout: "left", height: "regular", buttons: [] },
          { id: "body", type: "text", heading: "", body: "Write the article here. Blank lines start new paragraphs.", align: "left", columns: 1 },
        ],
        { kind: "article", inNav: false, summary: "One line that says what the article is about.", date: new Date().toISOString().slice(0, 10) },
      ),
  },
  {
    id: "videos",
    label: "Videos",
    summary: "A library of your instructional videos, newest first. Add videos as pages.",
    general: { summary: "A library of your videos, newest first. Add videos as pages." },
    build: ({ words }) =>
      page("videos", "Videos", [
        { id: "intro", type: "hero", eyebrow: "", heading: words.golf ? "Instructional Videos" : "Videos", text: words.golf ? "Short lessons you can watch any time." : "Short videos you can watch any time.", image: null, shape: "square", layout: "left", height: "regular", buttons: [] },
        { id: "list", type: "videos", heading: "", intro: "", limit: 24, layout: "list" },
      ]),
  },
  {
    id: "video",
    label: "Video",
    summary: "One video: a title, the YouTube link and a description. Shown on your Videos page.",
    build: () =>
      page(
        "new-video",
        "New video",
        [{ id: "body", type: "text", heading: "New video", body: "What this video covers, and who it is for.", align: "left", columns: 1 }],
        { kind: "video", inNav: false, summary: "One line that says what the video shows.", date: new Date().toISOString().slice(0, 10) },
      ),
  },
  {
    id: "shop",
    label: "Shop",
    summary: "Your online shop: lesson packages, gift vouchers and anything you sell, bought on the page.",
    general: { summary: "Your online shop: packages, gift vouchers and anything you sell, bought on the page." },
    build: ({ words }) =>
      page("shop-page", "Shop", [
        { id: "shop", type: "shop", heading: "Shop", intro: words.golf ? "Lesson packages, gift vouchers and gear. Paid online." : "Packages, gift vouchers and products. Paid online.", mode: "cards", height: 900 },
      ]),
  },
  {
    id: "hire",
    label: "Hire",
    summary: "What you hire out by the day: picked, dated and paid for on the page.",
    build: () => page("hire", "Hire", [{ id: "hire", type: "hire", heading: "Hire", intro: "Pick what you need and the days you need it. Booked online." }]),
  },
  {
    id: "gallery",
    label: "Gallery",
    summary: "A page of pictures.",
    build: () => page("gallery", "Gallery", [{ id: "pictures", type: "gallery", heading: "Gallery", images: [], columns: 3, button: null }]),
  },
];

export function sitePagePreset(id: string): SitePagePreset | null {
  return SITE_PAGE_PRESETS.find((preset) => preset.id === id) || null;
}
