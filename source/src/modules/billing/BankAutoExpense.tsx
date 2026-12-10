// Billing › Expenses › Bank feed: Auto Expense favourites.
//
// A favourite is a saved rule for one other party (a supplier, a subscription).
// Money-out bank transactions that match it are approved as expenses without
// being reviewed. A favourite is started from a row in the review list: the
// popup opens on that transaction's text, the coach deletes the parts that
// change each time (mostly numbers), adds any words that should stop it, and
// saves it under a label.
//
// Owns the favourites list, the popup and their API calls. The review list
// itself stays in App.tsx and hands over the row that was picked.
import { useEffect, useMemo, useState } from "react";
import { Trash2, X } from "lucide-react";
import { t, tn } from "../../lib/i18n";
import { formatMoney } from "../../lib/money";
import {
  bankExpenseRuleMatches,
  bankTransactionRuleText,
  parseExcludeTerms,
  stripNumbers,
} from "../../../netlify/functions/_shared/bank-expense-rules.mts";
import type { BillingExpenseCategory } from "./types";

export type AutoExpenseCandidate = {
  id: string;
  date: string;
  amount: number;
  description: string | null;
  merchant: string | null;
};

type AutoExpenseRule = {
  id: string;
  label: string;
  matchText: string;
  excludeTerms: string[];
  categoryId: string | null;
  categoryName: string | null;
};

type RuleDraft = { id: string; label: string; matchText: string; exclude: string; categoryId: string };

async function rulesApi<T>(body: Record<string, unknown>, fallback: string): Promise<T> {
  const response = await fetch("/api/akahu-expenses", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    cache: "no-store",
    body: JSON.stringify(body),
  });
  const data = (await response.json().catch(() => ({}))) as T & { message?: string };
  if (!response.ok) throw new Error(data.message || fallback);
  return data;
}

