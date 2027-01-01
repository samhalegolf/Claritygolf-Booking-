// A business's site, as a stranger sees it.
//
// Reached at /<business>/site[/<page>] on Clarity's own hosts (another of the
// business's websites at /<business>/sites/<name>[/<page>]), and at the
// root of any domain the business has verified and pointed here, where /
// is the home page and /<page> any other. The page asks the server for the
// published site and draws it with the same renderer the editor previews
// with. Moving between pages fetches the next one and swaps it in without
// a reload; the address bar follows, and Back works. No session, no app
// stylesheet.
//
// Clarity Booking's own site (a house site) is drawn here too, at the root of
// Clarity's hosts: `bookingHouse` swaps the addresses for its own (Home at /,
// Privacy at /privacy...), and `fallback` is shown instead of "no page here"
// whenever that site cannot be drawn (never published, or the read failed).

import { X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { HOME_PAGE_SLUG, googleFontsUrl } from "../../../netlify/functions/_shared/site/document.mts";
import { t } from "../../lib/i18n";
import { customDomainPageSlug, publicSiteRoute } from "../public-booking/bookingScreen";
import { Loading } from "../shared/Loading";
import { ChatWidget } from "./ChatWidget";
import { fetchPublicSite, type PublicSite } from "./siteApi";
import { SiteRenderer } from "./SiteRenderer";
import { jsonLdText, sitePageFaqSchema, sitePageMeta } from "./siteTheme";
import { bookingHousePagePath, bookingHouseRootSlug, customDomainPagePath, publicSitePath } from "./siteTheme";
import "./site.css";

const FONT_LINK_ID = "site-fonts";
/** The same id the edge function gives the tag it serves, so there is only ever one. */
const FAQ_SCHEMA_ID = "site-faq-schema";

/** A <meta name> or, for the og:* family, <meta property>. An empty content removes the tag. */
function setMeta(name: string, content: string) {
  const attribute = name.startsWith("og:") || name.startsWith("twitter:") ? "property" : "name";
  let tag = document.head.querySelector<HTMLMetaElement>(`meta[${attribute}="${name}"]`);
  if (!content) {
    tag?.remove();
    return;
  }
  if (!tag) {
    tag = document.createElement("meta");
    tag.setAttribute(attribute, name);
    document.head.appendChild(tag);
  }
  tag.content = content;
}

export default function PublicSitePage({
  business,
  siteSlug = "",
  host,
  slug,
  bookingHouse = false,
  fallback,
}: {
  business?: string;
  /** Which of the business's websites, on Clarity's hosts: "" is its main one. */
  siteSlug?: string;
  host?: string;
  slug: string;
  /** Clarity Booking's own site at the root of Clarity's hosts: its addresses are bookingHousePagePath's. */
  bookingHouse?: boolean;
  /** Shown instead of the "no page" screen when the site cannot be drawn: never published, or not reachable. */
  fallback?: ReactNode;
}) {
  const [current, setCurrent] = useState(slug);
  const [site, setSite] = useState<PublicSite | null>(null);
  const [error, setError] = useState<{ status: number; message: string; code: string } | null>(null);
  const [loading, setLoading] = useState(true);
  // The query the page was opened with: a shop order on its way back carries its id here, and a paid hire says so.
  const returnQuery = useRef(new URLSearchParams(window.location.search));

  const pagePath = useCallback(
    (pageSlug: string) =>
      bookingHouse ? bookingHousePagePath(pageSlug) : host ? customDomainPagePath(pageSlug) : publicSitePath(business || site?.business.slug || "", pageSlug, siteSlug),
    [bookingHouse, host, business, siteSlug, site?.business.slug],
  );

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    if (!current) {
      setError({ status: 404, message: "", code: "" });
      setLoading(false);
      return;
    }
    fetchPublicSite({ business, site: siteSlug, host, page: current })
      .then((next) => {
        if (cancelled) return;
        setSite(next);
        setError(null);
      })
      .catch((cause: Error & { status?: number; code?: string }) => !cancelled && setError({ status: cause.status || 0, message: cause.message, code: cause.code || "" }))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [business, siteSlug, host, current]);

  // Back and Forward: the address decides the page, the same way the first load did.
  useEffect(() => {
    const onPop = () => {
      const next = bookingHouse
        ? bookingHouseRootSlug(window.location.pathname) || publicSiteRoute()?.slug || HOME_PAGE_SLUG
        : host
          ? customDomainPageSlug()
          : publicSiteRoute()?.slug || HOME_PAGE_SLUG;
      setCurrent(next);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [host, bookingHouse]);

  const navigate = useCallback(
    (pageSlug: string) => {
      if (pageSlug === current) {
        window.scrollTo({ top: 0 });
        return;
      }
      window.history.pushState(null, "", pagePath(pageSlug));
      returnQuery.current = new URLSearchParams();
      setCurrent(pageSlug);
      window.scrollTo({ top: 0 });
    },
    [current, pagePath],
  );

  // A page the chat has brought up over the one being read, so the conversation stays where it is.
  const [popup, setPopup] = useState<{ slug: string; site: PublicSite | null } | null>(null);
  const openPopup = useCallback(
    (pageSlug: string) => {
      setPopup({ slug: pageSlug, site: null });
      fetchPublicSite({ business, site: siteSlug, host, page: pageSlug })
        .then((next) => setPopup((now) => (now?.slug === pageSlug ? { slug: pageSlug, site: next } : now)))
        // A page that will not load in the pop-up is opened the ordinary way.
        .catch(() => {
          setPopup(null);
          navigate(pageSlug);
        });
    },
    [business, host, navigate],
  );
  const chatSitePage = useCallback(
    (url: string) => {
      let path = "";
      try {
        const address = new URL(url);
        if (address.host !== window.location.host) return null;
        path = address.pathname.replace(/\/+$/, "");
      } catch {
        return null;
      }
      const found = site?.pages.find((candidate) => pagePath(candidate.slug).replace(/\/+$/, "") === path);
      return found ? { title: found.title || found.slug, open: () => openPopup(found.slug) } : null;
    },
    [site?.pages, pagePath, openPopup],
  );
  useEffect(() => {
    if (!popup) return;
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setPopup(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [popup]);

  // The tab's title, the description search engines quote, and the fonts.
  useEffect(() => {
    if (!site) return;
    const meta = sitePageMeta(site);
    document.title = meta.title;
    setMeta("description", meta.description);
    setMeta("og:title", meta.title);
    setMeta("og:description", meta.description);
    setMeta("og:type", site.page.kind === "article" ? "article" : "website");
    setMeta("og:image", meta.image);
    setMeta("og:url", window.location.origin + pagePath(site.page.slug));
    setMeta("twitter:card", meta.image ? "summary_large_image" : "summary");
    const faqSchema = sitePageFaqSchema(site.page);
    let schemaTag = document.getElementById(FAQ_SCHEMA_ID);
    if (faqSchema) {
      if (!schemaTag) {
        schemaTag = document.createElement("script");
        schemaTag.id = FAQ_SCHEMA_ID;
        schemaTag.setAttribute("type", "application/ld+json");
        document.head.appendChild(schemaTag);
      }
      schemaTag.textContent = jsonLdText(faqSchema);
    } else {
      schemaTag?.remove();
    }
    const fonts = googleFontsUrl(site.settings.theme);
    let link = document.getElementById(FONT_LINK_ID) as HTMLLinkElement | null;
    if (fonts) {
      if (!link) {
        link = document.createElement("link");
        link.id = FONT_LINK_ID;
        link.rel = "stylesheet";
        document.head.appendChild(link);
      }
      link.href = fonts;
    } else {
      link?.remove();
    }
    const logo = site.settings.header.logo || site.business.logo;
    if (logo) {
      const icon = document.head.querySelector<HTMLLinkElement>('link[rel="icon"]');
      if (icon) icon.href = logo;
    }
    document.documentElement.style.background = site.settings.theme.colors.background;
  }, [site]);

  // Clarity Booking's home and legal pages must always show (Google's verification reads them),
  // so the stand-in covers any failure to load the site, not only "never published".
  if (error && !site && fallback) return <>{fallback}</>;
  if (error && !site) {
    return (
      <div className="loading-screen">
        <div className="loading-screen-card">
          <h1>{error.status === 404 ? t("There is no page here yet") : t("This page could not be loaded")}</h1>
          <p>{error.status === 404 ? t("If this is your business, publish your page from Settings › Website in Clarity.") : error.message}</p>
        </div>
      </div>
    );
  }
  if (!site) return <Loading size="screen" label="" />;
  return (
    <>
      <SiteRenderer
        settings={site.settings}
        page={site.page}
        pages={site.pages}
        business={site.business}
        mode="public"
        pagePath={pagePath}
        onNavigate={navigate}
        returnQuery={returnQuery.current}
        missingPage={Boolean(error && error.status === 404)}
        busy={loading}
      />
      {/* Outside the renderer so it stays put, with its conversation, while pages change. */}
      {popup ? (
        <div className="site-popup" role="dialog" aria-modal="true" aria-label={popup.site?.page.title || ""} onClick={() => setPopup(null)}>
          <div className="site-popup-card" onClick={(event) => event.stopPropagation()}>
            <button type="button" className="site-popup-close" aria-label={t("Close")} onClick={() => setPopup(null)}>
              <X size={20} />
            </button>
            {popup.site ? (
              <SiteRenderer
                settings={popup.site.settings}
                page={popup.site.page}
                pages={popup.site.pages}
                business={popup.site.business}
                mode="public"
                pagePath={pagePath}
                // A link inside the pop-up is a real move to that page.
                onNavigate={(pageSlug) => {
                  setPopup(null);
                  navigate(pageSlug);
                }}
                bare
              />
            ) : (
              <Loading label="" />
            )}
          </div>
        </div>
      ) : null}
      {site.assistant?.enabled && !bookingHouse ? (
        <ChatWidget
          greeting={site.assistant.greeting}
          theme={site.settings.theme}
          business={site.business.slug}
          site={siteSlug}
          name={site.business.name}
          host={host}
          sitePage={chatSitePage}
        />
      ) : null}
    </>
  );
}
