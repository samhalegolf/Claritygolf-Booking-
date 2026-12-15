import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ALL_REPORT_SECTIONS,
  DEFAULT_REPORT_SECTIONS,
  buildReportDocument,
  reportDocumentCsv,
  reportDocumentXlsx,
  type ReportSectionKey,
} from "./reportDocument.ts";
import { t } from "../../lib/i18n.ts";
import type { BillingReportSummary } from "./types.ts";

function summary(): BillingReportSummary {
  return {
    currency: "NZD",
    taxName: "GST",
    taxRate: 15,
    rangeStart: "2026-04-01",
    rangeEnd: "2026-06-30",
    basis: "invoice",
    businessName: "",
    generatedAt: "2026-07-18T00:00:00.000Z",
    income: { total: 1000, invoiceCount: 3, byStatus: { sent: 400, paid: 500, overdue: 100 }, items: [] },
    stripePayouts: { linked: 0, gross: false, fees: 0 },
    expenses: {
      total: 230,
      count: 2,
      items: [],
      byCategory: [{ categoryId: "c1", categoryName: "Travel, gear", total: 230, count: 2 }],
    },
    netProfit: 770,
    gst: { collected: 130.43, onExpenses: 30, net: 100.43 , unclassified: { count: 0, total: 0 } },
    months: [{ label: "Apr 26", monthStart: "2026-04-01", income: 1000, expenses: 230, net: 770 }],
    topCustomers: [{ customerName: "Golf HQ", total: 1000, invoiceCount: 3 }],
    aging: {
      asOf: "2026-07-18",
      current: 0,
      d1_30: 100,
      d31_60: 0,
      d61_90: 0,
      d90plus: 0,
      total: 100,
      invoices: [{ invoiceNumber: "SHG-0401", customerName: "Golf HQ", dueDate: "2026-06-20", daysOverdue: 28, outstanding: 100, bucket: "d1_30" }],
    },
  };
}

function csv(report: BillingReportSummary, sections: readonly ReportSectionKey[] = ALL_REPORT_SECTIONS, excluded: string[] = []) {
  return reportDocumentCsv(buildReportDocument(report, sections, excluded, t));
}

test("accounts receivable is there to add, not on by default", () => {
  assert.equal(DEFAULT_REPORT_SECTIONS.includes("aging"), false);
  const titles = buildReportDocument(summary(), DEFAULT_REPORT_SECTIONS, [], t).tables.map((table) => table.title);
  assert.equal(titles.some((title) => /Accounts receivable|Outstanding invoices/.test(title)), false);
});

test("CSV includes every section and quotes cells with commas", () => {
  const out = csv(summary());
  assert.match(out, /Profit & loss/);
  assert.match(out, /Net profit,770\.00/);
  assert.match(out, /GST summary \(15%\)/);
  assert.match(out, /Net GST payable,100\.43/);
  assert.match(out, /Top customers/);
  assert.match(out, /Total outstanding,100\.00/);
  // A category name containing a comma must be quoted so columns don't shift.
  assert.match(out, /"Travel, gear",2,230\.00/);
  assert.match(out, /SHG-0401,Golf HQ,2026-06-20,28,100\.00/);
});

test("CSV only emits the selected sections", () => {
  const out = csv(summary(), ["pl", "aging"]);
  assert.match(out, /Profit & loss/);
  assert.match(out, /Total outstanding,100\.00/);
  assert.doesNotMatch(out, /GST summary/);
  assert.doesNotMatch(out, /Top customers/);
  assert.doesNotMatch(out, /Expenses by category/);
});

test("CSV with no sections still carries the header", () => {
  const out = csv(summary(), []);
  assert.match(out, /Financial report/);
  assert.doesNotMatch(out, /Profit & loss/);
});

test("CSV drops excluded expense categories from the by-category block", () => {
  const out = csv(summary(), ["expensesByCategory"], ["c1"]);
  assert.match(out, /Expenses by category/);
  assert.doesNotMatch(out, /"Travel, gear"/);
});

test("CSV annotates the filtered categories when the summary names them", () => {
  const filtered = summary();
  filtered.expenses.excludedCategoryNames = ["Personal", "Drawings"];
  assert.match(csv(filtered), /Filtered,Expenses exclude: Personal; Drawings/);
});

test("CSV labels the income basis and drops the status split on a payment basis", () => {
  const invoiceCsv = csv(summary(), ["pl"]);
  assert.match(invoiceCsv, /Income counted by,Invoice date/);
  assert.match(invoiceCsv, /Income by status/);

  const paymentCsv = csv({ ...summary(), basis: "payment" }, ["pl"]);
  assert.match(paymentCsv, /Income counted by,Payment received/);
  assert.doesNotMatch(paymentCsv, /Income by status/);
});

test("a GST refund reads as a refund, not a negative amount", () => {
  const refund = summary();
  refund.gst.net = -12.5;
  assert.match(csv(refund, ["gst"]), /Net GST refund,12\.50/);
});

test("the spreadsheet is a zip holding the same figures", () => {
  const bytes = reportDocumentXlsx(buildReportDocument(summary(), ALL_REPORT_SECTIONS, [], t));
  // Zip signature, then the files stored uncompressed.
  assert.deepEqual([...bytes.slice(0, 4)], [0x50, 0x4b, 0x03, 0x04]);
  const text = new TextDecoder().decode(bytes);
  assert.match(text, /xl\/worksheets\/sheet1\.xml/);
  assert.match(text, /Profit &amp; loss/);
  assert.match(text, /<v>770<\/v>/);
  assert.match(text, /SHG-0401/);
});
