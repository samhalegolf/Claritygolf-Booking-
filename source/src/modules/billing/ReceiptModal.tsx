// One payment's receipt, opened from a receipt number or a Paid tag: read it,
// print it, send it again, or follow it to where the money came from.
//
// A till sale and a paid invoice both get one. The receipt is the server's own
// HTML -- the same block the emailed receipt carries -- shown in a frame, so
// what is on screen, on paper and in the customer's inbox cannot disagree.
// When the money came through Stripe, the payment's own page there is one
// click away.
//
// Sending is for a sale: it goes to the address on the sale unless another is
// typed; a different address is a one-off and is not saved anywhere. An
// invoice is sent from the invoice itself, which is one click away too.

import { useEffect, useRef, useState } from "react";
import { Check, ExternalLink, Printer, X } from "lucide-react";
import { ClarityEmail } from "../shared/ClarityIcons";
import { Loading } from "../shared/Loading";
import { postPosJson } from "./posCheckoutPoll";
import { t } from "../../lib/i18n";
import type { PaymentRecord } from "./lessonPayment";

type ReceiptView = { receiptNumber: string; customerEmail: string; html: string; stripeUrl?: string };

export function ReceiptModal({
  record,
  onClose,
  onOpenInvoice,
}: {
  record: PaymentRecord;
  onClose: () => void;
  /** Go to the invoice this receipt is for. Only used for an invoice's receipt. */
  onOpenInvoice?: (invoiceId: string) => void;
}) {
  const receiptPath =
    record.kind === "sale"
      ? `/api/billing/pos/transactions/${encodeURIComponent(record.id)}/receipt`
      : `/api/billing/invoices/${encodeURIComponent(record.id)}/receipt`;
  const [receipt, setReceipt] = useState<ReceiptView | null>(null);
  const [loadState, setLoadState] = useState<"loading" | "loaded" | "error">("loading");
  const [address, setAddress] = useState("");
  const [sendState, setSendState] = useState<"idle" | "sending">("idle");
  const [sentTo, setSentTo] = useState("");
  const [error, setError] = useState("");
  const frame = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    let cancelled = false;
    setLoadState("loading");
    fetch(receiptPath, { credentials: "same-origin", cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("receipt");
        const data = (await response.json()) as ReceiptView;
        if (cancelled) return;
        setReceipt(data);
        setAddress(data.customerEmail || "");
        setLoadState("loaded");
      })
      .catch(() => {
        if (!cancelled) setLoadState("error");
      });
    return () => {
      cancelled = true;
    };
  }, [receiptPath]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  function print() {
    const page = frame.current?.contentWindow;
    if (!page) return;
    page.focus();
    page.print();
  }

  async function send() {
    const to = address.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
      setError(t("Enter a valid email address."));
      return;
    }
    setSendState("sending");
    setError("");
    setSentTo("");
    try {
      const result = (await postPosJson(receiptPath, { email: to })) as { recipient?: string };
      setSentTo(result.recipient || to);
    } catch (sendError) {
      setError(sendError instanceof Error ? sendError.message : t("The receipt could not be sent."));
    } finally {
      setSendState("idle");
    }
  }

  return (
    <div className="details-overlay" role="presentation" onPointerDown={onClose}>
      <aside
        className="details-panel details-modal receipt-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="receipt-modal-title"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <div className="panel-header">
          <span id="receipt-modal-title">{receipt ? `${t("Receipt")} ${receipt.receiptNumber}` : t("Receipt")}</span>
          <button className="icon-button small" onClick={onClose} aria-label={t("Close")} type="button">
            <X size={17} />
          </button>
        </div>
        {loadState === "loading" && <Loading what={t("receipt")} />}
        {loadState === "error" && <p>{t("Could not load this receipt.")}</p>}
        {receipt && (
          <>
            {/* No scripts run in the frame; same-origin only so it can be printed from here. */}
            <iframe
              ref={frame}
              className="receipt-modal-frame"
              sandbox="allow-same-origin allow-modals"
              srcDoc={receipt.html}
              title={`${t("Receipt")} ${receipt.receiptNumber}`}
            />
            <div className="receipt-modal-send">
              {record.kind === "sale" && (
                <>
                  <input
                    type="email"
                    inputMode="email"
                    autoComplete="off"
                    value={address}
                    onChange={(event) => {
                      setAddress(event.target.value);
                      setError("");
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") void send();
                    }}
                    placeholder={t("Customer's email")}
                    aria-label={t("Customer's email")}
                  />
                  <button className="primary-button" disabled={sendState === "sending" || !address.trim()} onClick={() => void send()} type="button">
                    <ClarityEmail size={15} />
                    {sendState === "sending" ? t("Sending...") : t("Send receipt")}
                  </button>
                </>
              )}
              <button className="outline-button" onClick={print} type="button">
                <Printer size={15} />
                {t("Print")}
              </button>
              {record.kind === "invoice" && onOpenInvoice && (
                <button className="outline-button" onClick={() => onOpenInvoice(record.id)} type="button">
                  {t("Open invoice")}
                </button>
              )}
              {receipt.stripeUrl && (
                <a className="outline-button" href={receipt.stripeUrl} target="_blank" rel="noreferrer noopener">
                  {t("View in Stripe")}
                  <ExternalLink size={14} />
                </a>
              )}
            </div>
            {error && <p className="pos-error">{error}</p>}
            {sentTo && (
              <p className="receipt-modal-sent" role="status">
                <Check size={15} />
                {t("Receipt sent to {sentTo}.", { sentTo })}
              </p>
            )}
          </>
        )}
      </aside>
    </div>
  );
}
