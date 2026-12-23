// The leads inbox (its own item in the main menu).
//
// Enquiries land here -- from the website's contact form, or added by hand
// after a call or an email -- and move through the stages as the business
// replies, quotes and books. Replying is handed to the device's own apps:
// its mail app, its phone, its messages app.

import { Archive, ArchiveRestore, CalendarPlus, ClipboardPaste, FileText, Mail, Star, MapPin, MessageSquare, Phone, Plus, Trash2, Upload, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { activeLocale } from "../../lib/activeCountry";
import { t } from "../../lib/i18n";
import { readLeadIntake, sharedLeadText } from "./leadIntake";
import { LEAD_STAGES, leadContactLinks, leadSourceLabel, leadStageCounts, leadStageLabel, type Lead, type LeadStage } from "./leadsModel";
import QuoteEditor from "./QuoteEditor";
import { latestQuoteByLead, quoteStatusLabel, type Quote } from "./quoteModel";
import "./leads.css";

type Filter = LeadStage | "all" | "archived";
type Draft = { name: string; phone: string; email: string; address: string; message: string };
const EMPTY_DRAFT: Draft = { name: "", phone: "", email: "", address: "", message: "" };

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { ...init, headers: { "Content-Type": "application/json" } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body?.message || t("Something went wrong. Please try again."));
  return body as T;
}

