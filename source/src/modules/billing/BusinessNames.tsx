// Billing › Settings › Business names.
//
// One Clarity account can keep the books of more than one business: the
// coaching business it was set up for, and (say) a rental property paid from
// the same bank login. An extra business is only a name that Reports can be
// filtered by.
//
// Money belongs to the main business unless it is allocated here: by bank
// account, by expense or income category, or both. Where both say something,
// the category wins. Allocation is read when a report is drawn, so changing it
// re-files the past as well.
//
// Owns its loading and API calls. `loadBusinessNames` is also what Reports
// uses to fill its business picker.
import { useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { t } from "../../lib/i18n";

export type BusinessName = { id: string; name: string };
type Allocatable = { id: string; name: string; businessId: string; number?: string };
export type BusinessNamesData = {
  mainName: string;
  businesses: BusinessName[];
  bankAccounts: Allocatable[];
  expenseCategories: Allocatable[];
  incomeCategories: Allocatable[];
};
type AllocationKind = "bank-account" | "expense-category" | "income-category";

async function api<T>(path: string, method: string, body?: Record<string, unknown>): Promise<T> {
  const response = await fetch(`/api/billing/business-names${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    cache: "no-store",
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = (await response.json().catch(() => ({}))) as T & { message?: string };
  if (!response.ok) throw new Error(data.message || t("Could not save the business name."));
  return data;
}

export function loadBusinessNames() {
  return api<BusinessNamesData>("", "GET");
}

export function BusinessNames() {
  const [data, setData] = useState<BusinessNamesData | null>(null);
  const [editor, setEditor] = useState({ id: "", name: "" });
  const [saving, setSaving] = useState(false);
  // Why the last change did not save, shown under the form.
  const [problem, setProblem] = useState("");

  const reload = () =>
    loadBusinessNames()
      .then(setData)
      .catch((error) => console.error("business names failed to load", error));

  useEffect(() => {
    void reload();
  }, []);

  /** Run one change, then show what is saved. */
  async function change(work: () => Promise<unknown>) {
    setSaving(true);
    setProblem("");
    try {
      await work();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : t("Could not save the business name."));
    } finally {
      await reload();
      setSaving(false);
    }
  }

  const saveName = () =>
    change(async () => {
      await api(editor.id ? `/${editor.id}` : "", editor.id ? "PUT" : "POST", { name: editor.name });
      setEditor({ id: "", name: "" });
    });

  const allocate = (kind: AllocationKind, id: string, businessId: string) =>
    change(() => api("/allocate", "PUT", { kind, id, businessId }));

  if (!data) return <p className="field-help">{t("Loading…")}</p>;

  const allocationList = (kind: AllocationKind, title: string, rows: Allocatable[], empty: string) => (
    <div className="business-allocation">
      <strong>{title}</strong>
      {rows.length ? (
        rows.map((row) => (
          <label key={row.id} className="business-allocation-row">
            <span>
              {row.name}
              {row.number ? <span className="field-help"> · {row.number}</span> : null}
            </span>
            <select value={row.businessId} disabled={saving} onChange={(event) => void allocate(kind, row.id, event.target.value)}>
              <option value="">{data.mainName}</option>
              {data.businesses.map((business) => (
                <option key={business.id} value={business.id}>
                  {business.name}
                </option>
              ))}
            </select>
          </label>
        ))
      ) : (
        <span className="field-help">{empty}</span>
      )}
    </div>
  );

  return (
    <>
      <p className="field-help">{t("Keep a second set of books under another name, like a rental property. Reports can then show one business at a time. Everything belongs to {mainName} unless you allocate it below.", { mainName: data.mainName })}</p>
      <div className="billing-catalog-editor">
        <label className="settings-field">
          <span>{t("Name")}</span>
          <input
            className="w-name"
            value={editor.name}
            onChange={(event) => setEditor({ ...editor, name: event.target.value })}
            placeholder={t("e.g. Rental property")}
          />
        </label>
        <button className="outline-button" disabled={saving || !editor.name.trim()} onClick={() => void saveName()} type="button">
          <Plus size={16} />
          {saving ? t("Saving...") : editor.id ? t("Save Changes") : t("Add business name")}
        </button>
        {Boolean(editor.id) && (
          <button className="text-button" onClick={() => setEditor({ id: "", name: "" })} type="button">{t("Cancel Edit")}</button>
        )}
      </div>
      {problem && <p className="field-help" role="alert">{problem}</p>}
      <div className="billing-catalog-list">
        {data.businesses.map((business) => (
          <div key={business.id} className="billing-catalog-list-item">
            <button onClick={() => setEditor(business)} type="button">
              <span>
                <strong>{business.name}</strong>
              </span>
            </button>
            <button
              className="icon-button small"
              type="button"
              disabled={saving}
              aria-label={t("Remove business name {name}", { name: business.name })}
              title={t("Remove. What was allocated to it goes back to {mainName}.", { mainName: data.mainName })}
              onClick={() => void change(() => api(`/${business.id}`, "DELETE"))}
            >
              <Trash2 size={16} />
            </button>
          </div>
        ))}
      </div>
      {data.businesses.length > 0 && (
        <>
          <p className="field-help">{t("Allocate by bank account, by category, or both. Where both say something, the category wins.")}</p>
          <div className="business-allocations">
            {allocationList("bank-account", t("Bank accounts"), data.bankAccounts, t("No bank accounts connected."))}
            {allocationList("expense-category", t("Expense Categories"), data.expenseCategories, t("No expense categories yet."))}
            {allocationList("income-category", t("Income Categories"), data.incomeCategories, t("No income categories yet."))}
          </div>
        </>
      )}
    </>
  );
}
