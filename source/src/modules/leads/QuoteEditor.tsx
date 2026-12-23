// Preparing a quote for a lead: priced lines, a note, how long it stands, and
// the deposit asked for to accept it. Saved on the server, which does the
// pricing with the invoice's own maths, then emailed as a PDF.

import { FileText, Link2, Plus, Send, Trash2 } from "lucide-react";
import { useState } from "react";
import { activeLocale } from "../../lib/activeCountry";
import { t } from "../../lib/i18n";
import type { Lead } from "./leadsModel";
import { emptyQuoteLine, quoteLinesFilled, quoteStatusLabel, type Quote, type QuoteLineDraft } from "./quoteModel";

type Props = {
  lead: Lead;
  quote: Quote | null;
  onSaved: (quote: Quote) => void;
  /** After the email has gone: the lead has moved on, so the list is read again. */
  onSent: (quote: Quote) => void;
  onDeleted: (quote: Quote) => void;
  /** The link was copied to send by hand: the lead has moved on, the editor stays open. */
  onLinkShared: () => void;
};

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { ...init, headers: { "Content-Type": "application/json" } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body?.message || t("Something went wrong. Please try again."));
  return body as T;
}

function money(amount: number, currency: string) {
  try {
    return new Intl.NumberFormat(activeLocale(), { style: "currency", currency }).format(amount);
  } catch {
    return amount.toFixed(2);
  }
}

