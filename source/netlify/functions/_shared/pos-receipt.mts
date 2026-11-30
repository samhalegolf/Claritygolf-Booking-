// A till or online sale as a receipt: the tax in it, and how it reads.
//
// One layout, used three ways: the receipt email, the receipt the coach opens
// from Transactions, and the page they print. All three say the same thing
// because they are the same HTML.
//
// A sale's prices are what the customer paid, so the tax is always worked out
// of the total rather than added to it. Each line carries the rate it was sold
// at (snapshotted from the product at the till); a line from before rates were
// kept, a lesson, shipping and a free-form sale use the business's own rate.
//
// Pure: no database, no Node API. The caller reads the sale and hands it over.

export type ReceiptLine = {
  name: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  /** Percent, as sold. null: use the business's rate. */
  taxRate: number | null;
};

export type ReceiptTaxInput = {
  /** What the customer paid, tax included. */
  amount: number;
  shipping: number;
  lines: ReceiptLine[];
  /** The business's own tax rate, percent. */
  defaultRate: number;
};

export type ReceiptTax = {
  /** The tax inside the total, by rate, highest first. A 0% line has none. */
  groups: Array<{ rate: number; tax: number }>;
  taxTotal: number;
  /** What came off at the till: the lines and shipping, less what was paid. Never negative. */
  discount: number;
};

function round2(value: number) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function cleanRate(rate: unknown, fallback: number) {
  if (rate === null || rate === undefined || rate === "") return fallback;
  const value = Number(rate);
  return Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : fallback;
}

/**
 * The tax inside a sale's total.
 *
 * A discount given on the whole sale comes off every line in proportion, so a
 * basket of a 15% glove and a 0% voucher discounted by a tenth carries a tenth
 * less tax, not the tax of the undiscounted glove.
 */
export function receiptTax(input: ReceiptTaxInput): ReceiptTax {
  const amount = Math.max(0, Number(input.amount) || 0);
  const shipping = Math.min(amount, Math.max(0, Number(input.shipping) || 0));
  const defaultRate = cleanRate(input.defaultRate, 0);
  const goods = amount - shipping;
  const linesTotal = input.lines.reduce((sum, line) => sum + (Number(line.lineTotal) || 0), 0);

  const grossByRate = new Map<number, number>();
  const add = (rate: number, gross: number) => grossByRate.set(rate, (grossByRate.get(rate) || 0) + gross);
  if (input.lines.length && linesTotal > 0) {
    const share = goods / linesTotal;
    for (const line of input.lines) add(cleanRate(line.taxRate, defaultRate), (Number(line.lineTotal) || 0) * share);
  } else {
    add(defaultRate, goods);
  }
  if (shipping > 0) add(defaultRate, shipping);

  const groups = [...grossByRate]
    .filter(([rate, gross]) => rate > 0 && gross > 0)
    .map(([rate, gross]) => ({ rate, tax: round2((gross * rate) / (100 + rate)) }))
    .filter((group) => group.tax > 0)
    .sort((a, b) => b.rate - a.rate);
  return {
    groups,
    taxTotal: round2(groups.reduce((sum, group) => sum + group.tax, 0)),
    discount: input.lines.length ? Math.max(0, round2(linesTotal + shipping - amount)) : 0,
  };
}

export type ReceiptModel = {
  business: {
    name: string;
    address: string;
    email: string;
    taxName: string;
    taxNumber: string;
  };
  receiptNumber: string;
  dateLabel: string;
  customerName: string;
  lines: ReceiptLine[];
  shipping: number;
  /** What the sale came to. For a sale settled on a pass, the value the pass covered. */
  total: number;
  tax: ReceiptTax;
  payments: Array<{ label: string; amount: number }>;
  status: "paid" | "pending" | "refunded" | "void";
};

type Translate = (text: string, values?: Record<string, string | number>) => string;
type Money = (amount: number) => string;

