// The customer's side of a quote, at /quote/<token>. They read it, accept it,
// and pay the deposit if one is asked for. Nobody signs in.

import { useCallback, useEffect, useState } from "react";
import { activeLocale } from "../../lib/activeCountry";
import { t } from "../../lib/i18n";
import { Loading } from "../shared/Loading";
import "../public-site/publicSite.css";
import "./publicQuote.css";

type PublicQuote = {
  businessName: string;
  logoDataUrl: string;
  contactEmail: string;
  taxName: string;
  quoteNumber: string;
  status: "sent" | "accepted" | "declined";
  expired: boolean;
  customerName: string;
  customerAddress: string;
  items: { description: string; quantity: number; unitPrice: number; lineTotal: number }[];
  taxInclusive: boolean;
  currency: string;
  subtotal: number;
  taxTotal: number;
  total: number;
  customerNote: string;
  validUntil: string;
  depositPercent: number;
  depositAmount: number;
  depositPaid: boolean;
  cardPayments: boolean;
  paymentInstructions: string;
};

function money(amount: number, currency: string) {
  try {
    return new Intl.NumberFormat(activeLocale(), { style: "currency", currency }).format(amount);
  } catch {
    return amount.toFixed(2);
  }
}

export default function PublicQuotePage({ token }: { token: string }) {
  const [quote, setQuote] = useState<PublicQuote | null>(null);
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Back from paying: the payment is recorded a moment after the customer returns.
  const justPaid = new URLSearchParams(window.location.search).get("paid") === "1";
  const base = `/api/public-quote/${encodeURIComponent(token)}`;

  const load = useCallback(async () => {
    const response = await fetch(base);
    if (!response.ok) return setMissing(true);
    setQuote(((await response.json()) as { quote: PublicQuote }).quote);
  }, [base]);

  useEffect(() => {
    void load().catch(() => setMissing(true));
  }, [load]);

  useEffect(() => {
    if (quote) document.title = t("Quote {number} from {businessName}", { number: quote.quoteNumber, businessName: quote.businessName });
  }, [quote]);

  async function accept() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`${base}/accept`, { method: "POST" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.message || t("Something went wrong. Please try again."));
      if (body.payUrl) {
        window.location.assign(body.payUrl);
        return;
      }
      setQuote(body.quote as PublicQuote);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "");
    }
    setBusy(false);
  }

  if (missing) {
    return (
      <div className="public-site-shell">
        <main className="public-site-main">
          <article className="public-legal">
            <h1>{t("Quote not found")}</h1>
            <p>{t("This link is not valid any more. Ask the business to send the quote again.")}</p>
          </article>
        </main>
      </div>
    );
  }
  if (!quote) return <Loading size="screen" label="" />;

  const deposit = quote.depositAmount > 0;
  const depositDue = quote.status === "accepted" && deposit && !quote.depositPaid;
  const cash = (amount: number) => money(amount, quote.currency);

  return (
    <div className="public-site-shell">
      <main className="public-site-main">
        <article className="public-legal public-quote">
          {quote.logoDataUrl ? <img alt="" className="public-quote-logo" src={quote.logoDataUrl} /> : null}
          <p className="public-eyebrow">{quote.businessName}</p>
          <h1>{t("Quote {number}", { number: quote.quoteNumber })}</h1>
          <p>
            {t("For {name}", { name: quote.customerName })}
            {quote.customerAddress ? ` · ${quote.customerAddress}` : ""}
          </p>

          <table className="public-quote-lines">
            <tbody>
              {quote.items.map((line, index) => (
                <tr key={index}>
                  <td>
                    {line.description}
                    {line.quantity !== 1 ? <span className="public-quote-quantity"> × {line.quantity}</span> : null}
                  </td>
                  <td>{cash(quote.taxInclusive ? line.lineTotal : line.quantity * line.unitPrice)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              {quote.taxInclusive ? null : (
                <tr>
                  <td>{quote.taxName || t("Tax")}</td>
                  <td>{cash(quote.taxTotal)}</td>
                </tr>
              )}
              <tr className="public-quote-total">
                <td>{t("Total")}</td>
                <td>{cash(quote.total)}</td>
              </tr>
              {quote.taxInclusive && quote.taxTotal > 0 ? (
                <tr>
                  <td>{t("Includes {taxName}", { taxName: quote.taxName || t("Tax") })}</td>
                  <td>{cash(quote.taxTotal)}</td>
                </tr>
              ) : null}
              {deposit ? (
                <tr>
                  <td>{t("Deposit to accept ({percent}%)", { percent: quote.depositPercent })}</td>
                  <td>{cash(quote.depositAmount)}</td>
                </tr>
              ) : null}
            </tfoot>
          </table>

          {quote.customerNote ? <p className="public-quote-note">{quote.customerNote}</p> : null}
          {quote.validUntil && quote.status === "sent" ? <p className="public-eyebrow">{t("Valid until {date}", { date: quote.validUntil })}</p> : null}

          {quote.status === "accepted" ? (
            <p className="public-quote-status" role="status">
              {quote.depositPaid
                ? t("Accepted and deposit paid. Thank you. {businessName} will be in touch to book the work in.", { businessName: quote.businessName })
                : depositDue && justPaid
                  ? t("Thanks, your payment is on its way through. {businessName} will be in touch to book the work in.", { businessName: quote.businessName })
                  : depositDue
                    ? t("Accepted. A deposit of {amount} is due to confirm it.", { amount: cash(quote.depositAmount) })
                    : t("Accepted. Thank you. {businessName} will be in touch to book the work in.", { businessName: quote.businessName })}
            </p>
          ) : null}
          {quote.status === "declined" ? <p className="public-quote-status">{t("This quote is no longer open.")}</p> : null}
          {quote.expired ? <p className="public-quote-status">{t("This quote has run out. Ask {businessName} for an updated one.", { businessName: quote.businessName })}</p> : null}
          {depositDue && !justPaid && quote.paymentInstructions ? <p className="public-quote-note">{quote.paymentInstructions}</p> : null}
          {error ? <p className="public-quote-error" role="alert">{error}</p> : null}

          <div className="public-quote-actions">
            {quote.status === "sent" && !quote.expired ? (
              <button className="public-quote-accept" disabled={busy} onClick={() => void accept()} type="button">
                {deposit && quote.cardPayments
                  ? t("Accept and pay {amount} deposit", { amount: cash(quote.depositAmount) })
                  : t("Accept quote")}
              </button>
            ) : null}
            {depositDue && !justPaid && quote.cardPayments ? (
              <button className="public-quote-accept" disabled={busy} onClick={() => void accept()} type="button">
                {t("Pay {amount} deposit", { amount: cash(quote.depositAmount) })}
              </button>
            ) : null}
            <a href={`${base}/pdf`} rel="noreferrer" target="_blank">{t("Download PDF")}</a>
          </div>
          {quote.contactEmail ? (
            <p className="public-eyebrow">
              {t("Questions?")} <a href={`mailto:${quote.contactEmail}`}>{quote.contactEmail}</a>
            </p>
          ) : null}
        </article>
      </main>
    </div>
  );
}