export function BankAutoExpense({
  candidates,
  expenseCategories,
  pickedCandidate,
  onClosePicked,
  onApplied,
  onToast,
}: {
  /** The transactions waiting for review: what the popup previews against. */
  candidates: AutoExpenseCandidate[];
  expenseCategories: BillingExpenseCategory[];
  /** The row "Auto expense" was pressed on, which opens the popup. */
  pickedCandidate: AutoExpenseCandidate | null;
  onClosePicked: () => void;
  /** Favourites approved some transactions: reload the list and the expenses. */
  onApplied: () => void;
  onToast: (message: string) => void;
}) {
  const [rules, setRules] = useState<AutoExpenseRule[]>([]);
  const [draft, setDraft] = useState<RuleDraft | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    rulesApi<{ rules?: AutoExpenseRule[] }>({ action: "listRules" }, "")
      .then((data) => setRules(Array.isArray(data.rules) ? data.rules : []))
      .catch((error) => console.error("auto expense favourites failed to load", error));
  }, []);

  useEffect(() => {
    if (!pickedCandidate) return;
    const text = pickedCandidate.description || pickedCandidate.merchant || "";
    setDraft({
      id: "",
      label: pickedCandidate.merchant || stripNumbers(text),
      matchText: text,
      exclude: "",
      categoryId: "",
    });
  }, [pickedCandidate]);

  function closeDraft() {
    setDraft(null);
    onClosePicked();
  }

  const draftMatches = useMemo(() => {
    if (!draft) return [];
    const rule = { matchText: draft.matchText, excludeTerms: parseExcludeTerms(draft.exclude) };
    return candidates.filter((candidate) => bankExpenseRuleMatches(rule, bankTransactionRuleText(candidate)));
  }, [draft, candidates]);

  async function saveDraft() {
    if (!draft) return;
    setSaving(true);
    try {
      const category = expenseCategories.find((item) => item.id === draft.categoryId);
      const { rule } = await rulesApi<{ rule: AutoExpenseRule }>(
        {
          action: "saveRule",
          rule: {
            id: draft.id || undefined,
            label: draft.label,
            matchText: draft.matchText,
            excludeTerms: parseExcludeTerms(draft.exclude),
            categoryId: category?.id || "",
            categoryName: category?.name || "",
          },
        },
        t("Could not save the favourite."),
      );
      setRules((current) =>
        [...current.filter((item) => item.id !== rule.id), rule].sort((a, b) => a.label.localeCompare(b.label)),
      );
      // Approve what it matches now. The server caps each call, so keep going
      // while it reports more and is still making progress.
      let approved = 0;
      for (let round = 0; round < 25; round += 1) {
        const result = await rulesApi<{ approved?: number; remaining?: number }>(
          { action: "applyRules" },
          t("Saved, but could not approve the matching transactions."),
        );
        approved += result.approved || 0;
        if (!result.approved || !result.remaining) break;
      }
      closeDraft();
      onToast(
        approved
          ? tn(approved, "Favourite saved. Approved {count} expense.", "Favourite saved. Approved {count} expenses.")
          : t("Favourite saved."),
      );
      if (approved) onApplied();
    } catch (error) {
      onToast(error instanceof Error ? error.message : t("Could not save the favourite."));
    } finally {
      setSaving(false);
    }
  }

  async function deleteRule(rule: AutoExpenseRule) {
    try {
      await rulesApi({ action: "deleteRule", id: rule.id }, t("Could not remove the favourite."));
      setRules((current) => current.filter((item) => item.id !== rule.id));
    } catch (error) {
      onToast(error instanceof Error ? error.message : t("Could not remove the favourite."));
    }
  }

  const canSave = Boolean(draft && draft.label.trim() && /[\p{L}\p{N}]/u.test(draft.matchText));

  return (
    <>
      <article className="data-card">
        <div className="data-card-header">
          <div>
            <span>{t("Bank feed")}</span>
            <h2>{t("Auto Expense favourites")}</h2>
          </div>
        </div>
        <p className="field-help">{t("Bank transactions that match a favourite are approved as expenses on their own. Add one with Auto expense on a transaction above.")}</p>
        {rules.length ? (
          <table className="recent-invoices-table">
            <thead>
              <tr>
                <th>{t("Label")}</th>
                <th>{t("Approve if it includes")}</th>
                <th>{t("Skip if it includes")}</th>
                <th>{t("Category")}</th>
                <th aria-label={t("Actions")} />
              </tr>
            </thead>
            <tbody>
              {rules.map((rule) => (
                <tr key={rule.id}>
                  <td>{rule.label}</td>
                  <td>{rule.matchText}</td>
                  <td>{rule.excludeTerms.join(", ") || "—"}</td>
                  <td>{rule.categoryName || t("Uncategorised")}</td>
                  <td style={{ whiteSpace: "nowrap", textAlign: "right" }}>
                    <button
                      className="outline-button"
                      type="button"
                      onClick={() =>
                        setDraft({
                          id: rule.id,
                          label: rule.label,
                          matchText: rule.matchText,
                          exclude: rule.excludeTerms.join(", "),
                          categoryId: rule.categoryId || "",
                        })
                      }
                    >{t("Edit")}</button>{" "}
                    <button
                      className="icon-button small"
                      type="button"
                      aria-label={t("Remove favourite {name}", { name: rule.label })}
                      onClick={() => void deleteRule(rule)}
                    >
                      <Trash2 size={16} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p>{t("No favourites yet.")}</p>
        )}
      </article>

      {draft && (
        <div className="details-overlay" role="presentation" onPointerDown={closeDraft}>
          <aside
            className="details-panel details-modal auto-expense-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="auto-expense-title"
            onPointerDown={(event) => event.stopPropagation()}
          >
            <div className="panel-header">
              <span>{t("Auto Expense")}</span>
              <button className="icon-button small" onClick={closeDraft} aria-label={t("Close")} type="button">
                <X size={17} />
              </button>
            </div>
            <h2 id="auto-expense-title">{draft.id ? t("Edit favourite") : t("Add to Auto Expense favourites")}</h2>
            <div className="auto-expense-form">
              <label className="settings-field">
                <span>{t("Label")}</span>
                <input
                  value={draft.label}
                  onChange={(event) => setDraft({ ...draft, label: event.target.value })}
                  placeholder={t("Who this is paid to")}
                />
              </label>
              <label className="settings-field">
                <span>{t("Approve if it includes")}</span>
                <textarea
                  rows={3}
                  value={draft.matchText}
                  onChange={(event) => setDraft({ ...draft, matchText: event.target.value })}
                />
              </label>
              <p className="field-help">
                {t("Delete the parts that change each time, like card numbers, dates and references. Every word left has to be in a transaction for it to be approved.")}{" "}
                <button
                  className="invoice-inline-edit"
                  type="button"
                  onClick={() => setDraft({ ...draft, matchText: stripNumbers(draft.matchText) })}
                >{t("Remove numbers")}</button>
              </p>
              <label className="settings-field">
                <span>{t("Skip if it includes")}</span>
                <input
                  value={draft.exclude}
                  onChange={(event) => setDraft({ ...draft, exclude: event.target.value })}
                  placeholder={t("e.g. refund, personal")}
                />
              </label>
              <p className="field-help">{t("Optional. Words or phrases separated by commas. Any one of them stops the approval.")}</p>
              <label className="settings-field">
                <span>{t("Category")}</span>
                <select value={draft.categoryId} onChange={(event) => setDraft({ ...draft, categoryId: event.target.value })}>
                  <option value="">{t("Uncategorised")}</option>
                  {expenseCategories
                    .filter((category) => category.active || category.id === draft.categoryId)
                    .map((category) => (
                      <option key={category.id} value={category.id}>
                        {category.name}
                      </option>
                    ))}
                </select>
              </label>
              <div className="auto-expense-preview">
                <strong>
                  {tn(
                    draftMatches.length,
                    "Matches {count} transaction waiting for review",
                    "Matches {count} transactions waiting for review",
                  )}
                </strong>
                {draftMatches.slice(0, 5).map((candidate) => (
                  <div key={candidate.id} className="auto-expense-preview-row">
                    <span>{candidate.date}</span>
                    <span>{candidate.description || candidate.merchant || "—"}</span>
                    <span>{formatMoney(candidate.amount, "NZD")}</span>
                  </div>
                ))}
                {draftMatches.length > 5 && (
                  <span className="field-help">{t("and {count} more", { count: draftMatches.length - 5 })}</span>
                )}
              </div>
              <p className="field-help">{t("Saving approves the matching transactions now, and new ones as they arrive from the bank.")}</p>
            </div>
            <div className="service-delete-actions">
              <button className="outline-button" onClick={closeDraft} type="button">{t("Cancel")}</button>
              <button className="primary-button" disabled={!canSave || saving} onClick={() => void saveDraft()} type="button">
                {saving ? t("Saving...") : t("Save favourite")}
              </button>
            </div>
          </aside>
        </div>
      )}
    </>
  );
}
