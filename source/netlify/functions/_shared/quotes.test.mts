import assert from "node:assert/strict";
import test from "node:test";

import { renderInvoicePdf } from "../billing-api.mts";
import { nextQuoteNumber, quoteDepositAmount, quoteExpired } from "./quotes.mts";

test("quote numbers count up from the highest one used", () => {
  assert.equal(nextQuoteNumber([]), "Q-0001");
  assert.equal(nextQuoteNumber(["Q-0001", "Q-0007", "Q-0003"]), "Q-0008");
  // Something that is not one of ours does not start a new series.
  assert.equal(nextQuoteNumber(["Q-0002", "INV-0900"]), "Q-0003");
  assert.equal(nextQuoteNumber(["Q-9999"]), "Q-10000");
});

test("the invoice PDF draws as a quote without failing", async () => {
  const quote = {
    invoiceNumber: "Q-0001",
    status: "sent",
    customerName: "Pat Lee",
    customerEmail: "pat@example.test",
    customerPhone: "",
    issueDate: "2026-12-23",
    dueDate: "2027-01-23",
    currency: "NZD",
    subtotal: 230,
    taxTotal: 30,
    taxInclusive: true,
    discountTotal: 0,
    discountLabel: "",
    total: 230,
    amountPaid: 0,
    customerNote: "12 Kowhai St",
    reference: "",
    items: [{ description: "Heat pump circuit", quantity: 1, unitPrice: 230, taxRate: 15, taxAmount: 30, discountAmount: 0, lineTotal: 230 }],
  };
  const branding = {
    businessName: "Spark Electrical",
    contactEmail: "hello@spark.test",
    taxName: "GST",
    taxRate: 15,
    taxNumber: "",
    bankAccount: "12-3456-7890123-00",
    businessAddress: "",
    paymentInstructions: "Pay within 7 days",
    footerText: "",
    logoDataUrl: "",
    primaryColor: "",
    accentColor: "",
    messageLanguage: "en",
    country: "NZ",
  };
  const pdf = await renderInvoicePdf(quote as never, branding as never, "quote");
  assert.equal(Buffer.from(pdf.slice(0, 5)).toString(), "%PDF-");
});

test("the deposit is the quote's percentage of its total, to the cent", () => {
  assert.equal(quoteDepositAmount({ total: 230, depositPercent: 20 }), 46);
  assert.equal(quoteDepositAmount({ total: 199.99, depositPercent: 33 }), 66);
  assert.equal(quoteDepositAmount({ total: 230, depositPercent: 0 }), 0);
});

test("a quote runs out the day after its valid-until day, and never without one", () => {
  assert.equal(quoteExpired({ validUntil: "2026-12-23" }, "2026-12-23"), false);
  assert.equal(quoteExpired({ validUntil: "2026-12-23" }, "2026-12-24"), true);
  assert.equal(quoteExpired({ validUntil: "" }, "2030-01-01"), false);
});
