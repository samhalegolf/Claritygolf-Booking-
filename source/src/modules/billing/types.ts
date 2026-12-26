// Billing / invoicing type surface.
//
// First cut of the billing extraction: these types were previously declared
// inline in App.tsx. They are pure declarations (no runtime), so moving them
// here changes no behaviour - App.tsx imports them back. Data still flows one
// way (booking -> billing); nothing here writes to clients or bookings.
//
// The persisted, backend-owned shapes (Billing*Record / report / preset types)
// mirror what netlify/functions/billing-api.mts returns.

import type { GiftCardDesign, GiftCardText, GiftEmailWording } from "../../../netlify/functions/_shared/gift-card.mts";

export type InvoiceCustomFieldPlacement = "header" | "bill-to" | "payment" | "footer";

export type InvoiceCustomField = {
  id: string;
  label: string;
  value: string;
  placement: InvoiceCustomFieldPlacement;
};

export type InvoiceSettings = {
  enabled: boolean;
  showBillingWorkspace: boolean;
  prefix: string;
  nextNumber: number;
  currency: string;
  taxName: string;
  taxNumber: string;
  taxRate: number;
  // Whether new invoices treat line prices as already containing tax. A
  // business-wide choice made once in Billing Settings, not per invoice.
  taxInclusive: boolean;
  bankAccount: string;
  paymentTermsDays: number;
  businessAddress: string;
  headerText: string;
  footerText: string;
  defaultCustomerNote: string;
  paymentInstructions: string;
  customFields: InvoiceCustomField[];
  // The coach's own labels for invoice lines - see InvoiceLineTag. Empty by
  // default: the Tag field only appears on a line once there is something to
  // pick, so a coach who doesn't report this way never sees it.
  lineTags: InvoiceLineTag[];
  // How insistently the Dashboard should call out unpaid/overdue invoices.
  // 1 = subtle count only, 2 = highlighted banner, 3 = urgent banner + row
  // highlighting in Recent Invoices. Purely a display setting - it doesn't
  // change invoice status, send reminders, or touch any other data.
  unpaidLoudness: 1 | 2 | 3;
};

export type BillingCatalogKind = "service" | "product" | "package";

// One entry per thing you sell. Products come from billing_products_services;
// services and packages are the coach's lesson types, merged in by the API
// (they carry readOnly, and are edited under Settings > Services). The stock
// fields only mean anything for a product with trackStock on - a lesson has
// nothing on a shelf to count.
//
// stockLevel is read-only from the frontend's point of view: it is set by a
// stock adjustment or a POS sale, never by saving the product form, so a save
// can't quietly undo a sale that happened while the form was open.
export type BillingCatalogItem = {
  id: string;
  kind: BillingCatalogKind;
  name: string;
  description: string;
  price: number;
  taxRate: number;
  sourceServiceId?: string;
  active?: boolean;
  supplier?: string;
  sku?: string;
  costPrice?: number;
  trackStock?: boolean;
  stockLevel?: number;
  lowStockThreshold?: number;
  // Computed by the backend so the list, the checkout picker and any future
  // reorder report all agree on what "low" means.
  lowStock?: boolean;
  // Selling this issues a gift voucher rather than just taking money.
  isVoucher?: boolean;
  // A voucher product's vouchers: for an amount (voucherItemId ""), or for a
  // lesson type or product by its catalog id; whether the gift card shows the
  // value; and how many months they last (0: they don't expire).
  voucherItemId?: string;
  // The service this product comes with (its installation), by catalog id, or "".
  includesItemId?: string;
  voucherShowsValue?: boolean;
  voucherExpiryMonths?: number;
  // The website's shop: on the shelf, how it reaches the buyer, its picture,
  // the files a download hands over and its options (sizes, packs). A variant priced null sells
  // at the product's own price.
  sellOnline?: boolean;
  // Its photos (the first is the cover) and the write-up on its own page.
  imageUrls?: string[];
  listingDetails?: string;
  fulfilment?: "collect" | "ship" | "download";
  downloadFiles?: Array<{ path: string; name: string; bytes: number }>;
  variants?: Array<{ id: string; name: string; price: number | null; description: string }>;
  // A voucher's own gift card and email wording; null uses the standard ones
  // under Billing › Vouchers › Templates. Its options all share them.
  giftCardDesign?: GiftCardDesign | null;
  giftEmail?: GiftEmailWording | null;
  // A lesson type, shown in the catalog but owned by Settings > Services. It
  // can be sold and invoiced; it cannot be edited or retired from Billing.
  readOnly?: boolean;
};