function escapeHtml(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** "15" or "8.1": a rate without a trailing ".0". */
function rateLabel(rate: number) {
  return String(round2(rate));
}

/** A registered business selling something with tax in it issues a tax invoice; anything else is a receipt. */
function receiptTitle(model: ReceiptModel, mt: Translate) {
  return model.business.taxNumber && model.tax.taxTotal > 0 ? mt("Tax invoice") : mt("Receipt");
}

function statusLine(model: ReceiptModel, mt: Translate) {
  if (model.status === "pending") return mt("Payment for this sale is still owed.");
  if (model.status === "refunded") return mt("This sale has been refunded.");
  if (model.status === "void") return mt("This sale was cancelled.");
  return "";
}

/** The rows under the lines: what came off, the total, and the tax inside it. */
function totalRows(model: ReceiptModel, mt: Translate, money: Money) {
  const taxName = model.business.taxName || mt("Tax");
  const rows: Array<{ label: string; amount: string; bold?: boolean }> = [];
  if (model.shipping > 0) rows.push({ label: mt("Shipping"), amount: money(model.shipping) });
  if (model.tax.discount > 0) rows.push({ label: mt("Discount"), amount: `-${money(model.tax.discount)}` });
  rows.push({ label: mt("Total"), amount: money(model.total), bold: true });
  if (model.tax.taxTotal > 0) {
    rows.push({ label: mt("Total excl. {taxName}", { taxName }), amount: money(round2(model.total - model.tax.taxTotal)) });
    for (const group of model.tax.groups) {
      rows.push({
        label: mt("Includes {taxName}", { taxName: `${taxName} ${rateLabel(group.rate)}%` }),
        amount: money(group.tax),
      });
    }
  }
  return rows;
}

function lineLabel(line: ReceiptLine, money: Money) {
  return line.quantity !== 1 ? `${line.name} (${line.quantity} x ${money(line.unitPrice)})` : line.name;
}

/** The receipt itself, as a block that sits in an email or on a page of its own. */
export function receiptHtml(model: ReceiptModel, mt: Translate, money: Money) {
  const { business } = model;
  const cell = (text: string, style: string) => `<td style="padding:4px 0;${style}">${escapeHtml(text)}</td>`;
  const row = (label: string, amount: string, bold = false) =>
    `<tr>${cell(label, bold ? "font-weight:600;" : "")}${cell(amount, `text-align:right;white-space:nowrap;${bold ? "font-weight:600;" : ""}`)}</tr>`;
  const muted = "margin:0;color:#5b6068";
  const businessLines = [
    business.address,
    business.email,
    business.taxNumber ? mt("{taxName} No: {taxNumber}", { taxName: business.taxName, taxNumber: business.taxNumber }) : "",
  ].filter(Boolean);
  const status = statusLine(model, mt);
  return (
    `<div style="margin:0 0 12px">` +
    `<p style="margin:0;font-size:16px;font-weight:600">${escapeHtml(business.name)}</p>` +
    businessLines.map((line) => `<p style="${muted};white-space:pre-line">${escapeHtml(line)}</p>`).join("") +
    `</div>` +
    `<p style="margin:0 0 4px;font-size:15px;font-weight:600;text-transform:uppercase;letter-spacing:0.04em">${escapeHtml(receiptTitle(model, mt))}</p>` +
    `<p style="${muted}">${escapeHtml(mt("Receipt: {number}", { number: model.receiptNumber }))}${model.dateLabel ? ` &middot; ${escapeHtml(model.dateLabel)}` : ""}</p>` +
    (model.customerName ? `<p style="${muted}">${escapeHtml(mt("Billed to {name}", { name: model.customerName }))}</p>` : "") +
    `<table style="width:100%;margin-top:12px;border-collapse:collapse;border-top:1px solid #d9dce1;border-bottom:1px solid #d9dce1">` +
    model.lines.map((line) => row(lineLabel(line, money), money(line.lineTotal))).join("") +
    totalRows(model, mt, money).map((entry) => row(entry.label, entry.amount, entry.bold)).join("") +
    `</table>` +
    (model.payments.length
      ? `<table style="width:100%;border-collapse:collapse">` +
        model.payments.map((payment) => row(payment.label, money(payment.amount))).join("") +
        `</table>`
      : "") +
    (status ? `<p style="margin:12px 0 0;font-weight:600">${escapeHtml(status)}</p>` : "")
  );
}

/** The same receipt for the plain-text half of the email. */
export function receiptText(model: ReceiptModel, mt: Translate, money: Money) {
  const { business } = model;
  return [
    business.name,
    business.address,
    business.email,
    business.taxNumber ? mt("{taxName} No: {taxNumber}", { taxName: business.taxName, taxNumber: business.taxNumber }) : "",
    "",
    receiptTitle(model, mt),
    model.dateLabel
      ? mt("Receipt: {number} - {date}", { number: model.receiptNumber, date: model.dateLabel })
      : mt("Receipt: {number}", { number: model.receiptNumber }),
    model.customerName ? mt("Billed to {name}", { name: model.customerName }) : "",
    "",
    ...model.lines.map((line) => `${lineLabel(line, money)}: ${money(line.lineTotal)}`),
    ...totalRows(model, mt, money).map((entry) => `${entry.label}: ${entry.amount}`),
    ...model.payments.map((payment) => `${payment.label}: ${money(payment.amount)}`),
    statusLine(model, mt),
  ].filter((line, index, all) => line !== "" || (index > 0 && all[index - 1] !== ""));
}

/** A whole page holding one block of receipt HTML: what the coach reads and prints. */
export function receiptPage(title: string, body: string) {
  return (
    `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<title>${escapeHtml(title)}</title>` +
    `<style>body{margin:24px;background:#fff}@media print{body{margin:0}}</style></head>` +
    `<body><div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#1a1c1f;max-width:480px;margin:0 auto">` +
    body +
    `</div></body></html>`
  );
}
