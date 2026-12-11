/**
 * The Clarity Pay window: what a business sees of its Stripe account without
 * leaving Clarity.
 *
 * Two things are served from here (routes in stripe-connect.mts):
 *
 *   the overview   balance, the next payout and the latest card payments, read
 *                  from Stripe on the business's account and trimmed to what
 *                  the dashboard card shows.
 *   a session      a short-lived pass for Stripe's own embedded pages
 *                  (payments, payouts), which the browser draws inside
 *                  Clarity with Connect.js. Stripe's dashboard itself refuses
 *                  to be framed; these components are the supported way in.
 *
 * Nothing is stored: every look asks Stripe.
 */

import { stripePlatform, stripeRequest, type StripeCredential } from "./stripe.mts";

type StripeObject = Record<string, any>;

export type ClarityPayPayout = {
  /** Major units, like every amount Clarity shows. */
  amount: number;
  currency: string;
  /** The day it reaches the bank, YYYY-MM-DD. */
  arrivalDate: string;
  status: string;
};

export type ClarityPayTransaction = {
  id: string;
  amount: number;
  currency: string;
  /** ISO time the payment was made. */
  created: string;
  status: "paid" | "refunded" | "part_refunded" | "failed" | "pending";
  description: string;
  customer: string;
  /** "Visa ···· 4242", or Stripe's name for the method. */
  method: string;
};

export type ClarityPayOverview = {
  currency: string;
  /** Ready to be paid out. */
  available: number;
  /** Taken, but not yet cleared by Stripe. */
  pending: number;
  /** The payout on its way to the bank, if one is. */
  nextPayout: ClarityPayPayout | null;
  /** The last one that arrived. */
  lastPayout: ClarityPayPayout | null;
  /** How often Stripe pays out when nothing is on its way: daily, weekly, monthly or manual. */
  payoutInterval: string;
  transactions: ClarityPayTransaction[];
};

function major(cents: unknown) {
  return Math.round(Number(cents) || 0) / 100;
}

function isoDay(unixSeconds: unknown) {
  const seconds = Number(unixSeconds) || 0;
  return seconds > 0 ? new Date(seconds * 1000).toISOString().slice(0, 10) : "";
}

/** One currency's total out of a Stripe balance list. */
function balanceIn(entries: unknown, currency: string) {
  return major(
    (Array.isArray(entries) ? entries : [])
      .filter((entry: StripeObject) => String(entry?.currency || "").toUpperCase() === currency)
      .reduce((sum: number, entry: StripeObject) => sum + (Number(entry?.amount) || 0), 0),
  );
}

function payout(raw: StripeObject): ClarityPayPayout {
  return {
    amount: major(raw?.amount),
    currency: String(raw?.currency || "").toUpperCase(),
    arrivalDate: isoDay(raw?.arrival_date),
    status: String(raw?.status || ""),
  };
}

function transactionStatus(charge: StripeObject): ClarityPayTransaction["status"] {
  if (charge?.refunded === true) return "refunded";
  if (Number(charge?.amount_refunded) > 0) return "part_refunded";
  if (charge?.status === "failed") return "failed";
  if (charge?.status === "pending") return "pending";
  return "paid";
}

function methodLabel(charge: StripeObject) {
  const details = (charge?.payment_method_details || {}) as StripeObject;
  const type = String(details.type || "");
  const card = (details[type] || {}) as StripeObject;
  if (card.brand && card.last4) {
    const brand = String(card.brand);
    return `${brand.charAt(0).toUpperCase()}${brand.slice(1)} ···· ${card.last4}`;
  }
  return type.replace(/_/g, " ");
}

function transaction(charge: StripeObject): ClarityPayTransaction {
  const billing = (charge?.billing_details || {}) as StripeObject;
  return {
    id: String(charge?.id || ""),
    amount: major(charge?.amount),
    currency: String(charge?.currency || "").toUpperCase(),
    created: new Date((Number(charge?.created) || 0) * 1000).toISOString(),
    status: transactionStatus(charge),
    description: String(charge?.description || charge?.calculated_statement_descriptor || ""),
    customer: String(billing.name || billing.email || charge?.receipt_email || ""),
    method: methodLabel(charge),
  };
}

