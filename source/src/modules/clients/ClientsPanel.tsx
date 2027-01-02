import { Loading } from "../shared/Loading";
// The Clients screen: search, the member filter, the two lists, merge mode and
// the import card.
//
// This is the markup that used to sit inline in App.tsx, given its own chunk
// so the first paint of the workspace does not carry it, and its own loading
// state so an empty list on the way in reads as "loading" rather than "none".
// The search box and the list tab are its own; merge mode and the import card
// stay the workspace's, because the merge review dialog and the Settings
// import card share them.

import type { ChangeEvent, ReactNode } from "react";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Check, GitMerge, Plus, Search, Upload } from "lucide-react";
import { ClarityAddClient, ClarityClientsPlayers, ClarityIntegrations } from "../shared/ClarityIcons";

import type { PeopleImportDiagnostic, Person } from "./clientsModel";
import { t, tn } from "../../lib/i18n";

/** What a row needs. The workspace's ClientSummary carries more; that is fine. */
export type ClientRow = Person & { count: number };

export type ClientsPanelProps<T extends ClientRow> = {
  clients: T[];
  /** True until the list has answered once. Shown only while there is nothing to draw. */
  loading: boolean;
  matchesSearch: (client: T, term: string) => boolean;
  mergeMode: boolean;
  mergeSelection: string[];
  onToggleMergeMode: () => void;
  onToggleMergeSelection: (client: T) => void;
  onReviewMerge: () => void;
  onOpenClient: (client: T) => void;
  onCloseClient: () => void;
  onAddClient: () => void;
  /** The client whose profile is open under its row, or "" for none. */
  openClientId: string;
  /** True while the new-client form is open at the top of the list. */
  addingClient: boolean;
  /** The open profile (or the new-client form), drawn in the list. */
  profile: ReactNode;
  /** Who counts as a member: anyone with notes, video or portal access, or made one by hand. */
  memberIds: Set<string>;
  /** False while notes, videos and portal access are still arriving, so the member list may be short. */
  membersReady: boolean;
  /** Videos a member has sent in that nobody has opened yet, by client id. */
  newVideoCounts: Map<string, number>;
  /** Anything the workspace wants said above the list (videos waiting for an owner). */
  notice: ReactNode;
  importOpen: boolean;
  onToggleImport: () => void;
  importText: string;
  onImportTextChange: (text: string) => void;
  importState: "idle" | "importing" | "imported";
  importPreview: number;
  importDiagnostic: PeopleImportDiagnostic | null;
  onImport: () => void;
  onImportFile: (event: ChangeEvent<HTMLInputElement>) => void;
};

type Membership = "all" | "members" | "non-members";

const MEMBERSHIP_OPTIONS: { id: Membership; label: string }[] = [
  { id: "all", label: t("All") },
  { id: "members", label: t("Members") },
  { id: "non-members", label: t("Non members") },
];