// Why a stock level is what it is. Append-only; "sale"/"sale_reversal" rows
// carry the receipt that caused them.
export type StockMovementKind = "adjustment" | "stocktake" | "receipt" | "sale" | "sale_reversal";

export type StockMovement = {
  id: string;
  productId: string;
  delta: number;
  resultingLevel: number | null;
  kind: StockMovementKind;
  posTransactionId: string;
  note: string;
  createdAt: string;
};

export type InvoiceLineSource = "manual" | "catalog" | "booking_snapshot" | "package_sale";

// How a per-line discount is expressed. "none" = no discount; "amount" = a fixed
// value in the invoice currency; "percent" = a percentage of the line's gross.
export type InvoiceLineDiscountKind = "none" | "amount" | "percent";

// One entry in the coach's own list of invoice-line labels. Deliberately not a
// fixed set: one workspace reports by coach, another by location, another just
// wants "Retail". The list lives in InvoiceSettings.lineTags; a line stores the
// id, so renaming a tag renames it everywhere it has ever been used.
export type InvoiceLineTag = {
  id: string;
  label: string;
};

export type InvoiceLine = {
  id: string;
  source: InvoiceLineSource;
  sourceId?: string;
  description: string;
  quantity: number;
  unitPrice: number;
  taxRate: number;
  // Per-line discount, applied to this line before tax and independent of the
  // invoice-level discount (InvoiceDraft.discountAmount) which still applies on
  // top. discountKind/discountValue are the editor's source of truth (so a
  // percentage tracks price changes); discountAmount is the resolved currency
  // value sent to and loaded from the backend. discountPresetId remembers which
  // saved discount preset was chosen, if any.
  discountKind: InvoiceLineDiscountKind;
  discountValue: number;
  discountAmount: number;
  discountPresetId?: string;
  // When the work on this line actually happened, for the common case where it
  // is not the invoice's own issue date - a lesson given on the 4th, billed on
  // the 12th. ISO yyyy-mm-dd, or "" when the line has no date of its own.
  // Display only: no total is figured from it.
  serviceDate: string;
  // An InvoiceSettings.lineTags id, or "" when untagged. An id that is no longer
  // in the list still round-trips, so retiring a tag doesn't rewrite history.
  tag: string;
};

export type InvoiceDraft = {
  accountId?: string;
  coachId?: string;
  // The client's people.id when the payer was picked from the client list (or
  // the invoice was loaded with one already linked). Empty/absent for a payer
  // typed free-hand — the backend then falls back to an email match.
  payerId?: string;
  payerName: string;
  payerEmail: string;
  payerPhone: string;
  invoiceDate: string;
  dueDate: string;
  reference: string;
  discountLabel: string;
  discountAmount: number;
  // Set when the invoice discount is a percentage (e.g. a "20%" preset). The
  // dollar figure then tracks the subtotal as lines change; discountAmount is
  // only the fixed figure. 0/absent = fixed amount.
  discountPercent?: number;
  message: string;
  lineSearch: string;
  taxInclusive: boolean;
  lines: InvoiceLine[];
};

// Shape returned by /api/billing/invoices (billing-api.mts). This is the
// persisted, backend-owned invoice record - distinct from InvoiceDraft, which
// is just the in-progress editor state before an invoice has been saved.
export type BillingInvoiceStatus = "draft" | "sent" | "paid" | "overdue" | "void";

export type BillingInvoiceRecord = {
  id: string;
  invoiceNumber: string;
  status: BillingInvoiceStatus;
  // The client's people.id, when the invoice is linked to one (picker or
  // email match). null/absent = unlinked; the customerName still displays.
  customerId?: string | null;
  customerName: string;
  customerEmail: string;
  issueDate: string;
  dueDate: string | null;
  currency: string;
  total: number;
  amountPaid: number;
  createdAt?: string;
  // Only on rows from GET /api/billing/customer-transactions: "billed" =
  // addressed to this client; "included" = billed to someone else but one of
  // this client's lessons is a line on it (the bulk-invoice case).
  relation?: "billed" | "included";
  // Set once the invoice has actually been emailed. status "sent" without this =
  // Published (committed but not emailed).
  sentAt?: string | null;
  // When the invoice was paid, and how the money arrived: through Stripe, by a
  // bank credit matched to it, or marked paid by hand. null unless it is paid.
  paidAt?: string | null;
  paidVia?: InvoicePaidVia | null;
  reconciledLocally?: boolean;
  // The matched bank credit, and the payment's page in Stripe. Only populated
  // on single-invoice reads (GET /api/billing/invoices/:id), never on lists.
  paymentSource?: InvoicePaymentSource | null;
  stripeUrl?: string;
};