/**
 * Stripe's answers, as the card shows them. Pure, so it can be tested without
 * Stripe.
 *
 * The balance is given in the account's own currency. An account can hold
 * others, but a golf business takes one, and a card with four balances on it
 * answers a question nobody asked; the full picture is one click away in the
 * window.
 */
export function shapeClarityPayOverview(input: {
  account: StripeObject;
  balance: StripeObject;
  payouts: StripeObject;
  charges: StripeObject;
}): ClarityPayOverview {
  const available = Array.isArray(input.balance?.available) ? input.balance.available : [];
  const currency = String(input.account?.default_currency || available[0]?.currency || "").toUpperCase();
  const payouts = (Array.isArray(input.payouts?.data) ? input.payouts.data : []) as StripeObject[];
  // Stripe lists newest first. The next one to land is the earliest still travelling.
  const onTheWay = payouts
    .filter((entry) => entry?.status === "pending" || entry?.status === "in_transit")
    .sort((a, b) => (Number(a?.arrival_date) || 0) - (Number(b?.arrival_date) || 0));
  const lastPaid = payouts.find((entry) => entry?.status === "paid");
  return {
    currency,
    available: balanceIn(available, currency),
    pending: balanceIn(input.balance?.pending, currency),
    nextPayout: onTheWay[0] ? payout(onTheWay[0]) : null,
    lastPayout: lastPaid ? payout(lastPaid) : null,
    payoutInterval: String(input.account?.settings?.payouts?.schedule?.interval || ""),
    transactions: ((Array.isArray(input.charges?.data) ? input.charges.data : []) as StripeObject[]).map(transaction),
  };
}

function limit(count: number) {
  return new URLSearchParams({ limit: String(count) });
}

export async function readClarityPayOverview(credential: StripeCredential): Promise<ClarityPayOverview> {
  const [account, balance, payouts, charges] = await Promise.all([
    // The account itself is read as the platform; the rest act on the account.
    stripeRequest({ secret: credential.secret, account: "" }, `accounts/${encodeURIComponent(credential.account)}`),
    stripeRequest(credential, "balance"),
    stripeRequest(credential, "payouts", { params: limit(10) }),
    stripeRequest(credential, "charges", { params: limit(6) }),
  ]);
  return shapeClarityPayOverview({ account, balance, payouts, charges });
}

/**
 * What Stripe's embedded pages may do inside Clarity.
 *
 * Looking is the point. Refunds stay off because Clarity's own refund also
 * hands back Clarity's fee and marks the sale refunded in one step (see
 * refundStripePayment); one made here would do neither straight away.
 * Disputes are answered here, because there is nowhere in Clarity to do it.
 */
export function clarityPaySessionParams(account: string) {
  const params = new URLSearchParams();
  params.set("account", account);
  params.set("components[payments][enabled]", "true");
  params.set("components[payments][features][refund_management]", "false");
  params.set("components[payments][features][dispute_management]", "true");
  params.set("components[payments][features][capture_payments]", "false");
  params.set("components[payouts][enabled]", "true");
  params.set("components[payouts][features][standard_payouts]", "true");
  params.set("components[payouts][features][instant_payouts]", "true");
  params.set("components[payouts][features][edit_payout_schedule]", "true");
  return params;
}

/** A pass for Stripe's embedded pages, and the key Connect.js starts with. */
export async function createClarityPaySession(credential: StripeCredential) {
  const { publishableKey } = stripePlatform(credential.livemode);
  if (!publishableKey) {
    throw Object.assign(new Error("Stripe's pages can't be shown inside Clarity yet."), {
      status: 503,
      code: "STRIPE_PUBLISHABLE_KEY_MISSING",
    });
  }
  const session = await stripeRequest({ secret: credential.secret, account: "" }, "account_sessions", {
    method: "POST",
    params: clarityPaySessionParams(credential.account),
  });
  const clientSecret = String(session?.client_secret || "");
  if (!clientSecret) throw Object.assign(new Error("Stripe did not start a session."), { status: 502 });
  return { clientSecret, publishableKey };
}
