import assert from "node:assert/strict";
import test from "node:test";
import { receiptHtml, receiptTax, receiptText, type ReceiptLine, type ReceiptModel } from "./pos-receipt.mts";

const line = (name: string, lineTotal: number, taxRate: number | null = null, quantity = 1): ReceiptLine => ({
  name,
  quantity,
  unitPrice: lineTotal / quantity,
  lineTotal,
  taxRate,
});

test("tax is worked out of the total, not added to it", () => {
  const tax = receiptTax({ amount: 115, shipping: 0, lines: [line("Lesson", 115)], defaultRate: 15 });
  assert.deepEqual(tax, { groups: [{ rate: 15, tax: 15 }], taxTotal: 15, discount: 0 });
});

test("a sale with no lines is taxed at the business's rate", () => {
  assert.equal(receiptTax({ amount: 230, shipping: 0, lines: [], defaultRate: 15 }).taxTotal, 30);
});

test("each line keeps the rate it was sold at, and a 0% line carries none", () => {
  const tax = receiptTax({
    amount: 215,
    shipping: 0,
    lines: [line("Glove", 115, 15), line("Gift voucher", 100, 0)],
    defaultRate: 15,
  });
  assert.deepEqual(tax.groups, [{ rate: 15, tax: 15 }]);
});

test("two rates are shown apart", () => {
  const tax = receiptTax({ amount: 225, shipping: 0, lines: [line("A", 115, 15), line("B", 110, 10)], defaultRate: 15 });
  assert.deepEqual(tax.groups, [
    { rate: 15, tax: 15 },
    { rate: 10, tax: 10 },
  ]);
  assert.equal(tax.taxTotal, 25);
});

test("shipping is taxed at the business's rate", () => {
  const tax = receiptTax({ amount: 126.5, shipping: 11.5, lines: [line("Book", 115, 15)], defaultRate: 15 });
  assert.equal(tax.taxTotal, 16.5);
  assert.equal(tax.discount, 0);
});

test("a discount on the whole sale takes its share of the tax with it", () => {
  const tax = receiptTax({ amount: 103.5, shipping: 0, lines: [line("Glove", 115, 15)], defaultRate: 15 });
  assert.equal(tax.discount, 11.5);
  assert.equal(tax.taxTotal, 13.5);
});

test("a business that charges no tax shows none", () => {
  assert.deepEqual(receiptTax({ amount: 100, shipping: 0, lines: [line("Lesson", 100)], defaultRate: 0 }).groups, []);
});

const mt = (text: string, values: Record<string, string | number> = {}) =>
  text.replace(/\{(\w+)\}/g, (match, name: string) => (name in values ? String(values[name]) : match));
const money = (amount: number) => `NZD ${amount.toFixed(2)}`;

function model(overrides: Partial<ReceiptModel> = {}): ReceiptModel {
  const lines = [line("Glove", 115, 15)];
  return {
    business: { name: "Hale Golf", address: "1 Fairway Rd", email: "hi@example.com", taxName: "GST", taxNumber: "123-456-789" },
    receiptNumber: "POS-0042",
    dateLabel: "30 Nov 2026",
    customerName: "Alex",
    lines,
    shipping: 0,
    total: 115,
    tax: receiptTax({ amount: 115, shipping: 0, lines, defaultRate: 15 }),
    payments: [{ label: "Paid by Eftpos", amount: 115 }],
    status: "paid",
    ...overrides,
  };
}

test("a registered business's receipt is a tax invoice with its number and the tax in the total", () => {
  const text = receiptText(model(), mt, money).join("\n");
  assert.match(text, /Tax invoice/);
  assert.match(text, /GST No: 123-456-789/);
  assert.match(text, /Total: NZD 115\.00/);
  assert.match(text, /Total excl\. GST: NZD 100\.00/);
  assert.match(text, /Includes GST 15%: NZD 15\.00/);
  assert.match(text, /Paid by Eftpos: NZD 115\.00/);
});

test("without a tax number it is a receipt, and still says what tax is in it", () => {
  const plain = model();
  plain.business.taxNumber = "";
  const text = receiptText(plain, mt, money).join("\n");
  assert.doesNotMatch(text, /Tax invoice/);
  assert.doesNotMatch(text, /No:/);
  assert.match(text, /Includes GST 15%/);
});

test("the page and the email say the same thing, escaped", () => {
  const html = receiptHtml(model({ customerName: "<Alex>" }), mt, money);
  assert.match(html, /Billed to &lt;Alex&gt;/);
  assert.match(html, /Includes GST 15%/);
  assert.match(html, /GST No: 123-456-789/);
});

test("a refunded sale says so", () => {
  assert.match(receiptText(model({ status: "refunded" }), mt, money).join("\n"), /This sale has been refunded\./);
});
