// Stripe payouts, read for accounting only.
//
// A business can connect a Stripe account of its own with a read-only key
// (Integrations › Stripe (accounting)). This has nothing to do with taking
// payments: it never charges, refunds or changes anything in Stripe.
//
// A payout lands in the bank as one amount, with Stripe's fees and any refunds
// already taken out. This reads what each payout was made of and ties it to the
// bank credit it landed as, so the "Money in the bank" report can show the
// sales before fees, with the fees as an expense.
//
//   gross     card sales in the payout
//   fees      what Stripe kept
//   refunds   money sent back to customers
//   amount    what landed: gross - fees - refunds (and any adjustments)
//
// Self-contained like akahu.mts: its own Supabase REST helper, and it owns
// nothing outside stripe_payouts.

import { integrationCredentials } from "./integration-credentials.mts";
import { stripeRequest } from "./stripe.mts";
import { env, nowIso } from "./values.mts";

function round2(value: unknown) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function encodeFilter(value: unknown) {
  return encodeURIComponent(String(value ?? ""));
}

async function supabase(
  table: string,
  options: { method?: string; query?: string; body?: unknown; prefer?: string } = {},
) {
  const url = env("SUPABASE_URL").replace(/\/$/, "");
  const key = env("SUPABASE_SERVICE_ROLE_KEY") || env("SUPABASE_SERVICE_KEY");
  if (!url || !key) throw new Error("Supabase is not configured.");
  const response = await fetch(`${url}/rest/v1/${table}${options.query ? `?${options.query}` : ""}`, {
    method: options.method || "GET",
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      ...(options.prefer ? { Prefer: options.prefer } : {}),
    },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
  const text = await response.text();
  if (!response.ok) {
    throw Object.assign(
      new Error(`Supabase ${options.method || "GET"} ${table} failed ${response.status}: ${text.slice(0, 500)}`),
      { status: 502 },
    );
  }
  return text ? JSON.parse(text) : [];
}

const DAY_MS = 86400000;
/** How far back payouts are read. Akahu holds about a year of bank history. */
const HISTORY_DAYS = 365;
/** New payouts read per run. Each costs at least one more Stripe request, and
 *  the poll has a time limit; the next run carries on where this one stopped. */
const PAYOUTS_PER_RUN = 20;

export type PayoutParts = { gross: number; fees: number; refunds: number };

/**
 * What a payout was made of, from its balance transactions (amounts in cents).
 *
 * Pure. Sales are the money-in lines, refunds the money-out lines that send a
 * sale back, and fees are Stripe's cut of every line plus anything Stripe
 * billed on its own. The payout's own line is not part of what it paid out.
 */
export function payoutParts(lines: Array<Record<string, unknown>>): PayoutParts {
  let gross = 0;
  let fees = 0;
  let refunds = 0;
  for (const line of lines) {
    const type = String(line.type || "");
    if (type === "payout") continue;
    const amount = Number(line.amount) || 0;
    fees += Number(line.fee) || 0;
    if (type === "charge" || type === "payment") gross += amount;
    else if (type.includes("refund")) refunds -= amount;
    else if (type === "stripe_fee" || type === "application_fee") fees -= amount;
  }
  return { gross: round2(gross / 100), fees: round2(fees / 100), refunds: round2(refunds / 100) };
}

type PayoutRow = { id: string; arrival_date: string; amount: number | string; bank_txn_id: string | null };
type BankCredit = { id: string; date: string; amount: number | string; description: string | null };

/**
 * The bank credit each payout landed as.
 *
 * Pure. A credit is the payout when it names Stripe, is for exactly the
 * payout's amount and arrives from two days before Stripe's arrival date to
 * five days after (banks and weekends move it). The name is required: a
 * customer paying the same amount on the same day is not a payout. When several
 * fit, the closest date wins. A credit is only ever given to one payout.
 */
export function matchPayoutsToCredits(payouts: PayoutRow[], credits: BankCredit[]): Map<string, string> {
  const taken = new Set(payouts.map((payout) => payout.bank_txn_id).filter(Boolean) as string[]);
  const matches = new Map<string, string>();
  const day = (value: string) => new Date(`${String(value).slice(0, 10)}T00:00:00Z`).getTime();
  for (const payout of payouts) {
    if (payout.bank_txn_id) continue;
    const arrival = day(payout.arrival_date);
    const amount = round2(payout.amount);
    const fits = credits
      .filter(
        (credit) =>
          !taken.has(credit.id) &&
          /\bstripe\b/i.test(credit.description || "") &&
          Math.abs(round2(credit.amount) - amount) < 0.005,
      )
      .map((credit) => ({ credit, gap: (day(credit.date) - arrival) / DAY_MS }))
      .filter((fit) => fit.gap >= -2 && fit.gap <= 5)
      .sort((a, b) => Math.abs(a.gap) - Math.abs(b.gap));
    if (!fits.length) continue;
    taken.add(fits[0].credit.id);
    matches.set(payout.id, fits[0].credit.id);
  }
  return matches;
}

/** Every balance transaction in one payout. */
async function payoutLines(secret: string, payoutId: string) {
  const lines: Array<Record<string, unknown>> = [];
  let startingAfter = "";
  for (let page = 0; page < 20; page += 1) {
    const params = new URLSearchParams({ payout: payoutId, limit: "100" });
    if (startingAfter) params.set("starting_after", startingAfter);
    const data = await stripeRequest({ secret, account: "" }, "balance_transactions", { params });
    const batch = Array.isArray(data?.data) ? (data.data as Array<Record<string, unknown>>) : [];
    lines.push(...batch);
    if (!data?.has_more || !batch.length) break;
    startingAfter = String(batch[batch.length - 1].id);
  }
  return lines;
}

/** Tie stored payouts that have no bank credit yet to one, where one fits. */
async function linkPayoutsToBank(accountId: string) {
  const since = new Date(Date.now() - (HISTORY_DAYS + 7) * DAY_MS).toISOString().slice(0, 10);
  const [payouts, credits] = (await Promise.all([
    supabase("stripe_payouts", {
      query: `select=id,arrival_date,amount,bank_txn_id&account_id=eq.${encodeFilter(accountId)}&arrival_date=gte.${since}&limit=2000`,
    }),
    supabase("bank_transactions", {
      query: `select=id,date,amount,description&account_id=eq.${encodeFilter(accountId)}&direction=eq.in&status=neq.duplicate&date=gte.${since}&order=date.desc&limit=5000`,
    }),
  ])) as [PayoutRow[], BankCredit[]];
  const matches = matchPayoutsToCredits(payouts, credits);
  for (const [payoutId, bankTxnId] of matches) {
    await supabase("stripe_payouts", {
      method: "PATCH",
      query: `id=eq.${encodeFilter(payoutId)}&account_id=eq.${encodeFilter(accountId)}`,
      body: { bank_txn_id: bankTxnId, updated_at: nowIso() },
    });
  }
  return matches.size;
}

/**
 * Read new payouts for one business and tie them to their bank credits.
 *
 * A paid payout never changes, so each is read once. `connected` is false, and
 * nothing happens, for a business that has not connected Stripe for accounting.
 */
export async function syncStripePayouts(accountId: string) {
  const read = await integrationCredentials(accountId, "stripe-accounting");
  const secret = read("STRIPE_ACCOUNTING_KEY");
  if (!secret) return { connected: false, added: 0, linked: 0, waiting: 0 };

  const since = Math.floor((Date.now() - HISTORY_DAYS * DAY_MS) / 1000);
  const paid: Array<Record<string, any>> = [];
  let startingAfter = "";
  for (let page = 0; page < 10; page += 1) {
    const params = new URLSearchParams({ limit: "100", status: "paid", "arrival_date[gte]": String(since) });
    if (startingAfter) params.set("starting_after", startingAfter);
    const data = await stripeRequest({ secret, account: "" }, "payouts", { params });
    const batch = Array.isArray(data?.data) ? (data.data as Array<Record<string, any>>) : [];
    paid.push(...batch);
    if (!data?.has_more || !batch.length) break;
    startingAfter = String(batch[batch.length - 1].id);
  }

  const stored = (await supabase("stripe_payouts", {
    query: `select=id&account_id=eq.${encodeFilter(accountId)}&limit=5000`,
  })) as Array<{ id: string }>;
  const have = new Set(stored.map((row) => row.id));
  // Newest first, which is how Stripe lists them: recent reports fill first.
  const fresh = paid.filter((payout) => payout?.id && !have.has(String(payout.id)));

  let added = 0;
  for (const payout of fresh.slice(0, PAYOUTS_PER_RUN)) {
    const parts = payoutParts(await payoutLines(secret, String(payout.id)));
    await supabase("stripe_payouts", {
      method: "POST",
      query: "on_conflict=account_id,id",
      prefer: "resolution=merge-duplicates,return=minimal",
      body: [
        {
          account_id: accountId,
          id: String(payout.id),
          arrival_date: new Date(Number(payout.arrival_date) * 1000).toISOString().slice(0, 10),
          amount: round2((Number(payout.amount) || 0) / 100),
          currency: String(payout.currency || "nzd").toUpperCase(),
          ...parts,
          updated_at: nowIso(),
        },
      ],
    });
    added += 1;
  }

  const linked = await linkPayoutsToBank(accountId);
  return { connected: true, added, linked, waiting: Math.max(0, fresh.length - added) };
}

/** The payouts behind a set of bank credits, by bank transaction id. */
export async function payoutsForBankCredits(accountId: string, from: string, to: string) {
  // A payout can land a few days either side of its arrival date.
  const pad = (date: string, days: number) => new Date(new Date(`${date}T00:00:00Z`).getTime() + days * DAY_MS).toISOString().slice(0, 10);
  const rows = (await supabase("stripe_payouts", {
    query: `select=id,bank_txn_id,gross,fees,refunds&account_id=eq.${encodeFilter(accountId)}&bank_txn_id=not.is.null&arrival_date=gte.${pad(from, -7)}&arrival_date=lte.${pad(to, 7)}&limit=5000`,
  })) as Array<{ id: string; bank_txn_id: string; gross: number | string; fees: number | string; refunds: number | string }>;
  return new Map(rows.map((row) => [row.bank_txn_id, { id: row.id, fees: round2(row.fees) }]));
}
