import { Loading } from "../shared/Loading";
// Billing > Reports sub-view. Presentational: it renders the financial summary
// (P&L, GST, income vs expenses, top customers) from the payload it is given,
// then a preview of the report as it will be exported, and reports user intent
// (range change, export, email) back through callbacks. It owns no fetching or range state - App.tsx does - so it stays
// decoupled from workspace state, matching the other billing slice components.
// The only state here is which headline card is open to its line items, and
// the forms for saving a favourite and emailing the report.

import { useState } from "react";
import { ChevronLeft, ChevronRight, Download, Star } from "lucide-react";
import { ClarityEmail } from "../shared/ClarityIcons";
import type { BillingReportBasis, BillingReportFavourite, BillingReportSummary } from "./types";
import { ReportRecordsCheck } from "./ReportRecordsCheck";
import type { BusinessName } from "./BusinessNames";
import {
  REPORT_BASIS_LABELS,
  REPORT_FAVOURITE_PERIODS,
  REPORT_PRESET_LABELS,
  REPORT_SECTIONS,
  type ReportFavouritePeriod,
  type ReportRangePreset,
} from "./reportsMath";
import { buildReportDocument, REPORT_FORMATS, type ReportFormat, type ReportSectionKey } from "./reportDocument";
import { t, tn } from "../../lib/i18n";

const PRESET_ORDER: ReportRangePreset[] = [
  "this-month",
  "last-month",
  "this-quarter",
  "this-financial-year",
  "last-financial-year",
  "custom",
];

// Which headline card is open: Income and Expenses open their own list; Net
// profit and Net tax are made of both, so they open both.
type StatKey = "income" | "expenses" | "net" | "gst";

const FORMAT_LABELS: Record<ReportFormat, string> = {
  pdf: t("PDF"),
  csv: t("CSV"),
  xlsx: t("Spreadsheet"),
};

export type BillingReportsPanelProps = {
  summary: BillingReportSummary | null;
  loadState: "idle" | "loading" | "loaded" | "error";
  preset: ReportRangePreset;
  onSelectPreset: (preset: ReportRangePreset) => void;
  /** Saved reports, shown as tabs after the built-in periods. */
  favourites: BillingReportFavourite[];
  /** The favourite on show, or null when a built-in period is. */
  activeFavourite: BillingReportFavourite | null;
  /** What the favourite's period is called ("November 2026"). */
  favouritePeriodLabel: string;
  /** False when it already points at the period today is in. */
  canStepFavouriteForward: boolean;
  onSelectFavourite: (id: string) => void;
  onStepFavourite: (by: -1 | 1) => void;
  /** Saves the options on show under a name. Resolves true once saved. */
  onSaveFavourite: (name: string, period: ReportFavouritePeriod) => Promise<boolean>;
  onDeleteFavourite: (id: string) => void;
  /** The range on show, for the records check. */
  rangeStart: string;
  rangeEnd: string;
  basis: BillingReportBasis;
  onSelectBasis: (basis: BillingReportBasis) => void;
  /** The extra business names, and the main business's own name. Empty when there are none. */
  businesses: BusinessName[];
  mainBusinessName: string;
  /** "all", "main" or a business name's id. */
  business: string;
  onSelectBusiness: (business: string) => void;
  /** Bank basis: show Stripe payouts before fees, with the fees as an expense. */
  stripeGross: boolean;
  onSelectStripeGross: (gross: boolean) => void;
  customStart: string;
  customEnd: string;
  onCustomStartChange: (value: string) => void;
  onCustomEndChange: (value: string) => void;
  onApplyCustom: () => void;
  /** Downloads the report on show in this format. */
  onExport: (format: ReportFormat) => void;
  /** Emails the report on show as an attachment. Resolves true once sent. */
  onEmail: (to: string, format: ReportFormat) => Promise<boolean>;
  onRetry: () => void;
  enabledSections: readonly ReportSectionKey[];
  onToggleSection: (key: ReportSectionKey) => void;
  excludedCategories: readonly string[];
  onToggleCategory: (categoryId: string) => void;
  onClearCategories: () => void;
  formatMoney: (amount: number, currency: string) => string;
};