export type InvoicePaidVia = "stripe" | "bank" | "manual";

// The bank credit behind a locally reconciled invoice.
export type InvoicePaymentSource = {
  kind: "bank";
  txnId: string;
  date: string | null;
  amount: number;
  description: string;
  reference: string | null;
};

// Shape returned by GET /api/billing/reports/summary - the Reports tab's
// full P&L / GST / aging payload. Backend-owned (billing-api.mts
// buildReportSummary); the frontend only reads it.
export type BillingReportAgingBucket = "current" | "d1_30" | "d31_60" | "d61_90" | "d90plus";

export type BillingReportAgingInvoice = {
  invoiceNumber: string;
  customerName: string;
  dueDate: string;
  daysOverdue: number;
  outstanding: number;
  bucket: BillingReportAgingBucket;
};

// What counts as income: invoices on their issue date (accrual), paid invoices
// on the day payment was received (cash), or the money that landed in the bank
// (credits matched to an invoice or approved as income; invoices not counted).
export type BillingReportBasis = "invoice" | "payment" | "bank";

// A saved way of looking at Reports. It holds the kind of period, not dates.
export type BillingReportFavourite = {
  id: string;
  name: string;
  period: "week" | "month" | "quarter" | "financial-year";
  basis: BillingReportBasis;
  business: string;
  stripeGross: boolean;
  sections: string[];
  excludedCategories: string[];
};

export type BillingReportSummary = {
  currency: string;
  taxName: string;
  taxRate: number;
  rangeStart: string;
  rangeEnd: string;
  basis: BillingReportBasis;
  // The one business the report is for; empty when it covers them all.
  businessName: string;
  generatedAt: string;
  income: {
    total: number;
    invoiceCount: number;
    byStatus: { sent: number; paid: number; overdue: number };
    // On the bank basis a row is a bank credit: one matched to an invoice has
    // its invoiceNumber, one approved as income has a categoryName instead.
    items: Array<{ id: string; invoiceNumber: string; customerName: string; categoryName: string; date: string; status: string; amount: number; tax: number }>;
  };
  // Stripe payouts among the bank income (bank basis only). `linked` is how
  // many have a known make-up; `gross` is whether they are shown before fees,
  // with `fees` added to expenses.
  stripePayouts: { linked: number; gross: boolean; fees: number };
  expenses: {
    total: number;
    count: number;
    items: Array<{ id: string; date: string; description: string; vendor: string; categoryName: string; amount: number; tax: number; gstStatus: "paid" | "none" | "unknown" }>;
    byCategory: Array<{ categoryId: string; categoryName: string; total: number; count: number }>;
    // Whole-report category filter: totals above already exclude these; the
    // names drive the "Filtered — excludes: …" banner + export annotation.
    excludedCategoryIds?: string[];
    excludedCategoryNames?: string[];
  };
  netProfit: number;
  // `unclassified`: expenses nothing says the GST position of. No GST is claimed on them.
  gst: { collected: number; onExpenses: number; net: number; unclassified: { count: number; total: number } };
  months: Array<{ label: string; monthStart: string; income: number; expenses: number; net: number }>;
  topCustomers: Array<{ customerName: string; total: number; invoiceCount: number }>;
  aging: {
    asOf: string;
    current: number;
    d1_30: number;
    d31_60: number;
    d61_90: number;
    d90plus: number;
    total: number;
    invoices: BillingReportAgingInvoice[];
  };
};

// Shape returned by /api/billing/discounts. Presets only - applying one to an
// invoice just fills invoiceDraft.discountLabel/discountAmount, it does not
// change how the invoice itself stores its discount.
export type BillingDiscountType = "percentage" | "fixed";

export type BillingDiscount = {
  id: string;
  name: string;
  discountType: BillingDiscountType;
  value: number;
  couponCode: string;
  active: boolean;
};

// Shape returned by /api/billing/expense-categories. Presets only, same
// pattern as discounts above.
export type BillingExpenseCategory = {
  id: string;
  name: string;
  active: boolean;
};