export function ClientsPanel<T extends ClientRow>({
  clients,
  loading,
  matchesSearch,
  mergeMode,
  mergeSelection,
  onToggleMergeMode,
  onToggleMergeSelection,
  onReviewMerge,
  onOpenClient,
  onCloseClient,
  onAddClient,
  openClientId,
  addingClient,
  profile,
  memberIds,
  membersReady,
  newVideoCounts,
  notice,
  importOpen,
  onToggleImport,
  importText,
  onImportTextChange,
  importState,
  importPreview,
  importDiagnostic,
  onImport,
  onImportFile,
}: ClientsPanelProps<T>) {
  const [search, setSearch] = useState("");
  const [listTab, setListTab] = useState<"main" | "external">("main");
  const [membership, setMembership] = useState<Membership>("all");

  const term = search.trim();
  const filtered = useMemo(
    () =>
      clients.filter(
        (client) =>
          (membership === "all" || memberIds.has(client.id) === (membership === "members")) &&
          (!term || matchesSearch(client, term)),
      ),
    [clients, matchesSearch, memberIds, membership, term],
  );
  // External booking clients (created by an inbound Optix booking) live in
  // their own list until merged or moved into the main client list.
  const mainList = useMemo(() => filtered.filter((client) => client.external !== true), [filtered]);
  const externalList = useMemo(() => filtered.filter((client) => client.external === true), [filtered]);
  const list = listTab === "external" ? externalList : mainList;

  // A profile can be opened from elsewhere (the till, Billing, a booking), so
  // the list makes sure its row is actually on show: the right tab, not
  // filtered out by a leftover search, and scrolled into view.
  const openRowRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!openClientId) return;
    const open = clients.find((client) => client.id === openClientId);
    if (!open) return;
    setListTab(open.external === true ? "external" : "main");
    setMembership((current) => (current === "all" || memberIds.has(open.id) === (current === "members") ? current : "all"));
    setSearch((current) => (current.trim() && !matchesSearch(open, current.trim()) ? "" : current));
    const frame = requestAnimationFrame(() => openRowRef.current?.scrollIntoView({ block: "nearest" }));
    return () => cancelAnimationFrame(frame);
    // Only when a different profile opens, not on every list refresh.
  }, [openClientId]);

  return (
    <section className="module-page clients-page">
      <div className="client-toolbar">
        <div className="client-search">
          <Search size={18} />
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t("Search clients")} />
        </div>
        <button
          className={`outline-button import-client-button${importOpen ? " active" : ""}`}
          onClick={onToggleImport}
          aria-label={importOpen ? t("Hide import clients") : t("Import clients")}
          type="button"
        >
          <Upload size={16} />{t("Import")}</button>
        <button
          className={`icon-button merge-clients-button${mergeMode ? " active" : ""}`}
          onClick={onToggleMergeMode}
          aria-label={mergeMode ? t("Cancel merging clients") : t("Merge duplicate clients")}
          title={mergeMode ? t("Cancel merging clients") : t("Merge duplicate clients")}
          type="button"
        >
          <GitMerge size={18} />
        </button>
        <button className="icon-button add-client-button" onClick={onAddClient} aria-label={t("Add client")} title={t("Add client")} type="button">
          <Plus size={18} />
        </button>
      </div>

      {mergeMode && (
        <div className="client-merge-bar">
          <span>
            {mergeSelection.length === 2
              ? t("2 clients selected.")
              : mergeSelection.length === 1
                ? t("Select 1 more client to merge.")
                : t("Select 2 clients to merge.")}
          </span>
          <button className="primary-button" disabled={mergeSelection.length !== 2} onClick={onReviewMerge} type="button">{t("Review merge")}</button>
        </div>
      )}

      {importOpen && (
        <article className="data-card import-card">
          <div className="data-card-header">
            <div>
              <span>{t("Import")}</span>
              <h2>{t("Import clients")}</h2>
            </div>
            <Upload size={24} />
          </div>
          <textarea
            value={importText}
            onChange={(event) => onImportTextChange(event.target.value)}
            placeholder={t("name,email,phone,notes,caddyProfileUrl")}
          />
          <div className="import-actions">
            <div className="import-action-tools">
              <label className="outline-button import-file-button">
                <Upload size={16} />{t("CSV file")}<input accept=".csv,text/csv,text/plain" onChange={onImportFile} type="file" />
              </label>
              <span>{t("{importPreview} ready", { importPreview })}</span>
            </div>
            <button
              className="primary-button"
              onClick={onImport}
              disabled={importState === "importing" || importPreview === 0}
              type="button"
            >
              {importState === "importing" ? t("Importing") : importState === "imported" ? t("Imported") : t("Import")}
            </button>
          </div>
          {importDiagnostic && (
            <div className={`import-diagnostics${importDiagnostic.ok ? "" : " error"}`} role={importDiagnostic.ok ? "status" : "alert"}>
              <strong>{importDiagnostic.message}</strong>
              <span>{t("Endpoint: {endpoint}", { endpoint: importDiagnostic.endpoint })}</span>
              <span>{t("HTTP: {status}", { status: importDiagnostic.status })}</span>
              <span>{t("Imported {imported} · Updated {updated} · Skipped {skipped}", { imported: importDiagnostic.imported, updated: importDiagnostic.updated, skipped: importDiagnostic.skipped })}{importDiagnostic.failed ? t(" · Failed {failed}", { failed: importDiagnostic.failed }) : ""}
              </span>
              {importDiagnostic.errors.map((message) => (
                <em key={message}>{message}</em>
              ))}
            </div>
          )}
        </article>
      )}

      <div className="client-list-tabs" role="tablist" aria-label={t("Client lists")}>
        <button
          className={`outline-button${listTab === "main" ? " active" : ""}`}
          onClick={() => setListTab("main")}
          role="tab"
          aria-selected={listTab === "main"}
          type="button"
        >
          <ClarityClientsPlayers size={16} />{t("Clients ({length})", { length: mainList.length })}</button>
        <button
          className={`outline-button${listTab === "external" ? " active" : ""}`}
          onClick={() => setListTab("external")}
          role="tab"
          aria-selected={listTab === "external"}
          type="button"
        >
          <ClarityIntegrations size={16} />{t("External bookings ({length})", { length: externalList.length })}</button>
      </div>

      {notice}

      <div className="report-section-toggle client-membership-filter" role="group" aria-label={t("Show")}>
        {MEMBERSHIP_OPTIONS.map((option) => (
          <button
            key={option.id}
            type="button"
            className={membership === option.id ? "active" : ""}
            aria-pressed={membership === option.id}
            onClick={() => setMembership(option.id)}
          >
            {option.label}
          </button>
        ))}
        {membership !== "all" && !membersReady && <span className="field-help">{t("Still checking notes and videos…")}</span>}
      </div>

      <div className="client-table">
        {addingClient ? profile : null}
        {list.length ? (
          list.map((client) => {
            const mergeEligible = !client.id.startsWith("appointment-");
            const mergeSelected = mergeSelection.includes(client.id);
            const open = !mergeMode && openClientId === client.id;
            return (
              <Fragment key={client.id}>
              <button
                className={`client-row${mergeMode ? " merge-mode" : ""}${mergeSelected ? " merge-selected" : ""}${open ? " is-open" : ""}`}
                ref={open ? openRowRef : undefined}
                aria-expanded={mergeMode ? undefined : open}
                onClick={() =>
                  mergeMode ? onToggleMergeSelection(client) : open ? onCloseClient() : onOpenClient(client)
                }
                disabled={mergeMode && !mergeEligible}
                title={mergeMode && !mergeEligible ? t("Save this client before merging — it isn't linked to a client record yet.") : undefined}
                type="button"
              >
                {mergeMode && (
                  <span className={`merge-row-check${mergeSelected ? " checked" : ""}`} aria-hidden="true">
                    {mergeSelected ? <Check size={14} /> : null}
                  </span>
                )}
                <div className="client-main">
                  <strong>{client.name}</strong>
                  <span>{client.email || t("No email yet")}</span>
                </div>
                <span className="client-phone">{client.phone || t("No phone")}</span>
                <span className="client-booking-count">{tn(client.count, "{count} booking", "{count} bookings")}
                  {memberIds.has(client.id) && <em>{t("Member")}</em>}
                  {newVideoCounts.get(client.id) ? <em>{t("{count} new", { count: newVideoCounts.get(client.id) ?? 0 })}</em> : null}
                  {(client.caddyProfileId || client.caddyProfileUrl) && <em>{t("Linked to Caddy")}</em>}
                </span>
                <span className="client-row-arrow">{mergeMode ? null : <ArrowRight size={17} />}</span>
              </button>
              {open ? profile : null}
              </Fragment>
            );
          })
        ) : addingClient ? null : loading && !term && listTab === "main" ? (
          <Loading size="panel" what={t("clients")} detail={t("Your client list is on its way.")} />
        ) : listTab === "external" ? (
          <div className="empty-panel compact">
            <ClarityIntegrations size={28} />
            <h2>{t("No external booking clients")}</h2>
            <p>{t("People created by a booking from a connected system appear here until you merge or move them into your clients.")}</p>
          </div>
        ) : term || membership !== "all" ? (
          <div className="empty-panel compact">
            <ClarityClientsPlayers size={28} />
            <h2>{t("No clients found")}</h2>
            <p>{term ? t("Try a different name, email, or phone number.") : membership === "members" ? t("Someone becomes a member with a note, a video or portal access, or when you make them one.") : t("Everyone here is a member.")}</p>
          </div>
        ) : (
          <div className="empty-panel compact">
            <ClarityAddClient size={28} />
            <h2>{t("No clients yet")}</h2>
            <p>{t("Add one with +, import a list, or take a booking.")}</p>
          </div>
        )}
      </div>
    </section>
  );
}
