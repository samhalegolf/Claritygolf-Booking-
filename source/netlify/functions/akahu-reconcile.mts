import type { Config } from "@netlify/functions";
import { requireCoachActor } from "./_shared/coach-auth.mts";
import {
  applyReconciliation,
  approveBankIncome,
  autoApproveBankIncome,
  autoReconcileCredits,
  ignoreManyReconcileCandidates,
  ignoreReconcileCandidate,
  listBankIncome,
  listReconcileCandidates,
  unapproveBankIncome,
} from "./_shared/akahu.mts";
import { json } from "./_shared/http.mts";

// Money in from the Akahu bank feed. A credit is matched to an open invoice
// (which is marked paid LOCALLY only — it never calls Stripe), approved as
// income that has no invoice, or dismissed. Admin-only.
//
// POST /api/akahu-reconcile
//   { action: "list", limit? }               -> credits + suggested invoice matches
//   { action: "auto" }                       -> apply every unambiguous invoice match,
//                                               then what the income favourites match
//   { action: "apply", id, invoiceId }       -> confirm one invoice match
//   { action: "ignore", id }                 -> dismiss a credit (not income)
//   { action: "ignoreMany", ids }
//   { action: "approveIncome", ids, categoryId?, label? } -> income with no invoice
//   { action: "listIncome", limit? }         -> the credits approved as income
//   { action: "unapproveIncome", id }        -> back to waiting for review


function cleanId(value: unknown) {
  return typeof value === "string" ? value.trim().slice(0, 200) : "";
}

export default async function handler(req: Request) {
  if (req.method !== "POST") return json({ error: "method_not_allowed", message: "POST only." }, 405);

  try {
    // Bank feeds, expenses and reconciliation are per business. This used to
    // check only that a session existed and then act on the original
    // workspace regardless of who was signed in.
    const accountId = (await requireCoachActor(req)).accountId;

    const raw = await req.text();
    const body = raw ? JSON.parse(raw) : {};
    const action = String(body?.action || "list");

    if (action === "list") {
      return json({ candidates: await listReconcileCandidates(accountId, { limit: Number(body?.limit) || undefined }) });
    }
    if (action === "auto") {
      const reconciled = await autoReconcileCredits(accountId);
      const income = await autoApproveBankIncome(accountId);
      return json({ ...reconciled, incomeApproved: income.approved });
    }
    if (action === "approveIncome" || action === "ignoreMany") {
      const ids = Array.isArray(body?.ids) ? body.ids.map(cleanId).filter(Boolean) : [];
      if (!ids.length) return json({ error: "bad_request", message: "No transaction ids supplied." }, 400);
      if (ids.length > 500) return json({ error: "bad_request", message: "Too many transactions in one request." }, 400);
      if (action === "ignoreMany") return json(await ignoreManyReconcileCandidates(accountId, ids));
      return json(
        await approveBankIncome(accountId, ids, {
          categoryId: typeof body?.categoryId === "string" ? body.categoryId : undefined,
          label: typeof body?.label === "string" ? body.label : undefined,
        }),
      );
    }
    if (action === "listIncome") {
      return json({ income: await listBankIncome(accountId, { limit: Number(body?.limit) || undefined }) });
    }
    if (action === "unapproveIncome") {
      const id = cleanId(body?.id);
      if (!id) return json({ error: "bad_request", message: "Missing transaction id." }, 400);
      return json(await unapproveBankIncome(accountId, id));
    }
    if (action === "apply") {
      const id = cleanId(body?.id);
      const invoiceId = cleanId(body?.invoiceId);
      if (!id || !invoiceId) return json({ error: "bad_request", message: "Missing transaction or invoice id." }, 400);
      return json(await applyReconciliation(accountId, id, invoiceId));
    }
    if (action === "ignore") {
      const id = cleanId(body?.id);
      if (!id) return json({ error: "bad_request", message: "Missing transaction id." }, 400);
      return json(await ignoreReconcileCandidate(accountId, id));
    }

    return json({ error: "unknown_action", message: "Unknown reconcile action." }, 400);
  } catch (error) {
    console.error("akahu_reconcile:failed", error);
    const status = Number((error as { status?: unknown })?.status);
    return json(
      {
        error: (error as { code?: string })?.code || "akahu_reconcile_error",
        message: error instanceof Error ? error.message : "Request failed." ,
      },
      Number.isInteger(status) && status >= 400 && status <= 599 ? status : 500,
    );
  }
}

export const config: Config = {
  path: "/api/akahu-reconcile",
};
