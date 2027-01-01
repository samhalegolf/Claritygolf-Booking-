// Where the page lives: Clarity's own address for it, and the business's
// own domain once its DNS records are in place.
import { Check, Copy, ExternalLink, RefreshCw, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { t } from "../../lib/i18n";
import {
  addSiteDomain,
  checkSiteDomain,
  readSiteDomainConnect,
  removeSiteDomain,
  type SiteDomainConnect,
  type SiteDomainView,
  type SiteState,
} from "./siteApi";
import { publicSitePath } from "./siteTheme";

// One-click setup: the provider's window is open (or has just come back) and
// the records are being looked for. How often, and for how long.
const CONNECT_POLL_MS = 5000;
/** Once the window has closed or come back, the records are minutes away at most. */
const CONNECT_SETTLE_MS = 90_000;
/** Signing in at the provider can take a while; nobody takes this long. */
const CONNECT_LIMIT_MS = 10 * 60_000;
/** Must match public/domain-connected.html, the page the provider's window comes back to. */
const CONNECT_CHANNEL = "clarity-domain-connect";

type Connecting = { id: string; providerName: string; returned: boolean };

function CopyButton({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="icon-button"
      aria-label={t("Copy")}
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1500);
        });
      }}
    >
      {copied ? <Check size={15} /> : <Copy size={15} />}
    </button>
  );
}

function statusLabel(domain: SiteDomainView) {
  switch (domain.status) {
    case "active":
      return t("Live");
    case "verified":
      return t("Verified, attaching");
    case "failed":
      return t("Needs attention");
    default:
      return t("Waiting for DNS");
  }
}

