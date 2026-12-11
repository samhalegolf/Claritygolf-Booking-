// The Clarity Pay window: Stripe's own payments and payouts pages, drawn
// inside Clarity in Clarity's colours.
//
// Stripe's dashboard refuses to sit in a frame, so this uses Stripe's embedded
// components (Connect.js): the server hands over a short-lived session for the
// business's account and Stripe draws the page into the panel. They do not run
// inside the phone apps' web view -- Stripe does not allow it -- so there, and
// whenever Stripe will not load, the window keeps its figures and offers the
// way out to Stripe instead.
import { useEffect, useRef, useState } from "react";
import { ExternalLink, X } from "lucide-react";
import type { StripeConnectInstance } from "@stripe/connect-js";
import { Loading } from "../shared/Loading";
import { activeLanguage, t } from "../../lib/i18n";
import { ClarityPayFigures } from "./clarityPay";
import type { ClarityPayOverview } from "./clarityPay";

type Page = "payments" | "payouts";

/** Stripe's locale names for the languages Clarity speaks. */
const STRIPE_LOCALES: Record<string, string> = {
  en: "en-US", es: "es-ES", fr: "fr-FR", de: "de-DE", it: "it-IT", pt: "pt-PT", nl: "nl-NL",
  sv: "sv-SE", da: "da-DK", nb: "nb-NO", fi: "fi-FI", pl: "pl-PL", ja: "ja-JP",
};

function isNativeApp() {
  const capacitor = (window as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  return capacitor?.isNativePlatform?.() === true;
}

/**
 * A theme colour as Stripe will take it. The dark scheme's borders and soft
 * text are see-through whites; Stripe wants a solid colour, so the browser
 * paints the token over the surface and the pixel is read back.
 */
function solidColor(styles: CSSStyleDeclaration, token: string) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const context = canvas.getContext("2d");
  if (!context) return styles.getPropertyValue(token).trim();
  for (const name of ["--c-surface", token]) {
    context.fillStyle = styles.getPropertyValue(name).trim();
    context.fillRect(0, 0, 1, 1);
  }
  const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;
  return `#${[red, green, blue].map((part) => part.toString(16).padStart(2, "0")).join("")}`;
}

/** Stripe's pages dressed as Clarity: the theme tokens in force where the window sits. */
function clarityAppearance(element: HTMLElement) {
  const styles = getComputedStyle(element);
  const color = (token: string) => solidColor(styles, token);
  return {
    overlays: "dialog" as const,
    variables: {
      fontFamily: styles.fontFamily,
      colorPrimary: color("--c-accent"),
      colorBackground: color("--c-surface"),
      colorText: color("--c-text"),
      colorSecondaryText: color("--c-muted"),
      colorBorder: color("--c-border"),
      colorDanger: color("--c-danger"),
      offsetBackgroundColor: color("--c-surface-soft"),
      buttonPrimaryColorBackground: color("--c-accent"),
      buttonPrimaryColorBorder: color("--c-accent"),
      buttonPrimaryColorText: color("--c-accent-text"),
      actionPrimaryColorText: color("--c-text"),
      borderRadius: styles.getPropertyValue("--c-radius-control").trim(),
      overlayBorderRadius: styles.getPropertyValue("--c-radius-page").trim(),
    },
  };
}

async function fetchSession() {
  const response = await fetch("/api/stripe-connect/clarity-pay/session", { method: "POST", credentials: "same-origin" });
  if (!response.ok) throw new Error("session");
  return (await response.json()) as { clientSecret: string; publishableKey: string };
}

export default function ClarityPayWindow({ overview, onClose }: { overview: ClarityPayOverview | null; onClose: () => void }) {
  const [page, setPage] = useState<Page>("payments");
  const [stripe, setStripe] = useState<StripeConnectInstance | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "unavailable">(isNativeApp() ? "unavailable" : "loading");
  const panel = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    if (state !== "loading") return;
    let cancelled = false;
    void (async () => {
      try {
        // The key comes with the first session; later sessions are fetched as Stripe asks.
        let first: ReturnType<typeof fetchSession> | null = fetchSession();
        const { publishableKey } = await first;
        const { loadConnectAndInitialize } = await import("@stripe/connect-js");
        if (cancelled || !panel.current) return;
        setStripe(
          loadConnectAndInitialize({
            publishableKey,
            locale: STRIPE_LOCALES[activeLanguage()],
            appearance: clarityAppearance(panel.current),
            fetchClientSecret: async () => {
              const session = first || fetchSession();
              first = null;
              return (await session).clientSecret;
            },
          }),
        );
        setState("ready");
      } catch {
        if (!cancelled) setState("unavailable");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [state]);

  useEffect(() => {
    if (!stripe || !frame.current) return;
    const element = stripe.create(page);
    element.setOnLoadError(() => setState("unavailable"));
    frame.current.replaceChildren(element);
  }, [stripe, page]);

  return (
    <div className="workspace-overlay clarity-pay-window" role="presentation">
      <div className="workspace-overlay-scrim" onClick={onClose} />
      <div className="workspace-overlay-panel" role="dialog" aria-modal="true" aria-labelledby="clarity-pay-window-title" ref={panel}>
        <div className="workspace-overlay-head">
          <div>
            <span>{t("Clarity Pay")}</span>
            <strong id="clarity-pay-window-title">{t("Your payment account")}</strong>
          </div>
          <div className="clarity-pay-window-actions">
            <a className="outline-button" href="https://dashboard.stripe.com/" target="_blank" rel="noreferrer noopener">
              {t("Open in Stripe")}
              <ExternalLink size={14} />
            </a>
            <button className="icon-button small" onClick={onClose} aria-label={t("Close")} title={t("Close")} type="button">
              <X size={17} />
            </button>
          </div>
        </div>
        <div className="workspace-overlay-body">
          {overview && <ClarityPayFigures overview={overview} />}
          {state === "unavailable" ? (
            <p className="field-help">{t("Stripe's pages can't be shown here. Open Stripe to see everything.")}</p>
          ) : (
            <>
              <div className="clarity-pay-tabs" role="tablist">
                {(["payments", "payouts"] as const).map((key) => (
                  <button
                    key={key}
                    className={page === key ? "active" : ""}
                    onClick={() => setPage(key)}
                    role="tab"
                    aria-selected={page === key}
                    type="button"
                  >
                    {key === "payments" ? t("Payments") : t("Payouts")}
                  </button>
                ))}
              </div>
              {state === "loading" && <Loading what={t("your payment account")} />}
              <div className="clarity-pay-frame" ref={frame} />
            </>
          )}
        </div>
      </div>
    </div>
  );
}
