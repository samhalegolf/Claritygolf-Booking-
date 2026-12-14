// Akahu (NZ open banking) → bank_transactions ledger sync.
//
// Lands every bank transaction from the connected Akahu accounts into a single
// bank_transactions staging ledger (keyed by the Akahu transaction id, so every
// sync is idempotent). That ledger then fans out to two billing flows:
//   - money OUT (debits)  → expense candidates (billing_expenses)
//   - money IN  (credits) → matched to an invoice (billing_invoices), or
//                           approved as income that has no invoice
//
// Self-contained on purpose (its own Supabase + Akahu REST helpers), same shape
// as stripe-billing.mts — it owns nothing outside bank_transactions (and, for
// the Phase 2 expense fan-out, writes billing_expenses keyed by the Akahu id).

import { integrationCredentials } from "./integration-credentials.mts";
import { randomUUID } from "node:crypto";
import { cleanString, env, nowIso } from "./values.mts";
import { bankExpenseRuleMatches, bankTransactionRuleText, parseExcludeTerms, ruleWords } from "./bank-expense-rules.mts";
import {
  autoApproval,
  businessProfileFromRow,
  businessTag,
  findBusiness,
  type AutoApproval,
  type BankDirection,
  type BusinessProfile,
} from "./business-profiles.mts";

function round2(value: unknown) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function encodeFilter(value: unknown) {
  return encodeURIComponent(String(value ?? ""));
}

function toDateOnly(value: unknown) {
  const parsed = Date.parse(String(value ?? ""));
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed).toISOString().slice(0, 10);
}

function toIso(value: unknown) {
  const parsed = Date.parse(String(value ?? ""));
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed).toISOString();
}

// --- Supabase REST helper (same shape as stripe-billing.mts's) --------------

function supabaseConfig() {
  const url = env("SUPABASE_URL").replace(/\/$/, "");
  const key = env("SUPABASE_SERVICE_ROLE_KEY") || env("SUPABASE_SERVICE_KEY");
  if (!url || !key) throw new Error("Supabase is not configured.");
  return { url, key };
}

async function supabase(
  table: string,
  options: { method?: string; query?: string; body?: unknown; prefer?: string } = {},
) {
  const { url, key } = supabaseConfig();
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

// --- Akahu REST helper ------------------------------------------------------

const AKAHU_BASE = "https://api.akahu.io/v1";
const MAX_PAGES = 100;

// Akahu authenticates server-to-server with two tokens: the app token in the
// X-Akahu-Id header and the user's access token as a Bearer token.
//
// Per business. The tokens are the business's own bank connection, read
// through its credential reader: the original workspace falls back to the
// AKAHU_* env vars it has always used, and no other business ever does -- they
// are somebody else's bank feed.
async function akahuTokens(accountId: string) {
  const read = await integrationCredentials(accountId, "akahu");
  const appToken = read("AKAHU_APP_TOKEN");
  const userToken = read("AKAHU_USER_TOKEN");
  if (!appToken || !userToken) {
    throw Object.assign(new Error("Akahu is not connected for this business. Add its app and user tokens in Integrations › Akahu."), {
      status: 503,
    });
  }
  return { appToken, userToken };
}

async function akahu(accountId: string, path: string, params: Record<string, unknown> = {}) {
  const { appToken, userToken } = await akahuTokens(accountId);
  const url = new URL(`${AKAHU_BASE}${path}`);
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue;
    url.searchParams.append(key, String(value));
  }
  // Bound every Akahu call so a stalled request surfaces as a clear error
  // instead of hanging the whole function until Netlify kills it. 9s keeps us
  // under the function timeout so the error is actually returned to the caller.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  let response: Response;
  try {
    response = await fetch(url.toString(), {
      headers: { "X-Akahu-Id": appToken, Authorization: `Bearer ${userToken}` },
      signal: controller.signal,
    });
  } catch (error) {
    const aborted = (error as { name?: string })?.name === "AbortError";
    throw Object.assign(
      new Error(
        aborted
          ? `Akahu GET ${path} timed out after 9s — no response from api.akahu.io (check token validity / connection).`
          : `Akahu GET ${path} network error: ${error instanceof Error ? error.message : String(error)}`,
      ),
      { status: 504 },
    );
  } finally {
    clearTimeout(timer);
  }
  const text = await response.text();
  if (!response.ok) {
    throw Object.assign(new Error(`Akahu GET ${path} failed ${response.status}: ${text.slice(0, 500)}`), {
      status: 502,
    });
  }
  const body = text ? JSON.parse(text) : {};
  if (body && body.success === false) {
    throw Object.assign(new Error(`Akahu GET ${path} returned success=false: ${cleanString(body.message, "", 300)}`), {
      status: 502,
    });
  }
  return body;
}

type AkahuList = { success?: boolean; items?: Record<string, any>[]; cursor?: { next?: string | null } };

// Akahu list endpoints are cursor-paginated: the response carries cursor.next
// until there are no more pages.
async function akahuPageAll(accountId: string, path: string, params: Record<string, unknown>) {
  const all: Record<string, any>[] = [];
  let cursor = "";
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const body = (await akahu(accountId, path, { ...params, ...(cursor ? { cursor } : {}) })) as AkahuList;
    const items = Array.isArray(body?.items) ? body.items : [];
    all.push(...items);
    const next = body?.cursor?.next;
    if (!next) break;
    cursor = next;
  }
  return all;
}

/** The connected bank accounts (for reference / account selection in the UI). */
export async function listAkahuAccounts(accountId: string) {
  const body = (await akahu(accountId, "/accounts")) as AkahuList;
  return Array.isArray(body?.items) ? body.items : [];
}

// --- Transaction mapping ----------------------------------------------------

// Akahu amount sign: negative = money out (debit), positive = money in (credit).
// That single split is what routes a row to expenses vs reconciliation.
function transactionDirection(amount: number) {
  return amount < 0 ? "out" : "in";
}