export default function QuoteEditor({ lead, quote, onSaved, onSent, onDeleted, onLinkShared }: Props) {
  const [lines, setLines] = useState<QuoteLineDraft[]>(() =>
    quote?.items.length
      ? quote.items.map((item) => ({ description: item.description, quantity: String(item.quantity), unitPrice: String(item.unitPrice) }))
      : [emptyQuoteLine()],
  );
  const [note, setNote] = useState(quote?.customerNote ?? "");
  const [validUntil, setValidUntil] = useState(quote?.validUntil ?? "");
  const [depositPercent, setDepositPercent] = useState(String(quote?.depositPercent ?? 0));
  const [busy, setBusy] = useState<"" | "saving" | "sending">("");
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  // Anything typed since the last save: the totals and the PDF are the saved quote's.
  const [dirty, setDirty] = useState(!quote);
  const accepted = quote?.status === "accepted";
  const filled = quoteLinesFilled(lines);

  function editLine(index: number, change: Partial<QuoteLineDraft>) {
    setLines((current) => current.map((line, at) => (at === index ? { ...line, ...change } : line)));
    setDirty(true);
  }

  async function save(): Promise<Quote | null> {
    setBusy("saving");
    setError("");
    try {
      const body = {
        leadId: lead.id,
        customerName: lead.name,
        customerEmail: lead.email,
        customerPhone: lead.phone,
        customerAddress: lead.address,
        items: filled.map((line) => ({ description: line.description.trim(), quantity: Number(line.quantity), unitPrice: Number(line.unitPrice) })),
        customerNote: note.trim(),
        validUntil,
        depositPercent: Number(depositPercent) || 0,
      };
      const result = await request<{ quote: Quote }>(quote ? `/api/billing/quotes/${encodeURIComponent(quote.id)}` : "/api/billing/quotes", {
        method: quote ? "PUT" : "POST",
        body: JSON.stringify(body),
      });
      setDirty(false);
      onSaved(result.quote);
      return result.quote;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "");
      return null;
    } finally {
      setBusy("");
    }
  }

  async function send() {
    // What goes out is what is on the screen: unsaved changes are saved first.
    const current = dirty ? await save() : quote;
    if (!current) return;
    setBusy("sending");
    setError("");
    try {
      const result = await request<{ quote: Quote }>(`/api/billing/quotes/${encodeURIComponent(current.id)}/send`, { method: "POST", body: "{}" });
      onSent(result.quote);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "");
    } finally {
      setBusy("");
    }
  }

  // For a lead you would rather text: the quote is opened to the customer and
  // its link goes on the clipboard, ready to paste into a message.
  async function copyLink() {
    const current = dirty ? await save() : quote;
    if (!current) return;
    setError("");
    try {
      const result = await request<{ quote: Quote; quoteUrl: string }>(`/api/billing/quotes/${encodeURIComponent(current.id)}/send`, {
        method: "POST",
        body: JSON.stringify({ linkOnly: true }),
      });
      await navigator.clipboard.writeText(result.quoteUrl);
      onSaved(result.quote);
      setCopied(true);
      onLinkShared();
    } catch (cause) {
      setError(cause instanceof Error && cause.message ? cause.message : t("Could not copy the link."));
    }
  }

  async function remove() {
    if (!quote || !window.confirm(t("Delete quote {number}?", { number: quote.quoteNumber }))) return;
    try {
      await request(`/api/billing/quotes/${encodeURIComponent(quote.id)}`, { method: "DELETE" });
      onDeleted(quote);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "");
    }
  }

  return (
    <div className="quote-editor">
      <div className="quote-editor-heading">
        <strong>{quote ? t("Quote {number}", { number: quote.quoteNumber }) : t("New quote")}</strong>
        {quote ? <span className="lead-stage">{quoteStatusLabel(quote.status)}</span> : null}
      </div>

      {lines.map((line, index) => (
        <div className="quote-line" key={index}>
          <input
            aria-label={t("Line {number} description", { number: index + 1 })}
            className="quote-line-description"
            disabled={accepted}
            onChange={(event) => editLine(index, { description: event.target.value })}
            placeholder={t("What the work or item is")}
            value={line.description}
          />
          <input
            aria-label={t("Line {number} quantity", { number: index + 1 })}
            className="quote-line-number"
            disabled={accepted}
            inputMode="decimal"
            onChange={(event) => editLine(index, { quantity: event.target.value })}
            placeholder={t("Qty")}
            value={line.quantity}
          />
          <input
            aria-label={t("Line {number} price", { number: index + 1 })}
            className="quote-line-number"
            disabled={accepted}
            inputMode="decimal"
            onChange={(event) => editLine(index, { unitPrice: event.target.value })}
            placeholder={t("Price")}
            value={line.unitPrice}
          />
          <button
            aria-label={t("Remove line {number}", { number: index + 1 })}
            className="icon-button small"
            disabled={accepted || lines.length === 1}
            onClick={() => {
              setLines((current) => current.filter((_, at) => at !== index));
              setDirty(true);
            }}
            type="button"
          >
            <Trash2 size={14} />
          </button>
        </div>
      ))}
      {accepted ? null : (
        <button
          className="text-link-button"
          onClick={() => {
            setLines((current) => [...current, emptyQuoteLine()]);
            setDirty(true);
          }}
          type="button"
        >
          <Plus size={14} />
          {t("Add a line")}
        </button>
      )}

      <div className="service-form-grid">
        <label className="settings-field">
          <span>{t("Valid until")}</span>
          <input
            disabled={accepted}
            onChange={(event) => {
              setValidUntil(event.target.value);
              setDirty(true);
            }}
            type="date"
            value={validUntil}
          />
        </label>
        <label className="settings-field">
          <span>{t("Deposit to accept (%)")}</span>
          <input
            disabled={accepted}
            inputMode="decimal"
            onChange={(event) => {
              setDepositPercent(event.target.value);
              setDirty(true);
            }}
            value={depositPercent}
          />
        </label>
      </div>
      <label className="settings-field">
        <span>{t("Note on the quote")}</span>
        <textarea
          disabled={accepted}
          onChange={(event) => {
            setNote(event.target.value);
            setDirty(true);
          }}
          value={note}
        />
      </label>

      {quote && !dirty ? (
        <p className="quote-total">
          <strong>{t("Total {amount}", { amount: money(quote.total, quote.currency) })}</strong>
          <span>
            {quote.taxInclusive
              ? t("includes {amount} tax", { amount: money(quote.taxTotal, quote.currency) })
              : t("{subtotal} plus {amount} tax", { subtotal: money(quote.subtotal, quote.currency), amount: money(quote.taxTotal, quote.currency) })}
          </span>
        </p>
      ) : (
        <p className="field-help">{t("Save the quote to see its total with tax.")}</p>
      )}
      {error ? <p className="email-status failed" role="alert">{error}</p> : null}

      <div className="lead-contact">
        {accepted ? null : (
          <button className="outline-button" disabled={Boolean(busy) || !filled.length || !dirty} onClick={() => void save()} type="button">
            {busy === "saving" ? t("Saving…") : t("Save quote")}
          </button>
        )}
        {quote && !dirty ? (
          <a className="outline-button" href={`/api/billing/quotes/${encodeURIComponent(quote.id)}/pdf`} rel="noreferrer" target="_blank">
            <FileText size={16} />
            <span>{t("View PDF")}</span>
          </a>
        ) : null}
        {accepted ? null : (
          <button
            className="primary-button"
            disabled={Boolean(busy) || !filled.length || !lead.email}
            onClick={() => void send()}
            title={lead.email ? undefined : t("This lead has no email address.")}
            type="button"
          >
            <Send size={16} />
            <span>{busy === "sending" ? t("Sending…") : quote?.status === "sent" && !dirty ? t("Email it again") : t("Email quote")}</span>
          </button>
        )}
        {accepted ? null : (
          <button className="outline-button" disabled={Boolean(busy) || !filled.length} onClick={() => void copyLink()} type="button">
            <Link2 size={16} />
            <span>{copied ? t("Link copied") : t("Copy link to send")}</span>
          </button>
        )}
        {quote && !accepted ? (
          <button className="danger-button" onClick={() => void remove()} type="button">
            <Trash2 size={16} />
            <span>{t("Delete quote")}</span>
          </button>
        ) : null}
      </div>
      {accepted ? <p className="field-help">{t("The customer accepted this quote. Its invoice is in Billing.")}</p> : null}
      {lead.email || accepted ? null : <p className="field-help">{t("This lead has no email address. Copy the link and text it to them instead.")}</p>}
    </div>
  );
}
