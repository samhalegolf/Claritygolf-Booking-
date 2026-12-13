// Billing › Expenses: GST on expenses.
//
// Two pieces, kept together because they show the same answer:
//   GstBadge             "GST paid" / "No GST" / "GST?" on an expense
//   ExpenseReceiptModal  a receipt kept natively: its lines, its totals, and a
//                        link back to the original
//
// An expense with no receipt of its own takes its answer from its business
// profile (BusinessProfiles.tsx).
//
// The answer itself is worked out on the server (_shared/expense-gst.mts).
import { useEffect, useState } from "react";
import { ExternalLink, X } from "lucide-react";
import { Loading } from "../shared/Loading";
import { t } from "../../lib/i18n";
import { formatMoney } from "../../lib/money";
import type { BillingExpenseGst, BillingExpenseReceipt } from "./types";

const BASIS_LABEL: Record<string, string> = {
  manual: t("you set this"),
  receipt: t("from a receipt"),
  profile: t("from the business profile"),
  transaction: t("from the bank wording"),
  unknown: t("nothing to go on yet"),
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