export function mapAkahuTransaction(txn: Record<string, any>, accountId: string) {
  const amount = Number(txn?.amount) || 0;
  const meta = txn?.meta || {};
  // Akahu's hash is "<account id>-<digest>". The digest alone is the same when
  // a re-linked connection hands the transaction back under a new account id.
  const akahuAccount = cleanString(txn?._account, "", 120);
  const hash = cleanString(txn?.hash, "", 200);
  const txnHash = akahuAccount && hash.startsWith(`${akahuAccount}-`) ? hash.slice(akahuAccount.length + 1) : hash;
  return {
    id: cleanString(txn?._id, "", 120),
    account_id: accountId,
    akahu_account_id: akahuAccount || null,
    txn_hash: txnHash || null,
    akahu_connection_id: cleanString(txn?._connection, "", 120) || null,
    date: toDateOnly(txn?.date) || nowIso().slice(0, 10),
    posted_at: toIso(txn?.created_at) || toIso(txn?.date),
    amount,
    direction: transactionDirection(amount),
    currency: "NZD",
    description: cleanString(txn?.description, "", 500) || null,
    type: cleanString(txn?.type, "", 60) || null,
    merchant_name: cleanString(txn?.merchant?.name, "", 200) || null,
    // The NZ payment reference fields a payer types when paying an invoice —
    // the key signal for reconciliation.
    category_name: cleanString(txn?.category?.name, "", 200) || null,
    meta_particulars: cleanString(meta?.particulars, "", 120) || null,
    meta_code: cleanString(meta?.code, "", 120) || null,
    meta_reference: cleanString(meta?.reference, "", 120) || null,
    meta_other_account: cleanString(meta?.other_account, "", 200) || null,
    raw_json: txn,
    updated_at: nowIso(),
  };
}

// Upsert on the Akahu id. mapAkahuTransaction deliberately omits status /
// matched_invoice_id / expense_id, so a merge on re-sync refreshes the bank
// data without clobbering a row a coach has already expensed or reconciled.
//
// Then set aside second copies. Re-linking a bank connection gives every
// account a new id and re-issues its recent transactions under new ids, so
// ones already approved or dismissed would come back for review. The database
// function compares against the accounts Akahu lists now and moves the spare
// copy to 'duplicate'. A failure here is thrown on purpose: carrying on would
// let Auto Approve approve the copies.
async function upsertTransactions(accountId: string, rows: Record<string, any>[]) {
  if (!rows.length) return;
  await supabase("bank_transactions", {
    method: "POST",
    query: "on_conflict=id",
    prefer: "resolution=merge-duplicates,return=minimal",
    body: rows,
  });
  const accounts = await listAkahuAccounts(accountId);
  await carryBusinessAllocations(accountId, accounts);
  const liveAccounts = accounts.map((account) => cleanString(account?._id, "", 120)).filter(Boolean);
  if (!liveAccounts.length) return;
  await supabase("rpc/bank_mark_reissued_duplicates", {
    method: "POST",
    body: { p_account_id: accountId, p_live_accounts: liveAccounts },
  });
}

/**
 * Keep a bank account's business allocation across a re-link.
 *
 * A bank account can be allocated to one of the business names used in reports
 * (bank_account_businesses, keyed by Akahu's account id). Re-linking gives the
 * account a new id, so an account Akahu lists now that has no allocation takes
 * the one saved for the same bank account number.
 */
async function carryBusinessAllocations(accountId: string, accounts: Record<string, any>[]) {
  const saved = (await supabase("bank_account_businesses", {
    query: `select=akahu_account_id,bank_account_number,business_id&account_id=eq.${encodeFilter(accountId)}`,
  })) as Array<{ akahu_account_id: string; bank_account_number: string | null; business_id: string }>;
  if (!saved.length) return;
  const have = new Set(saved.map((row) => row.akahu_account_id));
  const carried = accounts.flatMap((account) => {
    const id = cleanString(account?._id, "", 120);
    const number = cleanString(account?.formatted_account, "", 60);
    const match = id && number && !have.has(id) ? saved.find((row) => row.bank_account_number === number) : null;
    return match
      ? [{ account_id: accountId, akahu_account_id: id, bank_account_number: number, business_id: match.business_id }]
      : [];
  });
  if (!carried.length) return;
  await supabase("bank_account_businesses", {
    method: "POST",
    query: "on_conflict=account_id,akahu_account_id",
    prefer: "resolution=merge-duplicates,return=minimal",
    body: carried,
  });
}

/**
 * Backfill / poll: pull transactions from the connected Akahu accounts and
 * upsert them into bank_transactions. `sinceIso` is an ISO date-time (exclusive
 * start); omit it for all available history.
 */
export async function syncAkahuTransactions(accountId: string, sinceIso?: string, untilIso?: string) {
  const params: Record<string, unknown> = {};
  if (sinceIso) params.start = sinceIso;
  if (untilIso) params.end = untilIso;
  const transactions = await akahuPageAll(accountId, "/transactions", params);
  const rows = transactions.map((txn) => mapAkahuTransaction(txn, accountId)).filter((row) => row.id);
  await upsertTransactions(accountId, rows);
  const moneyIn = rows.filter((row) => row.direction === "in").length;
  return {
    ok: true,
    since: sinceIso || null,
    found: transactions.length,
    synced: rows.length,
    moneyIn,
    moneyOut: rows.length - moneyIn,
  };
}

/** Sync a specific set of transaction ids (from a webhook's new_transaction_ids). */
export async function syncAkahuTransactionsByIds(accountId: string, ids: string[]) {
  const rows: Record<string, any>[] = [];
  for (const id of ids.filter(Boolean)) {
    try {
      const body = await akahu(accountId, `/transactions/${encodeURIComponent(id)}`);
      const txn = body?.item || body;
      const row = mapAkahuTransaction(txn, accountId);
      if (row.id) rows.push(row);
    } catch (error) {
      // Skip individual failures; the nightly poll backstops any misses.
      console.error("akahu_tx_fetch_failed", id, error instanceof Error ? error.message : error);
    }
  }
  await upsertTransactions(accountId, rows);
  return { ok: true, requested: ids.length, synced: rows.length };
}

// --- Phase 2: expense fan-out (money-out → billing_expenses) -----------------