export function DomainPanel({
  state,
  isPublished,
  onDomainsChange,
}: {
  state: SiteState;
  isPublished: boolean;
  onDomainsChange: (domains: SiteDomainView[]) => void;
}) {
  const [hostname, setHostname] = useState("");
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const clarityUrl = `${window.location.origin}${publicSitePath(state.business.slug, undefined, state.website.slug)}`;

  // The provider's one-click setup, per domain that is still waiting, asked
  // for when the panel shows the domain.
  const [offers, setOffers] = useState<Record<string, SiteDomainConnect>>({});
  const [connecting, setConnecting] = useState<Connecting | null>(null);
  const popupRef = useRef<Window | null>(null);
  const domainsRef = useRef(state.domains);
  domainsRef.current = state.domains;
  const onDomainsChangeRef = useRef(onDomainsChange);
  onDomainsChangeRef.current = onDomainsChange;
  const connectingRef = useRef(connecting);
  connectingRef.current = connecting;

  const waitingIds = state.domains
    .filter((domain) => domain.status !== "active")
    .map((domain) => domain.id)
    .join(",");
  useEffect(() => {
    let cancelled = false;
    for (const id of waitingIds ? waitingIds.split(",") : []) {
      void readSiteDomainConnect(id)
        .then((offer) => {
          if (!cancelled && offer) setOffers((current) => ({ ...current, [id]: offer }));
        })
        // No offer is the ordinary case; the records are on the page either way.
        .catch(() => undefined);
    }
    return () => {
      cancelled = true;
    };
  }, [waitingIds]);

  // The provider's window coming back, whichever way it ended.
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel(CONNECT_CHANNEL);
    channel.onmessage = (event: MessageEvent<{ error?: string }>) => {
      const current = connectingRef.current;
      if (!current) return;
      if (event.data?.error) {
        setConnecting(null);
        setError(t("Nothing was changed at {provider}. Try again, or add the records yourself.", { provider: current.providerName }));
      } else {
        setConnecting({ ...current, returned: true });
      }
    };
    return () => channel.close();
  }, []);

  // While connecting, look for the records without being asked.
  useEffect(() => {
    if (!connecting) return;
    let stopped = false;
    let timer = 0;
    const startedAt = Date.now();
    let settlingSince = connecting.returned ? startedAt : 0;
    const look = async () => {
      if (!settlingSince && (!popupRef.current || popupRef.current.closed)) settlingSince = Date.now();
      try {
        const next = await checkSiteDomain(connecting.id);
        if (stopped) return;
        onDomainsChangeRef.current(domainsRef.current.map((candidate) => (candidate.id === next.id ? next : candidate)));
        // Live, or the records are right and only hosting said no: either way
        // there is nothing more to wait for.
        if (next.status === "active" || next.status === "verified") return setConnecting(null);
      } catch {
        if (stopped) return;
      }
      const now = Date.now();
      if ((settlingSince && now - settlingSince > CONNECT_SETTLE_MS) || now - startedAt > CONNECT_LIMIT_MS) return setConnecting(null);
      timer = window.setTimeout(() => void look(), CONNECT_POLL_MS);
    };
    timer = window.setTimeout(() => void look(), connecting.returned ? 0 : CONNECT_POLL_MS);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [connecting]);

  function connect(domain: SiteDomainView, offer: SiteDomainConnect) {
    // Opened here, in the click itself, so the browser lets it through.
    const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - offer.width) / 2));
    const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - offer.height) / 2));
    const popup = window.open(offer.url, CONNECT_CHANNEL, `popup,width=${offer.width},height=${offer.height},left=${left},top=${top}`);
    if (!popup) {
      setError(t("Your browser blocked the window. Allow pop-ups for Clarity and try again."));
      return;
    }
    popupRef.current = popup;
    setError("");
    setConnecting({ id: domain.id, providerName: offer.providerName, returned: false });
  }

  async function run(id: string, work: () => Promise<void>) {
    setBusyId(id);
    setError("");
    try {
      await work();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("That did not work."));
    } finally {
      setBusyId("");
    }
  }

  return (
    <div className="site-domains">
      <div className="site-address-row">
        <div>
          <span>{t("Your page on Clarity")}</span>
          <code>{clarityUrl}</code>
        </div>
        <div className="site-inline-actions">
          <CopyButton value={clarityUrl} />
          {isPublished ? (
            <a className="icon-button" href={clarityUrl} target="_blank" rel="noreferrer" aria-label={t("Open")}>
              <ExternalLink size={15} />
            </a>
          ) : null}
        </div>
      </div>
      {!isPublished ? <p className="field-help">{t("Make the site public and this address starts working.")}</p> : null}

      <h4 className="site-inspector-subtitle">{t("Your own domain")}</h4>
      {!state.customDomainsConfigured ? (
        <p className="settings-note">{t("Custom domains are not switched on for this Clarity installation yet. You can still add one and check its records; it goes live once hosting is connected.")}</p>
      ) : null}
      <p className="field-help">{t("Use a subdomain such as www.yourbusiness.com or book.yourbusiness.com. You add two records where your domain is managed, then check here. Clarity takes care of the certificate.")}</p>

      {state.domains.map((domain) => {
        const offer = offers[domain.id];
        const isConnecting = connecting?.id === domain.id;
        return (
        <div className={`site-domain is-${domain.status}`} key={domain.id}>
          <div className="site-domain-head">
            <div>
              <strong>{domain.hostname}</strong>
              <span className={`site-domain-status is-${domain.status}`}>{statusLabel(domain)}</span>
            </div>
            <div className="site-inline-actions">
              {domain.status === "active" ? (
                <a className="icon-button" href={`https://${domain.hostname}`} target="_blank" rel="noreferrer" aria-label={t("Open")}>
                  <ExternalLink size={15} />
                </a>
              ) : (
                <button
                  type="button"
                  className="outline-button"
                  disabled={busyId === domain.id || isConnecting}
                  onClick={() =>
                    void run(domain.id, async () => {
                      const next = await checkSiteDomain(domain.id);
                      onDomainsChange(state.domains.map((candidate) => (candidate.id === next.id ? next : candidate)));
                    })
                  }
                >
                  <RefreshCw size={15} />
                  {busyId === domain.id ? t("Checking…") : t("Check DNS")}
                </button>
              )}
              <button
                type="button"
                className="icon-button"
                aria-label={t("Remove")}
                disabled={busyId === domain.id}
                onClick={() => {
                  if (!window.confirm(t("Remove {hostname}? The page stops answering there.", { hostname: domain.hostname }))) return;
                  void run(domain.id, async () => {
                    await removeSiteDomain(domain.id);
                    onDomainsChange(state.domains.filter((candidate) => candidate.id !== domain.id));
                  });
                }}
              >
                <Trash2 size={15} />
              </button>
            </div>
          </div>
          {domain.status !== "active" && offer ? (
            <div className="site-domain-connect">
              <button type="button" className="primary-button" disabled={isConnecting} onClick={() => connect(domain, offer)}>
                {isConnecting ? t("Waiting for {provider}…", { provider: offer.providerName }) : t("Connect with {provider}", { provider: offer.providerName })}
              </button>
              <p className="field-help">
                {isConnecting
                  ? connecting.returned
                    ? t("Looking for the new records. This usually takes under a minute.")
                    : t("Sign in and approve in the {provider} window. This page updates by itself.", { provider: offer.providerName })
                  : t("{provider} manages this domain. Sign in there, approve, and the records are added for you. Or add them yourself:", { provider: offer.providerName })}
              </p>
            </div>
          ) : null}
          {domain.status !== "active" ? (
            <table className="site-dns-table">
              <thead>
                <tr>
                  <th>{t("Type")}</th>
                  <th>{t("Name")}</th>
                  <th>{t("Value")}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {domain.records.map((record) => (
                  <tr key={`${record.type}-${record.name}`}>
                    <td>{record.type}</td>
                    <td>
                      <code>{record.name}</code>
                      <CopyButton value={record.name} />
                    </td>
                    <td>
                      <code>{record.value}</code>
                      <CopyButton value={record.value} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
          {domain.lastError && domain.status !== "active" && !isConnecting ? <p className="site-domain-note">{domain.lastError}</p> : null}
        </div>
        );
      })}

      {!state.domains.length ? (
        <form
          className="site-domain-add"
          onSubmit={(event) => {
            event.preventDefault();
            const value = hostname.trim();
            if (!value) return;
            void run("add", async () => {
              const domain = await addSiteDomain(value);
              onDomainsChange([...state.domains, domain]);
              setHostname("");
            });
          }}
        >
          <label className="settings-field site-field">
            <span>{t("Domain")}</span>
            <input value={hostname} placeholder="www.yourbusiness.com" maxLength={253} onChange={(event) => setHostname(event.target.value)} />
          </label>
          <button className="primary-button" type="submit" disabled={busyId === "add" || !hostname.trim()}>
            {busyId === "add" ? t("Adding…") : t("Add domain")}
          </button>
        </form>
      ) : null}
      {error ? (
        <p className="workspace-save-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
