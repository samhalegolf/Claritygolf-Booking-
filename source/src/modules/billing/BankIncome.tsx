// Billing › Income: money in from the bank feed.
//
// Every money-in bank transaction ends up in one of three places:
//
//   matched to an invoice   the invoice is marked paid (in Clarity only)
//   approved as income      it has no invoice: a Stripe payout, range pay, interest
//   dismissed               not income: a transfer between your own accounts
//
// Four sections, one component each, and only the open one is mounted:
//
//   BankIncomeReview        the credits waiting, and the three choices above
//   BankIncomeLog           what was approved as income, with a way back
//   IncomeAutoApprove       keywords that approve matching credits unasked
//   IncomeCategories        categories, and whether each includes GST
//
// The "Money in the bank" report counts the first two. Each section owns its
// own loading and API calls; App.tsx only says which one is open.
import { useEffect, useState } from "react";
import { Plus, Search } from "lucide-react";
import { t, tn } from "../../lib/i18n";
import { formatMoney } from "../../lib/money";
import { Loading } from "../shared/Loading";
import { BankAutoApprove } from "./BankAutoApprove";
import { AddToBusinessModal, BusinessTag } from "./BusinessProfiles";
import type { BillingBusinessTag, BillingIncomeCategory } from "./types";
import { activeTerminology } from "../../lib/activeMarket";


type ReconcileSuggestion = {
  invoiceId: string;
  invoiceNumber: string;
  customer: string | null;
  refMatch: boolean;
  amountMatch: boolean;
};

// A money-in bank transaction waiting for review.
type IncomeCandidate = {
  id: string;
  date: string;
  amount: number;
  description: string | null;
  merchant: string | null;
  /** The business profile it belongs to, or null when it matches none. */
  business: BillingBusinessTag | null;
  reference: string | null;
  // Akahu's transaction type (e.g. "TRANSFER"), used by the filter chips.
  type: string | null;
  suggestions: ReconcileSuggestion[];
};

type IncomeLogRow = {
  id: string;
  date: string;
  amount: number;
  description: string | null;
  business: BillingBusinessTag | null;
  label: string | null;
  categoryName: string | null;
};

type LoadState = "loading" | "ready" | "error";