// Shape returned by /api/billing/income-categories. For bank money approved as
// income; gstInclusive says whether money in the category includes GST.
export type BillingIncomeCategory = {
  id: string;
  name: string;
  gstInclusive: boolean;
  active: boolean;
};

// --- POS -------------------------------------------------------------------
// Counter sales. Deliberately a separate world from BillingInvoiceRecord: its
// own table, its own POS-#### receipt series, and never summed into invoice
// revenue or aging. A lesson can be paid at the counter AND appear on an
// invoice, so any shared numbering would double-count.

// "clarity_pay" is the Stripe-backed method (exactly one per account, seeded by
// the backend). Everything else is a manual method the coach defines.
// "pass" settles a sale from an entitlement rather than money: the row is
// written at 0 with listed_amount carrying what it would have cost.
// "coupon" is the method a sale lands on when a gift voucher paid all of it. A
// voucher that paid part of a sale is recorded on the method that took the
// rest, with couponAmount carrying the voucher's share.
export type PosPaymentMethodKind = "clarity_pay" | "custom" | "pass" | "coupon";

export type PosPaymentMethod = {
  id: string;
  name: string;
  kind: PosPaymentMethodKind;
  // false = the money is owed, not received (On account). Sales on such a
  // method are recorded as pending rather than paid.
  settlesImmediately: boolean;
  sortOrder: number;
  active: boolean;
};

export type PosTransactionStatus = "pending" | "paid" | "refunded" | "void";

// Where the sale was started from. "lesson" carries a bookingId; "client" is a
// sale opened from a client profile; "counter" is a walk-up sale. "optix" is a
// read-only record merged in from Optix product sales — money Optix already
// took, so it has no POS receipt number and no Mark paid / Refund actions.
// "online" is a customer buying a package or gift voucher from the public shop;
// only the server sets it.
export type PosTransactionSource = "lesson" | "client" | "counter" | "optix" | "online";

// A product line on a counter sale. Name, SKU and unit price are snapshots
// taken when the sale was rung up, so an old receipt still reads correctly
// after the product is renamed, repriced or retired.
export type PosTransactionItem = {
  id: string;
  productId: string;
  name: string;
  sku: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
};

export type PosTransaction = {
  id: string;
  receiptNumber: string;
  status: PosTransactionStatus;
  paymentMethodId: string;
  paymentMethodName: string;
  paymentMethodKind: PosPaymentMethodKind;
  description: string;
  amount: number;
  // What the lesson type / product was priced at when the sale was opened, so
  // a discount given at the counter stays visible afterwards. null when the
  // sale never had a list price.
  listedAmount: number | null;
  currency: string;
  customerId: string;
  customerName: string;
  customerEmail: string;
  bookingId: string;
  // Every lesson the sale paid for; bookingId is the first of them. Missing on
  // a sale from a backend deployed before multi-lesson sales.
  bookingIds?: string[];
  source: PosTransactionSource;
  note: string;
  // A sale can be part voucher, part card. `amount` is still the whole sale;
  // couponAmount is the slice a coupon covered, so the takings report can net
  // it off the payment method.
  couponId?: string;
  couponAmount?: number;
  // How the card part arrived: "stripe_checkout" (QR), "terminal_tap_to_pay".
  // Empty for manual methods and older sales.
  paymentChannel?: string;
  // The card money went back through Stripe when it was refunded from Clarity.
  cardRefunded?: boolean;
  // An online order with something to post: what was charged for it and where
  // Stripe's page was told to send it.
  shippingAmount?: number;
  shippingAddress?: string;
  paidAt: string;
  createdAt: string;
  updatedAt: string;
  // Only on source "optix": the product is a lesson pass/package, i.e. a
  // lesson paid for through Optix.
  isLessonPass?: boolean;
  // Empty for a plain lesson or free-form sale; populated when products were
  // rung up. Stock moves off these lines, not off the amount.
  items?: PosTransactionItem[];
  // The voucher codes the sale issued, when it sold any.
  vouchers?: Array<{ id: string; code: string }>;
};

// bookingId -> the paid sale that settled it. Drives the "paid at POS" badge on
// lesson cards and the Unpaid/Paid filter on the invoice pull lists.
export type PosBookingPayment = {
  id: string;
  receiptNumber: string;
  amount: number;
  currency: string;
  paymentMethodName: string;
  /** "pass" settles a lesson without money; the $0 amount is not a discount. */
  paymentMethodKind?: "clarity_pay" | "pass" | "custom";
  paidAt: string;
};

