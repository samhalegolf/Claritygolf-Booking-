// Pure helpers for the Billing > Reports tab: date-range presets and labels.
// Kept side-effect-free and unit-tested (reportsMath.test.ts) so the
// financial-year boundaries can't silently drift.
// Presets follow the viewer’s local calendar day, then use UTC for date
// arithmetic and YYYY-MM-DD keys to match the date-only billing records.

import type { BillingReportBasis } from "./types";
import type { ReportSectionKey } from "./reportDocument";
import { t } from "../../lib/i18n";

export type ReportRangePreset =
  | "this-month"
  | "last-month"
  | "this-quarter"
  | "this-financial-year"
  | "last-financial-year"
  | "custom";

export type ReportRange = { start: string; end: string };

function ymd(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function utc(year: number, monthIndex: number, day: number): Date {
  return new Date(Date.UTC(year, monthIndex, day));
}

// NZ financial year runs 1 April -> 31 March. The start-of-FY for a reference
// date is 1 April of the same calendar year if we're in April or later,
// otherwise 1 April of the previous year.
export function financialYearStart(ref: Date): Date {
  const year = ref.getUTCFullYear();
  return ref.getUTCMonth() >= 3 ? utc(year, 3, 1) : utc(year - 1, 3, 1);
}

// Resolve a preset to a concrete { start, end }. "custom" has no computable
// range (the caller supplies the dates), so it returns null. Current periods
// stop today; completed periods retain their full range.
export function presetRange(preset: ReportRangePreset, ref: Date): ReportRange | null {
  const today = utc(ref.getFullYear(), ref.getMonth(), ref.getDate());
  const year = today.getUTCFullYear();
  const month = today.getUTCMonth();

  switch (preset) {
    case "this-month":
      return { start: ymd(utc(year, month, 1)), end: ymd(today) };
    case "last-month":
      return { start: ymd(utc(year, month - 1, 1)), end: ymd(utc(year, month, 0)) };
    case "this-quarter": {
      const quarterStartMonth = Math.floor(month / 3) * 3;
      return { start: ymd(utc(year, quarterStartMonth, 1)), end: ymd(today) };
    }
    case "this-financial-year": {
      const fyStart = financialYearStart(today);
      return { start: ymd(fyStart), end: ymd(today) };
    }
    case "last-financial-year": {
      const fyStart = financialYearStart(today);
      return { start: ymd(utc(fyStart.getUTCFullYear() - 1, 3, 1)), end: ymd(utc(fyStart.getUTCFullYear(), 2, 31)) };
    }
    case "custom":
    default:
      return null;
  }
}

// A report favourite covers one whole calendar period of a fixed kind. Only
// which one it points at changes: `offset` 0 is the period today falls in, -1
// the one before it, and so on. Weeks run Monday to Sunday.
export type ReportFavouritePeriod = "week" | "month" | "quarter" | "financial-year";

export const REPORT_FAVOURITE_PERIODS: ReadonlyArray<{ key: ReportFavouritePeriod; label: string }> = [
  { key: "week", label: t("A week") },
  { key: "month", label: t("A month") },
  { key: "quarter", label: t("A quarter") },
  { key: "financial-year", label: t("A financial year") },
];

export function favouriteRange(period: ReportFavouritePeriod, ref: Date, offset: number): ReportRange {
  const today = utc(ref.getFullYear(), ref.getMonth(), ref.getDate());
  const year = today.getUTCFullYear();
  const month = today.getUTCMonth();
  switch (period) {
    case "week": {
      const monday = today.getUTCDate() - ((today.getUTCDay() + 6) % 7) + offset * 7;
      return { start: ymd(utc(year, month, monday)), end: ymd(utc(year, month, monday + 6)) };
    }
    case "quarter": {
      const startMonth = Math.floor(month / 3) * 3 + offset * 3;
      return { start: ymd(utc(year, startMonth, 1)), end: ymd(utc(year, startMonth + 3, 0)) };
    }
    case "financial-year": {
      const startYear = financialYearStart(today).getUTCFullYear() + offset;
      return { start: ymd(utc(startYear, 3, 1)), end: ymd(utc(startYear + 1, 2, 31)) };
    }
    case "month":
    default:
      return { start: ymd(utc(year, month + offset, 1)), end: ymd(utc(year, month + offset + 1, 0)) };
  }
}

// What the period is called beside the back and forward arrows: a month by
// its name, anything else by its first and last day.
export function favouritePeriodLabel(period: ReportFavouritePeriod, range: ReportRange): string {
  const start = new Date(`${range.start}T00:00:00Z`);
  const end = new Date(`${range.end}T00:00:00Z`);
  if (period === "month") return start.toLocaleDateString(undefined, { month: "long", year: "numeric", timeZone: "UTC" });
  const day = (date: Date) => date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  return `${day(start)} – ${day(end)}`;
}

export const REPORT_BASIS_LABELS: Record<BillingReportBasis, string> = {
  invoice: t("Invoice date"),
  payment: t("Payment received"),
  bank: t("Money in the bank"),
};

export const REPORT_PRESET_LABELS: Record<Exclude<ReportRangePreset, "custom">, string> = {
  "this-month": t("This month"),
  "last-month": t("Last month"),
  "this-quarter": t("This quarter"),
  "this-financial-year": t("This financial year"),
  "last-financial-year": t("Last financial year"),
};

// What each section is called on its toggle. The sections themselves, and
// the document they make up, are in reportDocument.ts.
export const REPORT_SECTIONS: ReadonlyArray<{ key: ReportSectionKey; label: string }> = [
  { key: "pl", label: t("Profit & Loss") },
  { key: "gst", label: t("Tax summary") },
  { key: "chart", label: t("Income vs expenses") },
  { key: "expensesByCategory", label: t("Expenses by category") },
  { key: "topCustomers", label: t("Top customers") },
  { key: "aging", label: t("Accounts receivable") },
];
