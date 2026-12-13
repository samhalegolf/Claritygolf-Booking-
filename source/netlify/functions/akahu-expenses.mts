import type { Config } from "@netlify/functions";
import { requireCoachActor } from "./_shared/coach-auth.mts";
import {
  approveBankExpenseCandidate,
  approveManyBankExpenseCandidates,
  autoApproveBankExpenses,
  autoApproveBankIncome,
  bankDirection,
  deleteBankRule,
  ignoreBankExpenseCandidate,
  ignoreManyBankExpenseCandidates,
  listBankExpenseCandidates,
  listBankRules,
  previewBankRule,
  saveBankRule,
} from "./_shared/akahu.mts";
import { json } from "./_shared/http.mts";

// Phase 2 of the Akahu bank feed: turn money-out bank transactions into
// review-first expense candidates. The coach lists them, then approves (→ a
// billing_expenses row, keyed by the Akahu id so it can't be imported twice) or
// ignores. Admin-only, same session check as the other billing endpoints.
//
// POST /api/akahu-expenses
//   { action: "list", limit?, from?, to? }   from/to: YYYY-MM-DD, inclusive
//   { action: "approve", id, categoryId?, categoryName?, description?, vendor? }
//   { action: "ignore", id }
//   { action: "approveMany", ids, categoryId?, categoryName? }
//   { action: "ignoreMany", ids }
// Auto Approve keywords (wordings that approve matching transactions unasked).
// Each takes direction: "out" for expenses (the default), "in" for income:
//   { action: "listRules", direction? }
//   { action: "saveRule", direction?, rule: { id?, label, matchText, excludeTerms, categoryId?, categoryName? } }
//   { action: "deleteRule", id }
//   { action: "previewRule", direction?, matchText, excludeTerms }   what a wording covers
//   { action: "applyRules", direction? }   approve what business profiles and keywords approve right now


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
      return json({
        candidates: await listBankExpenseCandidates(accountId, {
          limit: Number(body?.limit) || undefined,
          from: body?.from,
          to: body?.to,
        }),
      });
    }
    if (action === "approve") {
      const id = cleanId(body?.id);
      if (!id) return json({ error: "bad_request", message: "Missing transaction id." }, 400);
      return json(
        await approveBankExpenseCandidate(accountId, id, {
          categoryId: typeof body?.categoryId === "string" ? body.categoryId : undefined,
          categoryName: typeof body?.categoryName === "string" ? body.categoryName : undefined,
          description: typeof body?.description === "string" ? body.description : undefined,
          vendor: typeof body?.vendor === "string" ? body.vendor : undefined,
        }),
      );
    }
    if (action === "ignore") {
      const id = cleanId(body?.id);
      if (!id) return json({ error: "bad_request", message: "Missing transaction id." }, 400);
      return json(await ignoreBankExpenseCandidate(accountId, id));
    }
    if (action === "approveMany" || action === "ignoreMany") {
      const ids = Array.isArray(body?.ids) ? body.ids.map(cleanId).filter(Boolean) : [];
      if (!ids.length) return json({ error: "bad_request", message: "No transaction ids supplied." }, 400);
      if (ids.length > 500) return json({ error: "bad_request", message: "Too many transactions in one request." }, 400);
      if (action === "ignoreMany") return json(await ignoreManyBankExpenseCandidates(accountId, ids));
      return json(
        await approveManyBankExpenseCandidates(accountId, ids, {
          categoryId: typeof body?.categoryId === "string" ? body.categoryId : undefined,
          categoryName: typeof body?.categoryName === "string" ? body.categoryName : undefined,
        }),
      );
    }

    const direction = bankDirection(body?.direction);
    if (action === "listRules") {
      return json({ rules: await listBankRules(accountId, direction) });
    }
    if (action === "saveRule") {
      const rule = body?.rule && typeof body.rule === "object" ? (body.rule as Record<string, unknown>) : {};
      return json({ rule: await saveBankRule(accountId, direction, rule) });
    }
    if (action === "deleteRule") {
      const id = cleanId(body?.id);
      if (!id) return json({ error: "bad_request", message: "Missing keyword id." }, 400);
      return json(await deleteBankRule(accountId, id));
    }
    if (action === "previewRule") {
      return json(await previewBankRule(accountId, direction, body && typeof body === "object" ? body : {}));
    }
    if (action === "applyRules") {
      return json(direction === "in" ? await autoApproveBankIncome(accountId) : await autoApproveBankExpenses(accountId));
    }

    return json({ error: "unknown_action", message: "Unknown bank-expense action." }, 400);
  } catch (error) {
    console.error("akahu_expenses:failed", error);
    const status = Number((error as { status?: unknown })?.status);
    return json(
      {
        error: (error as { code?: string })?.code || "akahu_expenses_error",
        message: error instanceof Error ? error.message : "Request failed." ,
      },
      Number.isInteger(status) && status >= 400 && status <= 599 ? status : 500,
    );
  }
}

export const config: Config = {
  path: "/api/akahu-expenses",
};
