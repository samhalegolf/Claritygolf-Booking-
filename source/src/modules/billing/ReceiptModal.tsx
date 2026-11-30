// One sale's receipt, opened from its receipt number: read it, print it, or
// send it again.
//
// The receipt is the server's own HTML -- the same block the emailed receipt
// carries -- shown in a frame, so what is on screen, on paper and in the
// customer's inbox cannot disagree. Sending goes to the address on the sale
// unless another is typed; a different address is a one-off and is not saved
// anywhere.

import { useEffect, useRef, useState } from "react";
import { Check, Printer, X } from "lucide-react";
import { ClarityEmail } from "../shared/ClarityIcons";
import { Loading } from "../shared/Loading";
import { postPosJson } from "./posCheckoutPoll";
import { t } from "../../lib/i18n";

type ReceiptView = { receiptNumber: string; customerEmail: string; html: string };

export function ReceiptModal({ transactionId, onClose }: { transactionId: string; onClose: () => void }) {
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
    fetch(`/api/billing/pos/transactions/${encodeURIComponent(transactionId)}/receipt`, { credentials: "same-origin", cache: "no-store" })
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
  }, [transactionId]);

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
      const result = (await postPosJson(`/api/billing/pos/transactions/${encodeURIComponent(transactionId)}/receipt`, {
        email: to,
      })) as { recipient?: string };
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
              <button className="outline-button" onClick={print} type="button">
                <Printer size={15} />
                {t("Print")}
              </button>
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