/** _account id → account display info, so candidates can show which account. */
export async function getAkahuAccountMap(accountId: string) {
  const accounts = await listAkahuAccounts(accountId);
  const map: Record<string, { name: string | null; type: string | null; formatted: string | null }> = {};
  for (const a of accounts) {
    const id = cleanString(a?._id, "", 120);
    if (id) {
      map[id] = {
        name: cleanString(a?.name, "", 120) || null,
        type: cleanString(a?.type, "", 40) || null,
        formatted: cleanString(a?.formatted_account, "", 60) || null,
      };
    }
  }
  return map;
}

/**
 * Unreviewed money-out transactions, annotated with account name + a suggested
 * category (from Akahu's enrichment). These are the review-first expense
 * candidates the coach approves; nothing is written to billing_expenses until
 * they do.
 */
export async function listBankExpenseCandidates(
  accountId: string,
  opts: { limit?: number; from?: string; to?: string } = {},
) {
  const limit = Math.max(1, Math.min(1000, Number(opts.limit) || 150));
  // Optional date range (YYYY-MM-DD, both ends included), so a period further
  // back than the newest `limit` rows can still be listed.
  const isDate = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
  const range = `${isDate(opts.from) ? `&date=gte.${opts.from}` : ""}${isDate(opts.to) ? `&date=lte.${opts.to}` : ""}`;
  const rows = await supabase("bank_transactions", {
    query: `select=id,date,amount,description,merchant_name,category_name,type,akahu_account_id&account_id=eq.${encodeFilter(accountId)}&direction=eq.out&status=eq.unreviewed${range}&order=date.desc&limit=${limit}`,
  });
  let accMap: Record<string, { name: string | null }> = {};
  try {
    accMap = await getAkahuAccountMap(accountId);
  } catch {
    accMap = {};
  }
  const profiles = await loadBusinessProfiles(accountId);
  return (Array.isArray(rows) ? rows : []).map((r: Record<string, any>) => ({
    id: r.id,
    date: r.date,
    amount: round2(Math.abs(Number(r.amount) || 0)),
    description: r.description,
    merchant: r.merchant_name,
    business: transactionBusinessTag(profiles, r),
    type: r.type,
    suggestedCategory: r.category_name,
    accountId: r.akahu_account_id,
    account: accMap[r.akahu_account_id]?.name || null,
  }));
}

/** The business's profiles, each with its aliases. */
async function loadBusinessProfiles(accountId: string): Promise<BusinessProfile[]> {
  const rows = await supabase("billing_business_profiles", {
    query: `select=*,aliases:billing_business_aliases(id,match_text,exclude_terms,auto_approve,expense_category_id,expense_category_name)&account_id=eq.${encodeFilter(accountId)}`,
  });
  return (Array.isArray(rows) ? rows : []).map(businessProfileFromRow);
}

/** The business a bank transaction belongs to, as a row shows it, or null. */
function transactionBusinessTag(profiles: BusinessProfile[], row: Record<string, any>) {
  const match = findBusiness(profiles, bankTransactionRuleText({ description: row.description, merchant: row.merchant_name }));
  return match ? businessTag(match.profile) : null;
}

type BankExpenseOverrides = {
  categoryId?: string;
  categoryName?: string;
  description?: string;
  vendor?: string;
  note?: string;
};

/** Approve waiting money-out transactions: each gets a billing_expenses row
 *  and moves to 'expensed', in one database statement (bank_approve_expenses).
 *  Only transactions still waiting are taken, so approving the same one twice,
 *  from two tabs or a retried request, does nothing the second time. Returns
 *  the ones this call approved. */
async function approveBankTransactions(accountId: string, txnIds: string[], overrides: BankExpenseOverrides = {}) {
  const ids = Array.from(new Set(txnIds.filter(Boolean).map((id) => String(id))));
  if (!ids.length) return [];
  const rows = await supabase("rpc/bank_approve_expenses", {
    method: "POST",
    body: {
      p_account_id: accountId,
      p_ids: ids,
      p_category_id: cleanString(overrides.categoryId, "", 120) || null,
      p_category_name: cleanString(overrides.categoryName, "", 120) || null,
      p_description: cleanString(overrides.description, "", 600) || null,
      p_vendor: cleanString(overrides.vendor, "", 200) || null,
      p_note: cleanString(overrides.note, "", 400) || null,
    },
  });
  return (Array.isArray(rows) ? rows : []) as { txn_id: string; expense_id: string }[];
}

/** Approve one candidate. */
export async function approveBankExpenseCandidate(accountId: string, txnId: string, overrides: BankExpenseOverrides = {}) {
  const [approved] = await approveBankTransactions(accountId, [txnId], overrides);
  if (approved) return { ok: true, expenseId: approved.expense_id, txnId };
  // Nothing was approved: say why.
  const rows = await supabase("bank_transactions", {
    query: `select=direction,status,expense_id&id=eq.${encodeFilter(txnId)}&account_id=eq.${encodeFilter(accountId)}&limit=1`,
  });
  const txn = Array.isArray(rows) ? rows[0] : null;
  if (!txn) throw Object.assign(new Error("Bank transaction not found."), { status: 404 });
  if (txn.direction !== "out") {
    throw Object.assign(new Error("Only money-out transactions become expenses."), { status: 400 });
  }
  if (txn.status === "expensed") {
    return { ok: true, alreadyExpensed: true, expenseId: txn.expense_id as string, txnId };
  }
  throw Object.assign(new Error("This transaction is no longer waiting for review."), { status: 409 });
}

/** Dismiss a candidate (not a business expense) — it drops out of the list. */
export async function ignoreBankExpenseCandidate(accountId: string, txnId: string) {
  await supabase("bank_transactions", {
    method: "PATCH",
    query: `id=eq.${encodeFilter(txnId)}&account_id=eq.${encodeFilter(accountId)}&status=eq.unreviewed`,
    body: { status: "ignored", updated_at: nowIso() },
  });
  return { ok: true, txnId };
}

/** Dismiss many candidates in one PATCH. Only unreviewed money-out rows for this
 *  account are touched, so already-actioned ids are skipped. */
