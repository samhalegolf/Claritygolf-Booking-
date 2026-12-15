// The financial report PDF is drawn from the same document the app previews.
// These check it draws at all -- including the accounts-receivable list, and a
// customer name the standard PDF fonts cannot encode.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PDFDocument } from "pdf-lib";
import { renderReportPdf } from "../billing-api.mts";

type Summary = Parameters<typeof renderReportPdf>[0];
type Branding = Parameters<typeof renderReportPdf>[1];

const branding = {
  businessName: "Golf HQ",
  currency: "NZD",
  taxName: "GST",
  taxNumber: "",
  footerText: "",
  logoDataUrl: "",
  primaryColor: "#123456",
  accentColor: "#654321",
} as Branding;

function summary(invoiceCount: number): Summary {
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
      byCategory: [{ categoryId: "c1", categoryName: "Travel", total: 230, count: 2 }],
      excludedCategoryIds: [],
      excludedCategoryNames: [],
    },
    netProfit: 770,
    gst: { collected: 130.43, onExpenses: 30, net: 100.43, unclassified: { count: 0, total: 0 } },
    months: [{ label: "Apr 26", monthStart: "2026-04-01", income: 1000, expenses: 230, net: 770 }],
    topCustomers: [{ customerName: "Zoë Żółć 田中 with a very long name that will not fit in its column at all", total: 1000, invoiceCount: 3 }],
    aging: {
      asOf: "2026-07-18",
      current: 0,
      d1_30: 100,
      d31_60: 0,
      d61_90: 0,
      d90plus: 0,
      total: 100,
      invoices: Array.from({ length: invoiceCount }, (_, index) => ({
        invoiceNumber: `SHG-${index}`,
        customerName: "Żaneta 田中",
        dueDate: "2026-06-20",
        daysOverdue: 28,
        outstanding: 100,
        bucket: "d1_30" as const,
      })),
    },
  } as Summary;
}

test("the report PDF draws every section, with names its fonts cannot encode", async () => {
  const bytes = await renderReportPdf(summary(3), branding);
  const pdf = await PDFDocument.load(bytes);
  assert.ok(pdf.getPageCount() >= 1);
});

test("a long accounts-receivable list runs on to more pages", async () => {
  const short = await PDFDocument.load(await renderReportPdf(summary(3), branding));
  const long = await PDFDocument.load(await renderReportPdf(summary(60), branding));
  assert.ok(long.getPageCount() > short.getPageCount());
});

test("the report PDF with no sections is still a page with its header", async () => {
  const bytes = await renderReportPdf(summary(3), branding, new Set());
  assert.equal((await PDFDocument.load(bytes)).getPageCount(), 1);
});
