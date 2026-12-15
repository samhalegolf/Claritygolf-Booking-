// The financial report as a document: a heading, a few facts about it, and a
// list of tables. The on-screen preview, the CSV, the spreadsheet and the PDF
// are all drawn from this one description, so what is previewed is what is
// exported.
//
// No imports beyond types and the spreadsheet writer: the billing function
// builds the same document for the PDF and for emailed reports. The words come
// through the `t` passed in -- the app's translator on screen, plain English on
// the server.

import { buildXlsx, type SheetCell } from "../../lib/xlsx.ts";
import type { BillingReportSummary } from "./types.ts";

export type Translate = (text: string, values?: Record<string, string | number>) => string;

// The report is a set of sections that can each be left out.
export const ALL_REPORT_SECTIONS = ["pl", "gst", "chart", "expensesByCategory", "topCustomers", "aging"] as const;
export type ReportSectionKey = (typeof ALL_REPORT_SECTIONS)[number];

// What a new report starts with. Accounts receivable is a snapshot of today,
// not of the period, so it is there to add rather than always on.
export const DEFAULT_REPORT_SECTIONS: readonly ReportSectionKey[] = ALL_REPORT_SECTIONS.filter((key) => key !== "aging");

export const REPORT_FORMATS = ["pdf", "csv", "xlsx"] as const;
export type ReportFormat = (typeof REPORT_FORMATS)[number];

export type ReportColumn = { label: string; kind: "text" | "money" | "count" };
export type ReportRow = { cells: Array<string | number>; bold?: boolean };
export type ReportTable = { title: string; columns: ReportColumn[]; rows: ReportRow[] };

export type ReportDocument = {
  title: string;
  // The one business the report is for; empty when it covers them all.
  businessName: string;
  currency: string;
  rangeStart: string;
  rangeEnd: string;
  meta: Array<[label: string, value: string]>;
  tables: ReportTable[];
  // What a table with no rows says instead.
  emptyText: string;
};

export function reportFileName(document: ReportDocument, format: ReportFormat): string {
  return `financial-report-${document.rangeStart}-to-${document.rangeEnd}.${format}`;
}