export async function ignoreManyBankExpenseCandidates(accountId: string, txnIds: string[]) {
  const ids = Array.from(new Set(txnIds.filter(Boolean).map((id) => String(id))));
  if (!ids.length) return { ok: true, dismissed: 0 };
  const inList = ids.map((id) => encodeFilter(id)).join(",");
  const rows = await supabase("bank_transactions", {
    method: "PATCH",
    query: `id=in.(${inList})&account_id=eq.${encodeFilter(accountId)}&direction=eq.out&status=eq.unreviewed&select=id`,
    prefer: "return=representation",
    body: { status: "ignored", updated_at: nowIso() },
  });
  return { ok: true, dismissed: Array.isArray(rows) ? rows.length : 0 };
}

/** Approve many candidates → one billing_expenses row each. `skipped` is the
 *  ids that were not waiting any more (already approved or dismissed). */
export async function approveManyBankExpenseCandidates(
  accountId: string,
  txnIds: string[],
  overrides: { categoryId?: string; categoryName?: string } = {},
) {
  const ids = Array.from(new Set(txnIds.filter(Boolean).map((id) => String(id))));
  const approved = await approveBankTransactions(accountId, ids, overrides);
  return { ok: true, approved: approved.length, skipped: ids.length - approved.length };
}

// --- Auto Approve ------------------------------------------------------------
// A waiting transaction is approved without review, money out as an expense
// and money in as income, when its business profile approves it or an Auto
// Approve keyword matches it: see autoApproval in business-profiles.mts.
//
// The keywords are saved wordings ("golf", "fitness") in bank_expense_rules, a
// table named before it held both directions. A keyword belongs to one
// direction and never matches the other.

export function bankDirection(value: unknown): BankDirection {
  return value === "in" ? "in" : "out";
}

export type BankExpenseRule = {
  id: string;
  label: string;
  matchText: string;
  excludeTerms: string[];
  categoryId: string | null;
  categoryName: string | null;
};

function ruleFromRow(row: Record<string, any>): BankExpenseRule {
  return {
    id: String(row.id),
    label: cleanString(row.label, "", 200),
    matchText: cleanString(row.match_text, "", 500),
    excludeTerms: parseExcludeTerms(row.exclude_terms),
    categoryId: cleanString(row.category_id, "", 120) || null,
    categoryName: cleanString(row.category_name_snapshot, "", 120) || null,
  };
}

export async function listBankRules(accountId: string, direction: BankDirection): Promise<BankExpenseRule[]> {
  const rows = await supabase("bank_expense_rules", {
    query: `select=*&account_id=eq.${encodeFilter(accountId)}&direction=eq.${direction}&order=label.asc`,
  });
  return (Array.isArray(rows) ? rows : []).map(ruleFromRow);
}

/** Create a keyword, or update the one with this id. A keyword keeps the
 *  direction it was created with. */
export async function saveBankRule(accountId: string, direction: BankDirection, input: Record<string, unknown>) {
  const label = cleanString(input.label, "", 200);
  const matchText = ruleWords(cleanString(input.matchText, "", 500)).join(" ");
  if (!label) throw Object.assign(new Error("Give the keyword a label."), { status: 400 });
  if (!matchText) {
    throw Object.assign(new Error("Leave at least one word of the transaction text to match on."), { status: 400 });
  }
  const fields = {
    label,
    match_text: matchText,
    exclude_terms: parseExcludeTerms(input.excludeTerms),
    category_id: cleanString(input.categoryId, "", 120) || null,
    category_name_snapshot: cleanString(input.categoryName, "", 120) || null,
    updated_at: nowIso(),
  };
  const id = cleanString(input.id, "", 120);
  const rows = id
    ? await supabase("bank_expense_rules", {
        method: "PATCH",
        query: `id=eq.${encodeFilter(id)}&account_id=eq.${encodeFilter(accountId)}&direction=eq.${direction}`,
        prefer: "return=representation",
        body: fields,
      })
    : await supabase("bank_expense_rules", {
        method: "POST",
        prefer: "return=representation",
        body: [{ id: randomUUID(), account_id: accountId, direction, ...fields }],
      });
  const row = Array.isArray(rows) ? rows[0] : null;
  if (!row) throw Object.assign(new Error("Keyword not found."), { status: 404 });
  return ruleFromRow(row);
}

export async function deleteBankRule(accountId: string, id: string) {
  await supabase("bank_expense_rules", {
    method: "DELETE",
    query: `id=eq.${encodeFilter(id)}&account_id=eq.${encodeFilter(accountId)}`,
  });
  return { ok: true, id };
}

/** Every transaction in one direction still waiting for review, newest first. */
async function waitingMoney(accountId: string, direction: BankDirection) {
  const all: Record<string, any>[] = [];
  const pageSize = 1000;
  for (let offset = 0; ; offset += pageSize) {
    const rows = (await supabase("bank_transactions", {
      query: `select=id,date,amount,description,merchant_name,type,meta_particulars,meta_code,meta_reference&account_id=eq.${encodeFilter(accountId)}&direction=eq.${direction}&status=eq.unreviewed&order=date.desc,id.asc&limit=${pageSize}&offset=${offset}`,
    })) as Record<string, any>[];
    all.push(...rows);
    if (rows.length < pageSize) break;
  }
  return all;
}

/** What a wording would cover before it is saved: how many waiting
 *  transactions it matches, what they add up to, and the newest few. */
export async function previewBankRule(accountId: string, direction: BankDirection, input: Record<string, unknown>) {
  const rule = {
    matchText: cleanString(input.matchText, "", 500),
    excludeTerms: parseExcludeTerms(input.excludeTerms),
  };
  const matches = (await waitingMoney(accountId, direction)).filter((row) =>
    bankExpenseRuleMatches(rule, bankTransactionRuleText({ description: row.description, merchant: row.merchant_name })),
  );
  return {
    count: matches.length,
    total: round2(matches.reduce((sum, row) => sum + Math.abs(Number(row.amount) || 0), 0)),
    sample: matches.slice(0, 8).map((row) => ({
      id: row.id as string,
      date: row.date as string,
      amount: round2(Math.abs(Number(row.amount) || 0)),
      description: (row.description || row.merchant_name || null) as string | null,
    })),
  };
}