export function BillingReportsPanel({
  summary,
  loadState,
  preset,
  onSelectPreset,
  favourites,
  activeFavourite,
  favouritePeriodLabel,
  canStepFavouriteForward,
  onSelectFavourite,
  onStepFavourite,
  onSaveFavourite,
  onDeleteFavourite,
  rangeStart,
  rangeEnd,
  basis,
  onSelectBasis,
  businesses,
  mainBusinessName,
  business,
  onSelectBusiness,
  stripeGross,
  onSelectStripeGross,
  customStart,
  customEnd,
  onCustomStartChange,
  onCustomEndChange,
  onApplyCustom,
  onExport,
  onEmail,
  onRetry,
  enabledSections,
  onToggleSection,
  excludedCategories,
  onToggleCategory,
  onClearCategories,
  formatMoney,
}: BillingReportsPanelProps) {
  const [expandedStat, setExpandedStat] = useState<StatKey | null>(null);
  // The "Save as favourite" form: closed (null) or the name and period typed so far.
  const [favouriteDraft, setFavouriteDraft] = useState<{ name: string; period: ReportFavouritePeriod } | null>(null);
  const [savingFavourite, setSavingFavourite] = useState(false);
  async function saveFavourite() {
    if (!favouriteDraft?.name.trim()) return;
    setSavingFavourite(true);
    const saved = await onSaveFavourite(favouriteDraft.name.trim(), favouriteDraft.period);
    setSavingFavourite(false);
    if (saved) setFavouriteDraft(null);
  }
  // The "Email" form: closed (null) or the address and format chosen so far.
  const [emailDraft, setEmailDraft] = useState<{ to: string; format: ReportFormat } | null>(null);
  const [sendingEmail, setSendingEmail] = useState(false);
  async function sendEmail() {
    if (!emailDraft?.to.trim()) return;
    setSendingEmail(true);
    const sent = await onEmail(emailDraft.to.trim(), emailDraft.format);
    setSendingEmail(false);
    if (sent) setEmailDraft(null);
  }
  const toggleStat = (key: StatKey) => setExpandedStat((current) => (current === key ? null : key));
  const statProps = (key: StatKey) => ({
    type: "button" as const,
    className: `data-card report-stat report-stat-button${expandedStat === key ? " active" : ""}`,
    "aria-expanded": expandedStat === key,
    onClick: () => toggleStat(key),
  });
  const currency = summary?.currency ?? "";
  const money = (amount: number) => formatMoney(amount, currency);
  const chartMax = Math.max(1, ...(summary?.months.flatMap((month) => [month.income, month.expenses]) ?? [0]));
  const hasActivity =
    !!summary && (summary.income.total !== 0 || summary.expenses.total !== 0 || summary.aging.total !== 0);
  const shown = new Set(enabledSections);
  const sectionLabel = (key: ReportSectionKey, fallback: string) =>
    key === "gst" && summary ? `${summary.taxName} summary` : fallback;
  const showStatGrid = shown.has("pl") || shown.has("gst");
  // Expense-category filter (in the by-category section): excluded ids drop out
  // of the breakdown list + exports; the headline Expenses total stays the true
  // total, and a subtotal line makes the filtered view explicit.
  const excludedCategorySet = new Set(excludedCategories);
  const shownExpenseCategories = summary
    ? summary.expenses.byCategory.filter((category) => !excludedCategorySet.has(category.categoryId))
    : [];
  // The report exactly as the PDF, CSV and spreadsheet will carry it.
  const preview = summary ? buildReportDocument(summary, enabledSections, excludedCategories, t) : null;

  return (
    <div className="billing-reports">
      <article className="data-card report-controls">
        <div className="data-card-header">
          <div>
            <span>{t("Reports")}</span>
            <h2>{t("Financial summary")}</h2>
          </div>
        </div>
        <div className="revenue-period-toggle report-preset-toggle" role="tablist" aria-label={t("Report period")}>
          {PRESET_ORDER.map((option) => (
            <button
              key={option}
              className={!activeFavourite && preset === option ? "active" : ""}
              onClick={() => onSelectPreset(option)}
              role="tab"
              aria-selected={!activeFavourite && preset === option}
              type="button"
            >
              {option === "custom" ? t("Custom") : REPORT_PRESET_LABELS[option]}
            </button>
          ))}
          {favourites.map((favourite) => (
            <button
              key={favourite.id}
              className={`report-favourite-tab${activeFavourite?.id === favourite.id ? " active" : ""}`}
              onClick={() => onSelectFavourite(favourite.id)}
              role="tab"
              aria-selected={activeFavourite?.id === favourite.id}
              type="button"
            >
              <Star size={13} aria-hidden="true" />{" "}{favourite.name}
            </button>
          ))}
          <button
            className="report-favourite-add"
            type="button"
            onClick={() => setFavouriteDraft(favouriteDraft ? null : { name: activeFavourite?.name ?? "", period: activeFavourite?.period ?? "month" })}
            aria-expanded={!!favouriteDraft}
          >
            {t("+ Save as favourite")}
          </button>
        </div>
        {favouriteDraft && (
          <div className="report-custom-range">
            <label className="settings-field">
              <span>{t("Favourite name")}</span>
              <input
                type="text"
                maxLength={60}
                value={favouriteDraft.name}
                placeholder={t("e.g. Monthly GST")}
                onChange={(event) => setFavouriteDraft({ ...favouriteDraft, name: event.target.value })}
              />
            </label>
            <label className="settings-field">
              <span>{t("It covers")}</span>
              <select
                value={favouriteDraft.period}
                onChange={(event) => setFavouriteDraft({ ...favouriteDraft, period: event.target.value as ReportFavouritePeriod })}
              >
                {REPORT_FAVOURITE_PERIODS.map((option) => (
                  <option key={option.key} value={option.key}>{option.label}</option>
                ))}
              </select>
            </label>
            <button className="outline-button" type="button" onClick={() => void saveFavourite()} disabled={savingFavourite || !favouriteDraft.name.trim()}>
              {savingFavourite ? t("Saving…") : t("Save")}
            </button>
            <span className="field-help">{t("Saves the options chosen below (business, how income is counted, sections and left-out categories). Saving under a name already used replaces that favourite.")}</span>
          </div>
        )}
        {activeFavourite && (
          <div className="report-favourite-period">
            <button className="outline-button" type="button" onClick={() => onStepFavourite(-1)} aria-label={t("Earlier period")}>
              <ChevronLeft size={16} />
            </button>
            <strong>{favouritePeriodLabel}</strong>
            <button className="outline-button" type="button" onClick={() => onStepFavourite(1)} disabled={!canStepFavouriteForward} aria-label={t("Later period")}>
              <ChevronRight size={16} />
            </button>
            <button className="text-button" type="button" onClick={() => onDeleteFavourite(activeFavourite.id)}>
              {t("Remove this favourite")}
            </button>
          </div>
        )}
        {businesses.length > 0 && (
          <div className="report-section-toggle" role="group" aria-label={t("Business")}>
            <span className="report-toggle-label">{t("Business:")}</span>
            {[{ id: "all", name: t("All together") }, { id: "main", name: mainBusinessName }, ...businesses].map((option) => (
              <button
                key={option.id}
                type="button"
                className={business === option.id ? "active" : ""}
                aria-pressed={business === option.id}
                onClick={() => onSelectBusiness(option.id)}
              >
                {option.name}
              </button>
            ))}
            {business !== "all" && business !== "main" && basis !== "bank" && (
              <span className="field-help">{t("Invoices always belong to {mainName}. Count income by Money in the bank to see this business's income.", { mainName: mainBusinessName })}</span>
            )}
          </div>
        )}
        <div className="report-section-toggle" role="group" aria-label={t("Income counted by")}>
          <span className="report-toggle-label">{t("Income counted by:")}</span>
          {(["invoice", "payment", "bank"] as const).map((option) => (
            <button
              key={option}
              type="button"
              className={basis === option ? "active" : ""}
              aria-pressed={basis === option}
              onClick={() => onSelectBasis(option)}
            >
              {REPORT_BASIS_LABELS[option]}
            </button>
          ))}
        </div>
        {basis === "bank" && (
          <div className="report-section-toggle" role="group" aria-label={t("Stripe payouts counted as")}>
            <span className="report-toggle-label">{t("Stripe payouts counted as:")}</span>
            <button type="button" className={stripeGross ? "" : "active"} aria-pressed={!stripeGross} onClick={() => onSelectStripeGross(false)}>
              {t("Amount landed")}
            </button>
            <button type="button" className={stripeGross ? "active" : ""} aria-pressed={stripeGross} onClick={() => onSelectStripeGross(true)}>
              {t("Sales before fees")}
            </button>
            {stripeGross && summary && !summary.stripePayouts.linked && (
              <span className="field-help">{t("No Stripe payout details for this range, so payouts show as the amount landed. Connect Stripe (accounting) in Integrations to read them.")}</span>
            )}
            {summary?.stripePayouts.gross && (
              <span className="field-help">{t("{fees} of Stripe fees added to income and to expenses.", { fees: formatMoney(summary.stripePayouts.fees, summary.currency) })}</span>
            )}
          </div>
        )}
        {!activeFavourite && preset === "custom" && (
          <div className="report-custom-range">
            <label className="settings-field">
              <span>{t("From")}</span>
              <input className="w-date" type="date" value={customStart} onChange={(event) => onCustomStartChange(event.target.value)} />
            </label>
            <label className="settings-field">
              <span>{t("To")}</span>
              <input className="w-date" type="date" value={customEnd} onChange={(event) => onCustomEndChange(event.target.value)} />
            </label>
            <button className="outline-button" onClick={onApplyCustom} disabled={!customStart || !customEnd} type="button">{t("Apply")}</button>
          </div>
        )}
        {summary && (
          <p className="field-help report-range-caption">{t("{rangeStart} to {rangeEnd}", { rangeStart: summary.rangeStart, rangeEnd: summary.rangeEnd })}</p>
        )}
        <ReportRecordsCheck start={rangeStart} end={rangeEnd} onChanged={onRetry} />
        {summary && (
          <div className="report-section-toggle" role="group" aria-label={t("Include sections")}>
            <span className="report-toggle-label">{t("Include:")}</span>
            {REPORT_SECTIONS.map((section) => {
              const on = shown.has(section.key);
              return (
                <button
                  key={section.key}
                  type="button"
                  className={on ? "active" : ""}
                  aria-pressed={on}
                  onClick={() => onToggleSection(section.key)}
                >
                  {sectionLabel(section.key, section.label)}
                </button>
              );
            })}
          </div>
        )}
      </article>

      {loadState === "error" ? (
        <article className="data-card">
          <p>{t("Could not load reports.")}</p>
          <button className="outline-button" onClick={onRetry} type="button">{t("Try again")}</button>
        </article>
      ) : loadState === "loading" && !summary ? (
        <article className="data-card">
          <Loading what={t("reports")} />
        </article>
      ) : summary ? (
        <>
          {summary.expenses.excludedCategoryNames && summary.expenses.excludedCategoryNames.length > 0 && (
            <div className="report-filter-banner" role="status">
              <span>
                <strong>{t("Filtered report")}</strong>{" "}{t("— expense figures (total, net profit, {taxName}, chart) exclude: {excludedCategoryNames}. Income, top customers and A/R are unaffected.", { taxName: summary.taxName, excludedCategoryNames: summary.expenses.excludedCategoryNames.join(", ") })}</span>
              <button className="text-button" type="button" onClick={onClearCategories}>{t("Show all categories")}</button>
            </div>
          )}
          {showStatGrid && (
            <div className="report-stat-grid">
              {shown.has("pl") && (
                <>
                  <button {...statProps("income")}>
                    <span>{t("Income")}</span>
                    <strong>{money(summary.income.total)}</strong>
                    <small>
                      {summary.basis === "bank"
                        ? tn(summary.income.invoiceCount, "{count} payment landed", "{count} payments landed")
                        : summary.basis === "payment"
                        ? tn(summary.income.invoiceCount, "{count} invoice paid", "{count} invoices paid")
                        : tn(summary.income.invoiceCount, "{count} invoice", "{count} invoices")}
                    </small>
                  </button>
                  <button {...statProps("expenses")}>
                    <span>{t("Expenses")}</span>
                    <strong>{money(summary.expenses.total)}</strong>
                    <small>{t("{count} logged", { count: summary.expenses.count })}</small>
                  </button>
                  <button {...statProps("net")}>
                    <span>{t("Net profit")}</span>
                    <strong className={summary.netProfit < 0 ? "report-negative" : "report-positive"}>{money(summary.netProfit)}</strong>
                    <small>{t("income minus expenses")}</small>
                  </button>
                </>
              )}
              {shown.has("gst") && (
                <button {...statProps("gst")}>
                  <span>{t("Net {taxName}", { taxName: summary.taxName })}</span>
                  <strong>{money(Math.abs(summary.gst.net))}</strong>
                  <small>
                    {summary.gst.net >= 0 ? "payable" : "refund"} · {summary.taxRate}%
                    {summary.gst.unclassified.count
                      ? ` · ${t("{count} expenses not yet classified", { count: summary.gst.unclassified.count })}`
                      : ""}
                  </small>
                </button>
              )}
            </div>
          )}

          {showStatGrid && expandedStat && expandedStat !== "expenses" && (
            <article className="data-card">
              <div className="data-card-header">
                <div>
                  <span>{t("Income")}</span>
                  <h2>{summary.basis === "bank" ? t("Money landed") : summary.basis === "payment" ? t("Invoices paid") : t("Invoices issued")}</h2>
                </div>
                <strong>{money(summary.income.total)}</strong>
              </div>
              {summary.income.items.length ? (
                <table className="report-aging-table">
                  <thead>
                    <tr>
                      <th>{summary.basis === "payment" ? t("Paid") : t("Date")}</th>
                      <th>{summary.basis === "bank" ? t("Invoice or category") : t("Invoice")}</th>
                      <th>{summary.basis === "bank" ? t("From") : t("Customer")}</th>
                      <th className="report-num">{summary.taxName}</th>
                      <th className="report-num">{t("Amount")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.income.items.map((item) => (
                      <tr key={item.id}>
                        <td>{item.date}</td>
                        <td>{item.invoiceNumber || item.categoryName}</td>
                        <td>{item.customerName}</td>
                        <td className="report-num">{money(item.tax)}</td>
                        <td className="report-num">{money(item.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="field-help">{t("No income in this range.")}</p>
              )}
            </article>
          )}

          {showStatGrid && expandedStat && expandedStat !== "income" && (
            <article className="data-card">
              <div className="data-card-header">
                <div>
                  <span>{t("Expenses")}</span>
                  <h2>{t("Expenses logged")}</h2>
                </div>
                <strong>{money(summary.expenses.total)}</strong>
              </div>
              {summary.expenses.items.length ? (
                <table className="report-aging-table">
                  <thead>
                    <tr>
                      <th>{t("Date")}</th>
                      <th>{t("Description")}</th>
                      <th>{t("Category")}</th>
                      <th className="report-num">{summary.taxName}</th>
                      <th className="report-num">{t("Amount")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.expenses.items.map((item) => (
                      <tr key={item.id}>
                        <td>{item.date}</td>
                        <td>{item.vendor ? `${item.description} · ${item.vendor}` : item.description}</td>
                        <td>{item.categoryName}</td>
                        <td className="report-num">{item.gstStatus === "unknown" ? "?" : money(item.tax)}</td>
                        <td className="report-num">{money(item.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="field-help">{t("No expenses logged in this range.")}</p>
              )}
            </article>
          )}

          {shown.has("chart") && (
          <article className="data-card">
            <div className="data-card-header">
              <div>
                <span>{t("Income vs expenses")}</span>
                <h2>{t("{netProfit} net", { netProfit: money(summary.netProfit) })}</h2>
              </div>
              <div className="report-legend">
                <span className="report-legend-income">{t("Income")}</span>
                <span className="report-legend-expense">{t("Expenses")}</span>
              </div>
            </div>
            {summary.months.length ? (
              <div className="report-chart" aria-hidden="true">
                {summary.months.map((month) => (
                  <div key={month.monthStart} className="report-chart-track" title={t("{label}: {income} in, {expenses} out", { label: month.label, income: money(month.income), expenses: money(month.expenses) })}>
                    <div className="report-chart-bars">
                      <div className="report-chart-bar report-chart-bar-income" style={{ height: `${Math.max(2, Math.round((month.income / chartMax) * 100))}%` }} />
                      <div className="report-chart-bar report-chart-bar-expense" style={{ height: `${Math.max(2, Math.round((month.expenses / chartMax) * 100))}%` }} />
                    </div>
                    <span>{month.label}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="field-help">{t("No activity in this range.")}</p>
            )}
          </article>
          )}

          {(shown.has("expensesByCategory") || shown.has("topCustomers")) && (
          <div className="billing-dashboard-grid">
            {shown.has("expensesByCategory") && (
            <article className="data-card">
              <div className="data-card-header">
                <div>
                  <span>{t("Expenses")}</span>
                  <h2>{t("By category")}</h2>
                </div>
              </div>
              {summary.expenses.byCategory.length ? (
                <>
                  {summary.expenses.byCategory.length > 1 && (
                    <div className="report-category-toggle" role="group" aria-label={t("Include expense categories")}>
                      <span className="report-toggle-label">{t("Categories:")}</span>
                      {summary.expenses.byCategory.map((category) => {
                        const on = !excludedCategorySet.has(category.categoryId);
                        return (
                          <button
                            key={category.categoryId}
                            type="button"
                            className={on ? "active" : ""}
                            aria-pressed={on}
                            onClick={() => onToggleCategory(category.categoryId)}
                          >
                            {category.categoryName}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {shownExpenseCategories.length ? (
                    <ul className="report-breakdown">
                      {shownExpenseCategories.map((category) => (
                        <li key={category.categoryId}>
                          <span>{category.categoryName}</span>
                          <strong>{money(category.total)}</strong>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="field-help">{t("No categories selected.")}</p>
                  )}
                </>
              ) : (
                <p className="field-help">{t("No expenses logged in this range.")}</p>
              )}
            </article>
            )}

            {shown.has("topCustomers") && (
            <article className="data-card">
              <div className="data-card-header">
                <div>
                  <span>{t("Income")}</span>
                  <h2>{summary.basis === "bank" ? t("Top payers") : t("Top customers")}</h2>
                </div>
              </div>
              {summary.topCustomers.length ? (
                <ul className="report-breakdown">
                  {summary.topCustomers.map((customer) => (
                    <li key={customer.customerName}>
                      <span>
                        {customer.customerName}
                        <small>
                          {" "}
                          {summary.basis === "bank"
                            ? tn(customer.invoiceCount, "· {count} payment", "· {count} payments")
                            : tn(customer.invoiceCount, "· {count} invoice", "· {count} invoices")}
                        </small>
                      </span>
                      <strong>{money(customer.total)}</strong>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="field-help">{t("No income in this range.")}</p>
              )}
            </article>
            )}
          </div>
          )}

          {preview && (
          <article className="data-card report-preview">
            <div className="data-card-header">
              <div>
                <span>{t("Report preview")}</span>
                <h2>{t("{rangeStart} to {rangeEnd}", { rangeStart: summary.rangeStart, rangeEnd: summary.rangeEnd })}</h2>
              </div>
              <div className="report-actions">
                {REPORT_FORMATS.map((format) => (
                  <button key={format} className="outline-button" onClick={() => onExport(format)} type="button">
                    <Download size={16} />{" "}{FORMAT_LABELS[format]}
                  </button>
                ))}
                <button
                  className="outline-button"
                  onClick={() => setEmailDraft(emailDraft ? null : { to: "", format: "pdf" })}
                  aria-expanded={!!emailDraft}
                  type="button"
                >
                  <ClarityEmail size={16} />{" "}{t("Email")}
                </button>
              </div>
            </div>
            {emailDraft && (
              <div className="report-custom-range">
                <label className="settings-field">
                  <span>{t("Send to")}</span>
                  <input
                    type="email"
                    maxLength={180}
                    value={emailDraft.to}
                    placeholder={t("name@example.com")}
                    onChange={(event) => setEmailDraft({ ...emailDraft, to: event.target.value })}
                  />
                </label>
                <label className="settings-field">
                  <span>{t("Attached as")}</span>
                  <select
                    value={emailDraft.format}
                    onChange={(event) => setEmailDraft({ ...emailDraft, format: event.target.value as ReportFormat })}
                  >
                    {REPORT_FORMATS.map((format) => (
                      <option key={format} value={format}>{FORMAT_LABELS[format]}</option>
                    ))}
                  </select>
                </label>
                <button className="outline-button" type="button" onClick={() => void sendEmail()} disabled={sendingEmail || !emailDraft.to.trim()}>
                  {sendingEmail ? t("Sending…") : t("Send")}
                </button>
              </div>
            )}
            <div className="report-preview-page">
              <header className="report-preview-head">
                <strong>{preview.businessName || mainBusinessName}</strong>
                <span>{preview.title}</span>
              </header>
              <dl className="report-preview-meta">
                {preview.meta.map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
              {preview.tables.map((table) => (
                <section key={table.title}>
                  <h3>{table.title}</h3>
                  {table.rows.length ? (
                    <table className="report-aging-table">
                      {table.columns.length > 2 && (
                        <thead>
                          <tr>
                            {table.columns.map((column, index) => (
                              <th key={index} className={column.kind === "text" ? undefined : "report-num"}>{column.label}</th>
                            ))}
                          </tr>
                        </thead>
                      )}
                      <tbody>
                        {table.rows.map((row, rowIndex) => (
                          <tr key={rowIndex} className={row.bold ? "report-preview-total" : undefined}>
                            {row.cells.map((cell, index) => (
                              <td key={index} className={table.columns[index].kind === "text" ? undefined : "report-num"}>
                                {table.columns[index].kind === "money" && typeof cell === "number" ? money(cell) : cell}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <p className="field-help">{preview.emptyText}</p>
                  )}
                </section>
              ))}
              {preview.tables.length === 0 && (
                <p className="field-help">{t("No sections selected. Use the “Include” buttons above to add sections to the report.")}</p>
              )}
            </div>
          </article>
          )}

          {!hasActivity && enabledSections.length > 0 && (
            <p className="field-help">{t("No invoices or expenses fall in this range yet. Pick a wider period or issue an invoice to see figures here.")}</p>
          )}
        </>
      ) : (
        <article className="data-card">
          <p>{t("No report data yet.")}</p>
        </article>
      )}
    </div>
  );
}