export function buildReportDocument(
  summary: BillingReportSummary,
  sections: readonly ReportSectionKey[],
  excludedCategoryIds: readonly string[],
  t: Translate,
): ReportDocument {
  const shown = new Set(sections);
  const excludedCategories = new Set(excludedCategoryIds);
  const text = (label: string): ReportColumn => ({ label, kind: "text" });
  const money = (label: string): ReportColumn => ({ label, kind: "money" });
  const count = (label: string): ReportColumn => ({ label, kind: "count" });
  const amounts = [text(""), money(t("Amount"))];

  const basisLabel =
    summary.basis === "bank" ? t("Money in the bank") : summary.basis === "payment" ? t("Payment received") : t("Invoice date");
  const meta: ReportDocument["meta"] = [];
  if (summary.businessName) meta.push([t("Business"), summary.businessName]);
  meta.push([t("Range"), t("{start} to {end}", { start: summary.rangeStart, end: summary.rangeEnd })]);
  meta.push([t("Income counted by"), basisLabel]);
  if (summary.stripePayouts.gross) {
    meta.push([
      t("Stripe payouts"),
      t("Sales before fees; {fees} of fees added to income and to expenses", { fees: summary.stripePayouts.fees.toFixed(2) }),
    ]);
  }
  meta.push([t("Currency"), summary.currency]);
  meta.push([t("Generated"), String(summary.generatedAt).slice(0, 10)]);
  // So a filtered report is never mistaken for the full picture. The totals
  // already leave these categories out.
  if (summary.expenses.excludedCategoryNames?.length) {
    meta.push([t("Filtered"), t("Expenses exclude: {categories}", { categories: summary.expenses.excludedCategoryNames.join("; ") })]);
  }

  const tables: ReportTable[] = [];

  if (shown.has("pl")) {
    tables.push({
      title: t("Profit & loss"),
      columns: amounts,
      rows: [
        { cells: [t("Income"), summary.income.total] },
        { cells: [t("Expenses"), summary.expenses.total] },
        { cells: [t("Net profit"), summary.netProfit], bold: true },
      ],
    });
    // Counted by payment or by the bank, everything is paid: the split says nothing.
    if (summary.basis === "invoice") {
      tables.push({
        title: t("Income by status"),
        columns: amounts,
        rows: [
          { cells: [t("Paid"), summary.income.byStatus.paid] },
          { cells: [t("Sent"), summary.income.byStatus.sent] },
          { cells: [t("Overdue"), summary.income.byStatus.overdue] },
        ],
      });
    }
  }

  if (shown.has("gst")) {
    const taxName = summary.taxName;
    const rows: ReportRow[] = [
      { cells: [t("{taxName} collected on income", { taxName }), summary.gst.collected] },
      { cells: [t("{taxName} on expenses", { taxName }), summary.gst.onExpenses] },
    ];
    if (summary.gst.unclassified.count) {
      rows.push({ cells: [t("Expenses not yet classified for {taxName} (none claimed)", { taxName }), summary.gst.unclassified.total] });
    }
    rows.push({
      cells: [
        summary.gst.net >= 0 ? t("Net {taxName} payable", { taxName }) : t("Net {taxName} refund", { taxName }),
        Math.abs(summary.gst.net),
      ],
      bold: true,
    });
    tables.push({ title: t("{taxName} summary ({taxRate}%)", { taxName, taxRate: summary.taxRate }), columns: amounts, rows });
  }

  if (shown.has("expensesByCategory")) {
    tables.push({
      title: t("Expenses by category"),
      columns: [text(t("Category")), count(t("Count")), money(t("Amount"))],
      rows: summary.expenses.byCategory
        .filter((category) => !excludedCategories.has(category.categoryId))
        .map((category) => ({ cells: [category.categoryName, category.count, category.total] })),
    });
  }

  if (shown.has("chart")) {
    tables.push({
      title: t("Income vs expenses"),
      columns: [text(t("Month")), money(t("Income")), money(t("Expenses")), money(t("Net"))],
      rows: summary.months.map((month) => ({ cells: [month.label, month.income, month.expenses, month.net] })),
    });
  }

  if (shown.has("topCustomers")) {
    const bank = summary.basis === "bank";
    tables.push({
      title: bank ? t("Top payers") : t("Top customers"),
      columns: [text(bank ? t("From") : t("Customer")), count(bank ? t("Payments") : t("Invoices")), money(t("Income"))],
      rows: summary.topCustomers.map((customer) => ({ cells: [customer.customerName, customer.invoiceCount, customer.total] })),
    });
  }

  if (shown.has("aging")) {
    tables.push({
      title: t("Accounts receivable (as of {date})", { date: summary.aging.asOf }),
      columns: amounts,
      rows: [
        { cells: [t("Current"), summary.aging.current] },
        { cells: [t("1-30 days"), summary.aging.d1_30] },
        { cells: [t("31-60 days"), summary.aging.d31_60] },
        { cells: [t("61-90 days"), summary.aging.d61_90] },
        { cells: [t("90+ days"), summary.aging.d90plus] },
        { cells: [t("Total outstanding"), summary.aging.total], bold: true },
      ],
    });
    tables.push({
      title: t("Outstanding invoices"),
      columns: [text(t("Invoice")), text(t("Customer")), text(t("Due")), count(t("Days overdue")), money(t("Outstanding"))],
      rows: summary.aging.invoices.map((invoice) => ({
        cells: [invoice.invoiceNumber, invoice.customerName, invoice.dueDate, invoice.daysOverdue, invoice.outstanding],
      })),
    });
  }

  return {
    title: t("Financial report"),
    businessName: summary.businessName,
    currency: summary.currency,
    rangeStart: summary.rangeStart,
    rangeEnd: summary.rangeEnd,
    meta,
    tables,
    emptyText: t("No activity in this range."),
  };
}

// The document as a grid, for the CSV and the spreadsheet: the heading and
// facts first, then each table under a header row that starts with its title.
// A blank row separates the blocks.
function documentGrid(document: ReportDocument): SheetCell[][] {
  const grid: SheetCell[][] = [[{ value: document.title, bold: true }]];
  for (const [label, value] of document.meta) grid.push([{ value: label }, { value }]);
  for (const table of document.tables) {
    grid.push([]);
    grid.push([
      { value: table.title, bold: true },
      ...table.columns.slice(1).map((column) => ({ value: column.label, bold: true })),
    ]);
    for (const row of table.rows) {
      grid.push(
        row.cells.map((value, index) => ({ value, bold: row.bold, money: table.columns[index].kind === "money" })),
      );
    }
  }
  return grid;
}

// Wrap a CSV cell in quotes, doubling any inside it, when it holds a comma,
// quote or newline. Money is written to two decimal places.
function csvCell(cell: SheetCell): string {
  const text = typeof cell.value === "number" && cell.money ? cell.value.toFixed(2) : String(cell.value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function reportDocumentCsv(document: ReportDocument): string {
  return documentGrid(document)
    .map((row) => row.map(csvCell).join(","))
    .join("\n");
}

export function reportDocumentXlsx(document: ReportDocument): Uint8Array {
  return buildXlsx(document.title, documentGrid(document));
}