function receivedOn(iso: string) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleDateString(activeLocale(), { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}

type Props = {
  businessName: string;
  ownEmail: string;
  /** Quotes are part of billing: off for a plan or business type without it. */
  quotesEnabled: boolean;
  /** Take this lead to the calendar to book its job. */
  onBook: (lead: Lead) => void;
};

export default function LeadsPage({ businessName, ownEmail, quotesEnabled, onBook }: Props) {
  const [leads, setLeads] = useState<Lead[]>([]);
  const [loadState, setLoadState] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [openId, setOpenId] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [quotingId, setQuotingId] = useState("");

  const load = useCallback(async () => {
    try {
      const result = await request<{ leads: Lead[] }>("/api/leads");
      setLeads(Array.isArray(result.leads) ? result.leads : []);
      setLoadState("ready");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "");
      setLoadState("error");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!quotesEnabled) return;
    // The leads are the screen; a quote list that will not load only hides the quote buttons' state.
    request<{ quotes: Quote[] }>("/api/billing/quotes")
      .then((result) => setQuotes(Array.isArray(result.quotes) ? result.quotes : []))
      .catch(() => setQuotes([]));
  }, [quotesEnabled]);

  /**
   * The one way in for anything shared, pasted or dropped: read it, and put
   * what was found in the New lead form to be checked. Nothing is saved here.
   */
  const takeIn = useCallback(
    (text: string) => {
      if (!text.trim()) return;
      setDraft(readLeadIntake(text, [ownEmail]));
      setFilter("all");
    },
    [ownEmail],
  );

  // Something shared to Clarity from another app arrives in the address. Take
  // it once, then clear it so a refresh does not bring the form back.
  useEffect(() => {
    const shared = sharedLeadText(window.location.search);
    if (!shared) return;
    takeIn(shared);
    const url = new URL(window.location.href);
    for (const key of ["share-title", "share-text", "share-url"]) url.searchParams.delete(key);
    window.history.replaceState(window.history.state, "", url);
  }, [takeIn]);

  async function takeInFile(file: File | undefined) {
    if (file) takeIn(await file.text());
  }

  async function pasteFromClipboard() {
    try {
      takeIn(await navigator.clipboard.readText());
    } catch {
      setError(t("Clarity couldn't read the clipboard. Paste into the box below instead."));
    }
  }

  const counts = useMemo(() => leadStageCounts(leads), [leads]);
  const quoteByLead = useMemo(() => latestQuoteByLead(quotes), [quotes]);
  const keepQuote = (saved: Quote) => setQuotes((current) => [saved, ...current.filter((quote) => quote.id !== saved.id)]);
  const live = leads.filter((lead) => !lead.archived);
  const shown =
    filter === "archived" ? leads.filter((lead) => lead.archived) : filter === "all" ? live : live.filter((lead) => lead.stage === filter);

  /** Save a change, showing it at once and putting it back if the save fails. */
  async function change(lead: Lead, body: { stage?: LeadStage; archived?: boolean; lead?: Partial<Lead> }) {
    const previous = leads;
    const optimistic = { ...lead, ...body.lead, ...(body.stage ? { stage: body.stage } : {}), ...(body.archived === undefined ? {} : { archived: body.archived }) };
    setLeads((current) => current.map((entry) => (entry.id === lead.id ? optimistic : entry)));
    setError("");
    try {
      const result = await request<{ lead: Lead }>(`/api/leads/${encodeURIComponent(lead.id)}`, { method: "PATCH", body: JSON.stringify(body) });
      setLeads((current) => current.map((entry) => (entry.id === lead.id ? result.lead : entry)));
    } catch (cause) {
      setLeads(previous);
      setError(cause instanceof Error ? cause.message : "");
    }
  }

  /** Ask for a review: emailed for them, or handed to the phone's own messages for a lead with no email. */
  async function requestReview(lead: Lead) {
    const via = lead.email ? "email" : "text";
    setError("");
    try {
      const result = await request<{ lead: Lead; text: string }>(`/api/leads/${encodeURIComponent(lead.id)}/review-request`, {
        method: "POST",
        body: JSON.stringify({ via }),
      });
      setLeads((current) => current.map((entry) => (entry.id === lead.id ? result.lead : entry)));
      if (via === "text") window.location.href = `${leadContactLinks(lead, businessName).text}?&body=${encodeURIComponent(result.text)}`;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "");
    }
  }

  async function remove(lead: Lead) {
    if (!window.confirm(t("Delete the enquiry from {name}? This can't be undone.", { name: lead.name }))) return;
    const previous = leads;
    setLeads((current) => current.filter((entry) => entry.id !== lead.id));
    try {
      await request(`/api/leads/${encodeURIComponent(lead.id)}`, { method: "DELETE" });
    } catch (cause) {
      setLeads(previous);
      setError(cause instanceof Error ? cause.message : "");
    }
  }

  async function addLead() {
    if (!draft) return;
    setSaving(true);
    setError("");
    try {
      const result = await request<{ lead: Lead }>("/api/leads", { method: "POST", body: JSON.stringify({ lead: draft }) });
      setLeads((current) => [result.lead, ...current]);
      setDraft(null);
      setOpenId(result.lead.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "");
    } finally {
      setSaving(false);
    }
  }

  /** Reaching out to a new lead is what makes it "Contacted". */
  function contacted(lead: Lead) {
    if (lead.stage === "lead") void change(lead, { stage: "contacted" });
  }

  const filters: { key: Filter; label: string; count: number }[] = [
    { key: "all", label: t("All"), count: live.length },
    ...LEAD_STAGES.map((stage) => ({ key: stage as Filter, label: leadStageLabel(stage), count: counts[stage] })),
    { key: "archived", label: t("Archived"), count: leads.length - live.length },
  ];

  return (
    <div className="leads-page">
      <div className="leads-header">
        <div className="leads-filters" role="tablist" aria-label={t("Lead stages")}>
          {filters.map((entry) => (
            <button
              aria-selected={filter === entry.key}
              className={`leads-filter ${filter === entry.key ? "is-active" : ""}`}
              key={entry.key}
              onClick={() => setFilter(entry.key)}
              role="tab"
              type="button"
            >
              {entry.label}
              <span>{entry.count}</span>
            </button>
          ))}
        </div>
        <button className="primary-button" onClick={() => setDraft(EMPTY_DRAFT)} type="button">
          <Plus size={16} />
          <span>{t("Add lead")}</span>
        </button>
      </div>

      {error ? <p className="email-status failed" role="alert">{error}</p> : null}

      {draft ? (
        <article className="data-card leads-draft">
          <div className="data-card-header compact">
            <h3>{t("New lead")}</h3>
            <button aria-label={t("Close")} className="icon-button" onClick={() => setDraft(null)} type="button">
              <X size={16} />
            </button>
          </div>
          <div
            className="leads-intake"
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault();
              void takeInFile(event.dataTransfer.files[0]);
            }}
          >
            <textarea
              aria-label={t("Paste an email, message or contact card")}
              onPaste={(event) => {
                event.preventDefault();
                takeIn(event.clipboardData.getData("text/plain"));
              }}
              placeholder={t("Paste an email, message or contact card here and Clarity fills in the details below.")}
              readOnly
              rows={2}
              value=""
            />
            <div className="leads-intake-actions">
              <button className="outline-button" onClick={() => void pasteFromClipboard()} type="button">
                <ClipboardPaste size={16} />
                <span>{t("Paste")}</span>
              </button>
              <label className="outline-button">
                <Upload size={16} />
                <span>{t("Choose a file")}</span>
                <input accept=".vcf,.eml,.txt,text/vcard,text/x-vcard,message/rfc822,text/plain" hidden onChange={(event) => void takeInFile(event.target.files?.[0])} type="file" />
              </label>
            </div>
          </div>
          <div className="service-form-grid">
            {(
              [
                ["name", t("Name"), "name", "text"],
                ["phone", t("Phone"), "tel", "tel"],
                ["email", t("Email"), "email", "email"],
                ["address", t("Address"), "street-address", "text"],
              ] as const
            ).map(([key, label, autoComplete, type]) => (
              <label className="settings-field" key={key}>
                <span>{label}</span>
                <input autoComplete={autoComplete} onChange={(event) => setDraft({ ...draft, [key]: event.target.value })} type={type} value={draft[key]} />
              </label>
            ))}
          </div>
          <label className="settings-field">
            <span>{t("What they asked for")}</span>
            <textarea onChange={(event) => setDraft({ ...draft, message: event.target.value })} value={draft.message} />
          </label>
          <button
            className="primary-button"
            disabled={saving || !draft.name.trim() || !(draft.phone.trim() || draft.email.trim())}
            onClick={() => void addLead()}
            type="button"
          >
            {saving ? t("Saving…") : t("Save lead")}
          </button>
        </article>
      ) : null}

      {loadState === "loading" ? <p className="muted">{t("Loading leads…")}</p> : null}
      {loadState === "error" ? (
        <button className="outline-button" onClick={() => void load()} type="button">{t("Try again")}</button>
      ) : null}
      {loadState === "ready" && !shown.length ? (
        <p className="leads-empty">
          {filter === "all"
            ? t("No leads yet. Messages from your website's contact form arrive here, and you can add one by hand after a call or an email.")
            : t("Nothing here.")}
        </p>
      ) : null}

      <div className="leads-list">
        {shown.map((lead) => {
          const links = leadContactLinks(lead, businessName);
          const open = openId === lead.id;
          return (
            <article className={`data-card lead-card ${open ? "is-open" : ""}`} key={lead.id}>
              <button aria-expanded={open} className="lead-card-summary" onClick={() => setOpenId(open ? "" : lead.id)} type="button">
                <span className={`lead-stage lead-stage-${lead.stage}`}>{leadStageLabel(lead.stage)}</span>
                <strong>{lead.name || lead.email || lead.phone}</strong>
                <small>{[leadSourceLabel(lead.source), receivedOn(lead.createdAt)].filter(Boolean).join(" · ")}</small>
                {!open && lead.message ? <p>{lead.message}</p> : null}
              </button>

              {open ? (
                <div className="lead-card-body">
                  {lead.message ? <p className="lead-message">{lead.message}</p> : null}
                  <div className="lead-contact">
                    {links.email ? (
                      <a className="outline-button" href={links.email} onClick={() => contacted(lead)}>
                        <Mail size={16} />
                        <span>{t("Email")}</span>
                      </a>
                    ) : null}
                    {links.call ? (
                      <a className="outline-button" href={links.call} onClick={() => contacted(lead)}>
                        <Phone size={16} />
                        <span>{t("Call")}</span>
                      </a>
                    ) : null}
                    {links.text ? (
                      <a className="outline-button" href={links.text} onClick={() => contacted(lead)}>
                        <MessageSquare size={16} />
                        <span>{t("Text")}</span>
                      </a>
                    ) : null}
                  </div>
                  <div className="lead-contact">
                    {lead.stage === "review_requested" ? null : (
                      <button className={lead.stage === "accepted" ? "primary-button" : "outline-button"} onClick={() => onBook(lead)} type="button">
                        <CalendarPlus size={16} />
                        <span>{lead.stage === "booked" ? t("Book again") : t("Book them in")}</span>
                      </button>
                    )}
                    {lead.stage === "booked" || lead.stage === "review_requested" ? (
                      <button className={lead.stage === "booked" ? "primary-button" : "outline-button"} onClick={() => void requestReview(lead)} type="button">
                        <Star size={16} />
                        <span>{lead.stage === "review_requested" ? t("Ask for a review again") : t("Ask for a review")}</span>
                      </button>
                    ) : null}
                  </div>
                  {quotesEnabled ? (
                    quotingId === lead.id ? (
                      <QuoteEditor
                        lead={lead}
                        onDeleted={(removed) => {
                          setQuotes((current) => current.filter((quote) => quote.id !== removed.id));
                          setQuotingId("");
                        }}
                        onLinkShared={() => void load()}
                        onSaved={keepQuote}
                        onSent={(sent) => {
                          keepQuote(sent);
                          setQuotingId("");
                          void load();
                        }}
                        quote={quoteByLead.get(lead.id) ?? null}
                      />
                    ) : (
                      <div className="lead-contact">
                        <button className="outline-button" onClick={() => setQuotingId(lead.id)} type="button">
                          <FileText size={16} />
                          <span>
                            {quoteByLead.has(lead.id)
                              ? t("Quote {number} · {status}", {
                                  number: quoteByLead.get(lead.id)!.quoteNumber,
                                  status: quoteStatusLabel(quoteByLead.get(lead.id)!.status),
                                })
                              : t("Prepare quote")}
                          </span>
                        </button>
                      </div>
                    )
                  ) : null}
                  <div className="lead-details">
                    {lead.email ? <span>{lead.email}</span> : null}
                    {lead.phone ? <span>{lead.phone}</span> : null}
                    {lead.address ? (
                      <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(lead.address)}`} rel="noreferrer" target="_blank">
                        <MapPin size={14} />
                        {lead.address}
                      </a>
                    ) : null}
                  </div>
                  <div className="service-form-grid">
                    <label className="settings-field">
                      <span>{t("Stage")}</span>
                      <select onChange={(event) => void change(lead, { stage: event.target.value as LeadStage })} value={lead.stage}>
                        {LEAD_STAGES.map((stage) => (
                          <option key={stage} value={stage}>{leadStageLabel(stage)}</option>
                        ))}
                      </select>
                    </label>
                    <label className="settings-field">
                      <span>{t("Address")}</span>
                      <input
                        defaultValue={lead.address}
                        key={`address-${lead.updatedAt}`}
                        onBlur={(event) => {
                          if (event.target.value.trim() !== lead.address) void change(lead, { lead: { address: event.target.value.trim() } });
                        }}
                      />
                    </label>
                  </div>
                  <label className="settings-field">
                    <span>{t("Your notes")}</span>
                    <textarea
                      defaultValue={lead.notes}
                      key={`notes-${lead.updatedAt}`}
                      onBlur={(event) => {
                        if (event.target.value.trim() !== lead.notes) void change(lead, { lead: { notes: event.target.value.trim() } });
                      }}
                    />
                  </label>
                  <div className="lead-actions">
                    <button className="outline-button" onClick={() => void change(lead, { archived: !lead.archived })} type="button">
                      {lead.archived ? <ArchiveRestore size={16} /> : <Archive size={16} />}
                      <span>{lead.archived ? t("Restore") : t("Archive")}</span>
                    </button>
                    <button className="danger-button" onClick={() => void remove(lead)} type="button">
                      <Trash2 size={16} />
                      <span>{t("Delete")}</span>
                    </button>
                  </div>
                </div>
              ) : null}
            </article>
          );
        })}
      </div>
    </div>
  );
}
