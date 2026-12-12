// Billing › Expenses: GST on expenses.
//
// Three pieces, kept together because they show the same answer:
//   GstBadge             "GST paid" / "No GST" / "GST?" on an expense
//   ExpenseReceiptModal  a receipt kept natively: its lines, its totals, and a
//                        link back to the original
//   GstRegister          the GST register: one row per business, saying
//                        whether it charges GST. An expense with no receipt of
//                        its own takes its answer from here.
//
// The answer itself is worked out on the server (_shared/expense-gst.mts).
import { useEffect, useState } from "react";
import { ExternalLink, Trash2, X } from "lucide-react";
import { Loading } from "../shared/Loading";
import { t, tn } from "../../lib/i18n";
import { formatMoney } from "../../lib/money";
import type { BillingExpenseGst, BillingExpenseReceipt, BillingGstVendor } from "./types";

const BASIS_LABEL: Record<string, string> = {
  manual: t("you set this"),
  receipt: t("from a receipt"),
  register: t("from the GST register"),
  transaction: t("from the bank wording"),
  unknown: t("nothing to go on yet"),
  nz_registered: t("NZ business, GST registered"),
  overseas: t("overseas, no NZ GST"),
  exempt: t("no GST on this kind of payment"),
};

export function GstBadge({ gst }: { gst: BillingExpenseGst | undefined }) {
  const status = gst?.status || "unknown";
  const label = status === "paid" ? t("GST paid") : status === "none" ? t("No GST") : t("GST?");
  const tone = status === "paid" ? "invoice-status-paid" : status === "none" ? "invoice-status-void" : "invoice-status-sent";
  return (
    <span className={`invoice-status-pill ${tone}`} title={BASIS_LABEL[gst?.basis || "unknown"]}>
      {label}
    </span>
  );
}