async function incomeApi<T>(body: Record<string, unknown>, fallback: string): Promise<T> {
  const response = await fetch("/api/akahu-reconcile", {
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

async function categoriesApi<T>(path: string, method: string, body?: Record<string, unknown>): Promise<T> {
  const response = await fetch(`/api/billing/income-categories${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    cache: "no-store",
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = (await response.json().catch(() => ({}))) as T & { message?: string };
  if (!response.ok) throw new Error(data.message || t("Could not save the category."));
  return data;
}

/** The business's income categories, loaded when a section opens. */
function useIncomeCategories() {
  const [categories, setCategories] = useState<BillingIncomeCategory[]>([]);
  useEffect(() => {
    categoriesApi<{ categories?: BillingIncomeCategory[] }>("", "GET")
      .then((data) => setCategories(Array.isArray(data.categories) ? data.categories : []))
      .catch((error) => console.error("income categories failed to load", error));
  }, []);
  return [categories, setCategories] as const;
}

// Akahu's transaction type as a short filter label. Transfers between the
// coach's own accounts collapse to one "Transfer" chip, hidden by default.
function typeLabel(type: string | null | undefined): string {
  const raw = (type || "").trim().toUpperCase();
  if (!raw) return "Other";
  if (raw.includes("TRANSFER")) return "Transfer";
  return raw
    .toLowerCase()
    .split(/\s+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

const PAGE = 200;
const MAX_LOADED = 1000;

export function BankIncomeReview({
  onInvoicesChanged,
  onToast,
}: {
  /** An invoice was marked paid from a bank credit: reload the invoice lists. */
  onInvoicesChanged: () => void;
  onToast: (message: string) => void;
}) {
  const [categories] = useIncomeCategories();
  const [candidates, setCandidates] = useState<IncomeCandidate[]>([]);
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [limit, setLimit] = useState(PAGE);
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState("");
  const [hiddenTypes, setHiddenTypes] = useState<Set<string>>(() => new Set(["Transfer"]));
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  // The category an approval files the income under.
  const [categoryId, setCategoryId] = useState("");
  // The wording of the row "Add to business" was pressed on.
  const [addToBusiness, setAddToBusiness] = useState<string | null>(null);

  async function load(nextLimit = limit) {
    setLoadState("loading");
    try {
      const data = await incomeApi<{ candidates?: IncomeCandidate[] }>({ action: "list", limit: nextLimit }, "");
      setCandidates(Array.isArray(data.candidates) ? data.candidates : []);
      setLoadState("ready");
    } catch (error) {
      console.error("bank income failed to load", error);
      setLoadState("error");
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const typeCounts = candidates.reduce<Record<string, number>>((counts, candidate) => {
    const label = typeLabel(candidate.type);
    counts[label] = (counts[label] || 0) + 1;
    return counts;
  }, {});
  const typeOptions = Object.keys(typeCounts).sort((a, b) => typeCounts[b] - typeCounts[a] || a.localeCompare(b));
  const needle = search.trim().toLowerCase();
  const visible = candidates.filter(
    (candidate) =>
      !hiddenTypes.has(typeLabel(candidate.type)) &&
      (!needle ||
        [candidate.date, candidate.description, candidate.merchant, candidate.reference, String(candidate.amount)]
          .filter(Boolean)
          .join(" ")
          .toLowerCase()
          .includes(needle)),
  );
  const selectedIds = visible.filter((candidate) => selected.has(candidate.id)).map((candidate) => candidate.id);
  const allSelected = visible.length > 0 && selectedIds.length === visible.length;

  function toggle<T>(set: Set<T>, value: T) {
    const next = new Set(set);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    return next;
  }

  /** Run one action, drop the rows it dealt with, and say what happened. */
  async function act(body: Record<string, unknown>, ids: string[], done: (data: Record<string, number>) => string) {
    setBusy(true);
    try {
      const data = await incomeApi<Record<string, number>>(body, t("Something went wrong."));
      const gone = new Set(ids);
      setCandidates((current) => current.filter((candidate) => !gone.has(candidate.id)));
      setSelected(new Set());
      const message = done(data);
      if (message) onToast(message);
    } catch (error) {
      onToast(error instanceof Error ? error.message : t("Something went wrong."));
      // Something may have gone through: show what is really still waiting.
      void load();
    } finally {
      setBusy(false);
    }
  }

  function approveIncome(ids: string[], label?: string) {
    return act({ action: "approveIncome", ids, categoryId, label }, ids, (data) =>
      tn(data.approved ?? 0, "Approved {count} payment as income.", "Approved {count} payments as income."),
    );
  }

  function dismiss(ids: string[]) {
    return act({ action: "ignoreMany", ids }, ids, () => "");
  }

  function confirmInvoice(candidate: IncomeCandidate, invoiceId: string) {
    return act({ action: "apply", id: candidate.id, invoiceId }, [candidate.id], () => {
      onInvoicesChanged();
      return t("Marked an invoice paid from {amount}.", { amount: formatMoney(candidate.amount, "NZD") });
    });
  }

  async function autoMatch() {
    setBusy(true);
    try {
      const data = await incomeApi<{ autoApplied?: number; incomeApproved?: number }>(
        { action: "auto" },
        t("Could not auto-match."),
      );
      onToast(
        t("Matched {invoices} to invoices and approved {income} as income.", {
          invoices: data.autoApplied ?? 0,
          income: data.incomeApproved ?? 0,
        }),
      );
      if (data.autoApplied) onInvoicesChanged();
    } catch (error) {
      onToast(error instanceof Error ? error.message : t("Could not auto-match."));
    } finally {
      setBusy(false);
      void load();
    }
  }

  return (
    <article className="data-card recent-invoices-card">
      <div className="data-card-header">
        <div>
          <span>{t("Bank feed")}</span>
          <h2>{t("Money in from your bank")}{candidates.length ? <span className="unpaid-count-badge">{candidates.length}</span> : null}
          </h2>
        </div>
        <div className="bank-bulk-actions">
          <button className="outline-button" type="button" disabled={busy} onClick={() => void autoMatch()}>{t("Auto-match")}</button>
          <button className="outline-button" type="button" onClick={() => void load()}>{t("Refresh")}</button>
        </div>
      </div>
      <p className="field-help">{t("Money-in from your connected bank accounts. Confirm a match to mark an invoice paid, approve the rest of your earnings as income, and dismiss what is not income, like transfers between your own accounts. Nothing here changes anything in Stripe.")}</p>
      {typeOptions.length > 1 && (
        <div className="reconcile-type-filter" role="group" aria-label={t("Filter by transaction type")}>
          <span className="field-help">{t("Show:")}</span>
          {typeOptions.map((label) => {
            const shown = !hiddenTypes.has(label);
            return (
              <button
                key={label}
                type="button"
                className={`reconcile-type-chip${shown ? " active" : ""}`}
                aria-pressed={shown}
                onClick={() => {
                  setHiddenTypes((current) => toggle(current, label));
                  setSelected(new Set());
                }}
              >
                {label} ({typeCounts[label]})
              </button>
            );
          })}
        </div>
      )}
      {loadState === "loading" && !candidates.length ? (
        <Loading what={t("bank payments")} />
      ) : loadState === "error" ? (
        <p>{t("Couldn't load bank payments.")}{" "}<button className="outline-button" type="button" onClick={() => void load()}>{t("Try again")}</button>
        </p>
      ) : candidates.length ? (
        <>
          <div className="bank-toolbar">
            <div className="bank-filter bank-filter-group">
              <label className="bank-search-field">
                <Search size={16} aria-hidden="true" />
                <input
                  type="search"
                  value={search}
                  onChange={(event) => {
                    setSearch(event.target.value);
                    setSelected(new Set());
                  }}
                  placeholder={t("Search bank payments")}
                  aria-label={t("Search bank payments")}
                />
              </label>
              <label className="bank-filter">
                <span className="field-help">{t("Approve as:")}</span>
                <select value={categoryId} onChange={(event) => setCategoryId(event.target.value)}>
                  <option value="">{t("Uncategorised")}</option>
                  {categories
                    .filter((category) => category.active)
                    .map((category) => (
                      <option key={category.id} value={category.id}>
                        {category.name}
                      </option>
                    ))}
                </select>
              </label>
            </div>
            <div className="bank-bulk-actions" role="group" aria-label={t("Bulk actions")}>
              <span className="field-help">
                {selectedIds.length ? t("{count} selected", { count: selectedIds.length }) : t("Tick rows to select")}
              </span>
              <button className="primary-button" type="button" disabled={busy || !selectedIds.length} onClick={() => void approveIncome(selectedIds)}>
                {busy ? t("Working…") : t("Approve selected as income")}
              </button>
              <button className="outline-button" type="button" disabled={busy || !selectedIds.length} onClick={() => void dismiss(selectedIds)}>
                {busy ? t("Working…") : t("Dismiss selected")}
              </button>
            </div>
          </div>
          {visible.length ? (
            <table className="recent-invoices-table">
              <thead>
                <tr>
                  <th className="bank-select-cell">
                    <input
                      type="checkbox"
                      aria-label={t("Select all shown")}
                      title={t("Select all")}
                      checked={allSelected}
                      onChange={() => setSelected(allSelected ? new Set() : new Set(visible.map((candidate) => candidate.id)))}
                    />
                  </th>
                  <th>{t("Date")}</th>
                  <th>{t("Payment")}</th>
                  <th>{t("Amount")}</th>
                  <th>{t("Invoice match")}</th>
                  <th aria-label={t("Actions")} />
                </tr>
              </thead>
              <tbody>
                {visible.map((candidate) => {
                  const best = candidate.suggestions[0];
                  const text = candidate.description || candidate.merchant || "";
                  return (
                    <tr key={candidate.id}>
                      <td className="bank-select-cell">
                        <input
                          type="checkbox"
                          aria-label={t("Select {description}", { description: text || candidate.date })}
                          checked={selected.has(candidate.id)}
                          onChange={() => setSelected((current) => toggle(current, candidate.id))}
                        />
                      </td>
                      <td>{candidate.date}</td>
                      <td>
                        {candidate.business ? <BusinessTag business={candidate.business} detail={text} /> : text || "—"}
                        {candidate.type ? <span className="field-help"> · {typeLabel(candidate.type)}</span> : null}
                        {candidate.reference ? (
                          <span className="field-help">{" "}{t("· ref: {reference}", { reference: candidate.reference })}</span>
                        ) : null}
                      </td>
                      <td>{formatMoney(candidate.amount, "NZD")}</td>
                      <td>
                        {best ? (
                          <span>
                            {best.invoiceNumber}
                            {best.customer ? ` · ${best.customer}` : ""}
                            {best.refMatch ? <span className="invoice-status-pill invoice-status-paid">{" "}{t("ref")}</span> : null}
                            {best.amountMatch ? <span className="field-help">{" "}{t("· amount ✓")}</span> : null}
                          </span>
                        ) : (
                          <span className="field-help">{t("No invoice")}</span>
                        )}
                      </td>
                      <td style={{ whiteSpace: "nowrap", textAlign: "right" }}>
                        {best ? (
                          <button className="outline-button" type="button" disabled={busy} onClick={() => void confirmInvoice(candidate, best.invoiceId)}>{t("Confirm")}</button>
                        ) : null}{" "}
                        <button className="outline-button" type="button" disabled={busy} onClick={() => void approveIncome([candidate.id])}>{t("Income")}</button>{" "}
                        {!candidate.business && (
                          <>
                            <button className="outline-button" type="button" disabled={busy || !text} onClick={() => setAddToBusiness(text)}>{t("Add to business")}</button>{" "}
                          </>
                        )}
                        <button className="outline-button" type="button" disabled={busy} onClick={() => void dismiss([candidate.id])}>{t("Dismiss")}</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <p>{tn(candidates.length, "The {count} bank payment is hidden by the search or the type filter above.", "All {count} bank payments are hidden by the search or the type filter above.")}</p>
          )}
          {candidates.length >= limit && limit < MAX_LOADED && (
            <div className="bank-loadmore-row">
              <button
                className="outline-button"
                type="button"
                onClick={() => {
                  const next = Math.min(MAX_LOADED, limit + PAGE);
                  setLimit(next);
                  void load(next);
                }}
              >{t("Load more")}</button>
            </div>
          )}
        </>
      ) : (
        <p>{t("No bank payments waiting for review.")}</p>
      )}
      {addToBusiness !== null && (
        <AddToBusinessModal
          text={addToBusiness}
          direction="in"
          onClose={() => setAddToBusiness(null)}
          onDone={() => void load()}
          onToast={onToast}
        />
      )}
    </article>
  );
}

export function BankIncomeLog({ onToast }: { onToast: (message: string) => void }) {
  const [rows, setRows] = useState<IncomeLogRow[]>([]);
  const [loadState, setLoadState] = useState<LoadState>("loading");

  useEffect(() => {
    incomeApi<{ income?: IncomeLogRow[] }>({ action: "listIncome" }, "")
      .then((data) => {
        setRows(Array.isArray(data.income) ? data.income : []);
        setLoadState("ready");
      })
      .catch((error) => {
        console.error("income log failed to load", error);
        setLoadState("error");
      });
  }, []);

  async function backToReview(row: IncomeLogRow) {
    try {
      await incomeApi({ action: "unapproveIncome", id: row.id }, t("Could not move it back."));
      setRows((current) => current.filter((item) => item.id !== row.id));
    } catch (error) {
      onToast(error instanceof Error ? error.message : t("Could not move it back."));
    }
  }

  return (
    <article className="data-card recent-invoices-card">
      <div className="data-card-header">
        <div>
          <span>{t("Bank feed")}</span>
          <h2>{t("Approved as income")}</h2>
        </div>
      </div>
      <p className="field-help">{t("Bank money approved as income with no invoice, newest first. Money matched to an invoice shows on the invoice instead.")}</p>
      {loadState === "loading" ? (
        <Loading what={t("income")} />
      ) : loadState === "error" ? (
        <p>{t("Couldn't load the income log.")}</p>
      ) : rows.length ? (
        <table className="recent-invoices-table">
          <thead>
            <tr>
              <th>{t("Date")}</th>
              <th>{t("From")}</th>
              <th>{t("Category")}</th>
              <th>{t("Amount")}</th>
              <th aria-label={t("Actions")} />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td>{row.date}</td>
                <td>
                  {row.business ? (
                    <BusinessTag business={row.business} detail={row.description} />
                  ) : (
                    <>
                      {row.label || row.description || "—"}
                      {row.label && row.description ? <span className="field-help"> · {row.description}</span> : null}
                    </>
                  )}
                </td>
                <td>{row.categoryName || t("Uncategorised")}</td>
                <td>{formatMoney(row.amount, "NZD")}</td>
                <td style={{ textAlign: "right" }}>
                  <button className="text-link-button" type="button" onClick={() => void backToReview(row)}>{t("Back to review")}</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p>{t("No bank money approved as income yet.")}</p>
      )}
    </article>
  );
}

export function IncomeAutoApprove({ onToast }: { onToast: (message: string) => void }) {
  const [categories] = useIncomeCategories();
  return <BankAutoApprove direction="in" categories={categories} onApplied={() => undefined} onToast={onToast} />;
}

const EMPTY_CATEGORY = { id: "", name: "", gstInclusive: true };

export function IncomeCategories({ taxName, onToast }: { taxName: string; onToast: (message: string) => void }) {
  const [categories, setCategories] = useIncomeCategories();
  const [editor, setEditor] = useState(EMPTY_CATEGORY);
  const [saving, setSaving] = useState(false);

  async function save(id: string, fields: { name: string; gstInclusive: boolean; active: boolean }) {
    setSaving(true);
    try {
      const { category } = await categoriesApi<{ category: BillingIncomeCategory }>(id ? `/${id}` : "", id ? "PUT" : "POST", fields);
      setCategories((current) =>
        [...current.filter((item) => item.id !== category.id), category].sort((a, b) => a.name.localeCompare(b.name)),
      );
      setEditor(EMPTY_CATEGORY);
    } catch (error) {
      onToast(error instanceof Error ? error.message : t("Could not save the category."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <article className="data-card">
      <div className="data-card-header">
        <div>
          <span>{t("Income")}</span>
          <h2>{t("Income Categories")}</h2>
        </div>
      </div>
      <p className="field-help">{t("Categories for bank money approved as income ({servicePlural}, Card takings, Interest). Bank money has no tax breakdown, so each category says whether it includes {taxName}. Uncategorised income is counted with none.", { servicePlural: activeTerminology().servicePlural, taxName })}</p>
      <div className="billing-catalog-editor">
        <label className="settings-field">
          <span>{t("Name")}</span>
          <input
            className="w-name"
            value={editor.name}
            onChange={(event) => setEditor({ ...editor, name: event.target.value })}
            placeholder={t("e.g. {servicePlural}", { servicePlural: activeTerminology().servicePlural })}
          />
        </label>
        <label className="csv-import-header-toggle">
          <input
            type="checkbox"
            checked={editor.gstInclusive}
            onChange={(event) => setEditor({ ...editor, gstInclusive: event.target.checked })}
          />
          {t("Includes {taxName}", { taxName })}
        </label>
        <button
          className="outline-button"
          disabled={saving || !editor.name.trim()}
          onClick={() =>
            void save(editor.id, {
              name: editor.name,
              gstInclusive: editor.gstInclusive,
              active: categories.find((item) => item.id === editor.id)?.active ?? true,
            })
          }
          type="button"
        >
          <Plus size={16} />
          {saving ? t("Saving...") : editor.id ? t("Save Changes") : t("Add Category")}
        </button>
        {Boolean(editor.id) && (
          <button className="text-button" onClick={() => setEditor(EMPTY_CATEGORY)} type="button">{t("Cancel Edit")}</button>
        )}
      </div>
      <div className="billing-catalog-list">
        {categories.length ? (
          categories.map((category) => (
            <div key={category.id} className={`billing-catalog-list-item${category.active ? "" : " inactive"}`}>
              <button onClick={() => setEditor({ id: category.id, name: category.name, gstInclusive: category.gstInclusive })} type="button">
                <span>
                  <strong>{category.name}</strong>
                  <em>{category.gstInclusive ? t("Includes {taxName}", { taxName }) : t("No {taxName}", { taxName })}</em>
                  {!category.active && <em>{t("Inactive")}</em>}
                </span>
              </button>
              <button
                className="text-link-button"
                onClick={() => void save(category.id, { name: category.name, gstInclusive: category.gstInclusive, active: !category.active })}
                type="button"
              >
                {category.active ? t("Deactivate") : t("Reactivate")}
              </button>
            </div>
          ))
        ) : (
          <p>{t("No income categories yet.")}</p>
        )}
      </div>
    </article>
  );
}
