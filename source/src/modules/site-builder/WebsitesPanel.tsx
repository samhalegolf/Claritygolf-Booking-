// Settings › Website, for a business: its websites first, then the builder.
//
// A business has a main website and may add more, each its own site with its
// own pages, address and domains. This lists them; opening one points the
// editor at it (setCoachWebsite) and mounts the ordinary SiteBuilderPanel.
// The way back to the list shows whenever the editor is not full-screen, so
// there are never unsaved changes to lose on the way.

import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, ExternalLink, Globe, Pencil, Plus, Settings2, Trash2 } from "lucide-react";

import { t } from "../../lib/i18n";
import { SettingsGroup } from "../settings/SettingsLayout";
import { Loading } from "../shared/Loading";
import SiteBuilderPanel, { type SiteBuilderPanelProps } from "./SiteBuilderPanel";
import { createWebsite, deleteWebsite, fetchWebsites, setCoachWebsite, updateWebsite, type WebsiteSummary } from "./siteApi";
import { publicSitePath } from "./siteTheme";
import "./site-builder.css";

type Listing = { sites: WebsiteSummary[]; limit: number; businessSlug: string };

export default function WebsitesPanel(props: SiteBuilderPanelProps) {
  const { onToast, editing } = props;
  const [listing, setListing] = useState<Listing | null>(null);
  const [loadError, setLoadError] = useState("");
  // The website open in the builder, or "" for the list.
  const [openId, setOpenId] = useState("");
  const [newName, setNewName] = useState("");
  const [adding, setAdding] = useState(false);
  // The website whose name and address are being changed.
  const [settingsFor, setSettingsFor] = useState<{ id: string; name: string; slug: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    fetchWebsites()
      .then((next) => {
        setListing(next);
        setLoadError("");
      })
      .catch((cause: Error) => setLoadError(cause.message));
  }, []);

  useEffect(load, [load]);
  // Uploads from outside the editor go to the main website again once this is left.
  useEffect(() => () => setCoachWebsite(""), []);

  const nameOf = (site: WebsiteSummary) => site.name || t("Main website");

  function open(site: WebsiteSummary) {
    setCoachWebsite(site.isMain ? "" : site.id);
    setSettingsFor(null);
    setOpenId(site.id);
  }

  function backToList() {
    setCoachWebsite("");
    setOpenId("");
    load();
  }

  async function run(work: () => Promise<void>) {
    setBusy(true);
    try {
      await work();
    } catch (cause) {
      onToast(cause instanceof Error ? cause.message : t("That did not work. Try again in a moment."));
    } finally {
      setBusy(false);
    }
  }

  const add = () =>
    run(async () => {
      const made = await createWebsite(newName);
      setNewName("");
      setAdding(false);
      open(made);
    });

  const saveSettings = () =>
    run(async () => {
      if (!settingsFor || !listing) return;
      const site = listing.sites.find((candidate) => candidate.id === settingsFor.id);
      const saved = await updateWebsite(settingsFor.id, site?.isMain ? { name: settingsFor.name } : { name: settingsFor.name, slug: settingsFor.slug });
      setListing({ ...listing, sites: listing.sites.map((candidate) => (candidate.id === saved.id ? saved : candidate)) });
      setSettingsFor(null);
    });

  const remove = (site: WebsiteSummary) =>
    run(async () => {
      if (!window.confirm(t("Delete {name}? Its pages go for good, and anyone visiting its address finds nothing there.", { name: nameOf(site) }))) return;
      await deleteWebsite(site.id);
      setSettingsFor(null);
      load();
    });

  if (openId) {
    const site = listing?.sites.find((candidate) => candidate.id === openId);
    return (
      <>
        {editing ? null : (
          <div className="site-websites-back">
            <button type="button" className="text-link-button" onClick={backToList}>
              <ArrowLeft size={14} /> {t("All websites")}
            </button>
            {site ? <strong>{nameOf(site)}</strong> : null}
          </div>
        )}
        <SiteBuilderPanel key={openId} {...props} />
      </>
    );
  }

  if (loadError) {
    return (
      <SettingsGroup id="website" icon={Globe} section="website" title={t("Websites")}>
        <div className="integration-error">
          <strong>{t("Something went wrong")}</strong>
          {loadError}
        </div>
      </SettingsGroup>
    );
  }
  if (!listing) {
    return (
      <SettingsGroup id="website" icon={Globe} section="website" title={t("Websites")}>
        <Loading what={t("your websites")} />
      </SettingsGroup>
    );
  }

  const full = listing.sites.length >= listing.limit;

  return (
    <SettingsGroup id="website" icon={Globe} section="website" title={t("Websites")}>
      <p className="settings-note">{t("Every website your business has. Each is its own site, with its own pages, address and domain. Open one to build it.")}</p>
      <ul className="site-websites">
        {listing.sites.map((site) => {
          const path = publicSitePath(listing.businessSlug, undefined, site.slug);
          const status = site.isPublished ? t("Published") : site.started ? t("Draft, not published") : t("Not started");
          const changing = settingsFor?.id === site.id ? settingsFor : null;
          return (
            <li key={site.id} className="site-website">
              <div className="site-website-main">
                <div className="site-website-words">
                  <strong>
                    {nameOf(site)}
                    {site.isMain && site.name ? <em>{t("Main website")}</em> : null}
                  </strong>
                  <span className={`site-page-status${site.isPublished ? " is-live" : ""}`}>{status}</span>
                  <code>{site.domains[0] || `${window.location.host}${path}`}</code>
                  {site.domains.length > 1 ? <small>{site.domains.slice(1).join(", ")}</small> : null}
                </div>
                <div className="site-inline-actions">
                  {site.isPublished ? (
                    <a className="icon-button" href={site.domains[0] ? `https://${site.domains[0]}` : path} target="_blank" rel="noreferrer" aria-label={t("Open the published site")} title={t("Open the published site")}>
                      <ExternalLink size={15} />
                    </a>
                  ) : null}
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={t("Name and address")}
                    title={t("Name and address")}
                    onClick={() => setSettingsFor(changing ? null : { id: site.id, name: site.name, slug: site.slug })}
                  >
                    <Settings2 size={15} />
                  </button>
                  <button type="button" className="primary-button" onClick={() => open(site)}>
                    <Pencil size={15} /> {site.started ? t("Open") : t("Start building")}
                  </button>
                </div>
              </div>
              {changing ? (
                <div className="site-website-settings">
                  <label className="settings-field">
                    <span>{t("Name")}</span>
                    <input value={changing.name} maxLength={80} placeholder={site.isMain ? t("Main website") : ""} onChange={(event) => setSettingsFor({ ...changing, name: event.target.value })} />
                  </label>
                  {site.isMain ? null : (
                    <label className="settings-field">
                      <span>{t("Address")}</span>
                      <input value={changing.slug} maxLength={40} onChange={(event) => setSettingsFor({ ...changing, slug: event.target.value })} />
                      <small>{`${window.location.host}${publicSitePath(listing.businessSlug, undefined, changing.slug || "…")}`}</small>
                    </label>
                  )}
                  <div className="site-inline-actions">
                    <button type="button" className="primary-button" disabled={busy} onClick={() => void saveSettings()}>
                      {t("Save")}
                    </button>
                    <button type="button" className="outline-button" onClick={() => setSettingsFor(null)}>
                      {t("Cancel")}
                    </button>
                    {site.isMain ? null : (
                      <button type="button" className="outline-button site-website-delete" disabled={busy} onClick={() => void remove(site)}>
                        <Trash2 size={14} /> {t("Delete website")}
                      </button>
                    )}
                  </div>
                  {site.isMain ? null : <p className="site-field-help">{t("Changing the address breaks links people already have to this website on Clarity's address. Its own domain keeps working.")}</p>}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      {adding ? (
        <form
          className="site-website-settings"
          onSubmit={(event) => {
            event.preventDefault();
            void add();
          }}
        >
          <label className="settings-field">
            <span>{t("Name of the new website")}</span>
            <input value={newName} maxLength={80} autoFocus onChange={(event) => setNewName(event.target.value)} />
          </label>
          <div className="site-inline-actions">
            <button type="submit" className="primary-button" disabled={busy || !newName.trim()}>
              {t("Create website")}
            </button>
            <button type="button" className="outline-button" onClick={() => setAdding(false)}>
              {t("Cancel")}
            </button>
          </div>
        </form>
      ) : (
        <div className="site-inline-actions">
          <button type="button" className="outline-button" disabled={full} onClick={() => setAdding(true)}>
            <Plus size={15} /> {t("New website")}
          </button>
          {full ? <span className="site-field-help">{t("You have {count} websites, which is the most a business can have.", { count: listing.limit })}</span> : null}
        </div>
      )}
    </SettingsGroup>
  );
}