export function ExpenseReceiptModal({ receiptId, onClose }: { receiptId: string; onClose: () => void }) {
  const [receipt, setReceipt] = useState<BillingExpenseReceipt | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/billing/receipts/${encodeURIComponent(receiptId)}`, { credentials: "same-origin", cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("receipt");
        const data = (await response.json()) as { receipt: BillingExpenseReceipt };
        if (!cancelled) setReceipt(data.receipt);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [receiptId]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const money = (value: number) => formatMoney(value, receipt?.currency || "NZD");

  return (
    <div className="details-overlay" role="presentation" onPointerDown={onClose}>
      <aside
        className="details-panel details-modal receipt-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="expense-receipt-title"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <div className="panel-header">
          <span id="expense-receipt-title">
            {receipt ? `${receipt.vendorName}${receipt.receiptNumber ? ` · ${receipt.receiptNumber}` : ""}` : t("Receipt")}
          </span>
          <button className="icon-button small" onClick={onClose} aria-label={t("Close")} type="button">
            <X size={17} />
          </button>
        </div>
        {!receipt && !failed && <Loading what={t("receipt")} />}
        {failed && <p>{t("Could not load this receipt.")}</p>}
        {receipt && (
          <div className="expense-receipt">
            <p className="field-help">
              {receipt.receiptDate}
              {receipt.vendorGstNumber ? ` · ${t("GST number")} ${receipt.vendorGstNumber}` : ""}
              {` · ${receipt.currency}`}
            </p>
            <table className="recent-invoices-table">
              <thead>
                <tr>
                  <th>{t("Item")}</th>
                  <th className="report-num">{t("Qty")}</th>
                  <th className="report-num">{t("Amount")}</th>
                </tr>
              </thead>
              <tbody>
                {receipt.lineItems.map((line, index) => (
                  <tr key={index}>
                    <td>{line.description}</td>
                    <td className="report-num">{line.quantity ?? ""}</td>
                    <td className="report-num">{money(line.amount)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                {receipt.subtotal !== null && (
                  <tr>
                    <td colSpan={2}>{t("Subtotal")}</td>
                    <td className="report-num">{money(receipt.subtotal)}</td>
                  </tr>
                )}
                <tr>
                  <td colSpan={2}>
                    {receipt.gstStatus === "paid" ? t("GST") : receipt.gstStatus === "none" ? t("GST (none charged)") : t("GST (the receipt does not say)")}
                  </td>
                  <td className="report-num">{receipt.gstStatus === "unknown" ? "" : money(receipt.gstAmount)}</td>
                </tr>
                <tr>
                  <td colSpan={2}>
                    <strong>{t("Total")}</strong>
                  </td>
                  <td className="report-num">
                    <strong>{money(receipt.total)}</strong>
                  </td>
                </tr>
              </tfoot>
            </table>
            {receipt.note && <p className="field-help">{receipt.note}</p>}
            {receipt.sourceUrl && (
              <p>
                <a className="outline-button" href={receipt.sourceUrl} target="_blank" rel="noreferrer">
                  <ExternalLink size={15} />
                  {receipt.source === "gmail" ? t("Open the original email") : t("Open the original")}
                </a>
              </p>
            )}
            {receipt.sourceSubject && (
              <p className="field-help">
                {receipt.sourceSender ? `${receipt.sourceSender}: ` : ""}
                {receipt.sourceSubject}
              </p>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}

type RegisterDraft = { id: string; name: string; matchText: string; gstStatus: "paid" | "none"; gstNumber: string; note: string };
type UnknownGroup = { label: string; count: number; total: number };

const EMPTY_DRAFT: RegisterDraft = { id: "", name: "", matchText: "", gstStatus: "paid", gstNumber: "", note: "" };

export function GstRegister({ currency, onChanged, onToast }: { currency: string; onChanged: () => void; onToast: (message: string) => void }) {
  const [vendors, setVendors] = useState<BillingGstVendor[]>([]);
  const [unknown, setUnknown] = useState<UnknownGroup[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [draft, setDraft] = useState<RegisterDraft>(EMPTY_DRAFT);
  const [saving, setSaving] = useState(false);

  async function load() {
    try {
      const response = await fetch("/api/billing/gst-vendors", { credentials: "same-origin", cache: "no-store" });
      if (!response.ok) throw new Error(t("Could not load the GST register."));
      const data = (await response.json()) as { vendors?: BillingGstVendor[]; unknown?: UnknownGroup[] };
      setVendors(Array.isArray(data.vendors) ? data.vendors : []);
      setUnknown(Array.isArray(data.unknown) ? data.unknown : []);
    } catch (error) {
      onToast(error instanceof Error ? error.message : t("Could not load the GST register."));
    } finally {
      setLoaded(true);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function send(method: string, id: string, body?: Record<string, unknown>) {
    const response = await fetch(`/api/billing/gst-vendors${id ? `/${encodeURIComponent(id)}` : ""}`, {
      method,
      credentials: "same-origin",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!response.ok) {
      const data = (await response.json().catch(() => null)) as { message?: string } | null;
      throw new Error(data?.message || t("Could not save the GST register."));
    }
    await load();
    onChanged();
  }

  async function save(body: Record<string, unknown>, id: string) {
    setSaving(true);
    try {
      await send(id ? "PUT" : "POST", id, body);
      setDraft(EMPTY_DRAFT);
    } catch (error) {
      onToast(error instanceof Error ? error.message : t("Could not save the GST register."));
    } finally {
      setSaving(false);
    }
  }

  // Flick the switch on a row. Setting it by hand makes it the coach's own
  // answer, so later receipts no longer change it.
  function flick(vendor: BillingGstVendor, gstStatus: "paid" | "none") {
    if (vendor.gstStatus === gstStatus) return;
    void save({ ...vendor, gstStatus, basis: "manual" }, vendor.id);
  }

  async function remove(vendor: BillingGstVendor) {
    try {
      await send("DELETE", vendor.id);
    } catch (error) {
      onToast(error instanceof Error ? error.message : t("Could not remove the entry."));
    }
  }

  return (
    <>
      <article className="data-card">
        <div className="data-card-header">
          <div>
            <span>{t("GST")}</span>
            <h2>{draft.id ? t("Edit business") : t("Add a business")}</h2>
          </div>
        </div>
        <p className="field-help">
          {t("Say once whether a business charges GST, and every expense from it follows. An expense with its own receipt goes by the receipt.")}
        </p>
        <div className="auto-expense-form">
          <div className="auto-expense-fields">
            <label className="settings-field">
              <span>{t("Business")}</span>
              <input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} placeholder={t("e.g. Bunnings")} />
            </label>
            <label className="settings-field">
              <span>{t("Expense includes the words")}</span>
              <input
                value={draft.matchText}
                onChange={(event) => setDraft({ ...draft, matchText: event.target.value })}
                placeholder={draft.name.trim() || t("As it shows on the bank statement")}
              />
            </label>
            <label className="settings-field">
              <span>{t("GST")}</span>
              <select value={draft.gstStatus} onChange={(event) => setDraft({ ...draft, gstStatus: event.target.value === "none" ? "none" : "paid" })}>
                <option value="paid">{t("Charges GST")}</option>
                <option value="none">{t("No GST")}</option>
              </select>
            </label>
            <label className="settings-field">
              <span>{t("GST number")}</span>
              <input value={draft.gstNumber} onChange={(event) => setDraft({ ...draft, gstNumber: event.target.value })} placeholder={t("Optional")} />
            </label>
            <label className="settings-field">
              <span>{t("Note")}</span>
              <input value={draft.note} onChange={(event) => setDraft({ ...draft, note: event.target.value })} placeholder={t("Optional")} />
            </label>
          </div>
          <div className="service-delete-actions">
            {draft.id && (
              <button className="outline-button" onClick={() => setDraft(EMPTY_DRAFT)} type="button">{t("Cancel")}</button>
            )}
            <button
              className="primary-button"
              disabled={saving || !draft.name.trim()}
              onClick={() =>
                // Editing keeps the row's "skip if it includes" words, which this form does not show.
                void save({ ...draft, excludeTerms: vendors.find((vendor) => vendor.id === draft.id)?.excludeTerms || [], basis: "manual" }, draft.id)
              }
              type="button"
            >
              {saving ? t("Saving...") : t("Save")}
            </button>
          </div>
        </div>
      </article>

      {unknown.length > 0 && (
        <article className="data-card">
          <div className="data-card-header">
            <div>
              <span>{t("GST")}</span>
              <h2>{t("Not yet classified")}</h2>
            </div>
          </div>
          <p className="field-help">{t("Expenses with no receipt and no register entry. No GST is claimed on these until you say.")}</p>
          <table className="recent-invoices-table">
            <tbody>
              {unknown.map((group) => (
                <tr key={group.label}>
                  <td>{group.label}</td>
                  <td>{tn(group.count, "{count} expense", "{count} expenses")}</td>
                  <td>{formatMoney(group.total, currency)}</td>
                  <td style={{ whiteSpace: "nowrap", textAlign: "right" }}>
                    <button className="outline-button" type="button" onClick={() => void save({ name: group.label, matchText: group.label, gstStatus: "paid", basis: "manual" }, "")}>
                      {t("Charges GST")}
                    </button>{" "}
                    <button className="outline-button" type="button" onClick={() => void save({ name: group.label, matchText: group.label, gstStatus: "none", basis: "manual" }, "")}>
                      {t("No GST")}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </article>
      )}

      <article className="data-card">
        <div className="data-card-header">
          <div>
            <span>{t("GST")}</span>
            <h2>{t("GST register")}</h2>
          </div>
        </div>
        {!loaded ? (
          <Loading what={t("GST register")} />
        ) : vendors.length ? (
          <table className="recent-invoices-table">
            <thead>
              <tr>
                <th>{t("Business")}</th>
                <th>{t("GST")}</th>
                <th>{t("Why")}</th>
                <th>{t("Expenses")}</th>
                <th aria-label={t("Actions")} />
              </tr>
            </thead>
            <tbody>
              {vendors.map((vendor) => (
                <tr key={vendor.id}>
                  <td>
                    {vendor.name}
                    <em className="expense-vendor">{vendor.matchText}</em>
                  </td>
                  <td>
                    <select
                      aria-label={t("GST for {name}", { name: vendor.name })}
                      value={vendor.gstStatus}
                      onChange={(event) => flick(vendor, event.target.value === "none" ? "none" : "paid")}
                    >
                      <option value="paid">{t("GST paid")}</option>
                      <option value="none">{t("No GST")}</option>
                    </select>
                  </td>
                  <td>
                    {BASIS_LABEL[vendor.basis] || vendor.basis}
                    {vendor.receiptCount ? ` · ${tn(vendor.receiptCount, "{count} receipt", "{count} receipts")}` : ""}
                    {vendor.gstNumber ? ` · ${vendor.gstNumber}` : ""}
                    {vendor.note && <em className="expense-vendor">{vendor.note}</em>}
                  </td>
                  <td>{vendor.expenseCount}</td>
                  <td style={{ whiteSpace: "nowrap", textAlign: "right" }}>
                    <button
                      className="outline-button"
                      type="button"
                      onClick={() =>
                        setDraft({ id: vendor.id, name: vendor.name, matchText: vendor.matchText, gstStatus: vendor.gstStatus, gstNumber: vendor.gstNumber, note: vendor.note })
                      }
                    >{t("Edit")}</button>{" "}
                    <button className="icon-button small" type="button" aria-label={t("Remove {name}", { name: vendor.name })} onClick={() => void remove(vendor)}>
                      <Trash2 size={16} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p>{t("No businesses in the register yet.")}</p>
        )}
      </article>
    </>
  );
}
