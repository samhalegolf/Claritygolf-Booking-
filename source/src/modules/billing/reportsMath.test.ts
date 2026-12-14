import { test } from "node:test";
import assert from "node:assert/strict";
import { financialYearStart, presetRange, buildReportCsv, favouriteRange } from "./reportsMath.ts";
import type { BillingReportSummary } from "./types.ts";

const utc = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const localDay = (iso: string) => {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(year, month - 1, day);
};

test("financial year starts 1 April, same year from April onward", () => {
  assert.equal(financialYearStart(utc("2026-07-18")).toISOString().slice(0, 10), "2026-04-01");
  assert.equal(financialYearStart(utc("2026-04-01")).toISOString().slice(0, 10), "2026-04-01");
});

test("financial year rolls back to previous April before April", () => {
  assert.equal(financialYearStart(utc("2026-03-31")).toISOString().slice(0, 10), "2025-04-01");
  assert.equal(financialYearStart(utc("2026-01-10")).toISOString().slice(0, 10), "2025-04-01");
});

test("this-month stops today and last-month spans the whole month", () => {
  assert.deepEqual(presetRange("this-month", localDay("2026-07-18")), { start: "2026-07-01", end: "2026-07-18" });
  assert.deepEqual(presetRange("last-month", localDay("2026-01-15")), { start: "2025-12-01", end: "2025-12-31" });
});

test("this-quarter starts at the quarter boundary and stops today", () => {
  assert.deepEqual(presetRange("this-quarter", localDay("2026-07-18")), { start: "2026-07-01", end: "2026-07-18" });
  assert.deepEqual(presetRange("this-quarter", localDay("2026-02-02")), { start: "2026-01-01", end: "2026-02-02" });
});

test("this financial year stops today and the previous year stays complete", () => {
  assert.deepEqual(presetRange("this-financial-year", localDay("2026-07-18")), { start: "2026-04-01", end: "2026-07-18" });
  assert.deepEqual(presetRange("last-financial-year", localDay("2026-07-18")), { start: "2025-04-01", end: "2026-03-31" });
  // Before April, "this" FY is the one that began the previous April.
  assert.deepEqual(presetRange("this-financial-year", localDay("2026-02-01")), { start: "2025-04-01", end: "2026-02-01" });
});

test("custom preset has no computed range", () => {
  assert.equal(presetRange("custom", localDay("2026-07-18")), null);
});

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

test("CSV includes every section and quotes cells with commas", () => {
  const csv = buildReportCsv(summary());
  assert.match(csv, /Profit & loss/);
  assert.match(csv, /Net profit,770\.00/);
  assert.match(csv, /GST summary \(15%\)/);
  assert.match(csv, /Top customers/);
  assert.match(csv, /Total outstanding,100\.00/);
  // A category name containing a comma must be quoted so columns don't shift.
  assert.match(csv, /"Travel, gear",2,230\.00/);
  assert.match(csv, /SHG-0401,Golf HQ,2026-06-20,28,100\.00/);
});

test("CSV only emits the selected sections", () => {
  const csv = buildReportCsv(summary(), ["pl", "aging"]);
  // Selected sections present...
  assert.match(csv, /Profit & loss/);
  assert.match(csv, /Total outstanding,100\.00/);
  // ...unselected ones omitted entirely.
  assert.doesNotMatch(csv, /GST summary/);
  assert.doesNotMatch(csv, /Top customers/);
  assert.doesNotMatch(csv, /Expenses by category/);
});

test("CSV with no sections still carries the header", () => {
  const csv = buildReportCsv(summary(), []);
  assert.match(csv, /Financial report/);
  assert.doesNotMatch(csv, /Profit & loss/);
});

test("CSV drops excluded expense categories from the by-category block", () => {
  const csv = buildReportCsv(summary(), ["expensesByCategory"], ["c1"]);
  // Header stays; the excluded category row is gone.
  assert.match(csv, /Expenses by category/);
  assert.doesNotMatch(csv, /"Travel, gear"/);
});

test("CSV annotates the filtered categories when the summary names them", () => {
  const filtered = summary();
  filtered.expenses.excludedCategoryNames = ["Personal", "Drawings"];
  const csv = buildReportCsv(filtered);
  assert.match(csv, /Filtered,Expenses exclude: Personal; Drawings/);
});

test("CSV labels the income basis and drops the status split on a payment basis", () => {
  const invoiceCsv = buildReportCsv(summary(), ["pl"]);
  assert.match(invoiceCsv, /Income counted by,Invoice date/);
  assert.match(invoiceCsv, /Income by status/);

  const paymentCsv = buildReportCsv({ ...summary(), basis: "payment" }, ["pl"]);
  assert.match(paymentCsv, /Income counted by,Payment received/);
  assert.doesNotMatch(paymentCsv, /Income by status/);
});

test("current report presets handle first days, leap day and completed boundaries", () => {
  assert.deepEqual(presetRange("this-month", localDay("2026-01-01")), { start: "2026-01-01", end: "2026-01-01" });
  assert.deepEqual(presetRange("this-quarter", localDay("2026-04-01")), { start: "2026-04-01", end: "2026-04-01" });
  assert.deepEqual(presetRange("this-financial-year", localDay("2026-04-01")), { start: "2026-04-01", end: "2026-04-01" });
  assert.deepEqual(presetRange("this-month", localDay("2024-02-29")), { start: "2024-02-01", end: "2024-02-29" });
  assert.deepEqual(presetRange("last-month", localDay("2024-03-01")), { start: "2024-02-01", end: "2024-02-29" });
});

test("report presets follow the local day before and after UTC midnight", () => {
  const original = process.env.TZ;
  try {
    process.env.TZ = "Pacific/Auckland";
    assert.deepEqual(presetRange("this-month", new Date("2026-12-31T12:00:00Z")), { start: "2027-01-01", end: "2027-01-01" });
    process.env.TZ = "America/Los_Angeles";
    assert.deepEqual(presetRange("this-month", new Date("2027-01-01T01:00:00Z")), { start: "2026-12-01", end: "2026-12-31" });
  } finally {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  }
});

test("a favourite covers whole periods, stepped back from the one today is in", () => {
  // Monday 14 December 2026.
  const ref = new Date(2026, 11, 14);
  assert.deepEqual(favouriteRange("month", ref, 0), { start: "2026-12-01", end: "2026-12-31" });
  assert.deepEqual(favouriteRange("month", ref, -1), { start: "2026-11-01", end: "2026-11-30" });
  assert.deepEqual(favouriteRange("month", ref, -12), { start: "2025-12-01", end: "2025-12-31" });
  assert.deepEqual(favouriteRange("week", ref, 0), { start: "2026-12-14", end: "2026-12-20" });
  assert.deepEqual(favouriteRange("week", ref, -1), { start: "2026-12-07", end: "2026-12-13" });
  assert.deepEqual(favouriteRange("quarter", ref, -1), { start: "2026-07-01", end: "2026-09-30" });
  assert.deepEqual(favouriteRange("financial-year", ref, 0), { start: "2026-04-01", end: "2027-03-31" });
  assert.deepEqual(favouriteRange("financial-year", ref, -1), { start: "2025-04-01", end: "2026-03-31" });
});

test("a favourite week starts on Monday even when today is Sunday", () => {
  assert.deepEqual(favouriteRange("week", new Date(2026, 11, 20), 0), { start: "2026-12-14", end: "2026-12-20" });
});
