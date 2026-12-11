// The Clarity Pay card on the Billing dashboard: balance, the next payout and
// the latest card payments, read from the business's Stripe account. Clicking
// it opens the Clarity Pay window, where Stripe's own pages sit inside Clarity.
import { lazy, Suspense, useEffect, useState } from "react";
import { ChevronRight } from "lucide-react";
import { ClarityPayments } from "../shared/ClarityIcons";
import { Loading } from "../shared/Loading";
import { formatMoney } from "../../lib/money";
import { activeLocale } from "../../lib/activeCountry";
import { t } from "../../lib/i18n";
import { ClarityPayFigures, fetchClarityPayOverview } from "./clarityPay";
import type { ClarityPayOverview, ClarityPayTransaction } from "./clarityPay";

const ClarityPayWindow = lazy(() => import("./ClarityPayWindow"));

function statusLabel(status: ClarityPayTransaction["status"]) {
  if (status === "refunded") return t("Refunded");
  if (status === "part_refunded") return t("Part refunded");
  if (status === "failed") return t("Failed");
  if (status === "pending") return t("Pending");
  return "";
}

function when(iso: string) {
  return new Date(iso).toLocaleString(activeLocale(), { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}

export function ClarityPayCard() {
  const [overview, setOverview] = useState<ClarityPayOverview | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);

  function load() {
    fetchClarityPayOverview()
      .then((next) => {
        setOverview(next);
        setFailed(false);
      })
      .catch(() => setFailed(true));
  }
  useEffect(load, []);

  return (
    <>
      <article className="data-card clarity-pay-card" onClick={() => setOpen(true)}>
        <div className="data-card-header">
          <div>
            <span>{t("Clarity Pay")}</span>
            <h2>{t("Your payment account")}</h2>
          </div>
          <button className="outline-button" type="button">
            <ClarityPayments size={16} />
            {t("View all")}
            <ChevronRight size={15} />
          </button>
        </div>
        {!overview && !failed && <Loading what={t("your payment account")} />}
        {!overview && failed && <p>{t("The payment account could not be read.")}</p>}
        {overview && (
          <>
            <ClarityPayFigures overview={overview} />
            <div className="clarity-pay-recent">
              <span>{t("Recent payments")}</span>
              {overview.transactions.length === 0 && <p>{t("No card payments yet.")}</p>}
              <ul>
                {overview.transactions.map((payment) => (
                  <li key={payment.id} className={payment.status === "paid" ? "" : `is-${payment.status}`}>
                    <div>
                      <strong>{payment.description || payment.customer || t("Card payment")}</strong>
                      <span>{[when(payment.created), payment.method, statusLabel(payment.status)].filter(Boolean).join(" · ")}</span>
                    </div>
                    <b>{formatMoney(payment.amount, payment.currency)}</b>
                  </li>
                ))}
              </ul>
            </div>
          </>
        )}
      </article>
      {open && (
        <Suspense fallback={null}>
          <ClarityPayWindow
            overview={overview}
            onClose={() => {
              setOpen(false);
              // A payout made or a schedule changed in the window shows on the card.
              load();
            }}
          />
        </Suspense>
      )}
    </>
  );
}