/** The waiting transactions that are approved without review, grouped by
 *  what they are approved as so each group is one write. */
function groupAutoApprovals(
  rows: Record<string, any>[],
  profiles: BusinessProfile[],
  keywords: BankExpenseRule[],
  direction: BankDirection,
) {
  const groups = new Map<string, { approval: AutoApproval; ids: string[] }>();
  for (const row of rows) {
    const text = bankTransactionRuleText({ description: row.description, merchant: row.merchant_name });
    const approval = autoApproval(profiles, keywords, text, direction);
    if (!approval) continue;
    const key = JSON.stringify(approval);
    const group = groups.get(key) || { approval, ids: [] };
    group.ids.push(row.id);
    groups.set(key, group);
  }
  return [...groups.values()];
}

/** Approve every waiting money-out transaction a business profile or a
 *  keyword approves. */
export async function autoApproveBankExpenses(accountId: string) {
  const [profiles, keywords] = await Promise.all([loadBusinessProfiles(accountId), listBankRules(accountId, "out")]);
  if (!keywords.length && !profiles.some((profile) => profile.approveOut !== "off")) return { ok: true, approved: 0 };
  let approved = 0;
  for (const { approval, ids } of groupAutoApprovals(await waitingMoney(accountId, "out"), profiles, keywords, "out")) {
    const done = await approveBankTransactions(accountId, ids, {
      categoryId: approval.categoryId || undefined,
      categoryName: approval.categoryName || undefined,
      vendor: approval.label,
      note: `Imported from bank feed (Akahu) · auto-approved by ${approval.approvedBy}`,
    });
    approved += done.length;
  }
  return { ok: true, approved };
}

// --- Phase 3: native payment reconciliation (money-in → invoices) ------------
// Matches incoming bank credits to open invoices and marks them paid *locally*
// only — nothing is ever pushed back to Stripe. The Stripe invoice sync honours
// the reconciled_locally flag (see stripe-billing.mts) so it can't undo this.

export type ReconcileInvoice = {
  id: string;
  invoice_number: string;
  customer_name: string | null;
  total: number | string;
  amount_paid: number | string;
  status: string;
  issue_date: string;
};

