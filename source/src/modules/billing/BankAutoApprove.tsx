// Billing › Expenses › Auto Approve, and Billing › Income › Auto Approve.
//
// A favourite is a saved wording for one other party (a supplier, a
// subscription, "Golf Club"). Bank transactions that contain every word of it
// are approved without being reviewed: money out as expenses, money in as
// income. `direction` says which, and a favourite only ever sees its own.
//
// The coach types a wording into the search bar and sees how many waiting
// transactions it covers, counted by the server with the same matching the
// approval uses, then saves it. "Auto approve" on a row in the bank feed opens
// this screen with that transaction's text already in the bar.
//
// Owns the search, the favourites list and their API calls.
import { useEffect, useState } from "react";
import { Search, Trash2 } from "lucide-react";
import { t, tn } from "../../lib/i18n";
import { formatMoney } from "../../lib/money";
import { parseExcludeTerms, ruleWords } from "../../../netlify/functions/_shared/bank-expense-rules.mts";

type AutoExpenseRule = {
  id: string;
  label: string;
  matchText: string;
  excludeTerms: string[];
  categoryId: string | null;
  categoryName: string | null;
};

type RuleDraft = { id: string; label: string; matchText: string; exclude: string; categoryId: string };

type RulePreview = {
  count: number;
  total: number;
  sample: { id: string; date: string; amount: number; description: string | null }[];
};

const EMPTY_DRAFT: RuleDraft = { id: "", label: "", matchText: "", exclude: "", categoryId: "" };

