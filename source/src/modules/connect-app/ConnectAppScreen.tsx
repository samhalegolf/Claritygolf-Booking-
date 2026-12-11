import "../../appStyles";
import "./connect-app.css";
import { useEffect, useState } from "react";

import { apiFetch } from "../auth/apiFetch";
import { storedBrandStyle, storedThemeMode } from "../auth/LoginScreen";
import { Loading } from "../shared/Loading";
import { t } from "../../lib/i18n";

// "Allow this app to use Clarity?" -- where a coach lands when they add Clarity
// as a connector in an AI assistant (Claude, ChatGPT, Gemini). The assistant
// sends their browser to /oauth/authorize with its request in the address; the
// entry point signs them in first if need be, then draws this.
//
// The page decides nothing. It asks /api/oauth/authorize what it is being
// asked, shows it, and reports the coach's answer; the server replies with the
// address to go back to. See netlify/functions/_shared/public-api/oauth.mts.
//
// It draws with the login screen's own shell and card, so the step after
// signing in looks like the step before it.

type ConnectInfo = {
  app: string;
  returnsTo: string;
  business: string;
  mode: "live" | "test";
  permissions: string[];
};

async function readJson<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error((data as { message?: string })?.message || t("That did not work. Try again in a moment."));
  }
  return data as T;
}

/** `search` is the address's query string as the app sent it, captured before signing in could change it. */
export default function ConnectAppScreen({ search }: { search: string }) {
  const [info, setInfo] = useState<ConnectInfo | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [themeMode] = useState(storedThemeMode);
  const [brandStyle] = useState(storedBrandStyle);

  useEffect(() => {
    let cancelled = false;
    apiFetch(`/api/oauth/authorize${search}`)
      .then((response) => readJson<ConnectInfo>(response))
      .then((next) => {
        if (!cancelled) setInfo(next);
      })
      .catch((reason: Error) => {
        if (!cancelled) setError(reason.message);
      });
    return () => {
      cancelled = true;
    };
  }, [search]);

  async function decide(decision: "allow" | "deny") {
    setBusy(true);
    setError("");
    try {
      const data = await readJson<{ redirect: string }>(
        await apiFetch("/api/oauth/authorize", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ decision, request: Object.fromEntries(new URLSearchParams(search)) }),
        }),
      );
      // Back to the app, which is waiting for the answer. The page stays busy:
      // the buttons must not be pressed twice while the browser leaves.
      window.location.assign(data.redirect);
    } catch (reason) {
      setError((reason as Error).message);
      setBusy(false);
    }
  }

  return (
    <main className={`login-shell theme-${themeMode}`} style={brandStyle}>
      <div className="login-card">
        <div className="brand">
          <div className="brand-mark">
            <img src="/assets/clarity-golf-logo-208.webp" alt={t("Clarity Golf")} width={208} height={208} />
          </div>
          <div>
            <strong>{t("Clarity Golf")}</strong>
            <span>{t("Booking System")}</span>
          </div>
        </div>

        {!info && !error && <Loading label={t("Checking the request…")} />}

        {info && (
          <>
            <div>
              <p className="eyebrow">{info.mode === "test" ? t("Connect An App · Sandbox") : t("Connect An App")}</p>
              <h1>{t("Allow {app} to use Clarity?", { app: info.app })}</h1>
              <p>
                {t("{app} is asking to work in {business} for you. It will be able to:", {
                  app: info.app,
                  business: info.business || t("your business"),
                })}
              </p>
            </div>
            <ul className="connect-app-permissions">
              {info.permissions.map((permission) => (
                <li key={permission}>{permission}</li>
              ))}
            </ul>
            <p>
              {t("After you answer, you go back to {host}. Only allow this if you started it yourself, just now.", {
                host: info.returnsTo,
              })}
            </p>
            <p>{t("You can disconnect it at any time in Settings › API & webhooks.")}</p>
          </>
        )}

        {error && <div className="auth-error">{error}</div>}

        {info && (
          <>
            <button className="primary-button" type="button" disabled={busy} onClick={() => void decide("allow")}>
              {busy ? t("Connecting") : t("Allow")}
            </button>
            <button className="text-button" type="button" disabled={busy} onClick={() => void decide("deny")}>
              {t("Don't allow")}
            </button>
          </>
        )}
      </div>
    </main>
  );
}