// Counter takings for a date range, split by method. Kept out of
// BillingReportSummary on purpose.
export type PosSummary = {
  currency: string;
  paidCount: number;
  pendingCount: number;
  paidTotal: number;
  // Value settled with vouchers over the range. Already excluded from each
  // method's total in byMethod, and shown there as its own "Coupons redeemed"
  // row - paidTotal remains the full value of what went out the door.
  couponTotal?: number;
  /* Lessons delivered on a pass over the range, and what they would have been
     charged at. Deliberately not money: the revenue was recognised when the
     pass was sold, so counting the lesson too would double it. The Pass row in
     byMethod is $0 for the same reason -- nothing was tendered -- and this is
     what that row delivered. */
  passCount?: number;
  passValue?: number;
  byMethod: Array<{ paymentMethodName: string; kind?: string; count: number; total: number }>;
};

// What the checkout modal needs to open a sale. Everything is optional except
// the amount and description defaults, so the same modal serves a lesson card,
// a client profile and a blank counter sale.
export type PosCheckoutContext = {
  source: PosTransactionSource;
  description: string;
  amount: number;
  listedAmount: number | null;
  customerId?: string;
  customerName?: string;
  customerEmail?: string;
  bookingId?: string;
  /** What is being sold, so the checkout can tell which passes cover it. */
  serviceId?: string;
  serviceName?: string;
};

// One pass as the checkout sees it. `covered` is the server's answer to "can
// this pay for this booking"; `reason` is what to show when it cannot.
export type PassOption = {
  passId: string;
  name: string;
  creditsAvailable: number;
  creditsAllocated: number;
  expiresAt: string | null;
  nextExpiry: string | null;
  covered: boolean;
  reason: string;
  paymentKind: "native" | "cross_redemption" | "unavailable";
  availableValueCents: number;
  flexibleValueCents: number;
  currency: string | null;
  remainingCreditsAfter: number | null;
  residualValueCentsAfter: number | null;
};

// Shape returned by /api/billing/expenses. Not linked to invoices/bookings -
// this is simple outgoing-spend tracking, not cost-of-goods-sold.
export type BillingExpense = {
  id: string;
  description: string;
  vendor: string;
  amount: number;
  currency: string;
  expenseDate: string;
  categoryId: string;
  categoryName: string;
  note: string;
  voided: boolean;
  /** The coach's own GST answer for this expense; "" means work it out. */
  gstOverride: "" | "paid" | "none";
  /** The receipt kept for this expense, if any. */
  receiptId: string;
  gst: BillingExpenseGst;
  /** The business profile it belongs to, or null when it matches none. */
  business: BillingBusinessTag | null;
};

// Whether GST was paid on an expense, and what that answer rests on.
// Worked out by the server: netlify/functions/_shared/expense-gst.mts.
export type BillingExpenseGst = {
  status: "paid" | "none" | "unknown";
  basis: "manual" | "receipt" | "profile" | "transaction" | "unknown";
  amount: number;
};

// A receipt kept natively, with a link back to the original.
export type BillingExpenseReceipt = {
  id: string;
  vendorName: string;
  vendorGstNumber: string;
  receiptNumber: string;
  receiptDate: string;
  currency: string;
  subtotal: number | null;
  gstAmount: number;
  total: number;
  /** "unknown": the receipt gives a total but does not say whether GST is in it. */
  gstStatus: "paid" | "none" | "unknown";
  lineItems: Array<{ description: string; quantity: number | null; amount: number }>;
  source: "gmail" | "upload" | "manual";
  sourceUrl: string;
  sourceSubject: string;
  sourceSender: string;
  note: string;
};

// What a row shows of the business it belongs to: logo, name, GST mark.
// Worked out by the server: netlify/functions/_shared/business-profiles.mts.
export type BillingBusinessTag = {
  id: string;
  name: string;
  /** The coach's own logo, else the bank feed's, else "". */
  logoUrl: string;
  gstStatus: "paid" | "none" | "unknown";
};

// One business the coach buys from or is paid by.
export type BillingBusinessProfile = BillingBusinessTag & {
  hasOwnLogo: boolean;
  gstBasis: string;
  gstNumber: string;
  nzbn: string;
  note: string;
  expenseCategoryId: string;
  expenseCategoryName: string;
  incomeCategoryId: string;
  /** Approve its bank transactions without review: never, always, or only for aliases that say so. */
  approveOut: "off" | "all" | "alias";
  approveIn: "off" | "all" | "alias";
  /** The wordings it shows up as on a bank statement. */
  aliases: Array<{
    id: string;
    matchText: string;
    excludeTerms: string[];
    autoApprove: boolean;
    /** Its own expense category; "" follows the profile's. */
    expenseCategoryId: string;
    expenseCategoryName: string;
  }>;
  expenseCount: number;
  receiptCount: number;
};