async function bankRulesApi<T>(body: Record<string, unknown>, fallback: string): Promise<T> {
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

export function BankAutoApprove({
  direction,
  categories,
  startText,
  onApplied,
  onToast,
}: {
  /** "out": favourites for expenses. "in": favourites for income. */
  direction: "in" | "out";
  /** The categories this direction files under. */
  categories: Array<{ id: string; name: string; active: boolean }>;
  /** Text to open the search bar on: the bank row "Auto approve" was pressed on. */
  startText: string;
  /** Favourites approved some transactions: reload the bank feed and the expenses. */
  onApplied: () => void;
  onToast: (message: string) => void;
}) {
  const [rules, setRules] = useState<AutoExpenseRule[]>([]);
  const [draft, setDraft] = useState<RuleDraft>({ ...EMPTY_DRAFT, matchText: startText });
  const [preview, setPreview] = useState<RulePreview | null>(null);
  const [saving, setSaving] = useState(false);
  const rulesApi = <T,>(body: Record<string, unknown>, fallback: string) =>
    bankRulesApi<T>({ ...body, direction }, fallback);

  useEffect(() => {
    rulesApi<{ rules?: AutoExpenseRule[] }>({ action: "listRules" }, "")
      .then((data) => setRules(Array.isArray(data.rules) ? data.rules : []))
      .catch((error) => console.error("auto approve favourites failed to load", error));
  }, []);

  useEffect(() => {
    if (startText) setDraft({ ...EMPTY_DRAFT, matchText: startText });
  }, [startText]);

  // Count what the wording covers, a moment after the typing stops.
  const hasWording = ruleWords(draft.matchText).length > 0;
  useEffect(() => {
    setPreview(null);
    if (!hasWording) return;
    let stale = false;
    const timer = window.setTimeout(() => {
      rulesApi<RulePreview>(
        { action: "previewRule", matchText: draft.matchText, excludeTerms: parseExcludeTerms(draft.exclude) },
        "",
      )
        .then((data) => {
          if (!stale) setPreview(data);
        })
        .catch((error) => console.error("auto approve preview failed", error));
    }, 350);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [draft.matchText, draft.exclude, hasWording]);

  async function saveDraft() {
    setSaving(true);
    try {
      const category = categories.find((item) => item.id === draft.categoryId);
      const { rule } = await rulesApi<{ rule: AutoExpenseRule }>(
        {
          action: "saveRule",
          rule: {
            id: draft.id || undefined,
            label: draft.label.trim() || draft.matchText.trim(),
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
      // Approve what it matches now.
      const { approved = 0 } = await rulesApi<{ approved?: number }>(
        { action: "applyRules" },
        t("Saved, but could not approve the matching transactions."),
      );
      setDraft(EMPTY_DRAFT);
      onToast(
        !approved
          ? t("Favourite saved.")
          : direction === "in"
            ? tn(approved, "Favourite saved. Approved {count} payment as income.", "Favourite saved. Approved {count} payments as income.")
            : tn(approved, "Favourite saved. Approved {count} expense.", "Favourite saved. Approved {count} expenses."),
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
      if (draft.id === rule.id) setDraft(EMPTY_DRAFT);
    } catch (error) {
      onToast(error instanceof Error ? error.message : t("Could not remove the favourite."));
    }
  }

  return (
    <>
      <article className="data-card">
        <div className="data-card-header">
          <div>
            <span>{t("Bank feed")}</span>
            <h2>{draft.id ? t("Edit favourite") : t("Add to Auto Approve")}</h2>
          </div>
        </div>
        <p className="field-help">
          {direction === "in"
            ? t("Type the wording a payer shows up as on your bank statement, like Stripe. Every word has to be in a transaction for it to be approved as income. A payment that matches one invoice still goes to the invoice.")
            : t("Type the wording a supplier shows up as on your bank statement, like Golf Club. Every word has to be in a transaction for it to be approved.")}
        </p>
        <div className="auto-expense-form">
          <label className="auto-expense-search">
            <Search size={18} aria-hidden="true" />
            <input
              type="search"
              value={draft.matchText}
              onChange={(event) => setDraft({ ...draft, matchText: event.target.value })}
              placeholder={t("Search your bank transactions")}
              aria-label={t("Approve if it includes")}
            />
          </label>
          {hasWording && (
            <div className="auto-expense-preview" aria-live="polite">
              {preview ? (
                <>
                  <strong>
                    {tn(
                      preview.count,
                      "Matches {count} transaction waiting for review",
                      "Matches {count} transactions waiting for review",
                    )}
                    {preview.count ? ` · ${formatMoney(preview.total, "NZD")}` : ""}
                  </strong>
                  {preview.sample.map((row) => (
                    <div key={row.id} className="auto-expense-preview-row">
                      <span>{row.date}</span>
                      <span>{row.description || "—"}</span>
                      <span>{formatMoney(row.amount, "NZD")}</span>
                    </div>
                  ))}
                  {preview.count > preview.sample.length && (
                    <span className="field-help">{t("and {count} more", { count: preview.count - preview.sample.length })}</span>
                  )}
                </>
              ) : (
                <span className="field-help">{t("Loading…")}</span>
              )}
            </div>
          )}
          <div className="auto-expense-fields">
            <label className="settings-field">
              <span>{t("Label")}</span>
              <input
                value={draft.label}
                onChange={(event) => setDraft({ ...draft, label: event.target.value })}
                placeholder={draft.matchText.trim() || (direction === "in" ? t("Who this is from") : t("Who this is paid to"))}
              />
            </label>
            <label className="settings-field">
              <span>{t("Category")}</span>
              <select value={draft.categoryId} onChange={(event) => setDraft({ ...draft, categoryId: event.target.value })}>
                <option value="">{t("Uncategorised")}</option>
                {categories
                  .filter((category) => category.active || category.id === draft.categoryId)
                  .map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.name}
                    </option>
                  ))}
              </select>
            </label>
            <label className="settings-field">
              <span>{t("Skip if it includes")}</span>
              <input
                value={draft.exclude}
                onChange={(event) => setDraft({ ...draft, exclude: event.target.value })}
                placeholder={t("e.g. refund, personal")}
              />
            </label>
          </div>
          <p className="field-help">{t("Saving approves the matching transactions now, and new ones as they arrive from the bank.")}</p>
          <div className="service-delete-actions">
            {draft.id && (
              <button className="outline-button" onClick={() => setDraft(EMPTY_DRAFT)} type="button">{t("Cancel")}</button>
            )}
            <button className="primary-button" disabled={!hasWording || saving} onClick={() => void saveDraft()} type="button">
              {saving ? t("Saving...") : t("Save favourite")}
            </button>
          </div>
        </div>
      </article>

      <article className="data-card">
        <div className="data-card-header">
          <div>
            <span>{t("Bank feed")}</span>
            <h2>{t("Auto Approve")}</h2>
          </div>
        </div>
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
    </>
  );
}