function creditReferenceText(txn: Record<string, any>) {
  return [txn.meta_particulars, txn.meta_code, txn.meta_reference, txn.description]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

export type ScoredMatch = {
  invoice: ReconcileInvoice;
  score: number;
  refMatch: boolean;
  amountMatch: boolean;
  outstanding: number;
};

/** Rank open invoices against one credit. Reference (invoice number in the bank
 *  particulars/code/reference) is the strongest signal; exact amount is next. */
function scoreCreditMatches(txn: Record<string, any>, invoices: ReconcileInvoice[]): ScoredMatch[] {
  const amount = round2(Math.abs(Number(txn.amount) || 0));
  const refText = creditReferenceText(txn);
  const scored: ScoredMatch[] = [];
  for (const inv of invoices) {
    const number = String(inv.invoice_number || "").toLowerCase();
    const total = round2(Number(inv.total) || 0);
    const outstanding = round2(total - (Number(inv.amount_paid) || 0));
    const refMatch = number.length >= 4 && refText.includes(number);
    const amountMatch = (Math.abs(amount - outstanding) < 0.01 && outstanding > 0) || Math.abs(amount - total) < 0.01;
    if (!refMatch && !amountMatch) continue;
    let score = 0;
    if (refMatch) score += 100;
    if (amountMatch) score += 50;
    scored.push({ invoice: inv, score, refMatch, amountMatch, outstanding });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored;
}

// Credits that are money arriving from ourselves, not from a customer: an
// own-account transfer, or a Stripe payout (the daily settlement of card
// takings, which the charge mirror in stripe-billing.mts already books as
// revenue). Their amounts collide with invoice totals like any other credit, so
// without this an unrelated $1,200 payout silently "pays" a $1,200 invoice.
// They stay in the candidate list as suggestions - only auto-apply is blocked.
const PAYOUT_REFERENCE_RE = /\bstripe\b|\bpaypal\b|\bwindcave\b|\bpoli\b|\bafterpay\b/;
const OWN_TRANSFER_RE = /\btransfer (from|to)\b|\binternal transfer\b/;

export function isNonCustomerCredit(txn: Record<string, any>) {
  const text = creditReferenceText(txn);
  if (PAYOUT_REFERENCE_RE.test(text)) return true;
  if (OWN_TRANSFER_RE.test(text)) return true;
  // Akahu's own enrichment: TRANSFER is an internal move between the user's
  // accounts, never a customer paying an invoice.
  if (String(txn.type || "").toUpperCase() === "TRANSFER") return true;
  return false;
}

/** A credit cannot pay an invoice that did not exist when it landed. Compared
 *  on date only (bank dates have no time) and inclusive, so same-day is fine. */
export function creditPostdatesInvoice(txn: Record<string, any>, invoice: ReconcileInvoice) {
  const credit = String(txn.date || "").slice(0, 10);
  const issued = String(invoice.issue_date || "").slice(0, 10);
  if (!credit || !issued) return false;
  return credit >= issued;
}

// An invoice older than this is not paid off by an amount-only guess: a weekly
// rent credit once "paid" a two-year-old invoice for the same sum.
const AMOUNT_ONLY_MATCH_DAYS = 120;

/** A credit landing on or after the invoice's issue date, and not long after. */
export function creditIsSoonAfterInvoice(txn: Record<string, any>, invoice: ReconcileInvoice) {
  if (!creditPostdatesInvoice(txn, invoice)) return false;
  const credit = Date.parse(`${String(txn.date).slice(0, 10)}T00:00:00Z`);
  const issued = Date.parse(`${String(invoice.issue_date).slice(0, 10)}T00:00:00Z`);
  return (credit - issued) / 86400000 <= AMOUNT_ONLY_MATCH_DAYS;
}

/** Auto-apply only when a single unambiguous invoice matches: one reference
 *  hit (invoice numbers are unique), else one and only one exact-amount hit.
 *
 *  A reference hit is trusted on its own - the payer typed our invoice number,
 *  so neither guard below applies. An amount-only hit is a guess, and is only
 *  auto-applied when the credit could actually be this customer paying: not one
 *  of our own payouts/transfers, and landing within a few months of the
 *  invoice being issued. Anything else stays a suggestion to confirm by hand. */
export function pickAutoMatch(txn: Record<string, any>, scored: ScoredMatch[]): ScoredMatch | null {
  const refMatches = scored.filter((s) => s.refMatch);
  if (refMatches.length === 1) return refMatches[0];
  if (refMatches.length === 0) {
    if (isNonCustomerCredit(txn)) return null;
    const amountMatches = scored.filter((s) => s.amountMatch && creditIsSoonAfterInvoice(txn, s.invoice));
    if (amountMatches.length === 1) return amountMatches[0];
  }
  return null;
}

const OPEN_INVOICE_STATUSES = ["draft", "sent", "overdue"];

/** Invoices a bank credit could still be paying. */
async function openInvoices(accountId: string) {
  const invoices = await supabase("billing_invoices", {
    query: `select=id,invoice_number,customer_name,total,amount_paid,status,issue_date&account_id=eq.${encodeFilter(accountId)}&status=in.(${OPEN_INVOICE_STATUSES.join(",")})&reconciled_locally=eq.false&order=issue_date.desc&limit=500`,
  });
  return (Array.isArray(invoices) ? invoices : []) as ReconcileInvoice[];
}

async function fetchReconcileInputs(accountId: string, limit: number) {
  const [credits, invoices] = await Promise.all([
    supabase("bank_transactions", {
      query: `select=id,date,amount,description,merchant_name,meta_particulars,meta_code,meta_reference,akahu_account_id,type,category_name&account_id=eq.${encodeFilter(accountId)}&direction=eq.in&status=eq.unreviewed&order=date.desc&limit=${limit}`,
    }),
    openInvoices(accountId),
  ]);
  return { credits: (Array.isArray(credits) ? credits : []) as Record<string, any>[], invoices };
}

/** Unreviewed credits with their suggested invoice match(es). autoInvoiceId is
 *  set when the match is unambiguous enough to apply without asking. */
export async function listReconcileCandidates(accountId: string, opts: { limit?: number } = {}) {
  const limit = Math.max(1, Math.min(1000, Number(opts.limit) || 200));
  const { credits, invoices } = await fetchReconcileInputs(accountId, limit);
  let accMap: Record<string, { name: string | null }> = {};
  try {
    accMap = await getAkahuAccountMap(accountId);
  } catch {
    accMap = {};
  }
  const profiles = await loadBusinessProfiles(accountId);
  return credits.map((txn) => {
    const scored = scoreCreditMatches(txn, invoices);
    const auto = pickAutoMatch(txn, scored);
    return {
      id: txn.id,
      date: txn.date,
      amount: round2(Math.abs(Number(txn.amount) || 0)),
      description: txn.description,
      merchant: txn.merchant_name,
      business: transactionBusinessTag(profiles, txn),
      account: accMap[txn.akahu_account_id]?.name || null,
      reference: [txn.meta_particulars, txn.meta_code, txn.meta_reference].filter(Boolean).join(" ") || null,
      // Akahu's enrichment (same signals the expense review uses): the txn type
      // (e.g. TRANSFER for internal moves) and category, so the reconcile list
      // can be filtered - internal transfers aren't customer payments.
      type: cleanString(txn.type, "", 60) || null,
      category: cleanString(txn.category_name, "", 200) || null,
      autoInvoiceId: auto?.invoice.id || null,
      suggestions: scored.slice(0, 4).map((s) => ({
        invoiceId: s.invoice.id,
        invoiceNumber: s.invoice.invoice_number,
        customer: s.invoice.customer_name,
        total: round2(Number(s.invoice.total) || 0),
        outstanding: s.outstanding,
        refMatch: s.refMatch,
        amountMatch: s.amountMatch,
      })),
    };
  });
}

/** Mark an invoice paid from a bank credit — NATIVE ONLY, never touches Stripe.
 *  Sets reconciled_locally so the Stripe sync won't revert it. */
export async function applyReconciliation(accountId: string, txnId: string, invoiceId: string) {
  const [txnRows, invRows] = await Promise.all([
    supabase("bank_transactions", {
      query: `select=*&id=eq.${encodeFilter(txnId)}&account_id=eq.${encodeFilter(accountId)}&limit=1`,
    }),
    supabase("billing_invoices", {
      query: `select=*&id=eq.${encodeFilter(invoiceId)}&account_id=eq.${encodeFilter(accountId)}&limit=1`,
    }),
  ]);
  const txn = Array.isArray(txnRows) ? txnRows[0] : null;
  const invoice = Array.isArray(invRows) ? invRows[0] : null;
  if (!txn) throw Object.assign(new Error("Bank transaction not found."), { status: 404 });
  if (txn.direction !== "in") {
    throw Object.assign(new Error("Only money-in transactions reconcile to invoices."), { status: 400 });
  }
  if (!invoice) throw Object.assign(new Error("Invoice not found."), { status: 404 });

  // One credit pays one thing, once. A credit already matched, approved as
  // income or dismissed is not counted again, and an invoice that is already
  // paid takes no more money.
  if (txn.status !== "unreviewed") {
    throw Object.assign(new Error("This bank transaction has already been dealt with."), { status: 409 });
  }
  const credit = round2(Math.abs(Number(txn.amount) || 0));
  const total = round2(Number(invoice.total) || 0);
  const alreadyPaid = round2(Number(invoice.amount_paid) || 0);
  if (!OPEN_INVOICE_STATUSES.includes(invoice.status) || (total > 0 && alreadyPaid + 0.01 >= total)) {
    throw Object.assign(new Error(`Invoice ${invoice.invoice_number} is already paid.`), { status: 409 });
  }
  const newPaid = round2(Math.min(total, alreadyPaid + credit));
  const paidAt = txn.posted_at || (txn.date ? new Date(`${txn.date}T00:00:00Z`).toISOString() : nowIso());
  const nowPaid = newPaid + 0.01 >= total;

  // Claim the credit first, and only if it is still waiting: two runs at once
  // (a bank webhook and the page) cannot both use it. The database refuses the
  // match if other credits already cover the invoice, and sets a re-issued
  // copy of a credit that is already counted aside as a duplicate.
  const claimed = await supabase("bank_transactions", {
    method: "PATCH",
    query: `id=eq.${encodeFilter(txnId)}&account_id=eq.${encodeFilter(accountId)}&status=eq.unreviewed&select=id,status`,
    prefer: "return=representation",
    body: { status: "reconciled", matched_invoice_id: invoiceId, updated_at: nowIso() },
  });
  if (!Array.isArray(claimed) || claimed[0]?.status !== "reconciled") {
    throw Object.assign(new Error("This bank transaction has already been dealt with."), { status: 409 });
  }
  try {
    await supabase("billing_invoices", {
      method: "PATCH",
      query: `id=eq.${encodeFilter(invoiceId)}&account_id=eq.${encodeFilter(accountId)}`,
      body: {
        amount_paid: newPaid,
        status: nowPaid ? "paid" : invoice.status,
        paid_at: nowPaid ? paidAt : invoice.paid_at,
        reconciled_locally: true,
        reconciled_bank_txn_id: txnId,
        updated_at: nowIso(),
      },
    });
  } catch (error) {
    // The invoice was not marked paid, so the credit goes back to waiting.
    await supabase("bank_transactions", {
      method: "PATCH",
      query: `id=eq.${encodeFilter(txnId)}&account_id=eq.${encodeFilter(accountId)}&status=eq.reconciled`,
      body: { status: "unreviewed", matched_invoice_id: null, updated_at: nowIso() },
    });
    throw error;
  }
  return { ok: true, txnId, invoiceId, invoiceNumber: invoice.invoice_number, amountPaid: newPaid, paid: nowPaid };
}

/** Dismiss a credit that isn't a customer payment (an internal transfer, etc). */
export async function ignoreReconcileCandidate(accountId: string, txnId: string) {
  await supabase("bank_transactions", {
    method: "PATCH",
    query: `id=eq.${encodeFilter(txnId)}&account_id=eq.${encodeFilter(accountId)}&status=eq.unreviewed`,
    body: { status: "ignored", updated_at: nowIso() },
  });
  return { ok: true, txnId };
}

/** Auto-apply every unambiguous match (user chose "auto everything", guarded to
 *  single-candidate matches so it never guesses between two invoices). */
// maxApplies caps how many matches one call commits so it never blows the
// function timeout — the caller loops (or the next webhook/poll continues). The
// unmatched backlog is cheap to re-scan; only the per-match writes are costly.
export async function autoReconcileCredits(accountId: string, maxApplies = 40) {
  const candidates = await listReconcileCandidates(accountId);
  const matchable = candidates.filter((candidate) => candidate.autoInvoiceId);
  let autoApplied = 0;
  // The matches were worked out before any was applied, so two credits of the
  // same amount can both point at one invoice. Only the first gets it.
  const usedInvoices = new Set<string>();
  for (const candidate of matchable) {
    if (autoApplied >= maxApplies) break;
    const invoiceId = candidate.autoInvoiceId as string;
    if (usedInvoices.has(invoiceId)) continue;
    usedInvoices.add(invoiceId);
    try {
      await applyReconciliation(accountId, candidate.id, invoiceId);
      autoApplied += 1;
    } catch (error) {
      console.error("auto_reconcile_failed", candidate.id, error instanceof Error ? error.message : error);
    }
  }
  return {
    ok: true,
    candidates: candidates.length,
    matchable: matchable.length,
    autoApplied,
    remaining: matchable.length - autoApplied,
  };
}

// --- Money in with no invoice: income -----------------------------------------
// A credit that is not paying an invoice (a Stripe payout of card takings, a
// range paying for coaching, interest) is approved as income: it moves to
// 'income' and keeps who it was from and its category. It is counted by the
// "Money in the bank" report, which reads bank credits instead of invoices.

type BankIncomeDetails = { categoryId?: string; label?: string };

/** The income category's id and name, or none for Uncategorised. */
async function incomeCategorySnapshot(accountId: string, categoryId: unknown) {
  const id = cleanString(categoryId, "", 120);
  if (!id) return { income_category_id: null, income_category_name: null };
  const rows = await supabase("billing_income_categories", {
    query: `select=id,name&id=eq.${encodeFilter(id)}&account_id=eq.${encodeFilter(accountId)}&limit=1`,
  });
  const row = Array.isArray(rows) ? rows[0] : null;
  if (!row) throw Object.assign(new Error("Income category not found."), { status: 400 });
  return { income_category_id: row.id as string, income_category_name: row.name as string };
}

/** Move waiting money-in transactions to another bucket, a batch per request
 *  so a long id list never outgrows a URL. Only rows still 'unreviewed' are
 *  touched, so doing it twice does nothing the second time. Returns how many. */
async function moveWaitingCredits(accountId: string, txnIds: string[], body: Record<string, unknown>) {
  const ids = Array.from(new Set(txnIds.filter(Boolean).map((id) => String(id))));
  let moved = 0;
  for (let start = 0; start < ids.length; start += 100) {
    const inList = ids.slice(start, start + 100).map((id) => encodeFilter(id)).join(",");
    const rows = await supabase("bank_transactions", {
      method: "PATCH",
      query: `id=in.(${inList})&account_id=eq.${encodeFilter(accountId)}&direction=eq.in&status=eq.unreviewed&select=id`,
      prefer: "return=representation",
      body: { ...body, updated_at: nowIso() },
    });
    moved += Array.isArray(rows) ? rows.length : 0;
  }
  return { moved, skipped: ids.length - moved };
}

/** Approve waiting credits as income. `skipped` is the ones no longer waiting. */
export async function approveBankIncome(accountId: string, txnIds: string[], details: BankIncomeDetails = {}) {
  const category = await incomeCategorySnapshot(accountId, details.categoryId);
  const { moved, skipped } = await moveWaitingCredits(accountId, txnIds, {
    status: "income",
    income_label: cleanString(details.label, "", 200) || null,
    ...category,
  });
  return { ok: true, approved: moved, skipped };
}

/** Dismiss many waiting credits (transfers between your own accounts, etc). */
export async function ignoreManyReconcileCandidates(accountId: string, txnIds: string[]) {
  const { moved } = await moveWaitingCredits(accountId, txnIds, { status: "ignored" });
  return { ok: true, dismissed: moved };
}

/** Credits approved as income, newest first: the income log. */
export async function listBankIncome(accountId: string, opts: { limit?: number } = {}) {
  const limit = Math.max(1, Math.min(1000, Number(opts.limit) || 200));
  const rows = await supabase("bank_transactions", {
    query: `select=id,date,amount,description,merchant_name,income_label,income_category_name&account_id=eq.${encodeFilter(accountId)}&direction=eq.in&status=eq.income&order=date.desc&limit=${limit}`,
  });
  const profiles = await loadBusinessProfiles(accountId);
  return (Array.isArray(rows) ? rows : []).map((row: Record<string, any>) => ({
    id: row.id as string,
    date: row.date as string,
    amount: round2(Math.abs(Number(row.amount) || 0)),
    description: (row.description || row.merchant_name || null) as string | null,
    business: transactionBusinessTag(profiles, row),
    label: (row.income_label || null) as string | null,
    categoryName: (row.income_category_name || null) as string | null,
  }));
}

/** Undo an income approval: the credit goes back to waiting for review. */
export async function unapproveBankIncome(accountId: string, txnId: string) {
  await supabase("bank_transactions", {
    method: "PATCH",
    query: `id=eq.${encodeFilter(txnId)}&account_id=eq.${encodeFilter(accountId)}&status=eq.income`,
    body: {
      status: "unreviewed",
      income_label: null,
      income_category_id: null,
      income_category_name: null,
      updated_at: nowIso(),
    },
  });
  return { ok: true, txnId };
}

/** Approve as income every waiting credit a business profile or a keyword
 *  approves.
 *
 *  Runs after autoReconcileCredits, and still leaves alone any credit that has
 *  one clear invoice to pay: that one belongs to the invoice, and approving it
 *  as income would leave the invoice showing unpaid. */
export async function autoApproveBankIncome(accountId: string) {
  const [profiles, keywords] = await Promise.all([loadBusinessProfiles(accountId), listBankRules(accountId, "in")]);
  if (!keywords.length && !profiles.some((profile) => profile.approveIn !== "off")) return { ok: true, approved: 0 };
  const [waiting, invoices] = await Promise.all([waitingMoney(accountId, "in"), openInvoices(accountId)]);
  const forIncome = waiting.filter((row) => !pickAutoMatch(row, scoreCreditMatches(row, invoices)));
  let approved = 0;
  for (const { approval, ids } of groupAutoApprovals(forIncome, profiles, keywords, "in")) {
    const done = await approveBankIncome(accountId, ids, { categoryId: approval.categoryId || undefined, label: approval.label });
    approved += done.approved;
  }
  return { ok: true, approved };
}

// --- Reports: are the bank records for a date range all in? ------------------

/** Every stored bank transaction dated inside the range (re-issued spare
 *  copies aside). */
async function bankRowsInRange(accountId: string, start: string, end: string) {
  const all: Array<{ id: string; direction: string; status: string }> = [];
  const pageSize = 1000;
  for (let offset = 0; ; offset += pageSize) {
    const rows = (await supabase("bank_transactions", {
      query: `select=id,direction,status&account_id=eq.${encodeFilter(accountId)}&date=gte.${encodeFilter(start)}&date=lte.${encodeFilter(end)}&status=neq.duplicate&order=id.asc&limit=${pageSize}&offset=${offset}`,
    })) as Array<{ id: string; direction: string; status: string }>;
    all.push(...rows);
    if (rows.length < pageSize) break;
  }
  return all;
}

/**
 * Make sure a report's date range has everything the bank has for it, then
 * say what was found.
 *
 * Asks the bank for the whole range again (a day wider at each end, so the
 * time zone cannot clip it), then runs what the hourly poll runs: credits
 * matched to invoices, then auto approvals in and out. Anything it added or
 * approved means the report was short until now. What is still waiting needs
 * a person to review it.
 */
export async function checkBankRange(accountId: string, start: string, end: string) {
  const day = 86400000;
  const before = new Set((await bankRowsInRange(accountId, start, end)).map((row) => row.id));
  const pulled = await syncAkahuTransactions(
    accountId,
    new Date(Date.parse(`${start}T00:00:00Z`) - day).toISOString(),
    new Date(Date.parse(`${end}T00:00:00Z`) + 2 * day).toISOString(),
  );
  const reconciled = await autoReconcileCredits(accountId);
  const income = await autoApproveBankIncome(accountId);
  const expensed = await autoApproveBankExpenses(accountId);
  const [after, earliest] = await Promise.all([
    bankRowsInRange(accountId, start, end),
    supabase("bank_transactions", {
      query: `select=date&account_id=eq.${encodeFilter(accountId)}&order=date.asc&limit=1`,
    }) as Promise<Array<{ date: string }>>,
  ]);
  const waiting = after.filter((row) => row.status === "unreviewed");
  return {
    ok: true,
    start,
    end,
    inRange: after.length,
    added: after.filter((row) => !before.has(row.id)).length,
    matchedToInvoices: reconciled.autoApplied,
    approvedIn: income.approved,
    approvedOut: expensed.approved,
    waitingIn: waiting.filter((row) => row.direction === "in").length,
    waitingOut: waiting.filter((row) => row.direction !== "in").length,
    // The first day the bank feed holds anything for. A range that starts
    // before it cannot be complete.
    earliestRecord: earliest[0]?.date || null,
    found: pulled.found,
  };
}