// --- Coupons (gift vouchers) -------------------------------------------------
// Stored value, not a discount. Someone paid for this - on Squarespace through
// Stripe, or at the counter - so until it is spent the balance is money owed to
// whoever holds the code. Deliberately separate from BillingDiscount, which is
// only ever a label that reduces a price.

export type CouponStatus = "active" | "redeemed" | "void";

// Where the coupon came from. "stripe" = imported from a synced Stripe
// purchase, "pos" = a voucher product sold at the till, "manual" = issued by hand,
// "online" = bought in the public shop.
export type CouponSource = "stripe" | "pos" | "manual" | "online";

export type BillingCoupon = {
  id: string;
  code: string;
  status: CouponStatus;
  // originalValue never changes, so a half-spent voucher still says what it was
  // worth when it was bought.
  originalValue: number;
  remainingValue: number;
  currency: string;
  issuedToName: string;
  issuedToEmail: string;
  customerId: string;
  // "credit": the client's account credit, not a voucher.
  kind?: "voucher" | "credit";
  // A voucher for a lesson type or product rather than an amount: which, and
  // its name when the voucher was issued. While unspent, it pays for that item
  // at any price (netlify/functions/_shared/voucher-redemption.mts).
  coversItemId?: string;
  coversItemName?: string;
  showsValue?: boolean;
  source: CouponSource;
  productId: string;
  sourceLineId: string;
  sourceInvoiceId: string;
  expiresAt: string | null;
  // Both derived by the backend so the till and the list can't disagree about
  // whether a code is usable.
  expired: boolean;
  spendable: boolean;
  note: string;
  // The words for the person it is for (the coach's own words go in note).
  giftMessage?: string;
  // The till or online sale that paid for it. Empty for one issued by hand or
  // imported from Stripe.
  saleId?: string;
  issuedAt: string;
  createdAt: string;
  updatedAt: string;
};

/** One voucher in full, for its preview: GET /api/billing/coupons/:id. */
export type CouponDetails = {
  coupon: BillingCoupon;
  sale: {
    id: string;
    receiptNumber: string;
    status: string;
    source: string;
    amount: number;
    currency: string;
    customerId: string;
    customerName: string;
    customerEmail: string;
    recipientName: string;
    giftMessage: string;
    paidAt: string;
  } | null;
  giftCard: { design: GiftCardDesign; text: GiftCardText };
  redemptions: CouponRedemption[];
};

// Append-only. Negative amounts are value put back by a refunded or voided sale.
export type CouponRedemption = {
  id: string;
  amount: number;
  resultingBalance: number | null;
  posTransactionId: string;
  note: string;
  createdAt: string;
};

/**
 * A Stripe charge that has not yet been turned into a voucher code.
 *
 * Read from Stripe rather than from the synced invoice rows, because the
 * product name never reaches our tables -- every synced charge's description is
 * the literal "Charge for <email>". `label` is the best wording found anywhere
 * on the charge or its payment intent, and `labelSource` says which field it
 * came from, so a coach can see what the judgement was made on rather than
 * being asked to trust it.
 */
/**
 * "A payment of this much was this product."
 *
 * The coach's own rules, used only for payments Stripe could not name — which
 * for Squarespace sales is all of them. Two rules with the same label is how a
 * price change is expressed ($150 became $160 in 2025); the dates are for the
 * rarer case of one amount meaning something different later.
 */
export type VoucherAmountRule = {
  id: string;
  amountCents: number;
  currency: string;
  label: string;
  from: string;
  until: string;
};

export type CouponImportCandidate = {
  chargeId: string;
  orderNumber: string;
  valueCents: number;
  currency: string;
  when: string;
  buyerName: string;
  buyerEmail: string;
  /** The wording judged on. Empty when the charge carried none at all. */
  label: string;
  /** "charge.itemName", "payment intent", … — where `label` was found. */
  labelSource: string;
  /** The classifier read a voucher in it. False rows are listed separately. */
  likely: boolean;
  partlyRefunded: boolean;
  /** The client this buyer already is, or "" — usually "", since a gift is
   *  normally bought by somebody who has never had a lesson. */
  buyerClientName: string;
};
