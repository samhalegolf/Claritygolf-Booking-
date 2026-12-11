// What the Clarity Pay card and window share: the figures the server sends
// (clarity-pay-overview.mts) and how a payout is said in words.
import { formatDateForDisplay } from "../../lib/date";
import { formatMoney } from "../../lib/money";
import { t } from "../../lib/i18n";

export type ClarityPayPayout = { amount: number; currency: string; arrivalDate: string; status: string };

export type ClarityPayTransaction = {
  id: string;
  amount: number;
  currency: string;
  created: string;
  status: "paid" | "refunded" | "part_refunded" | "failed" | "pending";
  description: string;
  customer: string;
  method: string;
};

export type ClarityPayOverview = {
  currency: string;
  available: number;
  pending: number;
  nextPayout: ClarityPayPayout | null;
  lastPayout: ClarityPayPayout | null;
  payoutInterval: string;
  transactions: ClarityPayTransaction[];
};

export async function fetchClarityPayOverview(): Promise<ClarityPayOverview> {
  const response = await fetch("/api/stripe-connect/clarity-pay/overview", { credentials: "same-origin" });
  if (!response.ok) throw new Error("overview");
  return (await response.json()) as ClarityPayOverview;
}

function payoutLabel(payout: ClarityPayPayout | null) {
  if (!payout) return t("None on its way");
  return t("{amount} on {date}", {
    amount: formatMoney(payout.amount, payout.currency),
    date: formatDateForDisplay(payout.arrivalDate),
  });
}

/** The three figures both the card and the window lead with. */
export function ClarityPayFigures({ overview }: { overview: ClarityPayOverview }) {
  const next = overview.nextPayout;
  return (
    <dl className="clarity-pay-figures">
      <div>
        <dt>{t("Available")}</dt>
        <dd>{formatMoney(overview.available, overview.currency)}</dd>
      </div>
      <div>
        <dt>{t("Pending")}</dt>
        <dd>{formatMoney(overview.pending, overview.currency)}</dd>
      </div>
      <div>
        <dt>{next || !overview.lastPayout ? t("Next payout") : t("Last payout")}</dt>
        <dd>{payoutLabel(next || overview.lastPayout)}</dd>
      </div>
    </dl>
  );
}
