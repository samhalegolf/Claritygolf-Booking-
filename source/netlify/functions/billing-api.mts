import type { Config } from "@netlify/functions";
import { createHash, randomUUID } from "node:crypto";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { generateCouponCode, normaliseCouponCode } from "./_shared/coupon-codes.mts";
import {
  chargeIsClaimable,
  chargeValueCents,
  chargeWording,
  checkoutLineItemWording,
  mapLimit,
  voucherVerdict,
} from "./_shared/stripe-voucher-scan.mts";
import type { ChargeWording } from "./_shared/stripe-voucher-scan.mts";
import { matchVoucherRule, parseVoucherRules } from "./_shared/voucher-rules.mts";
import {
  LESSON_ITEM_PREFIX,
  ONLINE_SHOP_SHIPPING_SETTING,
  cleanFulfilment,
  cleanImageUrls,
  cleanVariants,
  onlineBuyerPersonId,
  onlineShopItems,
  orderLineName,
  packageOffersForLesson,
  readOnlineOrder,
} from "./_shared/online-shop.mts";

// The same human-scaled order number the billing sync stamps on a card charge,
// so a voucher and the invoice row beside it name the sale identically.
import { chargeInvoiceNumber } from "./_shared/stripe-billing.mts";
import { payoutsForBankCredits } from "./_shared/stripe-payouts.mts";
import { getAkahuAccountMap } from "./_shared/akahu.mts";
import { requireCoachActor, resolvePublicAccount } from "./_shared/coach-auth.mts";
import { SETTINGS_UPSERT_QUERY, settingsSelectQuery, settingsUpsertRows } from "./_shared/settings-scope.mts";
import {
  attachRedemptionToSale,
  attachValueTransactionToSale,
  grantPass,
  passCoversService,
  passTemplatesFromServices,
  readPassesForPerson,
  reservePassCredit,
  reversePassRedemption,
  reversePassValueTransaction,
  reservePassForService,
} from "./_shared/passes.mts";
import type { ReservedPassPayment } from "./_shared/passes.mts";
import type { PassSource, PassTemplate } from "./_shared/passes.mts";
import { deliverEmail, type EmailAttachment } from "./_shared/email-delivery.mts";
import { sendCoachPush } from "./_shared/push-notify.mts";
import { listLeads, updateLead } from "./_shared/leads.mts";
import {
  cancelHireBooking,
  claimHireBondReturn,
  cleanHireDate,
  createHireBooking,
  extraShortfall,
  hireDatesProblem,
  hireDays,
  hireExtraLines,
  listHireBookings,
  listHireExtras,
  listHireItems,
  markHireBondHeld,
  readHireBooking,
  releaseHireBondReturn,
  setHireInvoice,
  todayIn,
  type HireBooking,
  type HireExtraChoice,
} from "./_shared/hire.mts";
import {
  claimQuoteAcceptance,
  createQuote,
  deleteQuote,
  listQuotes,
  markQuoteSent,
  quoteDepositAmount,
  quoteExpired,
  readQuote,
  readQuoteByToken,
  releaseQuoteAcceptance,
  setQuoteDepositLink,
  setQuoteInvoice,
  updateQuote,
  type Quote,
  type QuoteContent,
} from "./_shared/quotes.mts";
import {
  ALL_REPORT_SECTIONS,
  REPORT_FORMATS,
  buildReportDocument,
  reportDocumentCsv,
  reportDocumentXlsx,
  reportFileName,
  type ReportSectionKey,
  type Translate,
} from "../../src/modules/billing/reportDocument.ts";
import {
  GIFT_CARD_SETTING,
  GIFT_EMAIL_FIELDS,
  cleanGiftEmailWording,
  cleanOwnGiftCardDesign,
  parseGiftCardDesign,
  type GiftCardDesign,
  type GiftEmailField,
} from "./_shared/gift-card.mts";
import { buildGiftCardPdf } from "./_shared/gift-card-pdf.mts";
import { fillMergeFields, parseNotificationTemplates, type GiftVoucherMergeField } from "./_shared/notification-templates.mts";
import { notificationTemplateText } from "./_shared/notification-template-text.mts";
import { siteMediaPathFromUrl } from "./_shared/site/media.mts";
import { MAX_EMAIL_ATTACHMENT_BYTES, cleanShopFiles, shopFileFormat, type ShopFile } from "./_shared/shop-file-rules.mts";
import { signedShopFileUrl, startShopFileUpload, sweepUnusedShopFiles, verifyShopFiles } from "./_shared/shop-files.mts";
import { canHoldCredit, voucherRedemption, voucherSaleLines } from "./_shared/voucher-redemption.mts";
import { currencyForAccountSettings, localeForCountry } from "./_shared/locale.mts";
import { cleanMessageLanguage, messageText } from "./_shared/message-language.mts";
import { taxDefaultsForCountry } from "./_shared/region.mts";
import { bankTransactionRuleText, parseExcludeTerms, ruleWords } from "./_shared/bank-expense-rules.mts";
import { businessProfileFromRow, businessTag, findBusiness, type BusinessProfile } from "./_shared/business-profiles.mts";
import { expenseBusinessText, resolveExpenseGst } from "./_shared/expense-gst.mts";
import { receiptHtml, receiptPage, receiptTax, receiptText, type ReceiptModel } from "./_shared/pos-receipt.mts";
import { invoicePaidVia, invoiceStripeReference, stripeDashboardUrl } from "./_shared/payment-origin.mts";
import {
  createStripeCheckoutSession as createStripeCheckoutSessionWith,
  applicationFeeCents,
  checkoutShippingAddress,
  refundStripePayment,
  requireStripeFeature,
  resolveStripeCredential,
  retrieveStripeCheckoutSession as retrieveStripeCheckoutSessionWith,
  stripeCredentialStatus,
  stripeRequest as stripeRequestWith,
  STRIPE_CONNECTION_SETTING,
} from "./_shared/stripe.mts";
import type { StripeCheckoutInput } from "./_shared/stripe.mts";
import {
  posCardDueCents,
  posChargeRefundAction,
  posStatusChangePlan,
  settlePosTransaction,
  type CardPayment,
  type PosTender,
  type SettlementStore,
} from "./_shared/pos-settlement.mts";
import {
  cancelTerminalPaymentIntent,
  cardPaymentsCapability,
  createConnectionToken,
  createTerminalLocation,
  createTerminalPaymentIntent,
  retrieveTerminalPaymentIntent,
  terminalAvailability,
  type TerminalIntent,
} from "./_shared/terminal.mts";
import { cleanPhoneCountry } from "./_shared/phone.mts";
import { cleanEmail, cleanString, cleanText, cleanUrl, env, nowIso } from "./_shared/values.mts";
import { marketConfigFromSettings, resolveMarket } from "./_shared/market-profile.mts";
import { readSettingsMap } from "./_shared/settings-store.mts";
import { withLock } from "./_shared/database.mts";
import { json } from "./_shared/http.mts";
import {
  computeDashboardMetric,
  dashboardToday,
  isDashboardMetricId,
  metricSources,
  normalizeDashboardConfig,
  parseDateOnly,
  periodBuckets,
  periodRange,
  shiftYears,
  type DashboardPeriod,
  type DashboardRows,
} from "./_shared/dashboard-metrics.mts";

// Billing is a new, isolated top-level app section. This function owns its
// own tables (billing_products_services, billing_invoices,
// billing_invoice_items, billing_booking_invoice_links) and its own Supabase
// REST helper below. It deliberately does not import booking-core.mts or
// _shared/database.mts: it reads calendar_items (completed bookings) and the
// shared settings table directly and read-only, and otherwise must not
// depend on booking/calendar code, per the billing build plan's "protected
// rules" (billing may read completed bookings/account settings, but does not
// own booking creation, completion, or calendar state).
//
// _shared/passes.mts is the one exception, and it does not breach that rule:
// the pass tables are not billing's and not booking's, and this file never
// touches them except through that module. A sale settled by a pass has to take
// the credit and write the receipt as one decision, so something has to know
// both -- and the alternative, teaching the pass engine to write into
// billing_pos_transactions, would put billing's tables in someone else's hands.

// A calendar date on its way into a DATE column. Anything that isn't an actual
// yyyy-mm-dd becomes null rather than reaching Postgres and 400-ing the whole
// save - these fields are optional, so a bad one should drop, not block.
function cleanIsoDate(value: unknown): string | null {
  const text = cleanString(value, "", 20);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const parsed = new Date(`${text}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return null;
  // Rejects the calendar-invalid dates Date() rolls over, e.g. 2026-02-31.
  return parsed.toISOString().slice(0, 10) === text ? text : null;
}

/**
 * A number from something that may not be one, or the fallback.
 *
 * The absent check is not tidiness. `Number(null)` is 0 and `Number("")` is 0,
 * and both are finite -- so without it every caller reading an optional query
 * parameter got 0 instead of its fallback the moment the parameter was left
 * off. `?limit=` absent meant a limit of 0, which the surrounding
 * `Math.max(1, ...)` then turned into a limit of *one row*.
 *
 * Every call site here passes `url.searchParams.get(...)`, which is null when
 * the parameter is missing, so all of them had it. It stayed hidden because
 * the browser always sent `?limit=500`; the voucher scan, whose parameter is
 * genuinely optional, is what exposed it -- as "Read 0 payments from the last
 * 1 days".
 *
 * An explicit 0 is still 0. Only "nothing was supplied" takes the fallback.
 */
export function cleanNumber(value: unknown, fallback = 0, { min = -1e12, max = 1e12 } = {}) {
  if (value === null || value === undefined || value === "") return fallback;
  const num = Number(value);
  return Number.isFinite(num) ? Math.max(min, Math.min(max, num)) : fallback;
}

function round2(value: number) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

// Plain "NZD 120.00" style. Deliberately not locale-formatted: the PDF and
// email must render identically regardless of the server's locale, and the
// currency is a free-text code (NZD/AUD/USD/...), not a symbol we can trust.
function formatMoney(amount: unknown, currency: string) {
  return `${currency} ${(Number(amount) || 0).toFixed(2)}`;
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// --- Supabase REST helper -------------------------------------------------
// Self-contained on purpose: billing talks to Supabase REST directly rather
// than through _shared/database.mts.
function supabaseConfig() {
  const url = env("SUPABASE_URL").replace(/\/$/, "");
  const key = env("SUPABASE_SERVICE_ROLE_KEY") || env("SUPABASE_SERVICE_KEY");
  if (!url || !key) throw new Error("Supabase is not configured.");
  return { url, key };
}

async function supabase(
  table: string,
  options: { method?: string; query?: string; body?: unknown; prefer?: string } = {},
) {
  const { url, key } = supabaseConfig();
  const response = await fetch(`${url}/rest/v1/${table}${options.query ? `?${options.query}` : ""}`, {
    method: options.method || "GET",
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      ...(options.prefer ? { Prefer: options.prefer } : {}),
    },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
  const text = await response.text();
  if (!response.ok) {
    const error = new Error(`Supabase ${options.method || "GET"} ${table} failed ${response.status}: ${text.slice(0, 500)}`) as Error & {
      status?: number;
      supabaseStatus?: number;
    };
    error.supabaseStatus = response.status;
    throw error;
  }
  return text ? JSON.parse(text) : [];
}

function encodeFilter(value: unknown) {
  return encodeURIComponent(String(value ?? ""));
}

// --- Auth + account scoping ------------------------------------------------

async function parseBody(req: Request) {
  const raw = await req.text();
  return raw ? JSON.parse(raw) : {};
}

// --- Report favourites -------------------------------------------------------
// A saved way of looking at Reports (see the report_favourites migration). It
// holds the kind of period, never dates.

const FAVOURITE_PERIODS = ["week", "month", "quarter", "financial-year"];
const FAVOURITE_BASES = ["invoice", "payment", "bank"];

function cleanIdList(value: unknown) {
  return Array.isArray(value) ? [...new Set(value.map((item) => cleanString(item, "", 120)).filter(Boolean))].slice(0, 200) : [];
}

function reportFavouriteToApi(row: Record<string, any>) {
  const spec = row.spec || {};
  return {
    id: String(row.id),
    name: String(row.name),
    period: String(row.period),
    basis: FAVOURITE_BASES.includes(spec.basis) ? spec.basis : "invoice",
    business: cleanString(spec.business, "all", 120) || "all",
    stripeGross: spec.stripeGross === true,
    sections: cleanIdList(spec.sections),
    excludedCategories: cleanIdList(spec.excludedCategories),
  };
}

async function listReportFavourites(accountId: string) {
  const rows = (await supabase("billing_report_favourites", {
    query: `select=*&account_id=eq.${encodeFilter(accountId)}&order=created_at.asc`,
  })) as Record<string, any>[];
  return { favourites: rows.map(reportFavouriteToApi) };
}

// Saving under a name already in use replaces that favourite.
async function saveReportFavourite(accountId: string, body: Record<string, unknown>) {
  const name = cleanString(body?.name, "", 60);
  if (!name) throw Object.assign(new Error("Give the favourite a name."), { status: 400 });
  const period = String(body?.period);
  if (!FAVOURITE_PERIODS.includes(period)) throw Object.assign(new Error("Choose what period the favourite covers."), { status: 400 });
  const spec = {
    basis: FAVOURITE_BASES.includes(String(body?.basis)) ? body.basis : "invoice",
    business: cleanString(body?.business, "all", 120) || "all",
    stripeGross: body?.stripeGross === true,
    sections: cleanIdList(body?.sections),
    excludedCategories: cleanIdList(body?.excludedCategories),
  };
  const existing = ((await supabase("billing_report_favourites", {
    query: `select=id,name&account_id=eq.${encodeFilter(accountId)}`,
  })) as Array<{ id: string; name: string }>).find((row) => row.name.toLowerCase() === name.toLowerCase());
  const rows = existing
    ? await supabase("billing_report_favourites", {
        method: "PATCH",
        query: `id=eq.${encodeFilter(existing.id)}&account_id=eq.${encodeFilter(accountId)}`,
        body: { name, period, spec, updated_at: nowIso() },
        prefer: "return=representation",
      })
    : await supabase("billing_report_favourites", {
        method: "POST",
        body: [{ id: randomUUID(), account_id: accountId, name, period, spec }],
        prefer: "return=representation",
      });
  return { favourite: reportFavouriteToApi(rows[0]) };
}

async function deleteReportFavourite(accountId: string, id: string) {
  await supabase("billing_report_favourites", {
    method: "DELETE",
    query: `id=eq.${encodeFilter(id)}&account_id=eq.${encodeFilter(accountId)}`,
  });
  return { ok: true };
}

// --- Products / services ----------------------------------------------------
// billing_products_services holds PRODUCTS: things with a shelf, a supplier and
// a price. Services and packages are not stored here at all - they are the
// coach's lesson types, read from the servicesJson setting by lessonTypeItems()
// below and merged into the catalog on the way out.
//
// That split is the whole point. A lesson price used to exist in two places
// (the lesson type and a catalog row), which is how the account ended up with
// nine "Golf Coaching" rows at nine different prices. Now the lesson type is
// the only place a lesson price is written.
//
// Stock is only ever changed through adjustProductStock() or a POS sale, never
// by the plain product save - otherwise two tills editing a product at the same
// time would each write back the level they happened to load.

function cleanProductPayload(raw: Record<string, unknown>, accountId: string) {
  return {
    name: cleanString(raw?.name, "", 140),
    // Only products live in this table. A service or package arriving here
    // would be a second copy of a lesson type, which is exactly what was
    // removed - so the kind is not taken from the request at all.
    kind: "product",
    description: cleanString(raw?.description, "", 600) || null,
    default_price: round2(cleanNumber(raw?.price ?? raw?.defaultPrice, 0, { min: 0 })),
    tax_rate: round2(cleanNumber(raw?.taxRate, 0, { min: 0, max: 100 })),
    active: raw?.active !== false,
    supplier: cleanString(raw?.supplier, "", 140) || null,
    // Stored as typed but compared case-insensitively by the unique index, so
    // "gl-01" and "GL-01" can't both exist.
    sku: cleanString(raw?.sku, "", 60) || null,
    cost_price: round2(cleanNumber(raw?.costPrice, 0, { min: 0 })),
    // Off for a fitting fee or a gift voucher: sold, but never on a shelf.
    // A download has no shelf to run out of: counting it would list an ebook
    // as sold out the moment it went on sale with nothing "in stock".
    track_stock:
      raw?.trackStock !== false && !(raw?.sellOnline === true && raw?.isVoucher !== true && cleanFulfilment(raw?.fulfilment) === "download"),
    low_stock_threshold: Math.round(cleanNumber(raw?.lowStockThreshold, 0, { min: 0, max: 1e6 })),
    // Selling one of these issues a coupon rather than just taking money.
    is_voucher: raw?.isVoucher === true,
    // What its vouchers are for: an amount (null), or a lesson type or product
    // by its till id. See the vouchers_for_items migration.
    voucher_item_id: raw?.isVoucher === true ? cleanString(raw?.voucherItemId, "", 160) || null : null,
    // The visit that comes with it (an installation), by the service's till
    // id. Each one sold issues a voucher for that service. Not on a gift
    // voucher, which is already a voucher for something.
    includes_item_id: (() => {
      const itemId = cleanString(raw?.includesItemId, "", 160);
      return raw?.isVoucher !== true && itemId.startsWith(LESSON_ITEM_PREFIX) ? itemId : null;
    })(),
    voucher_shows_value: raw?.voucherShowsValue !== false,
    voucher_expiry_months: (() => {
      const months = Math.round(cleanNumber(raw?.voucherExpiryMonths, 0, { min: 0, max: 120 }));
      return raw?.isVoucher === true && months > 0 ? months : null;
    })(),
    // Shown on the website store: a voucher or goods alike.
    sell_online: raw?.sellOnline === true,
    // A voucher's own gift card and email wording. Null: it uses the standard
    // ones under Billing › Vouchers › Templates. Its options (variants)
    // all share these.
    gift_card_design: (() => {
      const design = raw?.isVoucher === true ? cleanOwnGiftCardDesign(raw?.giftCardDesign) : null;
      return design ? JSON.stringify(design) : null;
    })(),
    gift_email: (() => {
      const wording = raw?.isVoucher === true ? cleanGiftEmailWording(raw?.giftEmail) : null;
      return wording ? JSON.stringify(wording) : null;
    })(),
    fulfilment: cleanFulfilment(raw?.fulfilment),
    image_urls: cleanImageUrls(raw?.imageUrls),
    listing_details: cleanString(raw?.listingDetails, "", 4000),
    // What a download hands over. Kept whatever the fulfilment says, so trying
    // "posted" on the form and coming back does not lose the uploads.
    download_files: cleanShopFiles(raw?.downloadFiles, accountId),
    variants: JSON.stringify(cleanVariants(raw?.variants)),
  };
}


/** An https address or nothing. */
function cleanHttpsUrl(value: unknown): string {
  const text = cleanString(value, "", 600);
  try {
    return text && new URL(text).protocol === "https:" ? text : "";
  } catch {
    return "";
  }
}

function productRowToApi(row: Record<string, unknown>) {
  const trackStock = row.track_stock === true;
  const stockLevel = Number(row.stock_level) || 0;
  const lowStockThreshold = Number(row.low_stock_threshold) || 0;
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    description: row.description || "",
    price: Number(row.default_price) || 0,
    taxRate: Number(row.tax_rate) || 0,
    active: row.active !== false,
    supplier: row.supplier || "",
    sku: row.sku || "",
    costPrice: Number(row.cost_price) || 0,
    trackStock,
    stockLevel,
    lowStockThreshold,
    // Derived here rather than in the UI so the list, the checkout picker and
    // any future reorder report all agree on what "low" means. A threshold of
    // 0 means "don't warn me", so only out-of-stock counts.
    lowStock: trackStock && (stockLevel <= 0 || (lowStockThreshold > 0 && stockLevel <= lowStockThreshold)),
    isVoucher: row.is_voucher === true,
    voucherItemId: String(row.voucher_item_id ?? ""),
    includesItemId: String(row.includes_item_id ?? ""),
    voucherShowsValue: row.voucher_shows_value !== false,
    voucherExpiryMonths: Number(row.voucher_expiry_months) || 0,
    sellOnline: row.sell_online === true,
    fulfilment: cleanFulfilment(row.fulfilment),
    imageUrls: cleanImageUrls(row.image_urls),
    listingDetails: String(row.listing_details || ""),
    downloadFiles: cleanShopFiles(row.download_files, String(row.account_id ?? "")),
    variants: cleanVariants(row.variants),
    giftCardDesign: cleanOwnGiftCardDesign(row.gift_card_design),
    giftEmail: cleanGiftEmailWording(row.gift_email),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// The unique SKU index is the only conflict these writes can hit.
function rethrowProductConflict(error: unknown, sku: string | null): never {
  if ((error as { supabaseStatus?: number })?.supabaseStatus === 409 && sku) {
    throw Object.assign(new Error(`SKU "${sku}" is already used by another product.`), {
      status: 409,
      code: "PRODUCT_SKU_EXISTS",
    });
  }
  throw error;
}

// --- Lesson types are the services ------------------------------------------
// Read-only against the same settings key booking-core.mts writes when a coach
// saves a lesson type. Billing never writes it: a lesson price is changed in
// one place, on the lesson type itself.

// Catalog ids for lesson types are prefixed so the till can tell at a glance
// whether an id names a row in the products table or a lesson type. Nothing
// else in the system produces an id starting "lesson:". Declared beside the
// online shop, which puts packages into a basket the same way.

// What one booking of this lesson type costs, which is not always `price`.
//
// A custom group charges basePrice for the base head count and extraPersonPrice
// per head above it. Its `price` now follows basePrice, but rows saved before
// that held a stale one, so basePrice is still read first here. Selling
// the base price at the counter is the honest floor; the per-head part is a
// counter override, the same as any other.
//
// A per-person lesson type prices per head, so `price` is right but the number
// on its own is misleading. It is labelled rather than multiplied: the till has
// no idea how many people turned up.
function lessonTypeUnitPrice(service: Record<string, unknown>) {
  const customGroup = service.customGroup === true || service.customGroupEnabled === true;
  const raw = customGroup ? (service.basePrice ?? service.price) : service.price;
  return round2(cleanNumber(raw, 0, { min: 0 }));
}

function lessonTypePriceNote(service: Record<string, unknown>) {
  if (service.customGroup === true || service.customGroupEnabled === true) {
    const base = Math.max(1, Math.round(cleanNumber(service.baseParticipants, 3, { min: 1, max: 50 })));
    const extra = round2(cleanNumber(service.extraPersonPrice, 0, { min: 0 }));
    return extra > 0 ? `Up to ${base} people, then ${extra} each` : `Up to ${base} people`;
  }
  if (String(service.priceMode || "") === "per-person") return "Price is per person";
  return "";
}

function lessonTypeToCatalogItem(service: Record<string, unknown>, taxRate: number) {
  const format = String(service.lessonFormat || "");
  const priceNote = lessonTypePriceNote(service);
  return {
    id: `${LESSON_ITEM_PREFIX}${String(service.id ?? "")}`,
    // The invoice line records the bare lesson-type id, the way it always has.
    sourceServiceId: String(service.id ?? ""),
    name: String(service.name ?? ""),
    // A package of lessons is still a package on the docket; everything else a
    // coach teaches is a service.
    kind: format === "package" ? "package" : "service",
    description: [priceNote, cleanString(service.description || service.lessonNote || service.location, "", 500)]
      .filter(Boolean)
      .join(" - "),
    price: lessonTypeUnitPrice(service),
    taxRate,
    active: true,
    // A lesson has no shelf, no supplier and no barcode. These are here so the
    // shape matches a product row and the UI needs no special case.
    supplier: "",
    sku: "",
    costPrice: 0,
    trackStock: false,
    stockLevel: 0,
    lowStockThreshold: 0,
    lowStock: false,
    isVoucher: false,
    // Tells the Products screen to list it without an edit link - a lesson
    // type is changed under Settings, not here.
    readOnly: true,
  };
}

/**
 * servicesJson, parsed: the lesson types, packages included. An empty list for
 * a missing or corrupt setting -- the till, the shop and pass issuing all read
 * it, and none of them should 500 on a bad value.
 */
async function readServiceList(accountId: string): Promise<Array<Record<string, unknown>>> {
  const raw = await readSettingValue(accountId, "servicesJson");
  try {
    const parsed = raw ? JSON.parse(raw) : null;
    return Array.isArray(parsed)
      ? parsed.filter((service): service is Record<string, unknown> => Boolean(service) && typeof service === "object")
      : [];
  } catch {
    console.error("billing_api:services_json_unparseable");
    return [];
  }
}

async function lessonTypeItems(accountId: string, taxRate: number) {
  return (await readServiceList(accountId))
    .filter((service) => service.active !== false && service.archived !== true)
    .map((service) => lessonTypeToCatalogItem(service, taxRate))
    .filter((item) => item.name)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Which lesson types are pass templates.
 *
 * Reads servicesJson exactly as lessonTypeItems does. Deliberately NOT filtered
 * on active/archived: a package that has since been retired from the catalogue
 * still has to issue the pass somebody paid for.
 */
async function passTemplatesForAccount(accountId: string): Promise<PassTemplate[]> {
  return passTemplatesFromServices(await readServiceList(accountId));
}

async function serviceForPassSettlement(accountId: string, serviceId: string) {
  if (!serviceId) return null;
  const service = (await readServiceList(accountId)).find((entry) => String(entry?.id || "") === serviceId);
  if (!service || service.lessonFormat === "package" || service.active === false) return null;
  return {
    id: serviceId,
    valueCents: Math.max(0, Math.round(lessonTypeUnitPrice(service) * 100)),
    acceptsCrossRedemption: service.acceptsCrossRedemption !== false,
  };
}

/**
 * Issue the passes a paid purchase bought.
 *
 * Whether a line is a pass is decided by looking the service up in the
 * catalogue, not by the label the line carries. The UI already loses that label
 * on the way in -- the invoice editor collapses its own "package_sale" source
 * to the generic "product" before it reaches the server (billingSourceType,
 * src/App.tsx) -- so a rule that trusted it would issue nothing at all.
 *
 * Failures never undo the purchase. The money has been taken; a pass that did
 * not write is a sale the coach can fix with a manual grant, which is a far
 * better outcome than a refused payment.
 */
export async function issuePassesForPurchase(
  accountId: string,
  lines: Array<{
    serviceId: string;
    quantity: number;
    ref: string;
    totalValueCents: number | null;
    currency: string;
  }>,
  buyer: { personId: string; name: string },
  source: PassSource,
  note: string,
) {
  if (!lines.length) return [] as string[];
  const templates = await passTemplatesForAccount(accountId);
  if (!templates.length) return [] as string[];

  const issued: string[] = [];
  for (const line of lines) {
    const template = templates.find((entry) => entry.serviceId === line.serviceId);
    if (!template) continue;
    try {
      const result = await grantPass(
        {
          personId: buyer.personId,
          templateServiceId: template.serviceId,
          // Two of the same package on one docket is twice the credits, not two
          // cards: the allowance is multiplied and the merge below folds it into
          // whatever they already hold. A bundle multiplies each of its parts.
          quantity: Math.max(1, line.quantity),
          note,
          source,
          // One reference per line, not per sale: a docket can legitimately
          // carry two different packages, and they must not collide.
          sourceRef: line.ref,
          totalValueCents: line.totalValueCents,
          currency: line.totalValueCents === null ? undefined : line.currency,
          entitlementServiceId:
            template.coversServiceIds.length === 1 ? template.coversServiceIds[0] : undefined,
          allowUnassigned: true,
        },
        templates,
        { accountId, actorId: "system" },
      );
      if (!result.duplicate) issued.push(template.name);
    } catch (error) {
      console.error("billing_api:pass_issue_failed", accountId, line.ref, error);
    }
  }
  return issued;
}

/** The package lines on a POS sale, keyed so a replay cannot re-issue them. */
export function passLinesFromPosItems(
  transactionId: string,
  items: Array<{ productId: string; quantity: number; lineTotal?: number }>,
  currency = "",
  purchaseTotalCents?: number,
) {
  const itemValues = items.map((item) =>
    Number.isFinite(Number(item.lineTotal))
      ? Math.max(0, Math.round(Number(item.lineTotal) * 100))
      : null,
  );
  const listedTotalCents = itemValues.every((value) => value !== null)
    ? itemValues.reduce((sum, value) => sum + (value || 0), 0)
    : null;
  const paidTotalCents = Number.isFinite(Number(purchaseTotalCents))
    ? Math.max(0, Math.round(Number(purchaseTotalCents)))
    : null;
  let allocatedSoFar = 0;
  let listedSoFar = 0;
  return items
    .map((item, index) => {
      const listedCents = itemValues[index];
      let economicValueCents = listedCents;
      if (listedCents !== null && listedTotalCents && paidTotalCents !== null) {
        listedSoFar += listedCents;
        const cumulativeAllocation = Math.floor((listedSoFar * paidTotalCents) / listedTotalCents);
        economicValueCents = cumulativeAllocation - allocatedSoFar;
        allocatedSoFar = cumulativeAllocation;
      }
      return { item, economicValueCents };
    })
    .filter(({ item }) => item.productId.startsWith(LESSON_ITEM_PREFIX))
    .map(({ item, economicValueCents }) => ({
      serviceId: item.productId.slice(LESSON_ITEM_PREFIX.length),
      quantity: item.quantity,
      ref: `pos:${transactionId}:${item.productId}`,
      totalValueCents: economicValueCents,
      currency: cleanString(currency, "", 3).toUpperCase(),
    }));
}

/** Issue for a POS sale that has just become paid. */
async function issuePassesForPosSale(
  accountId: string,
  row: Record<string, unknown>,
  items: Array<{ productId: string; quantity: number; lineTotal?: number }>,
) {
  return issuePassesForPurchase(
    accountId,
    passLinesFromPosItems(
      String(row.id ?? ""),
      items,
      cleanString(row.currency, "", 3),
      Math.round(Number(row.amount || 0) * 100),
    ),
    { personId: cleanString(row.customer_id, "", 160), name: cleanString(row.customer_name, "", 140) },
    "clarity_pos",
    `Sold on ${cleanString(row.receipt_number, "", 60)}`,
  );
}

async function listProducts(accountId: string) {
  const [rows, tax] = await Promise.all([
    supabase("billing_products_services", {
      query: `select=*&account_id=eq.${encodeFilter(accountId)}&order=active.desc,name.asc`,
    }),
    resolveReportTaxConfig(accountId),
  ]);
  const lessons = await lessonTypeItems(accountId, tax.taxRate);
  return { products: [...rows.map(productRowToApi), ...lessons] };
}

async function getProductRow(accountId: string, id: string) {
  const rows = await supabase("billing_products_services", {
    query: `select=*&id=eq.${encodeFilter(id)}&account_id=eq.${encodeFilter(accountId)}&limit=1`,
  });
  return rows.length ? (rows[0] as Record<string, unknown>) : null;
}

/** The files every product of a business hands over, by product id. */
async function productDownloadFiles(accountId: string) {
  const rows = (await supabase("billing_products_services", {
    query: `select=id,download_files&account_id=eq.${encodeFilter(accountId)}&download_files=neq.${encodeURIComponent("[]")}`,
  })) as Array<Record<string, unknown>>;
  return new Map(rows.map((row) => [String(row.id), cleanShopFiles(row.download_files, accountId)]));
}

/**
 * A product form's files, checked against storage before the row is written,
 * and the business's unused uploads cleared away after it. A business that
 * sells no downloads never touches storage here.
 */
async function productFilesForSave(accountId: string, productId: string, files: ShopFile[]) {
  const saved = await productDownloadFiles(accountId);
  if (!files.length && !saved.size) return { files, sweep: async () => 0 };
  const verified = await verifyShopFiles(files, saved.get(productId) || []);
  saved.set(productId, verified);
  return {
    files: verified,
    sweep: () => sweepUnusedShopFiles(accountId, [...saved.values()].flat().map((file) => file.path)),
  };
}

export async function createProduct(accountId: string, body: Record<string, unknown>) {
  const clean = cleanProductPayload(body, accountId);
  if (!clean.name) throw Object.assign(new Error("Product name is required."), { status: 400 });
  const id = randomUUID();
  const downloads = await productFilesForSave(accountId, id, clean.download_files);
  clean.download_files = downloads.files;
  // Opening stock is allowed here because nothing else can have touched the row
  // yet. Every later change goes through adjustProductStock().
  const openingStock = clean.track_stock ? Math.round(cleanNumber(body?.stockLevel, 0, { min: -1e6, max: 1e6 })) : 0;
  const row = {
    id,
    account_id: accountId,
    ...clean,
    stock_level: openingStock,
    created_at: nowIso(),
    updated_at: nowIso(),
  };
  try {
    await supabase("billing_products_services", { method: "POST", body: [row], prefer: "return=minimal" });
  } catch (error) {
    rethrowProductConflict(error, clean.sku);
  }
  if (openingStock !== 0) {
    await writeStockMovement(accountId, String(row.id), {
      delta: openingStock,
      resultingLevel: openingStock,
      kind: "receipt",
      note: "Opening stock",
    });
  }
  return { product: productRowToApi(row) };
}

async function updateProduct(accountId: string, id: string, body: Record<string, unknown>) {
  const clean = cleanProductPayload(body, accountId);
  if (!clean.name) throw Object.assign(new Error("Product name is required."), { status: 400 });
  const downloads = await productFilesForSave(accountId, id, clean.download_files);
  clean.download_files = downloads.files;
  // Note the absence of stock_level: a product save must not be able to undo a
  // sale that landed while the form was open.
  const patch = { ...clean, updated_at: nowIso() };
  let rows: Array<Record<string, unknown>> = [];
  try {
    rows = await supabase("billing_products_services", {
      method: "PATCH",
      query: `id=eq.${encodeFilter(id)}&account_id=eq.${encodeFilter(accountId)}`,
      body: patch,
      prefer: "return=representation",
    });
  } catch (error) {
    rethrowProductConflict(error, clean.sku);
  }
  if (!rows.length) throw Object.assign(new Error("Product not found."), { status: 404 });
  await downloads.sweep();
  return { product: productRowToApi(rows[0]) };
}

// --- Stock ------------------------------------------------------------------

type StockMovementKind = "adjustment" | "stocktake" | "receipt" | "sale" | "sale_reversal";

async function writeStockMovement(
  accountId: string,
  productId: string,
  entry: {
    delta: number;
    resultingLevel: number | null;
    kind: StockMovementKind;
    note?: string;
    posTransactionId?: string;
  },
) {
  await supabase("billing_stock_movements", {
    method: "POST",
    prefer: "return=minimal",
    body: [
      {
        id: randomUUID(),
        account_id: accountId,
        product_id: productId,
        delta: entry.delta,
        resulting_level: entry.resultingLevel,
        kind: entry.kind,
        pos_transaction_id: entry.posTransactionId || null,
        note: cleanString(entry.note, "", 300) || null,
        created_at: nowIso(),
      },
    ],
  });
}

// Adds delta to the level inside a single UPDATE (see billing_adjust_stock in
// products-stock-schema.sql) and returns the new level. Returns null when the
// product doesn't exist, isn't ours, or doesn't track stock.
async function adjustStockLevel(accountId: string, productId: string, delta: number) {
  if (!delta) return null;
  const result = await supabase("rpc/billing_adjust_stock", {
    method: "POST",
    body: { p_account_id: accountId, p_product_id: productId, p_delta: delta },
  });
  const level = Array.isArray(result) ? result[0] : result;
  return level === null || level === undefined ? null : Number(level);
}

// Manual stock change from the Products tab: either a relative delta ("+6
// arrived") or an absolute count ("the shelf says 4"). A stocktake is sent as
// setTo so the ledger records the correction, not the number typed.
async function adjustProductStock(accountId: string, id: string, body: Record<string, unknown>) {
  const product = await getProductRow(accountId, id);
  if (!product) throw Object.assign(new Error("Product not found."), { status: 404 });
  if (product.track_stock !== true) {
    throw Object.assign(new Error(`${product.name} does not track stock.`), { status: 400 });
  }

  const hasSetTo = body?.setTo !== undefined && body?.setTo !== null && body?.setTo !== "";
  const current = Number(product.stock_level) || 0;
  const delta = hasSetTo
    ? Math.round(cleanNumber(body?.setTo, current, { min: -1e6, max: 1e6 })) - current
    : Math.round(cleanNumber(body?.delta, 0, { min: -1e6, max: 1e6 }));

  if (!delta) {
    return { product: productRowToApi(product), movement: null };
  }

  const resultingLevel = await adjustStockLevel(accountId, id, delta);
  const kind: StockMovementKind = hasSetTo ? "stocktake" : delta > 0 ? "receipt" : "adjustment";
  await writeStockMovement(accountId, id, {
    delta,
    resultingLevel,
    kind,
    note: cleanString(body?.note, "", 300),
  });

  const updated = await getProductRow(accountId, id);
  return { product: productRowToApi(updated || { ...product, stock_level: resultingLevel }) };
}

async function listStockMovements(accountId: string, id: string, url: URL) {
  const limit = Math.max(1, Math.min(200, cleanNumber(url.searchParams.get("limit"), 50)));
  const rows = await supabase("billing_stock_movements", {
    query:
      `select=*&account_id=eq.${encodeFilter(accountId)}&product_id=eq.${encodeFilter(id)}` +
      `&order=created_at.desc&limit=${limit}`,
  });
  return {
    movements: (rows as Array<Record<string, unknown>>).map((row) => ({
      id: String(row.id ?? ""),
      productId: String(row.product_id ?? ""),
      delta: Number(row.delta) || 0,
      resultingLevel: row.resulting_level === null || row.resulting_level === undefined ? null : Number(row.resulting_level),
      kind: String(row.kind ?? "adjustment"),
      posTransactionId: String(row.pos_transaction_id ?? ""),
      note: String(row.note ?? ""),
      createdAt: String(row.created_at ?? ""),
    })),
  };
}

// --- Discount presets --------------------------------------------------------

function cleanDiscountPayload(raw: Record<string, unknown>) {
  const discountType = String(raw?.discountType) === "percentage" ? "percentage" : "fixed";
  const maxValue = discountType === "percentage" ? 100 : 1e9;
  const couponCode = cleanString(raw?.couponCode, "", 40).toUpperCase();
  return {
    name: cleanString(raw?.name, "", 140),
    discount_type: discountType,
    value: round2(cleanNumber(raw?.value, 0, { min: 0, max: maxValue })),
    coupon_code: couponCode || null,
    active: raw?.active !== false,
  };
}

function discountRowToApi(row: Record<string, unknown>) {
  return {
    id: row.id,
    name: row.name,
    discountType: row.discount_type,
    value: Number(row.value) || 0,
    couponCode: row.coupon_code || "",
    active: row.active !== false,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function listDiscounts(accountId: string) {
  const rows = await supabase("billing_discounts", {
    query: `select=*&account_id=eq.${encodeFilter(accountId)}&order=active.desc,name.asc`,
  });
  return { discounts: rows.map(discountRowToApi) };
}

async function createDiscount(accountId: string, body: Record<string, unknown>) {
  const clean = cleanDiscountPayload(body);
  if (!clean.name) throw Object.assign(new Error("Discount name is required."), { status: 400 });
  const row = { id: randomUUID(), account_id: accountId, ...clean, created_at: nowIso(), updated_at: nowIso() };
  try {
    await supabase("billing_discounts", { method: "POST", body: [row], prefer: "return=minimal" });
  } catch (error) {
    const status = (error as { supabaseStatus?: number })?.supabaseStatus;
    if (status === 409) {
      throw Object.assign(new Error(`Coupon code ${clean.coupon_code} is already in use.`), { status: 409, code: "COUPON_CODE_CONFLICT" });
    }
    throw error;
  }
  return { discount: discountRowToApi(row) };
}

async function updateDiscount(accountId: string, id: string, body: Record<string, unknown>) {
  const clean = cleanDiscountPayload(body);
  if (!clean.name) throw Object.assign(new Error("Discount name is required."), { status: 400 });
  const patch = { ...clean, updated_at: nowIso() };
  let rows;
  try {
    rows = await supabase("billing_discounts", {
      method: "PATCH",
      query: `id=eq.${encodeFilter(id)}&account_id=eq.${encodeFilter(accountId)}`,
      body: patch,
      prefer: "return=representation",
    });
  } catch (error) {
    const status = (error as { supabaseStatus?: number })?.supabaseStatus;
    if (status === 409) {
      throw Object.assign(new Error(`Coupon code ${clean.coupon_code} is already in use.`), { status: 409, code: "COUPON_CODE_CONFLICT" });
    }
    throw error;
  }
  if (!rows.length) throw Object.assign(new Error("Discount not found."), { status: 404 });
  return { discount: discountRowToApi(rows[0]) };
}

// --- Expense categories -------------------------------------------------------
// Presets only, same shape/pattern as discounts above (name + active). Not
// used anywhere else in billing - deactivating one just hides it from the
// picker, it never touches historical billing_expenses rows.

function cleanExpenseCategoryPayload(raw: Record<string, unknown>) {
  return {
    name: cleanString(raw?.name, "", 140),
    active: raw?.active !== false,
  };
}

function expenseCategoryRowToApi(row: Record<string, unknown>) {
  return {
    id: row.id,
    name: row.name,
    active: row.active !== false,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function listExpenseCategories(accountId: string) {
  const rows = await supabase("billing_expense_categories", {
    query: `select=*&account_id=eq.${encodeFilter(accountId)}&order=active.desc,name.asc`,
  });
  return { categories: rows.map(expenseCategoryRowToApi) };
}

async function createExpenseCategory(accountId: string, body: Record<string, unknown>) {
  const clean = cleanExpenseCategoryPayload(body);
  if (!clean.name) throw Object.assign(new Error("Category name is required."), { status: 400 });
  const row = { id: randomUUID(), account_id: accountId, ...clean, created_at: nowIso(), updated_at: nowIso() };
  try {
    await supabase("billing_expense_categories", { method: "POST", body: [row], prefer: "return=minimal" });
  } catch (error) {
    const status = (error as { supabaseStatus?: number })?.supabaseStatus;
    if (status === 409) {
      throw Object.assign(new Error(`A category named "${clean.name}" already exists.`), { status: 409, code: "CATEGORY_NAME_CONFLICT" });
    }
    throw error;
  }
  return { category: expenseCategoryRowToApi(row) };
}

async function updateExpenseCategory(accountId: string, id: string, body: Record<string, unknown>) {
  const clean = cleanExpenseCategoryPayload(body);
  if (!clean.name) throw Object.assign(new Error("Category name is required."), { status: 400 });
  const patch = { ...clean, updated_at: nowIso() };
  let rows;
  try {
    rows = await supabase("billing_expense_categories", {
      method: "PATCH",
      query: `id=eq.${encodeFilter(id)}&account_id=eq.${encodeFilter(accountId)}`,
      body: patch,
      prefer: "return=representation",
    });
  } catch (error) {
    const status = (error as { supabaseStatus?: number })?.supabaseStatus;
    if (status === 409) {
      throw Object.assign(new Error(`A category named "${clean.name}" already exists.`), { status: 409, code: "CATEGORY_NAME_CONFLICT" });
    }
    throw error;
  }
  if (!rows.length) throw Object.assign(new Error("Category not found."), { status: 404 });
  return { category: expenseCategoryRowToApi(rows[0]) };
}

// --- Income categories ----------------------------------------------------------
// For bank money approved as income with no invoice (see _shared/akahu.mts).
// Same pattern as expense categories, plus gstInclusive: bank money carries no
// tax breakdown, so the category says whether money in it includes GST. The
// "Money in the bank" report reads it to work out GST collected.

function cleanIncomeCategoryPayload(raw: Record<string, unknown>) {
  return {
    name: cleanString(raw?.name, "", 140),
    gst_inclusive: raw?.gstInclusive !== false,
    active: raw?.active !== false,
  };
}

function incomeCategoryRowToApi(row: Record<string, unknown>) {
  return {
    id: row.id,
    name: row.name,
    gstInclusive: row.gst_inclusive !== false,
    active: row.active !== false,
  };
}

async function listIncomeCategories(accountId: string) {
  const rows = await supabase("billing_income_categories", {
    query: `select=*&account_id=eq.${encodeFilter(accountId)}&order=active.desc,name.asc`,
  });
  return { categories: rows.map(incomeCategoryRowToApi) };
}

/** Create a category, or update the one with this id. */
async function saveIncomeCategory(accountId: string, id: string, body: Record<string, unknown>) {
  const clean = cleanIncomeCategoryPayload(body);
  if (!clean.name) throw Object.assign(new Error("Category name is required."), { status: 400 });
  try {
    const rows = id
      ? await supabase("billing_income_categories", {
          method: "PATCH",
          query: `id=eq.${encodeFilter(id)}&account_id=eq.${encodeFilter(accountId)}`,
          body: { ...clean, updated_at: nowIso() },
          prefer: "return=representation",
        })
      : await supabase("billing_income_categories", {
          method: "POST",
          body: [{ id: randomUUID(), account_id: accountId, ...clean }],
          prefer: "return=representation",
        });
    if (!rows.length) throw Object.assign(new Error("Category not found."), { status: 404 });
    return { category: incomeCategoryRowToApi(rows[0]) };
  } catch (error) {
    if ((error as { supabaseStatus?: number })?.supabaseStatus === 409) {
      throw Object.assign(new Error(`A category named "${clean.name}" already exists.`), { status: 409, code: "CATEGORY_NAME_CONFLICT" });
    }
    throw error;
  }
}

// --- Business names -------------------------------------------------------------
// Extra business names for reports (a rental property beside the coaching
// business). A name owns nothing; money is allocated to it by category, by
// bank account, or both, and a category's business wins over the account's.
// Whatever is allocated to none belongs to the main business, which is the
// account's own name and has no row. See migration 20261213000100.

async function mainBusinessName(accountId: string) {
  const rows = await supabase("settings", {
    query: settingsSelectQuery(accountId, { select: "key,value", filters: [`key=eq.${encodeFilter("accountBusinessName")}`] }),
  });
  return cleanString(rows[0]?.value, "", 140) || "Main business";
}

/** Everything the Business Names screen shows: the names, and what can be allocated. */
async function listBusinessNames(accountId: string) {
  const account = `account_id=eq.${encodeFilter(accountId)}`;
  const [mainName, businesses, expenseCategories, incomeCategories, allocated, bankAccounts] = await Promise.all([
    mainBusinessName(accountId),
    supabase("billing_businesses", { query: `select=id,name&${account}&order=name.asc` }),
    supabase("billing_expense_categories", { query: `select=id,name,business_id&${account}&order=name.asc` }),
    supabase("billing_income_categories", { query: `select=id,name,business_id&${account}&order=name.asc` }),
    supabase("bank_account_businesses", { query: `select=akahu_account_id,business_id&${account}` }),
    // No bank feed, or Akahu is down: there are simply no accounts to allocate.
    getAkahuAccountMap(accountId).catch(() => ({}) as Awaited<ReturnType<typeof getAkahuAccountMap>>),
  ]);
  const accountBusiness = new Map<string, string>(
    allocated.map((row: Record<string, string>) => [row.akahu_account_id, row.business_id]),
  );
  const category = (row: Record<string, unknown>) => ({ id: row.id, name: row.name, businessId: row.business_id || "" });
  return {
    mainName,
    businesses: businesses.map((row: Record<string, unknown>) => ({ id: row.id, name: row.name })),
    bankAccounts: Object.entries(bankAccounts).map(([id, info]) => ({
      id,
      name: info.name || info.formatted || id,
      number: info.formatted || "",
      businessId: accountBusiness.get(id) || "",
    })),
    expenseCategories: expenseCategories.map(category),
    incomeCategories: incomeCategories.map(category),
  };
}

/** Create a business name, or rename the one with this id. */
async function saveBusinessName(accountId: string, id: string, body: Record<string, unknown>) {
  const name = cleanString(body?.name, "", 140);
  if (!name) throw Object.assign(new Error("Business name is required."), { status: 400 });
  try {
    const rows = id
      ? await supabase("billing_businesses", {
          method: "PATCH",
          query: `id=eq.${encodeFilter(id)}&account_id=eq.${encodeFilter(accountId)}`,
          body: { name, updated_at: nowIso() },
          prefer: "return=representation",
        })
      : await supabase("billing_businesses", {
          method: "POST",
          body: [{ id: randomUUID(), account_id: accountId, name }],
          prefer: "return=representation",
        });
    if (!rows.length) throw Object.assign(new Error("Business name not found."), { status: 404 });
    return { business: { id: rows[0].id, name: rows[0].name } };
  } catch (error) {
    if ((error as { supabaseStatus?: number })?.supabaseStatus === 409) {
      throw Object.assign(new Error(`A business named "${name}" already exists.`), { status: 409 });
    }
    throw error;
  }
}

/** Remove a business name. What was allocated to it goes back to the main business. */
async function deleteBusinessName(accountId: string, id: string) {
  const mine = `account_id=eq.${encodeFilter(accountId)}&business_id=eq.${encodeFilter(id)}`;
  await Promise.all([
    supabase("billing_expense_categories", { method: "PATCH", query: mine, body: { business_id: null } }),
    supabase("billing_income_categories", { method: "PATCH", query: mine, body: { business_id: null } }),
    supabase("bank_account_businesses", { method: "DELETE", query: mine }),
  ]);
  await supabase("billing_businesses", {
    method: "DELETE",
    query: `id=eq.${encodeFilter(id)}&account_id=eq.${encodeFilter(accountId)}`,
  });
  return { ok: true, id };
}

/** Allocate one bank account or category to a business; an empty businessId is the main business. */
async function allocateToBusiness(accountId: string, body: Record<string, unknown>) {
  const id = cleanString(body?.id, "", 200);
  const businessId = cleanString(body?.businessId, "", 200);
  if (!id) throw Object.assign(new Error("Nothing to allocate."), { status: 400 });
  if (businessId) {
    const found = await supabase("billing_businesses", {
      query: `select=id&id=eq.${encodeFilter(businessId)}&account_id=eq.${encodeFilter(accountId)}&limit=1`,
    });
    if (!found.length) throw Object.assign(new Error("Business name not found."), { status: 400 });
  }
  if (body?.kind === "bank-account") {
    if (!businessId) {
      await supabase("bank_account_businesses", {
        method: "DELETE",
        query: `account_id=eq.${encodeFilter(accountId)}&akahu_account_id=eq.${encodeFilter(id)}`,
      });
    } else {
      // The bank's own account number rides along so the allocation survives a re-link.
      const accounts = await getAkahuAccountMap(accountId).catch(() => ({}) as Awaited<ReturnType<typeof getAkahuAccountMap>>);
      await supabase("bank_account_businesses", {
        method: "POST",
        query: "on_conflict=account_id,akahu_account_id",
        prefer: "resolution=merge-duplicates,return=minimal",
        body: [
          {
            account_id: accountId,
            akahu_account_id: id,
            bank_account_number: accounts[id]?.formatted || null,
            business_id: businessId,
            updated_at: nowIso(),
          },
        ],
      });
    }
    return { ok: true };
  }
  const table =
    body?.kind === "expense-category" ? "billing_expense_categories" : body?.kind === "income-category" ? "billing_income_categories" : "";
  if (!table) throw Object.assign(new Error("Unknown allocation."), { status: 400 });
  await supabase(table, {
    method: "PATCH",
    query: `id=eq.${encodeFilter(id)}&account_id=eq.${encodeFilter(accountId)}`,
    body: { business_id: businessId || null, updated_at: nowIso() },
  });
  return { ok: true };
}

/**
 * Which business a report is for, and how to tell whose a row is.
 *
 * null means every business together (no `business` in the URL). Otherwise
 * `includes` answers for one row from its category's business and its bank
 * account, the category winning; "main" keeps what is allocated to nobody.
 */
async function reportBusinessFilter(accountId: string, url: URL) {
  const wanted = cleanString(url.searchParams.get("business"), "", 200);
  if (!wanted || wanted === "all") return null;
  const account = `account_id=eq.${encodeFilter(accountId)}`;
  const [mainName, businesses, expenseCategories, incomeCategories, allocated] = await Promise.all([
    mainBusinessName(accountId),
    supabase("billing_businesses", { query: `select=id,name&${account}` }),
    supabase("billing_expense_categories", { query: `select=id,business_id&${account}&business_id=not.is.null` }),
    supabase("billing_income_categories", { query: `select=id,business_id&${account}&business_id=not.is.null` }),
    supabase("bank_account_businesses", { query: `select=akahu_account_id,business_id&${account}` }),
  ]);
  const business = businesses.find((row: Record<string, string>) => row.id === wanted);
  if (wanted !== "main" && !business) throw Object.assign(new Error("Business name not found."), { status: 400 });
  // Only businesses that still exist count; a stray id falls back to main.
  const live = new Set<string>(businesses.map((row: Record<string, string>) => row.id));
  const byId = (rows: Array<Record<string, string>>, key: string) =>
    new Map<string, string>(rows.filter((row) => live.has(row.business_id)).map((row) => [row[key], row.business_id]));
  const categories = new Map([...byId(expenseCategories, "id"), ...byId(incomeCategories, "id")]);
  const bankAccounts = byId(allocated, "akahu_account_id");
  const selected = business ? (business.id as string) : "";
  return {
    isMain: !selected,
    name: business ? (business.name as string) : mainName,
    includes(categoryId: unknown, bankAccountId: unknown) {
      const owner = categories.get(String(categoryId || "")) || bankAccounts.get(String(bankAccountId || "")) || "";
      return owner === selected;
    },
  };
}

type ReportBusinessFilter = Awaited<ReturnType<typeof reportBusinessFilter>>;

// --- Expenses ------------------------------------------------------------------
// Simple outgoing-spend tracking: what the coach paid for, when, and roughly
// why. Deliberately not linked to invoices/bookings (this isn't cost-of-goods
// against a specific sale) and never hard-deleted - "voided" hides a mistaken
// entry from totals while keeping the record for the audit trail.

async function resolveExpenseCategorySnapshot(accountId: string, categoryId: unknown) {
  const id = cleanString(categoryId, "", 200);
  if (!id) return { category_id: null, category_name_snapshot: null };
  const rows = await supabase("billing_expense_categories", {
    query: `select=id,name&id=eq.${encodeFilter(id)}&account_id=eq.${encodeFilter(accountId)}&limit=1`,
  });
  if (!rows.length) throw Object.assign(new Error("Expense category not found."), { status: 400 });
  return { category_id: rows[0].id, category_name_snapshot: rows[0].name };
}

function cleanExpensePayload(raw: Record<string, unknown>) {
  const expenseDate = cleanString(raw?.expenseDate, "", 10);
  return {
    description: cleanString(raw?.description, "", 200),
    vendor: cleanString(raw?.vendor, "", 140) || null,
    amount: round2(cleanNumber(raw?.amount, 0, { min: 0 })),
    currency: cleanText(raw?.currency, "NZD", 8).toUpperCase(),
    expense_date: /^\d{4}-\d{2}-\d{2}$/.test(expenseDate) ? expenseDate : nowIso().slice(0, 10),
    note: cleanString(raw?.note, "", 600) || null,
    // The coach's own GST answer for this expense. Anything else means "work it out".
    gst_override: raw?.gstOverride === "paid" || raw?.gstOverride === "none" ? raw.gstOverride : null,
  };
}

// An expense row read with its receipt embedded (billing_expenses.receipt_id).
const EXPENSE_SELECT = "*,receipt:billing_expense_receipts(id,gst_status,gst_amount,total,vendor_name)";

type ExpenseGstContext = { profiles: BusinessProfile[]; taxRate: number };

async function loadExpenseGstContext(accountId: string): Promise<ExpenseGstContext> {
  const [profiles, tax] = await Promise.all([loadBusinessProfiles(accountId), resolveReportTaxConfig(accountId)]);
  return { profiles, taxRate: tax.taxRate };
}

function expenseGst(row: Record<string, unknown>, context: ExpenseGstContext) {
  const receipt = row.receipt as Record<string, unknown> | null | undefined;
  return resolveExpenseGst(
    {
      amount: Number(row.amount) || 0,
      vendor: row.vendor as string | null,
      description: row.description as string | null,
      gstOverride: row.gst_override as string | null,
      receipt: receipt
        ? { gstStatus: String(receipt.gst_status), gstAmount: Number(receipt.gst_amount) || 0, total: Number(receipt.total) || 0 }
        : null,
    },
    context.profiles,
    context.taxRate,
  );
}

function expenseRowToApi(row: Record<string, unknown>, context: ExpenseGstContext) {
  const business = findBusiness(context.profiles, expenseBusinessText(row as { vendor?: string; description?: string }));
  return {
    // The business profile it belongs to, for the logo and name on its row.
    business: business ? businessTag(business.profile) : null,
    gstOverride: row.gst_override === "paid" || row.gst_override === "none" ? row.gst_override : "",
    receiptId: row.receipt_id || "",
    gst: expenseGst(row, context),
    id: row.id,
    description: row.description,
    vendor: row.vendor || "",
    amount: Number(row.amount) || 0,
    currency: row.currency,
    expenseDate: row.expense_date,
    categoryId: row.category_id || "",
    categoryName: row.category_name_snapshot || "",
    note: row.note || "",
    voided: row.voided === true,
    imported: Boolean(row.external_ref),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function listExpenses(accountId: string, url: URL) {
  const from = cleanString(url.searchParams.get("from"), "", 10);
  const to = cleanString(url.searchParams.get("to"), "", 10);
  const filters = [`account_id=eq.${encodeFilter(accountId)}`];
  if (/^\d{4}-\d{2}-\d{2}$/.test(from)) filters.push(`expense_date=gte.${encodeFilter(from)}`);
  if (/^\d{4}-\d{2}-\d{2}$/.test(to)) filters.push(`expense_date=lte.${encodeFilter(to)}`);
  const rows = await supabase("billing_expenses", {
    query: `select=${EXPENSE_SELECT}&${filters.join("&")}&order=expense_date.desc,created_at.desc&limit=200`,
  });
  const context = await loadExpenseGstContext(accountId);
  return { expenses: rows.map((row: Record<string, unknown>) => expenseRowToApi(row, context)) };
}

async function createExpense(accountId: string, body: Record<string, unknown>) {
  const clean = cleanExpensePayload(body);
  if (!clean.description) throw Object.assign(new Error("Expense description is required."), { status: 400 });
  const categorySnapshot = await resolveExpenseCategorySnapshot(accountId, body?.categoryId);
  const row = {
    id: randomUUID(),
    account_id: accountId,
    ...categorySnapshot,
    ...clean,
    voided: false,
    created_at: nowIso(),
    updated_at: nowIso(),
  };
  await supabase("billing_expenses", { method: "POST", body: [row], prefer: "return=minimal" });
  return { expense: expenseRowToApi(row, await loadExpenseGstContext(accountId)) };
}

async function updateExpense(accountId: string, id: string, body: Record<string, unknown>) {
  const clean = cleanExpensePayload(body);
  if (!clean.description) throw Object.assign(new Error("Expense description is required."), { status: 400 });
  const categorySnapshot =
    body?.categoryId === undefined ? {} : await resolveExpenseCategorySnapshot(accountId, body.categoryId);
  const patch: Record<string, unknown> = {
    ...clean,
    ...categorySnapshot,
    updated_at: nowIso(),
  };
  if (typeof body?.voided === "boolean") patch.voided = body.voided;
  // A save that does not mention GST (Void / Restore) leaves the answer alone.
  if (body?.gstOverride === undefined) delete patch.gst_override;
  const rows = await supabase("billing_expenses", {
    method: "PATCH",
    query: `id=eq.${encodeFilter(id)}&account_id=eq.${encodeFilter(accountId)}&select=${EXPENSE_SELECT}`,
    body: patch,
    prefer: "return=representation",
  });
  if (!rows.length) throw Object.assign(new Error("Expense not found."), { status: 404 });
  return { expense: expenseRowToApi(rows[0], await loadExpenseGstContext(accountId)) };
}

// --- Expense receipts ----------------------------------------------------------
// A receipt kept natively: the lines, the totals, whether GST was charged, and
// a link back to the original. Read-only here; receipts are filed against
// expenses as they are found.

async function getExpenseReceipt(accountId: string, id: string) {
  const rows = await supabase("billing_expense_receipts", {
    query: `select=*&id=eq.${encodeFilter(id)}&account_id=eq.${encodeFilter(accountId)}&limit=1`,
  });
  if (!rows.length) throw Object.assign(new Error("Receipt not found."), { status: 404 });
  const row = rows[0] as Record<string, unknown>;
  const lines = Array.isArray(row.line_items) ? (row.line_items as Record<string, unknown>[]) : [];
  return {
    receipt: {
      id: row.id,
      vendorName: row.vendor_name,
      vendorGstNumber: row.vendor_gst_number || "",
      receiptNumber: row.receipt_number || "",
      receiptDate: row.receipt_date || "",
      currency: row.currency,
      subtotal: row.subtotal === null ? null : Number(row.subtotal) || 0,
      gstAmount: Number(row.gst_amount) || 0,
      total: Number(row.total) || 0,
      gstStatus: row.gst_status,
      lineItems: lines.map((line) => ({
        description: String(line?.description ?? ""),
        quantity: line?.quantity === undefined || line?.quantity === null ? null : Number(line.quantity) || 0,
        amount: Number(line?.amount) || 0,
      })),
      source: row.source,
      sourceUrl: row.source_url || "",
      sourceSubject: row.source_subject || "",
      sourceSender: row.source_sender || "",
      note: row.note || "",
    },
  };
}

// --- Business profiles ---------------------------------------------------------
// One profile per business bought from or paid by: its name, logo, whether it
// charges GST, and the wordings (aliases) it shows up as on a bank statement.
// An expense or bank transaction belongs to the profile whose alias it matches
// (see _shared/business-profiles.mts); nothing is saved on the expense.

const GST_BASES = ["receipt", "nz_registered", "overseas", "exempt", "manual"];
const APPROVE_MODES = ["off", "all", "alias"];
const BUSINESS_PROFILE_SELECT =
  "*,aliases:billing_business_aliases(id,match_text,exclude_terms,auto_approve,expense_category_id,expense_category_name)";
// A logo is resized in the browser before it is sent, so this is generous.
const MAX_LOGO_CHARS = 120_000;

async function listBusinessProfileRows(accountId: string) {
  return (await supabase("billing_business_profiles", {
    query: `select=${BUSINESS_PROFILE_SELECT}&account_id=eq.${encodeFilter(accountId)}&order=name.asc`,
  })) as Record<string, any>[];
}

async function loadBusinessProfiles(accountId: string): Promise<BusinessProfile[]> {
  return (await listBusinessProfileRows(accountId)).map(businessProfileFromRow);
}

function businessProfileRowToApi(row: Record<string, any>) {
  return {
    ...businessProfileFromRow(row),
    hasOwnLogo: Boolean(row.logo_url),
    gstBasis: String(row.gst_basis || "manual"),
    gstNumber: String(row.gst_number || ""),
    nzbn: String(row.nzbn || ""),
    note: String(row.note || ""),
  };
}

/**
 * Give profiles the logo the bank feed shows for them.
 *
 * Only profiles not yet searched (bank_logo_checked_at is null: new, or their
 * aliases changed) are looked at, so this costs nothing once every profile has
 * been. Each takes the logo of the newest bank transaction that belongs to it.
 * `rows` is updated in place.
 */
async function fillBankLogos(accountId: string, rows: Record<string, any>[]) {
  const unchecked = new Map(rows.filter((row) => !row.bank_logo_checked_at).map((row) => [String(row.id), row]));
  if (!unchecked.size) return;
  const transactions = (await supabase("bank_transactions", {
    query: `select=description,merchant_name,logo:raw_json->meta->>logo&account_id=eq.${encodeFilter(accountId)}&raw_json->meta->>logo=not.is.null&order=date.desc&limit=3000`,
  })) as Array<{ description: string | null; merchant_name: string | null; logo: string | null }>;
  const profiles = rows.map(businessProfileFromRow);
  const found = new Map<string, string>();
  for (const txn of transactions) {
    const logo = cleanHttpsUrl(txn.logo);
    if (!logo) continue;
    const id = findBusiness(profiles, bankTransactionRuleText({ description: txn.description, merchant: txn.merchant_name }))?.profile.id;
    if (id && unchecked.has(id) && !found.has(id)) found.set(id, logo);
  }
  const checkedAt = nowIso();
  for (const [id, row] of unchecked) {
    row.bank_logo_url = found.get(id) || null;
    row.bank_logo_checked_at = checkedAt;
  }
  await supabase("billing_business_profiles", {
    method: "POST",
    query: "on_conflict=id",
    prefer: "resolution=merge-duplicates,return=minimal",
    body: [...unchecked.values()].map((row) => ({
      id: row.id,
      account_id: accountId,
      name: row.name,
      bank_logo_url: row.bank_logo_url,
      bank_logo_checked_at: checkedAt,
    })),
  });
}

// Every profile, with how many expenses and receipts sit behind each, and the
// expenses that belong to no profile yet (grouped, so one can be added).
async function listBusinessProfiles(accountId: string) {
  const [rows, expenseRows, receiptRows] = await Promise.all([
    listBusinessProfileRows(accountId),
    supabase("billing_expenses", {
      query: `select=amount,vendor,description&account_id=eq.${encodeFilter(accountId)}&voided=is.false&order=expense_date.desc&limit=5000`,
    }) as Promise<Record<string, unknown>[]>,
    supabase("billing_expense_receipts", {
      query: `select=profile_id&account_id=eq.${encodeFilter(accountId)}&profile_id=not.is.null&limit=5000`,
    }) as Promise<Record<string, unknown>[]>,
  ]);
  await fillBankLogos(accountId, rows);
  const profiles = rows.map(businessProfileRowToApi);
  const expenseCounts = new Map<string, number>();
  const unallocated = new Map<string, { label: string; count: number; total: number }>();
  for (const row of expenseRows) {
    const business = findBusiness(profiles, expenseBusinessText(row as { vendor?: string; description?: string }))?.profile;
    if (business) {
      expenseCounts.set(business.id, (expenseCounts.get(business.id) || 0) + 1);
      continue;
    }
    const label = cleanString(row.vendor, "", 140) || cleanString(row.description, "", 140) || "Unnamed";
    const bucket = unallocated.get(label.toLowerCase()) || { label, count: 0, total: 0 };
    bucket.count += 1;
    bucket.total += Number(row.amount) || 0;
    unallocated.set(label.toLowerCase(), bucket);
  }
  const receiptCounts = new Map<string, number>();
  for (const row of receiptRows) {
    const id = String(row.profile_id);
    receiptCounts.set(id, (receiptCounts.get(id) || 0) + 1);
  }
  return {
    profiles: profiles.map((profile) => ({
      ...profile,
      expenseCount: expenseCounts.get(profile.id) || 0,
      receiptCount: receiptCounts.get(profile.id) || 0,
    })),
    unallocated: [...unallocated.values()]
      .map((bucket) => ({ ...bucket, total: round2(bucket.total) }))
      .sort((a, b) => b.total - a.total)
      .slice(0, 200),
  };
}

async function getBusinessProfileRow(accountId: string, id: string) {
  const rows = (await supabase("billing_business_profiles", {
    query: `select=${BUSINESS_PROFILE_SELECT}&id=eq.${encodeFilter(id)}&account_id=eq.${encodeFilter(accountId)}&limit=1`,
  })) as Record<string, any>[];
  if (!rows.length) throw Object.assign(new Error("Business profile not found."), { status: 404 });
  return rows[0];
}

type AliasInput = {
  match_text: string;
  exclude_terms: string[];
  auto_approve: boolean;
  expense_category_id: string | null;
  expense_category_name: string | null;
};

/** The aliases a request asks for: wordings tidied, blanks and repeats dropped.
 *  An alias's own category is named from the business's expense categories. */
async function cleanAliasInputs(accountId: string, value: unknown): Promise<AliasInput[]> {
  const inputs = Array.isArray(value) ? (value as Record<string, unknown>[]) : [];
  const categoryNames = new Map<string, string>();
  if (inputs.some((raw) => cleanString(raw?.expenseCategoryId, "", 200))) {
    const categories = (await supabase("billing_expense_categories", {
      query: `select=id,name&account_id=eq.${encodeFilter(accountId)}`,
    })) as Array<{ id: string; name: string }>;
    for (const category of categories) categoryNames.set(category.id, category.name);
  }
  const seen = new Set<string>();
  const aliases: AliasInput[] = [];
  for (const raw of inputs) {
    const matchText = ruleWords(cleanString(raw?.matchText, "", 200)).join(" ");
    if (!matchText || seen.has(matchText)) continue;
    seen.add(matchText);
    const categoryId = cleanString(raw?.expenseCategoryId, "", 200);
    if (categoryId && !categoryNames.has(categoryId)) throw Object.assign(new Error("Expense category not found."), { status: 400 });
    aliases.push({
      match_text: matchText,
      exclude_terms: parseExcludeTerms(raw?.excludeTerms),
      auto_approve: raw?.autoApprove === true,
      expense_category_id: categoryId || null,
      expense_category_name: categoryId ? categoryNames.get(categoryId) || null : null,
    });
  }
  return aliases.slice(0, 60);
}

/** A wording belongs to one business. Refuse one another profile already has. */
async function assertAliasesFree(accountId: string, profileId: string, aliases: AliasInput[]) {
  if (!aliases.length) return;
  const taken = (await supabase("billing_business_aliases", {
    query: `select=match_text,profile:billing_business_profiles(name)&account_id=eq.${encodeFilter(accountId)}&profile_id=neq.${encodeFilter(profileId || "-")}&match_text=in.(${aliases.map((alias) => `"${alias.match_text}"`).map(encodeFilter).join(",")})&limit=1`,
  })) as Array<{ match_text: string; profile: { name: string } | null }>;
  if (taken.length) {
    throw Object.assign(new Error(`"${taken[0].match_text}" already belongs to ${taken[0].profile?.name || "another business"}.`), {
      status: 409,
    });
  }
}

async function saveBusinessProfile(accountId: string, id: string, body: Record<string, unknown>) {
  const name = cleanString(body?.name, "", 140);
  if (!name) throw Object.assign(new Error("Name the business."), { status: 400 });
  const existing = id ? await getBusinessProfileRow(accountId, id) : null;
  const profileId = existing ? String(existing.id) : randomUUID();

  const gstStatus = body?.gstStatus === "paid" || body?.gstStatus === "none" ? body.gstStatus : null;
  const givenBasis = cleanString(body?.gstBasis, "", 20);
  const row: Record<string, unknown> = {
    name,
    gst_status: gstStatus,
    // An answer the coach changes becomes theirs: receipts stop changing it.
    gst_basis: GST_BASES.includes(givenBasis)
      ? givenBasis
      : existing && (existing.gst_status || null) === gstStatus
        ? existing.gst_basis
        : "manual",
    gst_number: cleanString(body?.gstNumber, "", 40) || null,
    nzbn: cleanString(body?.nzbn, "", 20) || null,
    note: cleanString(body?.note, "", 400) || null,
    approve_out: APPROVE_MODES.includes(String(body?.approveOut)) ? body.approveOut : "off",
    approve_in: APPROVE_MODES.includes(String(body?.approveIn)) ? body.approveIn : "off",
    updated_at: nowIso(),
  };
  const expenseCategory = await resolveExpenseCategorySnapshot(accountId, body?.expenseCategoryId);
  row.expense_category_id = expenseCategory.category_id;
  row.expense_category_name = expenseCategory.category_name_snapshot;
  const incomeCategoryId = cleanString(body?.incomeCategoryId, "", 200);
  if (incomeCategoryId) {
    const found = await supabase("billing_income_categories", {
      query: `select=id&id=eq.${encodeFilter(incomeCategoryId)}&account_id=eq.${encodeFilter(accountId)}&limit=1`,
    });
    if (!found.length) throw Object.assign(new Error("Income category not found."), { status: 400 });
  }
  row.income_category_id = incomeCategoryId || null;

  // logoUrl: left out keeps the logo, "" removes it, a data URL replaces it.
  if (typeof body?.logoUrl === "string") {
    const logo = body.logoUrl.trim();
    if (logo && (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(logo) || logo.length > MAX_LOGO_CHARS)) {
      throw Object.assign(new Error("That logo could not be used. Try a smaller PNG or JPEG."), { status: 400 });
    }
    row.logo_url = logo || null;
  }

  // aliases: left out keeps them. A new business with none is matched by its name.
  let aliases = body?.aliases === undefined ? null : await cleanAliasInputs(accountId, body.aliases);
  if (!existing && !aliases?.length) aliases = await cleanAliasInputs(accountId, [{ matchText: name }]);
  if (aliases) {
    await assertAliasesFree(accountId, profileId, aliases);
    row.bank_logo_checked_at = null;
  }

  try {
    if (existing) {
      await supabase("billing_business_profiles", {
        method: "PATCH",
        query: `id=eq.${encodeFilter(profileId)}&account_id=eq.${encodeFilter(accountId)}`,
        body: row,
        prefer: "return=minimal",
      });
    } else {
      await supabase("billing_business_profiles", {
        method: "POST",
        body: [{ id: profileId, account_id: accountId, ...row, created_at: nowIso() }],
        prefer: "return=minimal",
      });
    }
  } catch (error) {
    if (String((error as Error)?.message).includes("idx_billing_business_profiles_account_name")) {
      throw Object.assign(new Error(`There is already a business called ${name}. Merge the two, or pick another name.`), { status: 409 });
    }
    throw error;
  }

  if (aliases) {
    const kept = new Map<string, string>(
      ((existing?.aliases || []) as Array<{ id: string; match_text: string }>).map((alias) => [alias.match_text, alias.id]),
    );
    const wanted = new Set(aliases.map((alias) => alias.match_text));
    const gone = [...kept].filter(([matchText]) => !wanted.has(matchText)).map(([, aliasId]) => aliasId);
    if (gone.length) {
      await supabase("billing_business_aliases", {
        method: "DELETE",
        query: `id=in.(${gone.map(encodeFilter).join(",")})&account_id=eq.${encodeFilter(accountId)}`,
        prefer: "return=minimal",
      });
    }
    await supabase("billing_business_aliases", {
      method: "POST",
      query: "on_conflict=id",
      prefer: "resolution=merge-duplicates,return=minimal",
      body: aliases.map((alias) => ({
        ...alias,
        id: kept.get(alias.match_text) || randomUUID(),
        account_id: accountId,
        profile_id: profileId,
      })),
    });
  }
  return { profile: businessProfileRowToApi(await getBusinessProfileRow(accountId, profileId)) };
}

// The switches and the category picker on the list: change only what is sent.
async function quickSetBusinessProfile(accountId: string, id: string, body: Record<string, unknown>) {
  const patch: Record<string, unknown> = { updated_at: nowIso() };
  if (APPROVE_MODES.includes(String(body?.approveOut))) patch.approve_out = body.approveOut;
  if (APPROVE_MODES.includes(String(body?.approveIn))) patch.approve_in = body.approveIn;
  if (body?.expenseCategoryId !== undefined) {
    const category = await resolveExpenseCategorySnapshot(accountId, body.expenseCategoryId);
    patch.expense_category_id = category.category_id;
    patch.expense_category_name = category.category_name_snapshot;
  }
  const rows = await supabase("billing_business_profiles", {
    method: "PATCH",
    query: `id=eq.${encodeFilter(id)}&account_id=eq.${encodeFilter(accountId)}&select=id`,
    body: patch,
    prefer: "return=representation",
  });
  if (!rows.length) throw Object.assign(new Error("Business profile not found."), { status: 404 });
  return { profile: businessProfileRowToApi(await getBusinessProfileRow(accountId, id)) };
}

// "Add to business" on a transaction: one more wording for a profile.
async function addBusinessAlias(accountId: string, profileId: string, body: Record<string, unknown>) {
  const profile = await getBusinessProfileRow(accountId, profileId);
  const [alias] = await cleanAliasInputs(accountId, [body]);
  if (!alias) throw Object.assign(new Error("Give at least one word to match on."), { status: 400 });
  await assertAliasesFree(accountId, profileId, [alias]);
  if (!(profile.aliases as Array<{ match_text: string }>).some((have) => have.match_text === alias.match_text)) {
    await supabase("billing_business_aliases", {
      method: "POST",
      body: [{ ...alias, id: randomUUID(), account_id: accountId, profile_id: profileId }],
      prefer: "return=minimal",
    });
    await supabase("billing_business_profiles", {
      method: "PATCH",
      query: `id=eq.${encodeFilter(profileId)}&account_id=eq.${encodeFilter(accountId)}`,
      body: { bank_logo_checked_at: null, updated_at: nowIso() },
      prefer: "return=minimal",
    });
  }
  return { profile: businessProfileRowToApi(await getBusinessProfileRow(accountId, profileId)) };
}

/**
 * Merge one profile into another: `id` goes, `intoId` stays and takes its
 * aliases and receipts. Whatever the kept profile has no answer for (GST, a
 * logo, a category) it takes from the one that goes.
 *
 * Auto approval carries over alias by alias, so the merge approves exactly
 * what the two approved apart: an alias that approved still does.
 */
async function mergeBusinessProfiles(accountId: string, id: string, body: Record<string, unknown>) {
  const intoId = cleanString(body?.intoId, "", 120);
  if (!intoId || intoId === id) throw Object.assign(new Error("Pick the business to merge into."), { status: 400 });
  const [source, target] = await Promise.all([getBusinessProfileRow(accountId, id), getBusinessProfileRow(accountId, intoId)]);
  const scope = `account_id=eq.${encodeFilter(accountId)}&profile_id=eq.${encodeFilter(id)}`;

  const sourceApproves = source.approve_out !== "off" || source.approve_in !== "off";
  const sourceAll = source.approve_out === "all" || source.approve_in === "all";
  // Under "all" every alias approved; say so on each before it moves. Under
  // "off" none did, whatever their own switch says.
  if (sourceAll || !sourceApproves) {
    await supabase("billing_business_aliases", { method: "PATCH", query: scope, body: { auto_approve: sourceAll }, prefer: "return=minimal" });
  }
  await supabase("billing_business_aliases", { method: "PATCH", query: scope, body: { profile_id: intoId }, prefer: "return=minimal" });
  await supabase("billing_expense_receipts", { method: "PATCH", query: scope, body: { profile_id: intoId }, prefer: "return=minimal" });

  const mergedMode = (kept: string, gone: string) => (kept === "off" && gone !== "off" ? "alias" : kept);
  await supabase("billing_business_profiles", {
    method: "PATCH",
    query: `id=eq.${encodeFilter(intoId)}&account_id=eq.${encodeFilter(accountId)}`,
    body: {
      ...(target.gst_status ? {} : { gst_status: source.gst_status, gst_basis: source.gst_basis }),
      gst_number: target.gst_number || source.gst_number,
      nzbn: target.nzbn || source.nzbn,
      note: target.note || source.note,
      logo_url: target.logo_url || source.logo_url,
      bank_logo_url: target.bank_logo_url || source.bank_logo_url,
      ...(target.expense_category_id
        ? {}
        : { expense_category_id: source.expense_category_id, expense_category_name: source.expense_category_name }),
      income_category_id: target.income_category_id || source.income_category_id,
      approve_out: mergedMode(target.approve_out, source.approve_out),
      approve_in: mergedMode(target.approve_in, source.approve_in),
      updated_at: nowIso(),
    },
    prefer: "return=minimal",
  });
  await deleteBusinessProfile(accountId, id);
  return { profile: businessProfileRowToApi(await getBusinessProfileRow(accountId, intoId)) };
}

async function deleteBusinessProfile(accountId: string, id: string) {
  await supabase("billing_business_profiles", {
    method: "DELETE",
    query: `id=eq.${encodeFilter(id)}&account_id=eq.${encodeFilter(accountId)}`,
    prefer: "return=minimal",
  });
  return { ok: true };
}

// Bulk import from a bank CSV. Each row is inserted individually (not one
// batch call) specifically so one bad or duplicate row can't sink the whole
// file - every row gets its own outcome, and the caller sees exactly which
// ones landed, which were duplicates, and which failed and why.
//
// Dedup key: the bank's own transaction reference when the import supplies
// one, otherwise a hash of account+date+description+amount. Re-uploading the
// same file, or a new export whose date range overlaps a previous one, will
// therefore skip rows already imported instead of double-counting spend.
function expenseExternalRef(accountId: string, reference: unknown, expenseDate: string, description: string, amount: number) {
  const cleanReference = cleanString(reference, "", 200);
  if (cleanReference) return `bank:${cleanReference}`;
  const digest = createHash("sha256").update(`${accountId}|${expenseDate}|${description}|${amount.toFixed(2)}`).digest("hex");
  return `hash:${digest}`;
}

async function importExpenses(accountId: string, body: Record<string, unknown>) {
  const rawRows = Array.isArray(body?.expenses) ? (body.expenses as Record<string, unknown>[]) : [];
  const result = {
    imported: 0,
    duplicate: 0,
    skipped: 0,
    failed: 0,
    errors: [] as Array<{ index: number; message: string }>,
  };

  for (let index = 0; index < rawRows.length; index += 1) {
    const raw = rawRows[index] || {};
    const clean = cleanExpensePayload(raw);
    if (!clean.description || clean.amount <= 0) {
      result.skipped += 1;
      continue;
    }
    try {
      const categorySnapshot = await resolveExpenseCategorySnapshot(accountId, raw?.categoryId);
      const row = {
        id: randomUUID(),
        account_id: accountId,
        ...categorySnapshot,
        ...clean,
        voided: false,
        external_ref: expenseExternalRef(accountId, raw?.reference, clean.expense_date, clean.description, clean.amount),
        created_at: nowIso(),
        updated_at: nowIso(),
      };
      await supabase("billing_expenses", { method: "POST", body: [row], prefer: "return=minimal" });
      result.imported += 1;
    } catch (error) {
      const status = (error as { supabaseStatus?: number })?.supabaseStatus;
      if (status === 409) {
        result.duplicate += 1;
      } else {
        result.failed += 1;
        result.errors.push({ index, message: error instanceof Error ? error.message : "Unknown error" });
      }
    }
  }

  return result;
}

// --- Invoices ----------------------------------------------------------------

type InvoiceItemInput = {
  sourceType?: string;
  sourceId?: string;
  description?: string;
  quantity?: number;
  unitPrice?: number;
  taxRate?: number;
  discountAmount?: number;
  serviceDate?: string;
  tag?: string;
};

function cleanInvoiceItem(raw: InvoiceItemInput, taxInclusive = false) {
  const sourceType = ["booking", "product", "manual", "group_share"].includes(String(raw?.sourceType)) ? String(raw.sourceType) : "manual";
  const quantity = cleanNumber(raw?.quantity, 1, { min: 0 });
  const unitPrice = round2(cleanNumber(raw?.unitPrice, 0, { min: 0 }));
  const taxRate = round2(cleanNumber(raw?.taxRate, 0, { min: 0, max: 100 }));
  const discountAmount = round2(cleanNumber(raw?.discountAmount, 0, { min: 0 }));
  const lineAmount = Math.max(0, round2(quantity * unitPrice) - discountAmount);
  // Inclusive: the unit price already contains tax, so tax is the fraction
  // rate/(100+rate) of the line and the line total is just the line amount.
  // Exclusive: tax is added on top of the line.
  const taxAmount = taxInclusive
    ? round2(lineAmount * (taxRate / (100 + taxRate)))
    : round2(lineAmount * (taxRate / 100));
  return {
    id: randomUUID(),
    source_type: sourceType,
    source_id: cleanString(raw?.sourceId, "", 160) || null,
    description: cleanString(raw?.description, "", 400),
    quantity,
    unit_price: unitPrice,
    tax_rate: taxRate,
    tax_amount: taxAmount,
    discount_amount: discountAmount,
    line_total: taxInclusive ? lineAmount : round2(lineAmount + taxAmount),
    // Both are descriptive: when the work happened, and which of the coach's own
    // reporting labels it falls under. Neither feeds a total.
    service_date: cleanIsoDate(raw?.serviceDate),
    tag: cleanString(raw?.tag, "", 80) || null,
  };
}

function invoiceRowToApi(row: Record<string, unknown>, items: Array<Record<string, unknown>> = []) {
  return {
    id: row.id,
    invoiceNumber: row.invoice_number,
    status: row.status,
    customerId: row.customer_id || null,
    customerName: row.customer_name,
    customerEmail: row.customer_email || "",
    customerPhone: row.customer_phone || "",
    issueDate: row.issue_date,
    dueDate: row.due_date || null,
    currency: row.currency,
    subtotal: Number(row.subtotal) || 0,
    taxTotal: Number(row.tax_total) || 0,
    taxInclusive: row.tax_inclusive === true,
    discountTotal: Number(row.discount_total) || 0,
    discountLabel: row.discount_label || "",
    total: Number(row.total) || 0,
    amountPaid: Number(row.amount_paid) || 0,
    customerNote: row.customer_note || "",
    internalNote: row.internal_note || "",
    reference: row.reference || "",
    sentAt: row.sent_at || null,
    paidAt: row.paid_at || null,
    // Where a "paid" came from: Stripe, a matched bank credit, or Mark Paid.
    // The credit itself (paymentSource) and the link to the payment in Stripe
    // (stripeUrl) are attached by getInvoiceWithItems.
    paidVia: row.status === "paid" ? invoicePaidVia(row) : null,
    reconciledLocally: row.reconciled_locally === true,
    paymentSource: null as InvoicePaymentSource | null,
    stripeUrl: "",
    // The Clarity Pay link emailed with this invoice, once one has been minted.
    paymentLinkUrl: row.payment_link_url || "",

    createdAt: row.created_at,
    updatedAt: row.updated_at,
    items: items.map((item) => ({
      id: item.id,
      sourceType: item.source_type,
      sourceId: item.source_id || null,
      description: item.description,
      quantity: Number(item.quantity) || 0,
      unitPrice: Number(item.unit_price) || 0,
      taxRate: Number(item.tax_rate) || 0,
      taxAmount: Number(item.tax_amount) || 0,
      discountAmount: Number(item.discount_amount) || 0,
      lineTotal: Number(item.line_total) || 0,
      serviceDate: item.service_date || "",
      tag: item.tag || "",
    })),
  };
}

// The client a transaction belongs to, resolved by email alone — the same rule
// the Optix import uses for inbound lessons (see _shared/integrations/db.mts): an
// email that matches exactly one person links, anything less certain stays
// unlinked. Names are never matched — two clients called "John Smith" must not
// share a transaction history. A miss is recoverable (the row still shows the
// typed name and an admin can link it by picking the client); a wrong link
// silently pollutes someone's history, so the matcher refuses to guess.
async function resolveCustomerIdByEmail(accountId: string, email: unknown): Promise<string | null> {
  const wanted = cleanString(email, "", 180).toLowerCase();
  if (!wanted) return null;
  const rows = (await supabase("people", {
    query: `select=id,email&account_id=eq.${encodeFilter(accountId)}&email=ilike.${encodeFilter(wanted)}&limit=10`,
  }).catch(() => [])) as Array<{ id?: unknown; email?: unknown }>;
  const ids = [...new Set(
    rows
      .filter((row) => String(row?.email ?? "").toLowerCase() === wanted)
      .map((row) => String(row?.id ?? ""))
      .filter(Boolean),
  )];
  return ids.length === 1 ? ids[0] : null;
}

async function listInvoices(accountId: string, url: URL) {
  const status = cleanString(url.searchParams.get("status"), "", 20);
  const customerId = cleanString(url.searchParams.get("customerId"), "", 160);
  const limit = Math.max(1, Math.min(200, Number(url.searchParams.get("limit")) || 50));
  const filters = [`account_id=eq.${encodeFilter(accountId)}`];
  if (status) filters.push(`status=eq.${encodeFilter(status)}`);
  if (customerId) filters.push(`customer_id=eq.${encodeFilter(customerId)}`);
  const rows = await supabase("billing_invoices", {
    query: `select=*&${filters.join("&")}&order=issue_date.desc,created_at.desc&limit=${limit}`,
  });
  return { invoices: rows.map((row: Record<string, unknown>) => invoiceRowToApi(row)) };
}

type InvoicePaidVia = ReturnType<typeof invoicePaidVia>;

type InvoicePaymentSource = {
  kind: "bank";
  txnId: string;
  date: string | null;
  amount: number;
  description: string;
  reference: string | null;
};

// The bank credit a locally reconciled invoice was matched to. Only fetched for
// invoices that actually carry a match, so the common path keeps its round trip
// count; without it a "Paid" badge has no visible provenance at all.
async function invoicePaymentSource(row: Record<string, unknown>): Promise<InvoicePaymentSource | null> {
  const txnId = cleanString(row?.reconciled_bank_txn_id, "", 120);
  if (!txnId) return null;
  const rows = (await supabase("bank_transactions", {
    query:
      `select=id,date,amount,description,meta_particulars,meta_code,meta_reference` +
      `&id=eq.${encodeFilter(txnId)}&limit=1`,
  })) as Array<Record<string, unknown>>;
  const txn = rows[0];
  if (!txn) return null;
  return {
    kind: "bank",
    txnId,
    date: cleanString(txn.date, "", 40) || null,
    amount: round2(Math.abs(Number(txn.amount) || 0)),
    description: cleanString(txn.description, "", 300),
    reference:
      [txn.meta_particulars, txn.meta_code, txn.meta_reference]
        .map((part) => cleanString(part, "", 80))
        .filter(Boolean)
        .join(" ") || null,
  };
}

async function getInvoiceWithItems(accountId: string, id: string) {
  const rows = await supabase("billing_invoices", {
    query: `select=*&id=eq.${encodeFilter(id)}&account_id=eq.${encodeFilter(accountId)}&limit=1`,
  });
  const row = rows[0];
  if (!row) return null;
  const items = await supabase("billing_invoice_items", {
    query: `select=*&invoice_id=eq.${encodeFilter(id)}&order=created_at.asc`,
  });
  const api = invoiceRowToApi(row, items) as Record<string, unknown>;
  api.paymentSource = await invoicePaymentSource(row);
  if (api.paidVia === "stripe") api.stripeUrl = await stripePaymentUrl(accountId, invoiceStripeReference(row));
  return api as unknown as InvoiceApi;
}

/** The page for this payment in the business's own Stripe dashboard. Empty when there is none to open. */
async function stripePaymentUrl(accountId: string, reference: unknown) {
  if (!stripeDashboardUrl(reference, true)) return "";
  // A connection that has since been removed still took the payment in live
  // mode unless it says otherwise.
  const livemode = await stripeFor(accountId).then((credential) => credential.livemode, () => true);
  return stripeDashboardUrl(reference, livemode);
}

// The link rows for these bookings, each tagged with the status of the invoice
// holding it. One round trip for the links, one for the invoices - only ever
// called off the back of a 409 or a lookup, never on the write path's happy
// path.
export async function bookingLinkOwners(accountId: string, bookingIds: string[]) {
  if (!bookingIds.length) return [];
  const filter = bookingIds.map((id) => `"${id.replace(/"/g, '\\"')}"`).join(",");
  const rows = (await supabase("billing_booking_invoice_links", {
    query: `select=booking_id,invoice_id&account_id=eq.${encodeFilter(accountId)}&booking_id=in.(${filter})`,
  })) as Array<Record<string, unknown>>;

  const invoiceIds = [...new Set(rows.map((row) => String(row.invoice_id ?? "")).filter(Boolean))];
  const invoices: Record<string, { invoiceNumber: string; status: string; paidVia: InvoicePaidVia | null; paidAt: string }> = {};
  for (let index = 0; index < invoiceIds.length; index += 200) {
    const list = invoiceIds.slice(index, index + 200).map((id) => `"${id.replace(/"/g, "")}"`).join(",");
    const invoiceRows = (await supabase("billing_invoices", {
      query:
        `select=id,invoice_number,status,paid_at,reference,stripe_payment_intent_id,reconciled_locally,reconciled_bank_txn_id` +
        `&account_id=eq.${encodeFilter(accountId)}&id=in.(${encodeURIComponent(list)})`,
    })) as Array<Record<string, unknown>>;
    for (const invoice of invoiceRows) {
      invoices[String(invoice.id ?? "")] = {
        invoiceNumber: String(invoice.invoice_number ?? ""),
        status: String(invoice.status ?? ""),
        paidVia: invoice.status === "paid" ? invoicePaidVia(invoice) : null,
        paidAt: String(invoice.paid_at ?? ""),
      };
    }
  }

  return rows.map((row) => {
    const invoiceId = String(row.invoice_id ?? "");
    const invoice = invoices[invoiceId];
    return {
      bookingId: String(row.booking_id ?? ""),
      invoiceId,
      invoiceNumber: invoice?.invoiceNumber || "",
      status: invoice?.status || "",
      paidVia: invoice?.paidVia || null,
      paidAt: invoice?.paidAt || "",
      // Only a status we actually read back counts as void. An invoice we
      // could not resolve is left alone: dropping a link on a failed lookup
      // would quietly un-invoice a lesson that is still billed.
      voided: invoice?.status === "void",
    };
  });
}

// Drop every link these bookings currently hold, whoever holds it. Used two
// ways: to clear links a voided invoice left behind (automatic - a withdrawn
// invoice claims nothing), and to carry out an explicit "publish anyway", where
// the coach has been shown exactly which lessons move and off which invoice.
async function releaseBookingLinks(
  accountId: string,
  owners: Array<{ bookingId: string; invoiceId: string }>,
) {
  if (!owners.length) return;
  const bookings = [...new Set(owners.map((owner) => owner.bookingId))]
    .map((id) => `"${id.replace(/"/g, '\\"')}"`)
    .join(",");
  const invoices = [...new Set(owners.map((owner) => owner.invoiceId))]
    .map((id) => `"${id.replace(/"/g, "")}"`)
    .join(",");
  await supabase("billing_booking_invoice_links", {
    method: "DELETE",
    query: `account_id=eq.${encodeFilter(accountId)}&booking_id=in.(${bookings})&invoice_id=in.(${encodeURIComponent(invoices)})`,
  });
}

export async function createBookingLinks(
  accountId: string,
  invoiceId: string,
  bookingIds: string[],
  {
    rollbackInvoiceOnConflict = true,
    force = false,
    replacesInvoiceId = "",
  }: { rollbackInvoiceOnConflict?: boolean; force?: boolean; replacesInvoiceId?: string } = {},
) {
  if (!bookingIds.length) return;
  const rows = bookingIds.map((bookingId) => ({
    id: randomUUID(),
    account_id: accountId,
    booking_id: bookingId,
    invoice_id: invoiceId,
    created_at: nowIso(),
  }));
  const insert = () =>
    supabase("billing_booking_invoice_links", { method: "POST", body: rows, prefer: "return=minimal" });
  try {
    await insert();
  } catch (error) {
    const status = (error as { supabaseStatus?: number })?.supabaseStatus;
    if (status === 409) {
      // At least one booking already has a link. A link held by a *voided*
      // invoice is not a claim on anything - that invoice was withdrawn, so the
      // lesson is billable again. Clear those and retry; only a link on a live
      // invoice is a real conflict.
      // A failed lookup must not read as "nothing is in the way": with no owners
      // to reason about, the only safe answer is the plain refusal below.
      const owners = await bookingLinkOwners(accountId, bookingIds).catch(() => []);
      const held = owners.filter((owner) => owner.invoiceId !== invoiceId);
      // Three ways a link stops being a claim on a lesson:
      //
      //   replacesInvoiceId - this invoice IS the revision of that one, so its
      //     lessons are moving here by definition. Stated outright rather than
      //     inferred from the old invoice having been voided first: that made
      //     the whole revise flow hang on a status write landing before this
      //     one, and a revision refused over the very invoice it replaces is
      //     the most confusing refusal the billing screen can produce.
      //   voided - a withdrawn invoice bills nobody.
      //   force - the coach was shown the list and chose to move them anyway.
      const releasable = (owner: { voided: boolean; invoiceId: string }) =>
        force || owner.voided || (replacesInvoiceId !== "" && owner.invoiceId === replacesInvoiceId);
      const blocking = held.filter((owner) => !releasable(owner));
      const release = held.filter(releasable);
      if (release.length && !blocking.length) {
        await releaseBookingLinks(accountId, release);
        try {
          await insert();
          return;
        } catch (retryError) {
          // Another save claimed one of these lessons between the cleanup and
          // the retry. Fall through to the refusal below rather than surfacing
          // a raw Supabase error to the coach.
          if ((retryError as { supabaseStatus?: number })?.supabaseStatus !== 409) throw retryError;
        }
      }

      // On create we roll back the invoice we just made so a failed pull
      // doesn't leave an orphaned draft; on edit we must NOT delete the
      // (pre-existing) invoice - just surface the conflict so the caller can
      // restore its prior links.
      if (rollbackInvoiceOnConflict) {
        await supabase("billing_invoices", {
          method: "DELETE",
          query: `id=eq.${encodeFilter(invoiceId)}&account_id=eq.${encodeFilter(accountId)}`,
        }).catch(() => {});
      }
      // Which lessons, and on which invoice. "Already invoiced" on its own
      // leaves the coach hunting through every invoice they have ever issued;
      // the caller turns `conflicts` into a list they can read and act on, and
      // a "publish anyway" that comes back with force set.
      const numbers = [...new Set(blocking.map((owner) => owner.invoiceNumber).filter(Boolean))];
      throw Object.assign(
        new Error(
          numbers.length
            ? `${blocking.length === 1 ? "One lesson is" : `${blocking.length} lessons are`} already on ${numbers.join(", ")}.`
            : "One or more of these bookings has already been invoiced.",
        ),
        {
          status: 409,
          code: "BOOKING_ALREADY_INVOICED",
          details: {
            conflicts: blocking.map((owner) => ({
              bookingId: owner.bookingId,
              invoiceId: owner.invoiceId,
              invoiceNumber: owner.invoiceNumber,
            })),
          },
        },
      );
    }
    throw error;
  }
}

// Invoice numbering is derived from the highest existing number in the same
// series, not a static local counter, so app-created invoices continue on from
// the invoices imported from Stripe (e.g. SHG-0414 -> SHG-0415) and stay aligned
// as more Stripe invoices import. The prefix is sanitised to [A-Z0-9-] so it is
// safe to drop straight into the RegExp below (no metacharacters survive).
function normalizeInvoicePrefix(value: unknown) {
  return cleanText(value, "INV", 12).toUpperCase().replace(/[^A-Z0-9-]/g, "") || "INV";
}

function invoiceSequenceForPrefix(invoiceNumber: string, prefix: string): number | null {
  const match = new RegExp(`^${prefix}-(\\d+)$`).exec(invoiceNumber);
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) ? value : null;
}

async function resolveInvoicePrefix(accountId: string) {
  const rows = await supabase("settings", {
    query: settingsSelectQuery(accountId, {
      select: "value",
      filters: [`key=eq.${encodeFilter("accountInvoiceSettingsJson")}`, "limit=1"],
    }),
  });
  try {
    const parsed = rows[0]?.value ? JSON.parse(rows[0].value) : null;
    return normalizeInvoicePrefix(parsed?.prefix);
  } catch {
    return normalizeInvoicePrefix(undefined);
  }
}

// The prefix is an account setting, not a per-request choice. Always read it
// from stored settings so a stale client value (e.g. the default "INV" sent
// before the account finished loading) can't put a new invoice on the wrong
// series. prefixInput is accepted for back-compat but only used if settings
// have no prefix at all.
async function nextInvoiceNumber(accountId: string, prefixInput?: unknown) {
  const storedPrefix = await resolveInvoicePrefix(accountId);
  const prefix = storedPrefix || normalizeInvoicePrefix(prefixInput);
  // Pull just the numbers already used for this prefix and compute the max in JS.
  // Charges (ORD-###) and un-numbered Stripe rows (in_…) use other prefixes and
  // are excluded both by the like filter and the exact ^PREFIX-<digits>$ match.
  // Max computed in code (not via lexical ORDER BY) so 5-digit sequences don't
  // lose to zero-padded 4-digit ones.
  const rows = (await supabase("billing_invoices", {
    query:
      `select=invoice_number&account_id=eq.${encodeFilter(accountId)}` +
      `&invoice_number=like.${encodeFilter(`${prefix}-*`)}&limit=100000`,
  })) as Array<{ invoice_number?: string }>;
  let highest = 0;
  for (const row of rows) {
    const sequence = invoiceSequenceForPrefix(cleanString(row?.invoice_number, "", 60), prefix);
    if (sequence !== null && sequence > highest) highest = sequence;
  }
  const sequence = highest + 1;
  // Keep the 4-digit zero padding the Stripe series uses (SHG-0415); sequences
  // >= 10000 render at their natural width.
  return { prefix, sequence, invoiceNumber: `${prefix}-${String(sequence).padStart(4, "0")}` };
}

export async function createInvoice(accountId: string, body: Record<string, unknown>) {
  const autoNumber = body?.autoNumber === true;
  // autoNumber => server assigns the next number in the series (the aligned
  // path). Otherwise honour an explicit client-supplied number.
  let invoiceNumber = autoNumber
    ? (await nextInvoiceNumber(accountId, body?.invoicePrefix)).invoiceNumber
    : cleanString(body?.invoiceNumber, "", 60);
  const customerName = cleanString(body?.customerName, "", 140);
  const status = ["draft", "sent"].includes(String(body?.status)) ? String(body.status) : "draft";
  if (!invoiceNumber) throw Object.assign(new Error("Invoice number is required."), { status: 400 });
  // A draft can be parked without a customer; anything committed is billed to
  // someone, so the name is required from "sent" onwards (see updateInvoiceStatus,
  // which enforces the same rule when a draft is later published).
  if (!customerName && status !== "draft") {
    throw Object.assign(new Error("Add a customer name before publishing this invoice."), { status: 400 });
  }

  const taxInclusive = body?.taxInclusive === true;
  const itemsInput = Array.isArray(body?.items) ? (body.items as InvoiceItemInput[]) : [];
  const items = itemsInput.map((item) => cleanInvoiceItem(item, taxInclusive)).filter((item) => item.description && item.quantity > 0);
  if (!items.length) throw Object.assign(new Error("Add at least one invoice line."), { status: 400 });

  // Subtotal is net of each line's own discount (matches what the line shows and
  // what computeInvoiceTotals reports client-side). The invoice-level discount
  // then applies on top. cleanInvoiceItem already floors line_total/tax at the
  // per-line discount, so subtracting discount_amount here keeps totals aligned.
  const subtotal = round2(items.reduce((sum, item) => sum + Math.max(0, item.quantity * item.unit_price - item.discount_amount), 0));
  const discountTotal = round2(Math.min(subtotal, cleanNumber(body?.discountAmount, 0, { min: 0 })));
  const taxTotal = round2(items.reduce((sum, item) => sum + item.tax_amount, 0));
  // Inclusive: tax is already inside the line prices, so it isn't added again.
  const total = round2(Math.max(0, subtotal - discountTotal) + (taxInclusive ? 0 : taxTotal));

  const invoiceId = randomUUID();
  // An explicit customerId (the picker) wins; otherwise try the email. Both can
  // miss, which leaves the invoice unlinked but otherwise complete.
  const customerId = cleanString(body?.customerId, "", 160)
    || await resolveCustomerIdByEmail(accountId, body?.customerEmail);
  const invoiceRow = {
    id: invoiceId,
    account_id: accountId,
    invoice_number: invoiceNumber,
    status,
    customer_id: customerId,
    customer_name: customerName,
    customer_email: cleanString(body?.customerEmail, "", 180) || null,
    customer_phone: cleanString(body?.customerPhone, "", 80) || null,
    issue_date: cleanText(body?.issueDate, new Date().toISOString().slice(0, 10), 20),
    due_date: cleanString(body?.dueDate, "", 20) || null,
    currency: cleanString(body?.currency, "", 10) || await resolveDefaultCurrency(accountId),
    subtotal,
    tax_total: taxTotal,
    tax_inclusive: taxInclusive,
    discount_total: discountTotal,
    discount_label: cleanString(body?.discountLabel, "", 120) || null,
    total,
    amount_paid: 0,
    customer_note: cleanString(body?.customerNote, "", 2000) || null,
    internal_note: cleanString(body?.internalNote, "", 2000) || null,
    reference: cleanString(body?.reference, "", 160) || null,
    // sent_at means "actually emailed" - set only by the send endpoint. Status
    // "sent" here means published/committed, not necessarily emailed.
    sent_at: null,
    created_at: nowIso(),
    updated_at: nowIso(),
  };

  for (let attempt = 0; ; attempt += 1) {
    try {
      await supabase("billing_invoices", { method: "POST", body: [invoiceRow], prefer: "return=minimal" });
      break;
    } catch (error) {
      const conflict = (error as { supabaseStatus?: number })?.supabaseStatus === 409;
      // Auto-numbered: a 409 means another invoice (or a Stripe import) claimed
      // this number between our read and write - recompute and retry a few times.
      if (conflict && autoNumber && attempt < 5) {
        invoiceNumber = (await nextInvoiceNumber(accountId, body?.invoicePrefix)).invoiceNumber;
        invoiceRow.invoice_number = invoiceNumber;
        continue;
      }
      if (conflict) {
        throw Object.assign(new Error(`Invoice number ${invoiceNumber} is already in use.`), {
          status: 409,
          code: "INVOICE_NUMBER_CONFLICT",
        });
      }
      throw error;
    }
  }

  const itemRows = items.map((item) => ({ ...item, invoice_id: invoiceId, account_id: accountId, created_at: nowIso() }));
  await supabase("billing_invoice_items", { method: "POST", body: itemRows, prefer: "return=minimal" });

  const bookingIds = [...new Set(
    itemsInput
      .filter((item) => item.sourceType === "booking" && item.sourceId)
      .map((item) => String(item.sourceId)),
  )];
  // forceBookingLinks: the coach was shown which lessons are on which invoice
  // and chose to move them onto this one anyway.
  await createBookingLinks(accountId, invoiceId, bookingIds, {
    force: body?.forceBookingLinks === true,
    // The invoice this one is issued to replace, when the coach revised a
    // published invoice. Its lessons come across without a fight.
    replacesInvoiceId: cleanString(body?.replacesInvoiceId, "", 160),
  });

  return getInvoiceWithItems(accountId, invoiceId);
}

// Edit a draft in place. Only draft invoices are editable - once an invoice is
// sent/paid/void its numbers are committed, so those come back as a 409 the UI
// reads as "not editable". The invoice_number itself is never changed here: it
// was already issued to this draft and is the account-unique key. Line items and
// booking links are replaced wholesale, and totals are recomputed exactly as in
// createInvoice so an edited draft and a freshly created one are indistinguishable.
async function updateInvoiceDraft(accountId: string, id: string, body: Record<string, unknown>) {
  const existingRows = await supabase("billing_invoices", {
    query: `select=id,status&id=eq.${encodeFilter(id)}&account_id=eq.${encodeFilter(accountId)}&limit=1`,
  });
  const existing = existingRows[0];
  if (!existing) throw Object.assign(new Error("Invoice not found."), { status: 404 });
  if (existing.status !== "draft") {
    throw Object.assign(new Error("Only draft invoices can be edited. Void this invoice to make changes."), {
      status: 409,
      code: "INVOICE_NOT_EDITABLE",
    });
  }

  // Drafts only (the status guard above), so an unfinished one may still have
  // no customer. The name becomes mandatory at publish time.
  const customerName = cleanString(body?.customerName, "", 140);

  const taxInclusive = body?.taxInclusive === true;
  const itemsInput = Array.isArray(body?.items) ? (body.items as InvoiceItemInput[]) : [];
  const items = itemsInput.map((item) => cleanInvoiceItem(item, taxInclusive)).filter((item) => item.description && item.quantity > 0);
  if (!items.length) throw Object.assign(new Error("Add at least one invoice line."), { status: 400 });

  const subtotal = round2(items.reduce((sum, item) => sum + item.quantity * item.unit_price, 0));
  const discountTotal = round2(Math.min(subtotal, cleanNumber(body?.discountAmount, 0, { min: 0 })));
  const taxTotal = round2(items.reduce((sum, item) => sum + item.tax_amount, 0));
  const total = round2(Math.max(0, subtotal - discountTotal) + (taxInclusive ? 0 : taxTotal));

  const patch = {
    customer_id: cleanString(body?.customerId, "", 160)
      || await resolveCustomerIdByEmail(accountId, body?.customerEmail),
    customer_name: customerName,
    customer_email: cleanString(body?.customerEmail, "", 180) || null,
    customer_phone: cleanString(body?.customerPhone, "", 80) || null,
    issue_date: cleanText(body?.issueDate, new Date().toISOString().slice(0, 10), 20),
    due_date: cleanString(body?.dueDate, "", 20) || null,
    currency: cleanString(body?.currency, "", 10) || await resolveDefaultCurrency(accountId),
    subtotal,
    tax_total: taxTotal,
    tax_inclusive: taxInclusive,
    discount_total: discountTotal,
    discount_label: cleanString(body?.discountLabel, "", 120) || null,
    total,
    customer_note: cleanString(body?.customerNote, "", 2000) || null,
    internal_note: cleanString(body?.internalNote, "", 2000) || null,
    reference: cleanString(body?.reference, "", 160) || null,
    updated_at: nowIso(),
  };
  // Re-assert status=draft in the filter so a concurrent send/void can't be
  // silently overwritten between the read above and this write.
  const updated = await supabase("billing_invoices", {
    method: "PATCH",
    query: `id=eq.${encodeFilter(id)}&account_id=eq.${encodeFilter(accountId)}&status=eq.draft`,
    body: patch,
    prefer: "return=representation",
  });
  if (!updated.length) {
    throw Object.assign(new Error("Only draft invoices can be edited. Void this invoice to make changes."), {
      status: 409,
      code: "INVOICE_NOT_EDITABLE",
    });
  }

  // Replace the line items wholesale.
  await supabase("billing_invoice_items", { method: "DELETE", query: `invoice_id=eq.${encodeFilter(id)}` });
  const itemRows = items.map((item) => ({ ...item, invoice_id: id, account_id: accountId, created_at: nowIso() }));
  await supabase("billing_invoice_items", { method: "POST", body: itemRows, prefer: "return=minimal" });

  // Rebuild booking links (an edit can add or drop booking-sourced lines). Drop
  // this invoice's own links first so re-selecting the same bookings doesn't
  // collide with itself; a 409 now means another invoice grabbed the booking.
  await supabase("billing_booking_invoice_links", {
    method: "DELETE",
    query: `invoice_id=eq.${encodeFilter(id)}&account_id=eq.${encodeFilter(accountId)}`,
  });
  const bookingIds = [...new Set(
    itemsInput
      .filter((item) => item.sourceType === "booking" && item.sourceId)
      .map((item) => String(item.sourceId)),
  )];
  await createBookingLinks(accountId, id, bookingIds, {
    rollbackInvoiceOnConflict: false,
    force: body?.forceBookingLinks === true,
  });

  return getInvoiceWithItems(accountId, id);
}

export async function updateInvoiceStatus(
  accountId: string,
  id: string,
  body: Record<string, unknown>,
  // The Stripe payment that paid it. Only ever passed by the code that heard
  // from Stripe, never read off a request: it is what makes an invoice say
  // "paid through Stripe" rather than "marked paid".
  stripePaymentIntentId = "",
) {
  const nextStatus = String(body?.status || "");
  if (!["draft", "sent", "paid", "overdue", "void"].includes(nextStatus)) {
    throw Object.assign(new Error("Invalid invoice status."), { status: 400 });
  }
  // Publishing is where a customer stops being optional: a draft can be parked
  // without one, but nothing leaves draft unnamed - by this route or any other.
  if (nextStatus !== "draft" && nextStatus !== "void") {
    const rows = await supabase("billing_invoices", {
      query: `select=customer_name&id=eq.${encodeFilter(id)}&account_id=eq.${encodeFilter(accountId)}&limit=1`,
    });
    if (!rows.length) throw Object.assign(new Error("Invoice not found."), { status: 404 });
    if (!cleanString(rows[0]?.customer_name, "", 140)) {
      throw Object.assign(new Error("Add a customer name before publishing this invoice."), { status: 400 });
    }
  }
  const patch: Record<string, unknown> = { status: nextStatus, updated_at: nowIso() };
  // Publishing (status -> sent) does NOT set sent_at; only the send endpoint
  // marks an invoice as emailed.
  if (nextStatus === "paid") {
    patch.paid_at = nowIso();
    if (body?.amountPaid !== undefined) patch.amount_paid = round2(cleanNumber(body.amountPaid, 0, { min: 0 }));
    if (/^pi_[A-Za-z0-9]+$/.test(stripePaymentIntentId)) patch.stripe_payment_intent_id = stripePaymentIntentId;
  }
  const rows = await supabase("billing_invoices", {
    method: "PATCH",
    query: `id=eq.${encodeFilter(id)}&account_id=eq.${encodeFilter(accountId)}`,
    body: patch,
    prefer: "return=representation",
  });
  if (!rows.length) throw Object.assign(new Error("Invoice not found."), { status: 404 });
  // A paid invoice containing a package line is a package someone bought.
  if (nextStatus === "paid") {
    await issuePassesForInvoice(accountId, id, rows[0] as Record<string, unknown>);
  }
  if (nextStatus === "paid" && body?.amountPaid === undefined) {
    // Default "mark paid" to the invoice total unless a partial amount was given.
    const full = await supabase("billing_invoices", {
      method: "PATCH",
      query: `id=eq.${encodeFilter(id)}&account_id=eq.${encodeFilter(accountId)}`,
      body: { amount_paid: rows[0].total },
      prefer: "return=representation",
    });
    return getInvoiceWithItems(accountId, id) ?? invoiceRowToApi(full[0]);
  }
  return getInvoiceWithItems(accountId, id);
}

/**
 * Issue the passes a paid invoice bought.
 *
 * The line's own source label cannot be used: the editor collapses its
 * "package_sale" source to the generic "product" before saving
 * (billingSourceType, src/App.tsx), so by the time a line reaches the database
 * a package looks exactly like a glove. What survives is source_id, which holds
 * the bare lesson-type id -- and whether that id names a package is a question
 * the service catalogue can answer.
 */
async function issuePassesForInvoice(accountId: string, invoiceId: string, invoice: Record<string, unknown>) {
  const items = await supabase("billing_invoice_items", {
    query: `select=id,source_type,source_id,quantity,line_total&invoice_id=eq.${encodeFilter(invoiceId)}&account_id=eq.${encodeFilter(accountId)}`,
  });
  const lines = (items as Array<Record<string, unknown>>)
    .filter((item) => cleanString(item.source_id, "", 160))
    .map((item) => ({
      serviceId: cleanString(item.source_id, "", 160),
      quantity: Math.max(1, Math.round(cleanNumber(item.quantity, 1, { min: 1, max: 999 }))),
      // Keyed on the line, not the invoice: an invoice can carry two different
      // packages, and marking it paid twice must not double either.
      ref: `invoice:${invoiceId}:${cleanString(item.id, "", 160)}`,
      totalValueCents: Number.isFinite(Number(item.line_total))
        ? Math.max(0, Math.round(Number(item.line_total) * 100))
        : null,
      currency: cleanString(invoice.currency, "", 3).toUpperCase(),
    }));

  return issuePassesForPurchase(
    accountId,
    lines,
    {
      personId: cleanString(invoice.customer_id, "", 160),
      name: cleanString(invoice.customer_name, "", 140),
    },
    "clarity_invoice",
    `Invoiced on ${cleanString(invoice.invoice_number, "", 60)}`,
  );
}

// --- Booking / invoice link lookups ------------------------------------------

// Hard-delete an invoice. Its items and booking links are removed by the ON
// DELETE CASCADE foreign keys. The UI only calls this for drafts/voided
// invoices; committed ones are voided (status change) instead of deleted.
export async function deleteInvoice(accountId: string, id: string) {
  await supabase("billing_invoices", {
    method: "DELETE",
    query: `id=eq.${encodeFilter(id)}&account_id=eq.${encodeFilter(accountId)}`,
  });
  return { deleted: true };
}

// Which of these bookings are already on a *live* invoice, and which invoice.
// The number - not just the id - comes back because the pull rail names the
// invoice a booking landed on; an id would tell the coach nothing. Resolved
// with a second lookup rather than a PostgREST embed so this keeps working
// whether or not the schema cache knows the link table's foreign key.
//
// A link held by a voided invoice is left out: voiding withdraws the bill, so
// the lesson is billable again and must not show as "already invoiced" or be
// dropped from the pull list. This matches the write side - createBookingLinks
// clears the same stale links rather than refusing the save.
export async function checkBookingLinks(accountId: string, bookingIds: string[]) {
  if (!bookingIds.length) return { links: {}, groupShares: {} };
  const owners = await bookingLinkOwners(accountId, bookingIds);
  const links = Object.fromEntries(
    owners
      .filter((owner) => !owner.voided)
      // paid: the lesson card says Paid or Unpaid off this, not just "invoiced".
      // paidVia and paidAt are what its Paid tag says about how and when.
      .map((owner) => [
        owner.bookingId,
        {
          invoiceId: owner.invoiceId,
          invoiceNumber: owner.invoiceNumber,
          paid: owner.status === "paid",
          ...(owner.status === "paid" ? { paidVia: owner.paidVia || "manual", paidAt: owner.paidAt } : {}),
        },
      ]),
  );
  // What each custom group's invited players are invoiced for, so the booker
  // is asked only for the rest.
  return { links, groupShares: await groupShareTotals(accountId, bookingIds) };
}

// --- Revenue report -----------------------------------------------------------
// Revenue counts invoiced totals for status in (sent, paid, overdue); drafts
// and voided invoices are excluded since they aren't committed income. Dates
// are plain "YYYY-MM-DD" values in UTC, matching how issue_date is stored.

const REVENUE_STATUSES = ["sent", "paid", "overdue"];
const MONTH_LABELS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function formatDateOnly(date: Date) {
  return date.toISOString().slice(0, 10);
}

function startOfMonthUTC(date: Date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
}

function endOfMonthUTC(date: Date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0));
}

async function resolveDefaultCurrency(accountId: string) {
  const rows = await supabase("settings", {
    query: settingsSelectQuery(accountId, {
      select: "key,value",
      filters: [
        `key=in.(${encodeFilter("accountInvoiceSettingsJson")},${encodeFilter("accountCountry")})`,
      ],
    }),
  });
  try {
    const settings = Object.fromEntries(rows.map((row: { key: string; value: string }) => [row.key, row.value]));
    const parsed = settings.accountInvoiceSettingsJson
      ? JSON.parse(settings.accountInvoiceSettingsJson)
      : null;
    return currencyForAccountSettings(parsed?.currency, settings.accountCountry);
  } catch {
    const country = rows.find((row: { key?: string }) => row.key === "accountCountry")?.value;
    return currencyForAccountSettings("", country);
  }
}

// --- Dashboard ---------------------------------------------------------------
// The Billing dashboard's screens. Each asks for the metrics it shows; this
// reads only the tables those metrics need, for the period and the same range
// a year earlier, and dashboard-metrics.mts does the sums.

// Calendar weeks count from this Monday, as everywhere else in Clarity.
const CALENDAR_BASE_WEEK = Date.UTC(2026, 5, 1);

function calendarItemDate(week: unknown, day: unknown) {
  return formatDateOnly(new Date(CALENDAR_BASE_WEEK + (Number(week || 0) * 7 + Number(day || 0)) * 86400000));
}

function calendarWeekOf(date: Date) {
  return Math.floor((date.getTime() - CALENDAR_BASE_WEEK) / (7 * 86400000));
}

async function readSettingValue(accountId: string, key: string) {
  const rows = await supabase("settings", {
    query: settingsSelectQuery(accountId, { select: "value", filters: [`key=eq.${encodeFilter(key)}`, "limit=1"] }),
  });
  return String(rows[0]?.value ?? "");
}

async function dashboardReport(accountId: string, url: URL) {
  const periodParam = String(url.searchParams.get("period"));
  const period: DashboardPeriod = periodParam === "week" || periodParam === "year" ? periodParam : "month";
  const today = dashboardToday(url.searchParams.get("timeZone"));
  const refDate = parseDateOnly(url.searchParams.get("date")) || parseDateOnly(today) || new Date();
  const metrics = [...new Set((url.searchParams.get("metrics") || "").split(",").map((id) => id.trim()))]
    .filter(isDashboardMetricId)
    .slice(0, 20);
  const { start, end } = periodRange(period, refDate);
  const buckets = periodBuckets(period, start, end);
  const previousStart = formatDateOnly(shiftYears(start, -1));
  const previousEnd = formatDateOnly(shiftYears(end, -1));
  const from = previousStart;
  const to = formatDateOnly(end);
  const needs = new Set(metrics.flatMap(metricSources));
  // Returning customers needs everyone's first lesson, so it reads the whole
  // history; everything else stops at the start of last year's range.
  const wholeHistory = metrics.includes("returning-customers");

  const [currency, servicesJson, itemRows, invoiceRows, transactionRows] = await Promise.all([
    resolveDefaultCurrency(accountId),
    needs.has("items") ? readSettingValue(accountId, "servicesJson") : Promise.resolve(""),
    needs.has("items")
      ? supabase("calendar_items", {
          query:
            `select=week,day,kind,status,service_id,custom_group,person_id,email,client,origin,note` +
            `&account_id=eq.${encodeFilter(accountId)}&kind=eq.appointment` +
            (wholeHistory ? "" : `&week=gte.${calendarWeekOf(parseDateOnly(from)!) - 1}`) +
            `&week=lte.${calendarWeekOf(end) + 1}`,
        })
      : Promise.resolve([]),
    needs.has("invoices")
      ? supabase("billing_invoices", {
          query: `select=issue_date,total&account_id=eq.${encodeFilter(accountId)}&status=in.(${REVENUE_STATUSES.join(",")})&issue_date=gte.${encodeFilter(from)}&issue_date=lte.${encodeFilter(to)}`,
        })
      : Promise.resolve([]),
    needs.has("transactions") || needs.has("productLines")
      ? supabase("billing_pos_transactions", {
          query: `select=id,amount,paid_at&account_id=eq.${encodeFilter(accountId)}&status=eq.paid&paid_at=gte.${encodeFilter(from)}&paid_at=lt.${encodeFilter(formatDateOnly(new Date(end.getTime() + 86400000)))}`,
        })
      : Promise.resolve([]),
  ]);

  const paidOn = new Map<string, string>(
    (transactionRows as Array<Record<string, unknown>>).map((row) => [String(row.id), String(row.paid_at ?? "").slice(0, 10)]),
  );
  let productLines: Array<Record<string, unknown>> = [];
  if (needs.has("productLines") && paidOn.size) {
    const ids = [...paidOn.keys()];
    for (let index = 0; index < ids.length; index += 200) {
      const list = ids.slice(index, index + 200).map((id) => `"${id.replace(/"/g, "")}"`).join(",");
      productLines = productLines.concat(
        await supabase("billing_pos_transaction_items", {
          query: `select=transaction_id,product_id,name,quantity,line_total&account_id=eq.${encodeFilter(accountId)}&transaction_id=in.(${encodeURIComponent(list)})`,
        }),
      );
    }
  }

  let services: DashboardRows["services"] = [];
  try {
    const parsed = servicesJson ? JSON.parse(servicesJson) : [];
    services = Array.isArray(parsed)
      ? parsed.map((service) => ({ id: String(service?.id ?? ""), name: String(service?.name ?? ""), price: Number(service?.price) || 0 }))
      : [];
  } catch {
    console.error("billing_api:services_json_unparseable_for_dashboard");
  }

  const rows: DashboardRows = {
    today,
    services,
    items: (itemRows as Array<Record<string, any>>).map((row) => ({
      date: calendarItemDate(row.week, row.day),
      kind: String(row.kind ?? ""),
      status: String(row.status ?? ""),
      serviceId: String(row.service_id ?? ""),
      groupPrice: Number(row.custom_group?.calculatedPrice) || 0,
      personKey: String(row.person_id || String(row.email ?? "").toLowerCase() || String(row.client ?? "").trim().toLowerCase()),
      origin: String(row.origin ?? ""),
      note: String(row.note ?? ""),
    })),
    invoices: (invoiceRows as Array<Record<string, unknown>>).map((row) => ({ date: String(row.issue_date ?? ""), total: Number(row.total) || 0 })),
    transactions: (transactionRows as Array<Record<string, unknown>>).map((row) => ({
      date: String(row.paid_at ?? "").slice(0, 10),
      amount: Number(row.amount) || 0,
    })),
    productLines: productLines.map((row) => ({
      date: paidOn.get(String(row.transaction_id)) || "",
      productKey: String(row.product_id || row.name || ""),
      name: String(row.name ?? ""),
      quantity: Number(row.quantity) || 0,
      total: Number(row.line_total) || 0,
    })),
  };

  return {
    period,
    currency,
    rangeStart: formatDateOnly(start),
    rangeEnd: formatDateOnly(end),
    buckets,
    metrics: metrics.map((metric) => computeDashboardMetric(metric, rows, buckets, { start: previousStart, end: previousEnd })),
  };
}

const DASHBOARD_CONFIG_SETTING = "billingDashboardJson";

async function readDashboardConfig(accountId: string) {
  let raw: unknown = null;
  try {
    const value = await readSettingValue(accountId, DASHBOARD_CONFIG_SETTING);
    raw = value ? JSON.parse(value) : null;
  } catch {
    raw = null;
  }
  return { config: normalizeDashboardConfig(raw) };
}

async function writeDashboardConfig(accountId: string, body: Record<string, unknown>) {
  const config = normalizeDashboardConfig(body?.config);
  await supabase("settings", {
    method: "POST",
    query: SETTINGS_UPSERT_QUERY,
    prefer: "resolution=merge-duplicates",
    body: settingsUpsertRows(accountId, { [DASHBOARD_CONFIG_SETTING]: JSON.stringify(config) }, nowIso()),
  });
  return { config };
}

// --- Financial reports (P&L, GST, A/R aging) ---------------------------------
// One date-range summary the Reports tab renders: income vs expenses, net
// profit, GST collected/owed, a month-by-month series, top customers, and
// accounts-receivable aging. Read-only - it aggregates billing_invoices +
// billing_expenses exactly the way the invoice list / expense list already do,
// and never writes. buildReportSummary is shared by the JSON and PDF routes.

// Outstanding = committed but not fully paid. Drafts/void never count as owed.
const AGING_STATUSES = ["sent", "overdue"];

async function resolveReportTaxConfig(accountId: string) {
  const rows = await supabase("settings", {
    query: settingsSelectQuery(accountId, {
      select: "key,value",
      filters: [
        `key=in.(${encodeFilter("accountInvoiceSettingsJson")},${encodeFilter("accountCountry")})`,
      ],
    }),
  });
  const settings = Object.fromEntries(rows.map((row: { key: string; value: string }) => [row.key, row.value]));
  // Whatever the business has not set comes from its country, not from New
  // Zealand's GST at 15%.
  const country = settings.accountCountry;
  const fallback = taxDefaultsForCountry(country);
  let parsed: Record<string, unknown> = {};
  try {
    parsed = settings.accountInvoiceSettingsJson ? JSON.parse(settings.accountInvoiceSettingsJson) : {};
  } catch {
    parsed = {};
  }
  const rate = Number(parsed?.taxRate ?? fallback.taxRate);
  return {
    currency: currencyForAccountSettings(parsed?.currency, country),
    taxRate: Number.isFinite(rate) ? Math.max(0, Math.min(100, rate)) : fallback.taxRate,
    taxName: cleanText(parsed?.taxName, fallback.taxName, 40),
    // Whether the business's prices already include tax (Settings > Invoices).
    taxInclusive: parsed?.taxInclusive === true,
  };
}

// Whole calendar months overlapping [start, end], for the income/expense
// time series. Capped so a multi-year custom range can't produce 100 bars.
function monthsBetween(start: Date, end: Date) {
  const months: Array<{ label: string; start: string; end: string }> = [];
  let year = start.getUTCFullYear();
  let month = start.getUTCMonth();
  const endYear = end.getUTCFullYear();
  const endMonth = end.getUTCMonth();
  while ((year < endYear || (year === endYear && month <= endMonth)) && months.length < 36) {
    months.push({
      label: `${MONTH_LABELS[month]} ${String(year).slice(2)}`,
      start: formatDateOnly(new Date(Date.UTC(year, month, 1))),
      end: formatDateOnly(new Date(Date.UTC(year, month + 1, 0))),
    });
    month += 1;
    if (month > 11) {
      month = 0;
      year += 1;
    }
  }
  return months;
}

type ReportInvoiceRow = { id: string; invoice_number: string; issue_date: string; paid_at: string | null; total: unknown; tax_total: unknown; amount_paid: unknown; status: string; customer_name: string };

// What counts as income, and on which date. "invoice" = accrual (issue date,
// every sent/paid/overdue invoice). "payment" = cash (the day it was paid,
// paid invoices only, counting what was actually received). "bank" = the money
// that landed in the bank: credits matched to an invoice or approved as income.
// Invoices are not counted on top, so nothing is counted twice.
type ReportBasis = "invoice" | "payment" | "bank";

function parseReportBasis(url: URL): ReportBasis {
  const basis = url.searchParams.get("basis");
  return basis === "payment" || basis === "bank" ? basis : "invoice";
}

type ReportIncomeRow = {
  id: string;
  invoiceNumber: string;
  date: string;
  amount: number;
  tax: number;
  status: string;
  customerName: string;
  categoryName: string;
};

/**
 * Income for the "bank" basis: the credits that landed in the range.
 *
 * A credit matched to an invoice takes the invoice's number, customer and its
 * share of the invoice's tax. A credit approved as income has no tax
 * breakdown, so its category says whether it includes GST; uncategorised
 * income is counted with none.
 *
 * A Stripe payout lands with Stripe's fees already taken out. By default it is
 * counted as what landed. With `gross`, a payout whose make-up is known (see
 * _shared/stripe-payouts.mts) is counted before fees, and the fees come back
 * as expense rows, so net profit is the same either way.
 */
async function bankIncomeRows(
  accountId: string,
  rangeStart: string,
  rangeEnd: string,
  taxRate: number,
  gross: boolean,
  business: ReportBusinessFilter,
) {
  const allCredits = (await supabase("bank_transactions", {
    query: `select=id,date,amount,description,merchant_name,status,matched_invoice_id,income_label,income_category_id,income_category_name,akahu_account_id&account_id=eq.${encodeFilter(accountId)}&direction=eq.in&status=in.(reconciled,income)&date=gte.${encodeFilter(rangeStart)}&date=lte.${encodeFilter(rangeEnd)}&limit=5000`,
  })) as Array<Record<string, any>>;
  // A credit matched to an invoice has no income category, so its bank account decides.
  const credits = business
    ? allCredits.filter((credit) => business.includes(credit.income_category_id, credit.akahu_account_id))
    : allCredits;
  const invoiceIds = [...new Set(credits.map((credit) => credit.matched_invoice_id).filter(Boolean))] as string[];
  const invoiceBatches: string[][] = [];
  for (let start = 0; start < invoiceIds.length; start += 100) invoiceBatches.push(invoiceIds.slice(start, start + 100));
  const [categories, payouts, ...invoiceRows] = await Promise.all([
    supabase("billing_income_categories", {
      query: `select=id,gst_inclusive&account_id=eq.${encodeFilter(accountId)}`,
    }) as Promise<Array<{ id: string; gst_inclusive: boolean }>>,
    payoutsForBankCredits(accountId, rangeStart, rangeEnd),
    ...invoiceBatches.map(
      (batch) =>
        supabase("billing_invoices", {
          query: `select=id,invoice_number,customer_name,total,tax_total&account_id=eq.${encodeFilter(accountId)}&id=in.(${batch.map(encodeFilter).join(",")})`,
        }) as Promise<Array<Record<string, any>>>,
    ),
  ]);
  const invoices = new Map(invoiceRows.flat().map((invoice) => [invoice.id as string, invoice]));
  const gstInclusive = new Set(categories.filter((category) => category.gst_inclusive).map((category) => category.id));
  const taxShare = taxRate > 0 ? taxRate / (100 + taxRate) : 0;

  const rows: ReportIncomeRow[] = [];
  const feeRows: ReportExpenseRow[] = [];
  let payoutCount = 0;
  let fees = 0;
  for (const credit of credits) {
    let amount = Math.abs(Number(credit.amount) || 0);
    const payout = payouts.get(credit.id);
    if (payout) payoutCount += 1;
    if (payout && gross && payout.fees > 0) {
      amount += payout.fees;
      fees += payout.fees;
      feeRows.push({
        id: `stripe-fees-${payout.id}`,
        description: "Stripe fees",
        vendor: "Stripe",
        expense_date: credit.date,
        amount: payout.fees,
        category_id: "stripe-fees",
        category_name_snapshot: "Stripe fees",
      });
    }
    const invoice = credit.status === "reconciled" ? invoices.get(credit.matched_invoice_id) : null;
    if (invoice) {
      const total = Number(invoice.total) || 0;
      rows.push({
        id: credit.id,
        invoiceNumber: invoice.invoice_number || "",
        date: credit.date,
        amount,
        tax: total ? (Number(invoice.tax_total) || 0) * Math.min(1, amount / total) : 0,
        status: "paid",
        customerName: invoice.customer_name || "",
        categoryName: "",
      });
    } else {
      rows.push({
        id: credit.id,
        invoiceNumber: "",
        date: credit.date,
        amount,
        tax: gstInclusive.has(credit.income_category_id) ? amount * taxShare : 0,
        status: "paid",
        customerName: credit.income_label || credit.description || credit.merchant_name || "",
        categoryName: credit.income_category_name || "Uncategorised",
      });
    }
  }
  return { rows, feeRows, stripePayouts: { linked: payoutCount, gross: gross && fees > 0, fees: round2(fees) } };
}
type ReportExpenseRow = { id: string; description: string; vendor: string | null; expense_date: string; amount: unknown; category_id: string | null; category_name_snapshot: string | null; external_ref?: string | null; gst_override?: string | null; receipt?: Record<string, unknown> | null };
type ReportAgingRow = { invoice_number: string; customer_name: string; issue_date: string; due_date: string | null; total: unknown; amount_paid: unknown };

async function buildReportSummary(accountId: string, url: URL) {
  const today = parseDateOnly(formatDateOnly(new Date())) || new Date();
  const startParam = parseDateOnly(url.searchParams.get("start")) || startOfMonthUTC(today);
  const endParam = parseDateOnly(url.searchParams.get("end")) || endOfMonthUTC(today);
  // Tolerate a reversed range instead of returning nothing.
  const [rangeStartDate, rangeEndDate] =
    startParam.getTime() <= endParam.getTime() ? [startParam, endParam] : [endParam, startParam];
  const rangeStart = formatDateOnly(rangeStartDate);
  const rangeEnd = formatDateOnly(rangeEndDate);

  const tax = await resolveReportTaxConfig(accountId);
  const basis = parseReportBasis(url);
  const business = await reportBusinessFilter(accountId, url);
  // Invoices are always the main business's: an extra business has none.
  const noInvoices = Boolean(business && !business.isMain);
  // paid_at is a UTC timestamp; the viewer's zone decides which local day it
  // was paid on (a 9am NZ payment on 1 April is still 31 March in UTC).
  const timeZone = url.searchParams.get("timeZone");
  const DAY_MS = 86400000;
  const invoiceQuery =
    basis === "bank" || noInvoices
      ? // No invoices are read: income comes from the bank below. id=is.null matches none.
        "&id=is.null"
      : basis === "payment"
      ? // Pad the UTC window a day each side, then filter on the local date below.
        `&status=eq.paid&paid_at=gte.${encodeFilter(formatDateOnly(new Date(rangeStartDate.getTime() - DAY_MS)))}&paid_at=lt.${encodeFilter(formatDateOnly(new Date(rangeEndDate.getTime() + 2 * DAY_MS)))}`
      : `&status=in.(${REVENUE_STATUSES.join(",")})&issue_date=gte.${encodeFilter(rangeStart)}&issue_date=lte.${encodeFilter(rangeEnd)}`;

  const [rawInvoiceRows, allExpenseRows, allOutstandingRows] = (await Promise.all([
    supabase("billing_invoices", {
      query: `select=id,invoice_number,issue_date,paid_at,total,tax_total,amount_paid,status,customer_name&account_id=eq.${encodeFilter(accountId)}${invoiceQuery}`,
    }),
    supabase("billing_expenses", {
      query: `select=id,description,vendor,expense_date,amount,category_id,category_name_snapshot,external_ref,gst_override,receipt:billing_expense_receipts(gst_status,gst_amount,total)&account_id=eq.${encodeFilter(accountId)}&voided=is.false&expense_date=gte.${encodeFilter(rangeStart)}&expense_date=lte.${encodeFilter(rangeEnd)}`,
    }),
    supabase("billing_invoices", {
      query: `select=invoice_number,customer_name,issue_date,due_date,total,amount_paid&account_id=eq.${encodeFilter(accountId)}&status=in.(${AGING_STATUSES.join(",")})`,
    }),
  ])) as [ReportInvoiceRow[], ReportExpenseRow[], ReportAgingRow[]];
  const outstandingRows = noInvoices ? [] : allOutstandingRows;

  // One business only: an expense is its category's business, else the business
  // of the bank account it was paid from (an expense from the bank feed carries
  // its bank transaction's id), else the main business.
  let loggedExpenseRows = allExpenseRows;
  if (business) {
    const refs = allExpenseRows.map((row) => row.external_ref).filter(Boolean) as string[];
    const paidFrom = new Map<string, string>();
    for (let start = 0; start < refs.length; start += 100) {
      const batch = (await supabase("bank_transactions", {
        query: `select=id,akahu_account_id&account_id=eq.${encodeFilter(accountId)}&id=in.(${refs.slice(start, start + 100).map(encodeFilter).join(",")})`,
      })) as Array<{ id: string; akahu_account_id: string | null }>;
      for (const txn of batch) paidFrom.set(txn.id, txn.akahu_account_id || "");
    }
    loggedExpenseRows = allExpenseRows.filter((row) => business.includes(row.category_id, paidFrom.get(row.external_ref || "")));
  }

  // One shape for both bases: the date the income lands on, the amount, and
  // its share of tax. On a payment basis that's the amount received (tax
  // pro-rated to it); an older paid invoice with no amount_paid counts in full.
  const bank =
    basis === "bank"
      ? await bankIncomeRows(accountId, rangeStart, rangeEnd, tax.taxRate, url.searchParams.get("stripe") === "gross", business)
      : null;
  const expenseRows = bank ? [...loggedExpenseRows, ...bank.feeRows] : loggedExpenseRows;
  const invoiceRows: ReportIncomeRow[] = bank
    ? bank.rows
    : rawInvoiceRows
    .map((row) => {
      const total = Number(row.total) || 0;
      const taxTotal = Number(row.tax_total) || 0;
      if (basis === "invoice") {
        return { id: row.id, invoiceNumber: row.invoice_number, date: row.issue_date, amount: total, tax: taxTotal, status: row.status, customerName: row.customer_name, categoryName: "" };
      }
      const paid = Number(row.amount_paid) || total;
      return {
        id: row.id,
        invoiceNumber: row.invoice_number,
        date: row.paid_at ? dashboardToday(timeZone, new Date(row.paid_at)) : "",
        amount: paid,
        tax: total ? taxTotal * (paid / total) : 0,
        status: row.status,
        customerName: row.customer_name,
        categoryName: "",
      };
    })
    .filter((row) => row.date >= rangeStart && row.date <= rangeEnd);

  // Income (by status) + GST collected.
  const incomeByStatus = { sent: 0, paid: 0, overdue: 0 };
  let incomeTotal = 0;
  let taxCollected = 0;
  for (const row of invoiceRows) {
    incomeTotal += row.amount;
    taxCollected += row.tax;
    if (row.status === "sent" || row.status === "paid" || row.status === "overdue") {
      incomeByStatus[row.status] += row.amount;
    }
  }

  // Expenses. `excludeCategories` (whole-report filter) drops the excluded
  // category rows from every expense-derived figure — total, GST-on-expenses,
  // net profit, and the monthly series. byCategory keeps the FULL category list
  // (with each row's own total) so the client can still list every category as a
  // toggle; the display/export just hide the excluded rows.
  const excludedCategories = parseExcludedCategories(url);
  const includedExpenseRows = excludedCategories.size
    ? expenseRows.filter((row) => !excludedCategories.has(row.category_id || "uncategorised"))
    : expenseRows;
  const expenseTotal = includedExpenseRows.reduce((sum, row) => sum + (Number(row.amount) || 0), 0);
  const categoryMap = new Map<string, { categoryId: string; categoryName: string; total: number; count: number }>();
  for (const row of expenseRows) {
    const id = row.category_id || "uncategorised";
    const bucket = categoryMap.get(id) || {
      categoryId: id,
      categoryName: row.category_name_snapshot || "Uncategorised",
      total: 0,
      count: 0,
    };
    bucket.total += Number(row.amount) || 0;
    bucket.count += 1;
    categoryMap.set(id, bucket);
  }
  const byCategory = [...categoryMap.values()]
    .map((bucket) => ({ ...bucket, total: round2(bucket.total) }))
    .sort((a, b) => b.total - a.total);
  // Names of the excluded categories present in this range, for the "Filtered —
  // excludes: …" annotation on the report and its exports.
  const excludedCategoryNames = byCategory
    .filter((category) => excludedCategories.has(category.categoryId))
    .map((category) => category.categoryName);

  // GST: collected on income invoices vs the GST inside the expenses. Each
  // expense answers for itself (its receipt, its business profile, the bank's
  // wording: see _shared/expense-gst.mts). One nothing answers for claims no
  // GST and is counted in `unclassified`, so the figure never overstates.
  const gstCollected = round2(taxCollected);
  const gstContext = { profiles: await loadBusinessProfiles(accountId), taxRate: tax.taxRate };
  const expenseGstById = new Map(
    includedExpenseRows.map((row) => [row.id, expenseGst(row as unknown as Record<string, unknown>, gstContext)]),
  );
  let gstOnExpensesSum = 0;
  let gstUnclassifiedCount = 0;
  let gstUnclassifiedTotal = 0;
  for (const row of includedExpenseRows) {
    const gst = expenseGstById.get(row.id);
    gstOnExpensesSum += gst?.amount || 0;
    if (gst?.status === "unknown") {
      gstUnclassifiedCount += 1;
      gstUnclassifiedTotal += Number(row.amount) || 0;
    }
  }
  const gstOnExpenses = round2(gstOnExpensesSum);

  // Month-by-month income vs expenses.
  const months = monthsBetween(rangeStartDate, rangeEndDate).map((month) => {
    const income = invoiceRows
      .filter((row) => row.date >= month.start && row.date <= month.end)
      .reduce((sum, row) => sum + row.amount, 0);
    const expenses = includedExpenseRows
      .filter((row) => row.expense_date >= month.start && row.expense_date <= month.end)
      .reduce((sum, row) => sum + (Number(row.amount) || 0), 0);
    return { label: month.label, monthStart: month.start, income: round2(income), expenses: round2(expenses), net: round2(income - expenses) };
  });

  // Top customers by income in range.
  const customerMap = new Map<string, { customerName: string; total: number; invoiceCount: number }>();
  for (const row of invoiceRows) {
    const name = (row.customerName || "").trim() || "Unknown";
    const bucket = customerMap.get(name) || { customerName: name, total: 0, invoiceCount: 0 };
    bucket.total += row.amount;
    bucket.invoiceCount += 1;
    customerMap.set(name, bucket);
  }
  const topCustomers = [...customerMap.values()]
    .map((bucket) => ({ ...bucket, total: round2(bucket.total) }))
    .sort((a, b) => b.total - a.total)
    .slice(0, 10);

  // A/R aging as of today. Outstanding = total - amount_paid, bucketed by days
  // past due (due_date, falling back to issue_date). Point-in-time, so it's NOT
  // bounded by the report date range - it's everything still owed right now.
  const aging = { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90plus: 0, total: 0 };
  const agingInvoices: Array<{
    invoiceNumber: string;
    customerName: string;
    dueDate: string;
    daysOverdue: number;
    outstanding: number;
    bucket: Exclude<keyof typeof aging, "total">;
  }> = [];
  for (const row of outstandingRows) {
    const outstanding = round2((Number(row.total) || 0) - (Number(row.amount_paid) || 0));
    if (outstanding <= 0) continue;
    const dueStr = row.due_date || row.issue_date;
    const dueDate = parseDateOnly(dueStr) || today;
    const daysOverdue = Math.round((today.getTime() - dueDate.getTime()) / 86400000);
    const bucket: Exclude<keyof typeof aging, "total"> =
      daysOverdue <= 0 ? "current" : daysOverdue <= 30 ? "d1_30" : daysOverdue <= 60 ? "d31_60" : daysOverdue <= 90 ? "d61_90" : "d90plus";
    aging[bucket] += outstanding;
    aging.total += outstanding;
    agingInvoices.push({
      invoiceNumber: row.invoice_number,
      customerName: (row.customer_name || "").trim() || "Unknown",
      dueDate: dueStr,
      daysOverdue: Math.max(0, daysOverdue),
      outstanding,
      bucket,
    });
  }
  for (const key of Object.keys(aging) as Array<keyof typeof aging>) aging[key] = round2(aging[key]);
  agingInvoices.sort((a, b) => b.daysOverdue - a.daysOverdue || b.outstanding - a.outstanding);

  return {
    currency: tax.currency,
    taxName: tax.taxName,
    taxRate: tax.taxRate,
    rangeStart,
    rangeEnd,
    basis,
    // The one business this report is for; empty when it covers them all.
    businessName: business ? business.name : "",
    generatedAt: nowIso(),
    income: {
      total: round2(incomeTotal),
      invoiceCount: invoiceRows.length,
      // The invoices behind the total, so the Income card can open into them.
      items: [...invoiceRows]
        .sort((a, b) => b.date.localeCompare(a.date))
        .map((row) => ({
          id: row.id,
          invoiceNumber: row.invoiceNumber,
          customerName: (row.customerName || "").trim() || "Unknown",
          categoryName: row.categoryName,
          date: row.date,
          status: row.status,
          amount: round2(row.amount),
          tax: round2(row.tax),
        })),
      byStatus: {
        sent: round2(incomeByStatus.sent),
        paid: round2(incomeByStatus.paid),
        overdue: round2(incomeByStatus.overdue),
      },
    },
    expenses: {
      total: round2(expenseTotal),
      count: includedExpenseRows.length,
      // The expenses behind the total (after the category filter), so the
      // Expenses card can open into them. GST is the same estimate as above.
      items: [...includedExpenseRows]
        .sort((a, b) => b.expense_date.localeCompare(a.expense_date))
        .map((row) => ({
          id: row.id,
          date: row.expense_date,
          description: row.description || "",
          vendor: row.vendor || "",
          categoryName: row.category_name_snapshot || "Uncategorised",
          amount: round2(Number(row.amount) || 0),
          tax: expenseGstById.get(row.id)?.amount || 0,
          gstStatus: expenseGstById.get(row.id)?.status || "unknown",
        })),
      byCategory,
      excludedCategoryIds: [...excludedCategories],
      excludedCategoryNames,
    },
    // Stripe payouts among the bank income: how many have a known make-up,
    // and whether they are shown before fees (bank basis only).
    stripePayouts: bank ? bank.stripePayouts : { linked: 0, gross: false, fees: 0 },
    netProfit: round2(incomeTotal - expenseTotal),
    gst: {
      collected: gstCollected,
      onExpenses: gstOnExpenses,
      net: round2(gstCollected - gstOnExpenses),
      unclassified: { count: gstUnclassifiedCount, total: round2(gstUnclassifiedTotal) },
    },
    months,
    topCustomers,
    aging: { asOf: formatDateOnly(today), ...aging, invoices: agingInvoices.slice(0, 60) },
  };
}

type ReportSummary = Awaited<ReturnType<typeof buildReportSummary>>;

// --- Invoice branding + PDF + send -------------------------------------------
// Reads the same settings keys booking-core.mts writes when the coach saves
// their account/invoice settings (accountInvoiceSettingsJson + business name,
// coach name, contact email), so a generated PDF matches what the in-app
// invoice editor renders. Read-only against the shared settings table, in the
// same spirit as resolveAccountId/resolveDefaultCurrency above.

type InvoiceBranding = {
  businessName: string;
  coachName: string;
  contactEmail: string;
  fromName: string;
  currency: string;
  taxName: string;
  // Percent. What a till sale's tax is worked out at when a line has no rate of its own.
  taxRate: number;
  taxNumber: string;
  bankAccount: string;
  businessAddress: string;
  paymentInstructions: string;
  footerText: string;
  // Coach branding (same keys booking-core writes from the Brand settings tab):
  // logo is a data:image/... URL, colours are #rrggbb hex.
  logoDataUrl: string;
  primaryColor: string;
  accentColor: string;
  // The business's message language (accountMessageLanguage): what the client
  // reads in the invoice/receipt email and on the invoice PDF.
  messageLanguage: string;
  country: string;
};

async function resolveInvoiceBranding(accountId: string): Promise<InvoiceBranding> {
  const rows = await supabase("settings", {
    query: settingsSelectQuery(accountId, { filters: [`key=in.(${[
      "accountBusinessName",
      "accountCoachName",
      "coachName",
      "accountContactEmail",
      "accountInvoiceSettingsJson",
      "accountCountry",
      "accountMessageLanguage",
      "notificationFromName",
      "brandLogoPreview",
      "brandPrimary",
      "brandAccent",
    ].join(",")})`] }),
  });
  const map = Object.fromEntries(rows.map((row: { key: string; value: string }) => [row.key, row.value]));
  let invoice: Record<string, unknown> = {};
  try {
    invoice = map.accountInvoiceSettingsJson ? JSON.parse(map.accountInvoiceSettingsJson) : {};
  } catch {
    invoice = {};
  }
  const businessName =
    cleanString(map.accountBusinessName, "", 140) ||
    cleanString(map.coachName, "", 140) ||
    env("CLARITY_BUSINESS_NAME", "Clarity Golf");
  const coachName = cleanString(map.accountCoachName, "", 140) || cleanString(map.coachName, "", 140) || businessName;
  return {
    businessName,
    coachName,
    contactEmail: cleanString(map.accountContactEmail, "", 180),
    fromName: cleanString(map.notificationFromName, "", 140) || coachName || businessName,
    currency: currencyForAccountSettings(invoice.currency, map.accountCountry),
    taxName: cleanText(invoice.taxName, taxDefaultsForCountry(map.accountCountry).taxName, 40),
    taxRate: cleanNumber(invoice.taxRate, taxDefaultsForCountry(map.accountCountry).taxRate, { min: 0, max: 100 }),
    taxNumber: cleanString(invoice.taxNumber, "", 60),
    bankAccount: cleanString(invoice.bankAccount, "", 120),
    businessAddress: cleanString(invoice.businessAddress, "", 300),
    paymentInstructions: cleanString(invoice.paymentInstructions, "", 600),
    footerText: cleanString(invoice.footerText, "", 600),
    logoDataUrl: typeof map.brandLogoPreview === "string" && map.brandLogoPreview.startsWith("data:image/") ? map.brandLogoPreview : "",
    primaryColor: cleanHexColor(map.brandPrimary, "#1fd36d"),
    accentColor: cleanHexColor(map.brandAccent, "#111318"),
    messageLanguage: cleanMessageLanguage(map.accountMessageLanguage),
    country: cleanString(map.accountCountry, "", 8),
  };
}

// Parse a #rgb / #rrggbb string; fall back if malformed. Keeps a bad colour
// value in settings from ever throwing while rendering an invoice.
function cleanHexColor(value: unknown, fallback: string) {
  const raw = String(value ?? "").trim();
  if (/^#[0-9a-fA-F]{6}$/.test(raw)) return raw.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(raw)) {
    return `#${raw[1]}${raw[1]}${raw[2]}${raw[2]}${raw[3]}${raw[3]}`.toLowerCase();
  }
  return fallback;
}

function hexToRgb(hex: string) {
  const clean = cleanHexColor(hex, "#111318").slice(1);
  return rgb(
    parseInt(clean.slice(0, 2), 16) / 255,
    parseInt(clean.slice(2, 4), 16) / 255,
    parseInt(clean.slice(4, 6), 16) / 255,
  );
}

// Relative luminance (WCAG). Used to avoid painting near-white brand colours as
// text/rules on the white PDF where they'd be invisible.
function colorLuminance(hex: string) {
  const clean = cleanHexColor(hex, "#111318").slice(1);
  const channel = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const r = channel(parseInt(clean.slice(0, 2), 16));
  const g = channel(parseInt(clean.slice(2, 4), 16));
  const b = channel(parseInt(clean.slice(4, 6), 16));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// Explicit shape of the API invoice object (invoiceRowToApi returns the same
// structure but with unknown-typed fields, since it reads Supabase rows). The
// PDF/send helpers below want concrete string/number types, so getInvoiceWithItems
// casts to this and everything downstream stays type-safe.
interface InvoiceApi {
  id: string;
  invoiceNumber: string;
  status: string;
  customerId: string | null;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  issueDate: string;
  dueDate: string | null;
  currency: string;
  subtotal: number;
  taxTotal: number;
  taxInclusive: boolean;
  discountTotal: number;
  discountLabel: string;
  total: number;
  amountPaid: number;
  customerNote: string;
  internalNote: string;
  reference: string;
  sentAt: string | null;
  paidAt: string | null;
  paidVia: InvoicePaidVia | null;
  stripeUrl: string;
  paymentLinkUrl: string;
  createdAt: unknown;
  updatedAt: unknown;
  items: Array<{
    id: string;
    sourceType: string;
    sourceId: string | null;
    description: string;
    quantity: number;
    unitPrice: number;
    taxRate: number;
    taxAmount: number;
    discountAmount: number;
    lineTotal: number;
  }>;
}

// Wrap a string to a pixel width for the current font/size, breaking on spaces
// (and hard-splitting any single word too long to fit). Keeps the line-item
// descriptions and free-text notes inside their columns instead of overrunning.
function wrapText(
  text: string,
  font: Awaited<ReturnType<PDFDocument["embedFont"]>>,
  size: number,
  maxWidth: number,
): string[] {
  const words = String(text ?? "").replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  if (!words.length) return [""];
  const lines: string[] = [];
  let current = "";
  const widthOf = (value: string) => font.widthOfTextAtSize(value, size);
  for (const word of words) {
    let candidate = current ? `${current} ${word}` : word;
    if (widthOf(candidate) <= maxWidth) {
      current = candidate;
      continue;
    }
    if (current) {
      lines.push(current);
      current = "";
    }
    // Single word longer than the column: hard-split it.
    let chunk = word;
    while (widthOf(chunk) > maxWidth && chunk.length > 1) {
      let cut = chunk.length - 1;
      while (cut > 1 && widthOf(chunk.slice(0, cut)) > maxWidth) cut -= 1;
      lines.push(chunk.slice(0, cut));
      chunk = chunk.slice(cut);
    }
    current = chunk;
  }
  if (current) lines.push(current);
  return lines.length ? lines : [""];
}

// Embed the coach logo (a data:image/png|jpeg URL from Brand settings). Returns
// null on anything unexpected - a malformed or unsupported logo must never break
// invoice rendering, it just falls back to the text wordmark.
async function embedLogo(pdf: PDFDocument, dataUrl: string) {
  const match = /^data:image\/(png|jpe?g);base64,(.+)$/i.exec(dataUrl || "");
  if (!match) return null;
  try {
    const bytes = Buffer.from(match[2], "base64");
    return /png/i.test(match[1]) ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes);
  } catch {
    return null;
  }
}

/**
 * The invoice PDF. With `doc` "quote" the same page is headed Quote, shows
 * what it is valid until in place of a due date, and leaves out how to pay:
 * nothing is owed on a quote.
 */
export async function renderInvoicePdf(invoice: InvoiceApi, branding: InvoiceBranding, doc: "invoice" | "quote" = "invoice"): Promise<Uint8Array> {
  const isQuote = doc === "quote";
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);

  // Clarity's labels in the business's message language. The standard PDF
  // fonts only encode WinAnsi (Latin-1), so a label they cannot draw -- Polish,
  // Japanese -- falls back to its English wording instead of failing the PDF.
  const translate = messageText(branding.messageLanguage);
  const english = messageText("en");
  const mt = (label: string, values?: Record<string, string | number>) => {
    const out = translate(label, values);
    try {
      font.widthOfTextAtSize(out, 10);
      bold.widthOfTextAtSize(out, 10);
      return out;
    } catch {
      return english(label, values);
    }
  };
  const statusLabels: Record<string, string> = {
    draft: mt("Draft"),
    sent: mt("Sent"),
    paid: mt("Paid"),
    overdue: mt("Overdue"),
    void: mt("Void"),
    accepted: mt("Accepted"),
    declined: mt("Declined"),
  };

  const pageWidth = 595.28; // A4 portrait, points
  const pageHeight = 841.89;
  const margin = 50;
  const contentRight = pageWidth - margin;
  const currency = invoice.currency || branding.currency;

  const ink = rgb(0.11, 0.13, 0.16);
  const muted = rgb(0.42, 0.45, 0.5);
  const hair = rgb(0.82, 0.84, 0.87);
  // Coach brand accent. The primary colour is used for the wordmark, the header
  // rule and the Total line - but only if it's dark enough to read on white;
  // otherwise we fall back to the (dark) accent colour so nothing goes invisible.
  const brandReadable = colorLuminance(branding.primaryColor) < 0.72;
  const brand = brandReadable ? hexToRgb(branding.primaryColor) : hexToRgb(branding.accentColor);

  const logo = await embedLogo(pdf, branding.logoDataUrl);
  let logoW = 0;
  let logoH = 0;
  if (logo) {
    const scale = Math.min(44 / logo.height, 150 / logo.width, 1);
    logoW = logo.width * scale;
    logoH = logo.height * scale;
  }

  let page = pdf.addPage([pageWidth, pageHeight]);
  let y = pageHeight - margin;

  const text = (value: unknown, x: number, yy: number, opts: { size?: number; bold?: boolean; color?: ReturnType<typeof rgb> } = {}) => {
    page.drawText(String(value ?? ""), { x, y: yy, size: opts.size ?? 10, font: opts.bold ? bold : font, color: opts.color ?? ink });
  };
  const textRight = (value: string, xRight: number, yy: number, opts: { size?: number; bold?: boolean; color?: ReturnType<typeof rgb> } = {}) => {
    const size = opts.size ?? 10;
    const usedFont = opts.bold ? bold : font;
    const width = usedFont.widthOfTextAtSize(String(value ?? ""), size);
    text(value, xRight - width, yy, opts);
  };
  const hrule = (yy: number) => {
    page.drawLine({ start: { x: margin, y: yy }, end: { x: contentRight, y: yy }, thickness: 1, color: hair });
  };
  const ensureSpace = (needed: number) => {
    if (y - needed >= margin) return;
    page = pdf.addPage([pageWidth, pageHeight]);
    y = pageHeight - margin;
  };

  // Header: logo + business name (left), INVOICE wordmark (right).
  const headerTop = y;
  if (logo) {
    page.drawImage(logo, { x: margin, y: headerTop - logoH, width: logoW, height: logoH });
  }
  const nameX = logo ? margin + logoW + 12 : margin;
  const nameY = logo ? headerTop - logoH / 2 - 6 : headerTop - 4;
  text(branding.businessName, nameX, nameY, { size: 16, bold: true });
  textRight((isQuote ? mt("Quote") : mt("Invoice")).toUpperCase(), contentRight, headerTop - 4, { size: 18, bold: true, color: brand });
  y = headerTop - Math.max(logoH, 22) - 8;
  const brandLines = [
    branding.businessAddress,
    branding.contactEmail,
    branding.taxNumber ? mt("{taxName} No: {taxNumber}", { taxName: branding.taxName, taxNumber: branding.taxNumber }) : "",
  ].filter(Boolean);
  const status = String(invoice.status || "");
  const metaLines = [
    isQuote ? mt("Quote #: {number}", { number: invoice.invoiceNumber }) : mt("Invoice #: {number}", { number: invoice.invoiceNumber }),
    mt("Issued: {date}", { date: invoice.issueDate || "" }),
    invoice.dueDate ? (isQuote ? mt("Valid until: {date}", { date: invoice.dueDate }) : mt("Due: {date}", { date: invoice.dueDate })) : "",
    mt("Status: {status}", { status: (statusLabels[status] || status).toUpperCase() }),
  ].filter(Boolean);
  const headerRows = Math.max(brandLines.length, metaLines.length);
  for (let i = 0; i < headerRows; i += 1) {
    if (brandLines[i]) text(brandLines[i], margin, y, { size: 9, color: muted });
    if (metaLines[i]) textRight(metaLines[i], contentRight, y, { size: 9, color: muted });
    y -= 13;
  }
  y -= 6;
  page.drawLine({ start: { x: margin, y }, end: { x: contentRight, y }, thickness: 1.6, color: brand });
  y -= 22;

  // Bill to.
  text((isQuote ? mt("Quote for") : mt("Bill to")).toUpperCase(), margin, y, { size: 8, bold: true, color: muted });
  y -= 14;
  text(invoice.customerName || "-", margin, y, { size: 11, bold: true });
  y -= 14;
  for (const contact of [invoice.customerEmail, invoice.customerPhone, invoice.reference ? mt("Ref: {reference}", { reference: invoice.reference }) : ""].filter(Boolean)) {
    text(contact, margin, y, { size: 9, color: muted });
    y -= 12;
  }
  y -= 10;

  // Line-item table.
  const colQtyRight = margin + 320;
  const colUnitRight = margin + 410;
  const descWidth = colQtyRight - margin - 60;
  text(mt("Description").toUpperCase(), margin, y, { size: 8, bold: true, color: muted });
  textRight(mt("Qty").toUpperCase(), colQtyRight, y, { size: 8, bold: true, color: muted });
  textRight(mt("Unit").toUpperCase(), colUnitRight, y, { size: 8, bold: true, color: muted });
  textRight(mt("Amount").toUpperCase(), contentRight, y, { size: 8, bold: true, color: muted });
  y -= 8;
  hrule(y);
  y -= 16;

  for (const item of invoice.items) {
    const lineDiscount = Number(item.discountAmount) || 0;
    // When a line is discounted, note it under the description so the AMOUNT
    // column (which is net of the discount) reads clearly to the customer.
    const descText = item.description || "-";
    const descLines = wrapText(
      lineDiscount > 0
        ? mt("{description}  (incl. {amount} discount)", { description: descText, amount: formatMoney(lineDiscount, currency) })
        : descText,
      font,
      10,
      descWidth,
    );
    ensureSpace(descLines.length * 13 + 6);
    descLines.forEach((lineText, index) => {
      text(lineText, margin, y - index * 13, { size: 10 });
    });
    const lineAmount = (Number(item.quantity) || 0) * (Number(item.unitPrice) || 0) - lineDiscount;
    textRight(String(item.quantity), colQtyRight, y, { size: 10 });
    textRight((Number(item.unitPrice) || 0).toFixed(2), colUnitRight, y, { size: 10 });
    textRight((lineAmount < 0 ? 0 : lineAmount).toFixed(2), contentRight, y, { size: 10 });
    y -= descLines.length * 13 + 6;
  }

  y -= 4;
  hrule(y);
  y -= 20;

  // Totals block (right-aligned key/value rows).
  const totalRow = (label: string, value: string, opts: { bold?: boolean; size?: number; color?: ReturnType<typeof rgb> } = {}) => {
    ensureSpace(18);
    const size = opts.size ?? 10;
    textRight(label, contentRight - 110, y, { size, bold: opts.bold, color: opts.color ?? (opts.bold ? ink : muted) });
    textRight(value, contentRight, y, { size, bold: opts.bold, color: opts.color ?? ink });
    y -= opts.bold ? 20 : 16;
  };
  totalRow(mt("Subtotal"), formatMoney(invoice.subtotal, currency));
  if ((Number(invoice.discountTotal) || 0) > 0) {
    totalRow(invoice.discountLabel || mt("Discount"), `- ${formatMoney(invoice.discountTotal, currency)}`);
  }
  if ((Number(invoice.taxTotal) || 0) > 0) {
    const taxName = branding.taxName || mt("Tax");
    totalRow(mt("Total excl. {taxName}", { taxName }), formatMoney(round2((Number(invoice.total) || 0) - (Number(invoice.taxTotal) || 0)), currency));
  }
  // Exclusive tax is a line added before the total; inclusive tax is shown as a
  // note under the total (it's already inside the prices).
  if (!invoice.taxInclusive && (Number(invoice.taxTotal) || 0) > 0) {
    totalRow(branding.taxName || mt("Tax"), formatMoney(invoice.taxTotal, currency));
  }
  totalRow(mt("Total"), formatMoney(invoice.total, currency), { bold: true, size: 12, color: brand });
  if (invoice.taxInclusive && (Number(invoice.taxTotal) || 0) > 0) {
    totalRow(mt("Includes {taxName}", { taxName: branding.taxName || mt("Tax") }), formatMoney(invoice.taxTotal, currency));
  }
  if ((Number(invoice.amountPaid) || 0) > 0) {
    totalRow(mt("Paid"), `- ${formatMoney(invoice.amountPaid, currency)}`);
    totalRow(mt("Balance due"), formatMoney(round2((Number(invoice.total) || 0) - (Number(invoice.amountPaid) || 0)), currency), { bold: true });
  }

  // Notes / payment instructions / footer.
  const noteBlocks: Array<{ heading: string; body: string }> = [];
  if (invoice.customerNote) noteBlocks.push({ heading: mt("Notes"), body: invoice.customerNote });
  const paymentBody = [
    branding.paymentInstructions,
    branding.bankAccount ? mt("Bank account: {account}", { account: branding.bankAccount }) : "",
  ].filter(Boolean).join("\n");
  if (paymentBody && !isQuote) noteBlocks.push({ heading: mt("Payment"), body: paymentBody });
  if (branding.footerText) noteBlocks.push({ heading: "", body: branding.footerText });

  if (noteBlocks.length) {
    y -= 10;
    ensureSpace(20);
    hrule(y);
    y -= 20;
    for (const block of noteBlocks) {
      if (block.heading) {
        ensureSpace(16);
        text(block.heading.toUpperCase(), margin, y, { size: 8, bold: true, color: muted });
        y -= 14;
      }
      for (const rawLine of block.body.split("\n")) {
        for (const wrapped of wrapText(rawLine, font, 9, contentRight - margin)) {
          ensureSpace(13);
          text(wrapped, margin, y, { size: 9, color: muted });
          y -= 12;
        }
      }
      y -= 8;
    }
  }

  return pdf.save();
}

// Invoice email. The provider call, the From header, the throttle and the 429
// retry all live in _shared/email-delivery.mts -- this only knows that an
// invoice goes out with its PDF attached.
//
// Importing that module does not breach this file's isolation rule (see the
// header): the rule is about not owning booking and calendar behaviour, and
// email delivery is the same category as the _shared/stripe.mts already
// imported here. The From header it builds is the one this file used to build
// itself: notificationFromName, else the coach's name, else the business's.
async function emailInvoicePdf(opts: {
  accountId: string;
  to: string;
  subject: string;
  text: string;
  html: string;
  replyTo?: string;
  pdf: Uint8Array;
  filename: string;
  idempotencyKey: string;
}) {
  const result = await deliverEmail({
    accountId: opts.accountId,
    to: opts.to,
    subject: opts.subject,
    text: opts.text,
    html: opts.html,
    replyTo: opts.replyTo,
    idempotencyKey: opts.idempotencyKey,
    attachments: [{ filename: opts.filename, content: Buffer.from(opts.pdf).toString("base64") }],
  });
  // Sending an invoice is the whole point of the request, so unlike a booking
  // confirmation a failure here is the caller's failure and has to surface.
  if (!result.sent) {
    if (result.reason === "missing_resend_key") {
      throw Object.assign(new Error("Email sending is not configured (missing RESEND_API_KEY)."), {
        status: 503,
        code: "EMAIL_NOT_CONFIGURED",
      });
    }
    throw Object.assign(
      new Error(`Email send failed (${result.reason}): ${(result.error || "").slice(0, 300)}`),
      { status: 502, code: "EMAIL_SEND_FAILED" },
    );
  }
  return { id: result.id || "" };
}

function pdfFilename(invoice: InvoiceApi) {
  return `${String(invoice.invoiceNumber || "invoice").replace(/[^A-Za-z0-9._-]/g, "_")}.pdf`;
}

export async function sendInvoice(accountId: string, id: string, body: Record<string, unknown>, origin: string) {
  const invoice = await getInvoiceWithItems(accountId, id);
  if (!invoice) throw Object.assign(new Error("Invoice not found."), { status: 404 });
  const to = cleanString(body?.email, "", 180) || cleanString(invoice.customerEmail, "", 180);
  if (!to) {
    throw Object.assign(new Error("This invoice has no customer email to send to."), { status: 400, code: "MISSING_RECIPIENT" });
  }

  const branding = await resolveInvoiceBranding(accountId);

  // Minted before the email is built, and deliberately not caught: the coach
  // asked for a payment link, so an invoice that goes out without one - looking
  // for all the world like it went out with one - is the wrong failure. Nothing
  // has been emailed at this point, so the send is safe to retry or to repeat
  // with the toggle off.
  const payUrl = body?.includePaymentLink === true
    ? await resolveInvoicePaymentLink(accountId, invoice, branding, origin)
    : "";

  const pdf = await renderInvoicePdf(invoice, branding);
  const mt = messageText(branding.messageLanguage);
  const subject = mt("Invoice {number} from {businessName}", {
    number: invoice.invoiceNumber,
    businessName: branding.businessName,
  });
  const payOnlineLine = payUrl ? mt("Pay online: {url}", { url: payUrl }) : "";
  const bodyLines = [
    invoice.customerName ? mt("Hi {name},", { name: invoice.customerName }) : mt("Hi there,"),
    "",
    mt("Please find attached invoice {number} for {amount}.", {
      number: invoice.invoiceNumber,
      amount: formatMoney(invoice.total, invoice.currency),
    }),
    invoice.dueDate ? mt("Due: {date}", { date: invoice.dueDate }) : "",
    // The plain-text part carries the URL itself - the HTML button below is the
    // same link, and a text-only client must not be left with no way to pay.
    payOnlineLine,
    branding.paymentInstructions,
    branding.bankAccount ? mt("Bank account: {account}", { account: branding.bankAccount }) : "",
    "",
    mt("Thanks,"),
    branding.businessName,
  ].filter((line) => line !== undefined && line !== null) as string[];
  const plain = bodyLines.filter(Boolean).join("\n");
  const payButton = payUrl
    ? `<p style="margin:16px 0"><a href="${escapeHtml(payUrl)}" ` +
      `style="display:inline-block;padding:11px 20px;background:#1a1c1f;color:#ffffff;` +
      `text-decoration:none;font-weight:600;border-radius:4px">` +
      // No amount on the button. A link minted against a part-paid invoice
      // charges what is outstanding, and a reused link charges what it was
      // minted for - neither is reliably the total printed above it.
      `${escapeHtml(mt("Pay invoice {number}", { number: String(invoice.invoiceNumber) }))}</a></p>`
    : "";
  const html =
    `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#1a1c1f">` +
    bodyLines
      // The URL line is replaced by the button in the HTML part; showing both
      // reads as two different ways to pay.
      .filter((line) => !payUrl || line !== payOnlineLine)
      .map((line) => (line === "" ? "<br/>" : `<p style="margin:0 0 8px">${escapeHtml(line)}</p>`))
      .join("") +
    payButton +
    `</div>`;

  const emailResult = await emailInvoicePdf({
    accountId,
    to,
    subject,
    text: plain,
    html,
    replyTo: branding.contactEmail || undefined,
    pdf,
    filename: pdfFilename(invoice),
    idempotencyKey: `invoice-send-${id}-${Date.now()}`,
  });

  // Advance to "sent" only from draft/sent - never drag a paid/void invoice
  // backwards just because a copy was re-emailed.
  await supabase("billing_invoices", {
    method: "PATCH",
    query: `id=eq.${encodeFilter(id)}&account_id=eq.${encodeFilter(accountId)}&status=in.(draft,sent)`,
    body: { status: "sent", sent_at: nowIso(), updated_at: nowIso() },
    prefer: "return=minimal",
  });

  return {
    invoice: await getInvoiceWithItems(accountId, id),
    emailed: true,
    emailId: emailResult.id,
    recipient: to,
    paymentLinkUrl: payUrl,
  };
}

// --- Clarity Pay (Stripe Checkout) -------------------------------------------
// One hosted Stripe Checkout page for a single amount. Shared by invoices and
// by POS sales: in both cases our own record is the source of truth and Stripe
// only collects the money, so the shape of the request is identical apart from
// the description and the metadata that lets us reconcile it afterwards.
// Uses the Stripe REST API directly (form-encoded) so no SDK is required.
// Requests go through Clarity's platform key on the business's connected
// account; see _shared/stripe.mts.

/** This account's Stripe connection, as stored. Empty when not connected. */
async function accountStripeConnection(accountId: string): Promise<string> {
  const rows = await supabase("settings", {
    query: settingsSelectQuery(accountId, {
      select: "value",
      filters: [`key=eq.${encodeFilter(STRIPE_CONNECTION_SETTING)}`, "limit=1"],
    }),
  }).catch(() => [] as Array<Record<string, unknown>>);
  return String(rows[0]?.value || "").trim();
}

async function stripeFor(accountId: string) {
  return resolveStripeCredential(await accountStripeConnection(accountId));
}

async function stripeRequest(
  accountId: string,
  path: string,
  options: { method?: string; params?: URLSearchParams } = {},
) {
  return stripeRequestWith(await stripeFor(accountId), path, options);
}

async function createStripeCheckoutSession(accountId: string, input: StripeCheckoutInput) {
  return createStripeCheckoutSessionWith(await stripeFor(accountId), input);
}

async function retrieveStripeCheckoutSession(accountId: string, sessionId: string) {
  return retrieveStripeCheckoutSessionWith(await stripeFor(accountId), sessionId);
}

async function createInvoiceCheckout(accountId: string, id: string, req: Request) {
  const invoice = await getInvoiceWithItems(accountId, id);
  if (!invoice) throw Object.assign(new Error("Invoice not found."), { status: 404 });

  const branding = await resolveInvoiceBranding(accountId);
  const origin = new URL(req.url).origin;
  const invoiceNumber = String(invoice.invoiceNumber);
  // The client reads these on Stripe's checkout page.
  const mt = messageText(branding.messageLanguage);

  return createStripeCheckoutSession(accountId, {
    amount: Number(invoice.total) || 0,
    currency: String(invoice.currency || "NZD"),
    productName: mt("Invoice {number} - {businessName}", { number: invoiceNumber, businessName: branding.businessName }),
    productDescription: invoice.customerName ? mt("Billed to {name}", { name: invoice.customerName }) : "",
    customerEmail: invoice.customerEmail ? String(invoice.customerEmail) : "",
    clientReferenceId: String(invoice.id),
    metadata: { invoice_id: String(invoice.id), account_id: accountId, invoice_number: invoiceNumber },
    successUrl: `${origin}/?pay=success&invoice=${encodeURIComponent(invoiceNumber)}`,
    cancelUrl: `${origin}/?pay=cancel&invoice=${encodeURIComponent(invoiceNumber)}`,
  });
}

// A Stripe *payment link* for an invoice total.
//
// Deliberately not a Checkout Session, which is what the "Clarity Pay" button
// opens. A session is created and clicked in the same minute, so its 24-hour
// expiry never shows; a link emailed with an invoice on 7-day terms would be
// dead before most clients opened it. A payment link does not expire.
//
// completed_sessions limit 1 is the other half of that: an invoice is payable
// once, and a link sitting in an inbox forever must not become a second way to
// charge someone who has already paid.
async function createStripePaymentLink(input: {
  amount: number;
  currency: string;
  productName: string;
  productDescription?: string;
  metadata?: Record<string, string>;
  redirectUrl: string;
}, accountId: string) {
  const amountInCents = Math.round((Number(input.amount) || 0) * 100);
  if (amountInCents <= 0) {
    throw Object.assign(new Error("Amount must be greater than zero to take a payment."), { status: 400 });
  }

  // A payment link needs a Price object, unlike a session's inline price_data.
  // product_data creates the product in the same call, so this stays one trip.
  const credential = await stripeFor(accountId);
  const priceParams = new URLSearchParams();
  priceParams.set("currency", String(input.currency || "NZD").toLowerCase());
  priceParams.set("unit_amount", String(amountInCents));
  priceParams.set("product_data[name]", input.productName);
  const price = await stripeRequestWith(credential, "prices", { method: "POST", params: priceParams });
  if (!price?.id) throw Object.assign(new Error("Stripe did not return a price."), { status: 502 });

  const params = new URLSearchParams();
  params.set("line_items[0][price]", String(price.id));
  params.set("line_items[0][quantity]", "1");
  params.set("restrictions[completed_sessions][limit]", "1");
  const applicationFee = applicationFeeCents(credential, amountInCents);
  if (applicationFee > 0) params.set("application_fee_amount", String(applicationFee));
  params.set("after_completion[type]", "redirect");
  params.set("after_completion[redirect][url]", input.redirectUrl);
  for (const [key, value] of Object.entries(input.metadata || {})) {
    if (!value) continue;
    params.set(`metadata[${key}]`, value);
    // The link's own metadata does not reach the PaymentIntent, and the
    // PaymentIntent is what a bank reconciliation has in hand. Set both.
    params.set(`payment_intent_data[metadata][${key}]`, value);
  }

  const link = await stripeRequestWith(credential, "payment_links", { method: "POST", params });
  if (!link?.url) throw Object.assign(new Error("Stripe did not return a payment link."), { status: 502 });
  return { url: String(link.url), paymentLinkId: String(link.id || "") };
}

// The invoice's payment link, minted on first use and kept from then on.
//
// Returns "" rather than throwing when there is nothing to pay - a zero-total
// or already-settled invoice still emails, it just goes without a Pay button.
// A Stripe failure DOES throw: the coach asked for a payment link, so sending
// the invoice without one silently is not an answer. sendInvoice calls this
// before the email goes out, so a failure here costs nothing but a retry.
export async function resolveInvoicePaymentLink(
  accountId: string,
  invoice: InvoiceApi,
  branding: InvoiceBranding,
  origin: string,
) {
  const existing = cleanString(invoice.paymentLinkUrl, "", 600);
  if (existing) return existing;

  const outstanding = round2((Number(invoice.total) || 0) - (Number(invoice.amountPaid) || 0));
  if (outstanding <= 0 || invoice.status === "paid" || invoice.status === "void") return "";

  const invoiceNumber = String(invoice.invoiceNumber);
  const mt = messageText(branding.messageLanguage);
  const { url, paymentLinkId } = await createStripePaymentLink({
    amount: outstanding,
    currency: String(invoice.currency || "NZD"),
    productName: mt("Invoice {number} - {businessName}", { number: invoiceNumber, businessName: branding.businessName }),
    metadata: { invoice_id: String(invoice.id), account_id: accountId, invoice_number: invoiceNumber },
    redirectUrl: `${origin}/?pay=success&invoice=${encodeURIComponent(invoiceNumber)}`,
  }, accountId);

  await supabase("billing_invoices", {
    method: "PATCH",
    query: `id=eq.${encodeFilter(invoice.id)}&account_id=eq.${encodeFilter(accountId)}`,
    body: { payment_link_url: url, payment_link_id: paymentLinkId, updated_at: nowIso() },
    prefer: "return=minimal",
  });
  return url;
}

// --- Group shares ---------------------------------------------------------------
//
// Each person a booker invites to a custom group can pay their share from
// their invite page, and an invoice for it is written once they have. The share line is
// source_type 'group_share' with source_id "<booking id>:<attendee id>" -- not
// a 'booking' line, which would claim the whole lesson (one invoice per lesson,
// see createBookingLinks) and leave the booker's own invoice nowhere to go.
// What the booker owes is the lesson less these shares (groupShareTotals).

function groupShareSourceId(bookingId: string, attendeeId: string) {
  return `${bookingId}:${attendeeId}`;
}

/** The tax an invoice the server raises on its own is written with: the business's invoice settings, else its country's. */
async function invoiceTaxDefaults(accountId: string) {
  const settingsRows = await supabase("settings", {
    query: settingsSelectQuery(accountId, { filters: ["key=in.(accountInvoiceSettingsJson,accountCountry)"] }),
  });
  const map = Object.fromEntries((settingsRows as Array<{ key: string; value: string }>).map((row) => [row.key, row.value]));
  let invoiceSettings: Record<string, unknown> = {};
  try {
    invoiceSettings = map.accountInvoiceSettingsJson ? JSON.parse(map.accountInvoiceSettingsJson) : {};
  } catch {
    invoiceSettings = {};
  }
  const tax = taxDefaultsForCountry(map.accountCountry);
  return {
    taxRate: Number.isFinite(Number(invoiceSettings.taxRate)) ? Number(invoiceSettings.taxRate) : tax.taxRate,
    taxInclusive: typeof invoiceSettings.taxInclusive === "boolean" ? invoiceSettings.taxInclusive : tax.taxInclusive,
  };
}

/** The share lines matching `sourceFilter` (a PostgREST condition on source_id) whose invoice still stands. */
async function liveGroupShareInvoices(accountId: string, sourceFilter: string) {
  const lines = (await supabase("billing_invoice_items", {
    // Oldest first, so "the" share for a person is always the same one.
    query: `select=invoice_id,source_id,line_total&account_id=eq.${encodeFilter(accountId)}&source_type=eq.group_share&${sourceFilter}&order=created_at.asc`,
  })) as Array<Record<string, unknown>>;
  if (!lines.length) return [];
  const invoiceIds = [...new Set(lines.map((line) => String(line.invoice_id ?? "")).filter(Boolean))];
  const invoices = (await supabase("billing_invoices", {
    query: `select=id,status&account_id=eq.${encodeFilter(accountId)}&id=in.(${encodeURIComponent(invoiceIds.map((id) => `"${id.replace(/"/g, "")}"`).join(","))})`,
  })) as Array<Record<string, unknown>>;
  const statusById = new Map(invoices.map((invoice) => [String(invoice.id), String(invoice.status ?? "")]));
  // A voided share is withdrawn: it neither stands in for a new one nor comes
  // off what the booker owes.
  return lines
    .map((line) => ({
      invoiceId: String(line.invoice_id ?? ""),
      sourceId: String(line.source_id ?? ""),
      amount: Number(line.line_total) || 0,
      status: statusById.get(String(line.invoice_id ?? "")) || "",
    }))
    .filter((share) => share.status && share.status !== "void");
}

// --- Paying for a lesson online ----------------------------------------------
//
// Nothing is invoiced until the money is in. Pressing Pay -- the booker on the
// booking page, or an invited player on their invite page -- opens a Stripe
// checkout for the amount, and the invoice is written once Stripe says it was
// paid, already marked paid (settleLessonCheckout).
// A checkout someone walks away from leaves nothing behind: no unpaid invoice
// in Billing, and no lesson held off the coach's own invoice.
//
// Three things can notice the payment, and whichever gets there first writes
// the invoice: Stripe's webhook, the booking page's own poll
// (confirmBookerCheckout), and the sweep that asks Stripe what was paid
// (sweepPaidCheckouts). A payment is never left resting on the webhook alone.

type LessonPaymentInput = {
  kind: "booking" | "group_share";
  bookingId: string;
  /** Whose share, for kind "group_share": an attendee id, or "booker". */
  attendeeId: string;
  amount: number;
  name: string;
  email: string;
  description: string;
  week: unknown;
  day: unknown;
};

/** The one invoice line a lesson payment becomes, and what it charges once tax is on. */
async function lessonPaymentLine(accountId: string, input: LessonPaymentInput) {
  const { taxRate, taxInclusive } = await invoiceTaxDefaults(accountId);
  const serviceDate = calendarItemDate(input.week, input.day);
  const item = {
    sourceType: input.kind,
    sourceId: input.kind === "booking" ? input.bookingId : groupShareSourceId(input.bookingId, input.attendeeId),
    description: input.description,
    quantity: 1,
    unitPrice: round2(Number(input.amount) || 0),
    taxRate,
    serviceDate,
  };
  // Worked out the way createInvoice will, so Stripe charges what the invoice says.
  const line = cleanInvoiceItem(item, taxInclusive);
  const total = round2(Math.max(0, line.quantity * line.unit_price - line.discount_amount) + (taxInclusive ? 0 : line.tax_amount));
  return { item, taxInclusive, serviceDate, total };
}

/** A Stripe checkout for one lesson payment. Its metadata carries everything the webhook needs to write the invoice. */
async function startLessonCheckout(
  accountId: string,
  input: LessonPaymentInput,
  urls: { successUrl: string; cancelUrl: string },
) {
  const { item, total } = await lessonPaymentLine(accountId, input);
  if (total <= 0) throw Object.assign(new Error("There is nothing to pay online for this booking."), { status: 400 });
  const branding = await resolveInvoiceBranding(accountId);
  const session = await createStripeCheckoutSession(accountId, {
    amount: total,
    currency: await resolveDefaultCurrency(accountId),
    productName: `${input.description} - ${branding.businessName}`.slice(0, 250),
    customerEmail: input.email,
    clientReferenceId: item.sourceId.slice(0, 200),
    // Stripe caps each value at 500 characters.
    metadata: {
      account_id: accountId,
      lesson_payment: input.kind,
      booking_id: input.bookingId,
      attendee_id: input.kind === "group_share" ? input.attendeeId : "",
      amount: String(item.unitPrice),
      name: input.name.slice(0, 140),
      email: input.email.slice(0, 180),
      description: input.description.slice(0, 480),
      week: String(input.week ?? ""),
      day: String(input.day ?? ""),
    },
    ...urls,
  });
  return { payUrl: session.url, checkoutId: session.sessionId };
}

/**
 * A lesson paid through startLessonCheckout: its invoice, written now and
 * marked paid. Anything else returns null for the next handler to look at.
 *
 * Called more than once for the same payment (see above), so the payment's own
 * id is the invoice's reference and a repeat finds it; two at the same moment
 * are settled by the unique index on that reference, which lets only one
 * write the invoice. An invoice the coach raised for just
 * this lesson while the booker was at Stripe is the one it pays. Where the
 * lesson already sits on another invoice (a month's lessons, or a payment made
 * twice), the money is still recorded, on a line of its own with a note, so
 * the coach can see it and sort out the other invoice.
 */
export async function settleLessonCheckout(accountId: string, session: Record<string, unknown>) {
  const metadata = (session?.metadata || {}) as Record<string, string>;
  const kind = metadata.lesson_payment;
  if ((kind !== "booking" && kind !== "group_share") || metadata.account_id !== accountId) return null;
  const bookingId = cleanString(metadata.booking_id, "", 160);
  if (session.payment_status !== "paid") return { ignored: "not_paid", booking: bookingId };
  const reference = cleanString(session.payment_intent || session.id, "", 160);
  const amountPaid = round2((Number(session.amount_total) || 0) / 100);
  const recordedInvoice = async () => ((await supabase("billing_invoices", {
    query: `select=id&account_id=eq.${encodeFilter(accountId)}&reference=eq.${encodeFilter(reference)}&limit=1`,
  })) as Array<Record<string, unknown>>)[0];
  const recorded = await recordedInvoice();
  if (recorded) return { invoice: String(recorded.id), alreadySettled: "paid" };

  const input: LessonPaymentInput = {
    kind,
    bookingId,
    attendeeId: cleanString(metadata.attendee_id, "", 120),
    amount: Number(metadata.amount) || 0,
    name: cleanString(metadata.name, "", 140),
    email: cleanString(metadata.email, "", 180),
    description: cleanString(metadata.description, "", 480),
    week: metadata.week,
    day: metadata.day,
  };
  const { item, taxInclusive, serviceDate } = await lessonPaymentLine(accountId, input);

  // What already stands for this lesson or share.
  const standing = kind === "booking"
    ? await bookerInvoice(accountId, { bookingId, share: false })
    : await (async () => {
        const [share] = await liveGroupShareInvoices(accountId, `source_id=eq.${encodeFilter(item.sourceId)}`);
        return share ? getInvoiceWithItems(accountId, share.invoiceId) : null;
      })();
  const onlyThis = Boolean(standing?.items?.length) && (standing?.items || []).every(
    (line) => line.sourceType === item.sourceType && line.sourceId === item.sourceId,
  );
  let invoiceId = "";
  try {
    if (standing && onlyThis && standing.status !== "paid" && standing.status !== "void") {
      await supabase("billing_invoices", {
        method: "PATCH",
        query: `id=eq.${encodeFilter(standing.id)}&account_id=eq.${encodeFilter(accountId)}`,
        body: { reference, updated_at: nowIso() },
        prefer: "return=minimal",
      });
      invoiceId = standing.id;
    } else {
      invoiceId = await writeLessonPaymentInvoice();
    }
  } catch (error) {
    // Another caller wrote this payment's invoice in the same moment.
    const winner = (error as { status?: number; supabaseStatus?: number })?.status === 409 || (error as { supabaseStatus?: number })?.supabaseStatus === 409
      ? await recordedInvoice()
      : null;
    if (!winner) throw error;
    return { invoice: String(winner.id), alreadySettled: "paid" };
  }
  await updateInvoiceStatus(accountId, invoiceId, { status: "paid", amountPaid }, String(session.payment_intent || ""));
  if (kind === "group_share") await tellBookerAShareIsPaid(accountId, invoiceId);
  return { invoice: invoiceId, paid: amountPaid };

  async function writeLessonPaymentInvoice() {
    const clash = standing
      ? `Paid online, but this lesson is also on invoice ${standing.invoiceNumber}. Take it off that one, or refund this payment.`
      : "";
    // Filed under the booking's own client, so it shows on their profile. The
    // email alone can belong to two people (a parent booking for a child).
    const [booking] = kind === "booking"
      ? ((await supabase("calendar_items", {
          query: `select=person_id&account_id=eq.${encodeFilter(accountId)}&id=eq.${encodeFilter(bookingId)}&limit=1`,
        })) as Array<Record<string, unknown>>)
      : [];
    const invoice = await createInvoice(accountId, {
      autoNumber: true,
      status: "sent",
      customerId: cleanString(booking?.person_id, "", 160),
      customerName: input.name || input.email,
      customerEmail: input.email,
      dueDate: serviceDate,
      taxInclusive,
      reference,
      internalNote: clash || "Paid online.",
      // A line of its own when another invoice already claims the lesson: a
      // booking line would be refused, and a second share line would count
      // this person's share off the booker twice.
      items: [clash ? { ...item, sourceType: "manual", sourceId: "" } : item],
    });
    if (!invoice) throw Object.assign(new Error("The invoice could not be written."), { status: 500 });
    if (clash) console.error("billing_api:lesson_paid_twice", accountId, bookingId, standing?.id, invoice.id);
    return invoice.id;
  }
}

/**
 * The booking page asking whether its own checkout was paid. Stripe is asked
 * directly, so the page ticks over to Paid -- and the invoice is written --
 * without waiting on the webhook. Only answers for this booking's checkout.
 */
export async function confirmBookerCheckout(accountId: string, checkoutId: string, bookingId: string) {
  if (!/^cs_[A-Za-z0-9_]{8,200}$/.test(checkoutId)) return;
  const session = (await stripeRequest(accountId, `checkout/sessions/${checkoutId}`)) as Record<string, unknown>;
  if ((session?.metadata as Record<string, string> | undefined)?.booking_id !== bookingId) return;
  await settleLessonCheckout(accountId, session);
}

// How far back the sweep asks Stripe. Every run covers the last few days; a
// few times a day it goes back much further, which is what picks up a payment
// from before a fault was fixed.
const CHECKOUT_SWEEP_RECENT_MS = 3 * 24 * 60 * 60 * 1000;
const CHECKOUT_SWEEP_DEEP_MS = 60 * 24 * 60 * 60 * 1000;

/**
 * The safety net under lessons and invoices paid online.
 *
 * Asks Stripe, for every business taking cards, which checkouts were paid, and
 * settles any lesson payment or invoice pay link Clarity has not recorded.
 * Settling is the webhook's own code and safe to repeat, so a payment the
 * webhook did record is found already done. Till and shop sales are not here:
 * they have a pending sale to start from (sweepPendingPosCheckouts).
 */
export async function sweepPaidCheckouts(options: { budgetMs: number; deep: boolean }) {
  const startedAt = Date.now();
  const since = Math.floor((startedAt - (options.deep ? CHECKOUT_SWEEP_DEEP_MS : CHECKOUT_SWEEP_RECENT_MS)) / 1000);
  const connections = (await supabase("settings", {
    query: `select=account_id,value&key=eq.${encodeFilter(STRIPE_CONNECTION_SETTING)}`,
  })) as Array<{ account_id?: unknown; value?: unknown }>;
  const result = { businesses: 0, checked: 0, settled: [] as string[], failed: [] as string[] };
  // A different business first each run, so one with a long list cannot starve the rest.
  const offset = connections.length ? Math.floor(startedAt / 600_000) % connections.length : 0;
  for (const connection of [...connections.slice(offset), ...connections.slice(0, offset)]) {
    const accountId = String(connection.account_id ?? "");
    let credential;
    try {
      credential = resolveStripeCredential(connection.value);
    } catch {
      continue;
    }
    result.businesses += 1;
    let startingAfter = "";
    for (let page = 0; page < 20; page += 1) {
      if (Date.now() - startedAt > options.budgetMs) return result;
      const params = new URLSearchParams({ status: "complete", limit: "100", "created[gte]": String(since) });
      if (startingAfter) params.set("starting_after", startingAfter);
      let list: { data?: Array<Record<string, unknown>>; has_more?: boolean };
      try {
        list = await stripeRequestWith(credential, "checkout/sessions", { params });
      } catch (error) {
        console.error("checkout_sweep:list_failed", accountId, error instanceof Error ? error.message : error);
        break;
      }
      const sessions = list.data || [];
      for (const session of sessions) {
        const metadata = (session.metadata || {}) as Record<string, string>;
        if (metadata.account_id !== accountId || (!metadata.invoice_id && !metadata.lesson_payment)) continue;
        if (Date.now() - startedAt > options.budgetMs) return result;
        result.checked += 1;
        try {
          const settled =
            (await settleInvoiceCheckoutFromWebhook(accountId, session)) || (await settleLessonCheckout(accountId, session));
          if (settled && "paid" in settled) result.settled.push(`${accountId}:${settled.invoice}`);
        } catch (error) {
          result.failed.push(`${accountId}:${String(session.id ?? "")}`);
          console.error("checkout_sweep:settle_failed", accountId, session.id, error instanceof Error ? error.message : error);
        }
      }
      if (!list.has_more || !sessions.length) break;
      startingAfter = String(sessions[sessions.length - 1].id ?? "");
    }
  }
  return result;
}

/**
 * An invited player paying their share from their invite page: the Stripe
 * page to pay at, or `paid` when they already have.
 */
export async function startGroupShareCheckout(
  accountId: string,
  input: Omit<LessonPaymentInput, "kind">,
  returnUrl: string,
) {
  if ((await groupShareInvoiceStatus(accountId, input.bookingId, input.attendeeId)) === "paid") return { paid: true, payUrl: "" };
  const { payUrl } = await startLessonCheckout(accountId, { ...input, kind: "group_share" }, { successUrl: returnUrl, cancelUrl: returnUrl });
  return { paid: false, payUrl };
}

// --- The booker paying online -------------------------------------------------
//
// From the booking page. What the invoice is once they have paid depends on
// what they paid for:
//
//   their share of a split group -> a share invoice of their own, attendee
//     "booker", the same kind each friend gets. The lesson is then fully
//     covered by shares and nothing is left on the booking itself.
//   anything else (a private lesson, or a group they are covering) -> one
//     invoice for the whole lesson on a booking line, exactly as if the coach
//     had invoiced it, so Billing shows the lesson as invoiced.

export type BookerPayment = {
  bookingId: string;
  /** Pay a share (split group) rather than the whole lesson. */
  share: boolean;
  amount: number;
  name: string;
  email: string;
  description: string;
  week: unknown;
  day: unknown;
};

/** Whether a sale has paid for this booking: at the till, or online with a gift voucher. */
async function bookingPaidBySale(accountId: string, bookingId: string) {
  if (!bookingId) return false;
  return Boolean((await posBookingPayments(accountId, [bookingId])).payments[bookingId]);
}

/** Whether a pass credit has paid for this booking (and not been given back). */
async function bookingPaidByPass(accountId: string, bookingId: string, options: { includeReversed?: boolean } = {}) {
  if (!bookingId) return false;
  const rows = (await supabase("pass_redemptions", {
    query: `select=id&account_id=eq.${encodeFilter(accountId)}&booking_id=eq.${encodeFilter(bookingId)}${options.includeReversed ? "" : "&reversed_at=is.null"}&limit=1`,
  })) as unknown[];
  return rows.length > 0;
}

/** The booker's invoice for this booking, if one stands. */
async function bookerInvoice(accountId: string, payment: Pick<BookerPayment, "bookingId" | "share">) {
  if (payment.share) {
    const [share] = await liveGroupShareInvoices(accountId, `source_id=eq.${encodeFilter(groupShareSourceId(payment.bookingId, "booker"))}`);
    return share ? getInvoiceWithItems(accountId, share.invoiceId) : null;
  }
  const owner = (await bookingLinkOwners(accountId, [payment.bookingId])).find((candidate) => !candidate.voided);
  return owner ? getInvoiceWithItems(accountId, owner.invoiceId) : null;
}

/**
 * Where the booker pays: a Stripe checkout for this booking (with its id, for
 * the page to ask after), or `paid` when it already is. The invoice is written
 * only once Stripe says it was paid. An
 * invoice the coach raised for just this lesson is paid through its own link
 * instead. Throws when card payments are not set up -- the page only offers
 * Pay now when they are, so that is a real error, not a fallback.
 */
export async function ensureBookerPayment(accountId: string, payment: BookerPayment, origin: string) {
  // A package credit already paid for it (bought from this same screen). Not
  // for a share: a pass settling a group lesson says nothing about the booker's share.
  // Or a sale has: a voucher used from this screen, or the till. Not for a
  // share, for the same reason.
  if (!payment.share && ((await bookingPaidByPass(accountId, payment.bookingId)) || (await bookingPaidBySale(accountId, payment.bookingId)))) {
    return { paid: true, payUrl: "" };
  }
  const amount = round2(Number(payment.amount) || 0);
  if (!payment.bookingId || amount <= 0) {
    throw Object.assign(new Error("There is nothing to pay online for this booking."), { status: 400 });
  }
  const checkout = (kind: LessonPaymentInput["kind"]) => startLessonCheckout(accountId, {
    ...payment,
    kind,
    attendeeId: kind === "group_share" ? "booker" : "",
    amount,
  }, { successUrl: `${origin}/?pay=success`, cancelUrl: `${origin}/?pay=cancel` });
  if (payment.share) {
    // The coach has already invoiced this lesson themselves: paying a share
    // here as well would pay for it twice.
    if ((await bookingLinkOwners(accountId, [payment.bookingId])).some((owner) => !owner.voided)) {
      throw Object.assign(new Error("This lesson is already on an invoice from your coach. Pay it from that invoice, or on the day."), { status: 409 });
    }
    if ((await groupShareInvoiceStatus(accountId, payment.bookingId, "booker")) === "paid") return { paid: true, payUrl: "" };
    return { paid: false, ...(await checkout("group_share")) };
  }
  const invoice = await bookerInvoice(accountId, payment);
  if (!invoice) return { paid: false, ...(await checkout("booking")) };
  if (invoice.status === "paid") return { paid: true, payUrl: "" };
  // An invoice the coach raised that covers more than this lesson (a month's
  // lessons, say) is theirs to send. Paying it from here would pay for the rest.
  const onlyThisLesson = (invoice.items || []).every(
    (item) => item.sourceType === "booking" && item.sourceId === payment.bookingId,
  );
  if (!onlyThisLesson) {
    throw Object.assign(new Error("This lesson is already on an invoice from your coach. Pay it from that invoice, or on the day."), { status: 409 });
  }
  const payUrl = await resolveInvoicePaymentLink(accountId, invoice, await resolveInvoiceBranding(accountId), origin);
  if (!payUrl) throw Object.assign(new Error("Card payments are not available right now. You can pay on the day."), { status: 503 });
  return { paid: false, payUrl };
}

/** The status of one person's share invoice on a lesson ("paid", "sent", ...), or "" when they have none. */
export async function groupShareInvoiceStatus(accountId: string, bookingId: string, attendeeId: string) {
  const [share] = await liveGroupShareInvoices(accountId, `source_id=eq.${encodeFilter(groupShareSourceId(bookingId, attendeeId))}`);
  return share?.status || "";
}

/** Whether the booker's invoice for this booking has been paid. */
export async function bookerPaymentPaid(accountId: string, payment: Pick<BookerPayment, "bookingId" | "share">) {
  if (!payment.share && ((await bookingPaidByPass(accountId, payment.bookingId)) || (await bookingPaidBySale(accountId, payment.bookingId)))) return true;
  const invoice = await bookerInvoice(accountId, payment);
  return invoice?.status === "paid";
}

// --- The booker paying with a gift voucher ------------------------------------
//
// From the booking page, with the code on their voucher. A voucher is spent
// the way the till spends one: as a sale for the lesson, so the balance, the
// takings and a refund all work as they do at the counter
// (_shared/voucher-redemption.mts decides what it pays).
//
//   it covers the lesson  -> a sale paid by Coupon, there and then.
//   it covers part        -> the voucher's part is held on a pending sale and
//     a Stripe page takes the rest. Paid, the sale settles like any online
//     order; walked away from, the sale is voided and the value goes back on
//     the voucher (voidPendingOnlineSales).
//
// Not for a share of a split group: a sale on the booking says the whole
// lesson is paid.

export type BookerVoucherPayment = BookerPayment & { serviceId: string; personId: string };

const LESSON_ON_COACH_INVOICE = "This lesson is already on an invoice from your coach. Pay it from that invoice, or on the day.";

/** Whether this booking is already paid. Throws where a voucher cannot be used on it at all. */
async function bookerVoucherAlreadyPaid(accountId: string, payment: BookerVoucherPayment) {
  if (payment.share) {
    throw Object.assign(new Error("A gift voucher can't pay a share of a split booking online. Bring it on the day."), { status: 400, code: "VOUCHER_NOT_FOR_SHARE" });
  }
  if (await bookerPaymentPaid(accountId, payment)) return true;
  if (await bookerInvoice(accountId, payment)) throw Object.assign(new Error(LESSON_ON_COACH_INVOICE), { status: 409 });
  return false;
}

/** Whether a card can take what a voucher leaves: Clarity Pay, as the shop needs. */
async function cardCanPayRest(accountId: string) {
  const [connection, methods] = await Promise.all([accountStripeConnection(accountId), listPaymentMethodRows(accountId)]);
  const method = methods.find((entry) => entry.kind === "clarity_pay" && entry.active);
  return stripeCredentialStatus(connection).features.portal && method ? method.id : "";
}

/** The voucher behind a typed code, and what it would pay of this lesson. Spends nothing. */
async function readBookerVoucher(accountId: string, payment: BookerVoucherPayment, code: string) {
  const unknown = () => Object.assign(new Error("That voucher code wasn't recognised. Check it and try again."), { status: 404, code: "VOUCHER_NOT_FOUND" });
  if (!normaliseCouponCode(code)) throw Object.assign(new Error("Enter the code on your voucher."), { status: 400, code: "VOUCHER_CODE_REQUIRED" });
  const { coupon } = await lookupCoupon(accountId, code).catch((error) => {
    throw (error as { status?: number })?.status === 404 ? unknown() : error;
  });
  // A client's account credit has a code too, but it is not a voucher to type in.
  if (coupon.kind !== "voucher") throw unknown();
  if (!coupon.spendable) {
    throw Object.assign(
      new Error(coupon.expired ? "That voucher has expired." : coupon.status !== "active" ? "That voucher is no longer valid." : "That voucher has already been used."),
      { status: 409, code: "VOUCHER_UNAVAILABLE" },
    );
  }
  const { total } = await lessonPaymentLine(accountId, { ...payment, kind: "booking", attendeeId: "" });
  if (total <= 0) throw Object.assign(new Error("There is nothing to pay online for this booking."), { status: 400 });
  const redemption = voucherRedemption(coupon, voucherSaleLines([], { serviceId: payment.serviceId, saleTotal: total }), total, {
    hasClient: canHoldCredit(payment.personId),
  });
  if (redemption.pays <= 0) throw Object.assign(new Error("That voucher can't be used for this booking."), { status: 409, code: "VOUCHER_UNAVAILABLE" });
  return { coupon, total, redemption };
}

/**
 * What the booker's voucher would do, for the screen to show before anything
 * is spent: what it pays, what is left for a card, and whether a card can
 * take that here.
 */
export async function bookerVoucherQuote(accountId: string, payment: BookerVoucherPayment, code: string) {
  if (await bookerVoucherAlreadyPaid(accountId, payment)) return { paid: true as const };
  const { coupon, total, redemption } = await readBookerVoucher(accountId, payment, code);
  const rest = round2(total - redemption.pays);
  return {
    paid: false as const,
    voucher: {
      code: coupon.code,
      pays: redemption.pays,
      rest,
      // The voucher is for this lesson, and pays for it whatever the lesson costs today.
      coversLesson: redemption.coversItem,
      // What stays on an amount voucher afterwards.
      left: round2(coupon.remainingValue - redemption.takes),
      cardForRest: rest > 0 ? Boolean(await cardCanPayRest(accountId)) : false,
    },
  };
}

/**
 * Pay for the booking with the voucher: `paid` when it covered the lesson,
 * else the Stripe page for the rest and the order to ask after.
 */
export async function payBookingWithVoucher(accountId: string, payment: BookerVoucherPayment, code: string, origin: string) {
  // An earlier try the booker left on Stripe's page: closed first, so its
  // voucher value is back and that page can no longer be paid.
  await releaseBookerVoucherOrders(accountId, payment.bookingId);
  if (await bookerVoucherAlreadyPaid(accountId, payment)) return { paid: true, payUrl: "" };
  const { coupon, total, redemption } = await readBookerVoucher(accountId, payment, code);
  const covered = redemption.pays >= total;
  const methods = await listPaymentMethodRows(accountId);
  const methodId = covered
    ? methods.find((entry) => entry.kind === "coupon" && entry.active)?.id || ""
    : await cardCanPayRest(accountId);
  if (!methodId) {
    throw Object.assign(
      new Error(covered
        ? "Vouchers can't be used online for this business right now. Bring it on the day."
        : "This voucher doesn't cover the whole booking, and the rest can't be paid by card here. Bring it on the day."),
      { status: 409, code: "VOUCHER_NEEDS_CARD" },
    );
  }
  // createPosTransaction reserves the voucher before the sale exists, and
  // works out what it pays again from the stored voucher.
  const { transaction } = await createPosTransaction(
    accountId,
    {
      amount: total,
      listedAmount: total,
      description: payment.description,
      paymentMethodId: methodId,
      customerId: payment.personId,
      customerName: payment.name,
      customerEmail: payment.email,
      bookingId: payment.bookingId,
      serviceId: payment.serviceId,
      couponId: coupon.id,
    },
    { online: {} },
  );
  if (transaction.status === "paid") {
    if (payment.email) {
      await sendPosReceipt(accountId, transaction.id, payment.email, `booking-voucher-${transaction.id}`).catch((error) =>
        console.error("billing_api:booking_voucher_receipt_failed", accountId, transaction.id, error),
      );
    }
    return { paid: true, payUrl: "" };
  }
  let session;
  try {
    const branding = await resolveInvoiceBranding(accountId);
    session = await createStripeCheckoutSessionWith(await stripeFor(accountId), {
      // What the voucher left: its slice is already on the sale.
      amount: (await posCardDueCentsFor(accountId, transaction.id)) / 100,
      currency: transaction.currency,
      productName: `${payment.description} - ${branding.businessName}`.slice(0, 250),
      productDescription: "",
      customerEmail: payment.email,
      clientReferenceId: transaction.id,
      metadata: { pos_transaction_id: transaction.id, account_id: accountId, receipt_number: transaction.receiptNumber },
      successUrl: `${origin}/?pay=success`,
      cancelUrl: `${origin}/?pay=cancel`,
      expiresInMinutes: ONLINE_CHECKOUT_MINUTES,
    });
  } catch (error) {
    await voidPendingOnlineSales(accountId, `id=eq.${encodeFilter(transaction.id)}`).catch(() => null);
    throw error;
  }
  await supabase("billing_pos_transactions", {
    method: "PATCH",
    query: `id=eq.${encodeFilter(transaction.id)}&account_id=eq.${encodeFilter(accountId)}`,
    body: { stripe_session_id: session.sessionId, updated_at: nowIso() },
    prefer: "return=minimal",
  });
  return { paid: false, payUrl: session.url, orderId: transaction.id };
}

/** Close this booking's unpaid voucher orders: their Stripe pages, and the voucher value they held. One paid in the meantime is settled instead. */
async function releaseBookerVoucherOrders(accountId: string, bookingId: string) {
  const rows = (await supabase("billing_pos_transactions", {
    query:
      `select=*&account_id=eq.${encodeFilter(accountId)}&source=eq.online&status=eq.pending` +
      `&booking_id=eq.${encodeFilter(bookingId)}&coupon_id=not.is.null`,
  })) as Array<Record<string, unknown>>;
  for (const row of rows) {
    if ((await releasePosCheckout(accountId, row)).state === "succeeded") continue;
    await voidPendingOnlineSales(accountId, `id=eq.${encodeFilter(String(row.id ?? ""))}`);
  }
}

/**
 * The booking page asking after its voucher order: settled if Stripe says the
 * rest was paid, voided (and the voucher given back) if its page closed
 * unpaid. Only answers for an order made for this booking.
 */
export async function confirmBookerVoucherOrder(accountId: string, orderId: string, bookingId: string) {
  const row = await onlineOrderRow(accountId, orderId);
  if (!row || cleanString(row.booking_id, "", 160) !== bookingId) return { closed: false };
  return { closed: (await confirmOnlineOrder(accountId, orderId)).status === "void" };
}

/** How much of each lesson is covered by its players' own share invoices, keyed by booking id. */
async function groupShareTotals(accountId: string, bookingIds: string[]) {
  const totals: Record<string, number> = {};
  for (let index = 0; index < bookingIds.length; index += 200) {
    const prefixes = bookingIds.slice(index, index + 200);
    const filter = prefixes.map((id) => `source_id.like.${encodeURIComponent(`${id.replace(/[,()*]/g, "")}:*`)}`).join(",");
    const shares = await liveGroupShareInvoices(accountId, `or=(${filter})`);
    for (const share of shares) {
      const bookingId = share.sourceId.slice(0, share.sourceId.lastIndexOf(":"));
      totals[bookingId] = round2((totals[bookingId] || 0) + share.amount);
    }
  }
  return totals;
}

/**
 * An invoice paid through its Stripe pay link or checkout, marked paid. Both
 * carry the invoice id in their metadata (createStripePaymentLink copies a
 * link's metadata to the session). Anything else returns null for the next
 * handler to look at.
 */
export async function settleInvoiceCheckoutFromWebhook(accountId: string, session: Record<string, unknown>) {
  const metadata = (session?.metadata || {}) as Record<string, string>;
  const id = cleanString(metadata.invoice_id, "", 160);
  if (!id || metadata.account_id !== accountId) return null;
  if (session.payment_status !== "paid") return { ignored: "not_paid", invoice: id };
  const [row] = (await supabase("billing_invoices", {
    query: `select=id,status,total,amount_paid,stripe_payment_intent_id&id=eq.${encodeFilter(id)}&account_id=eq.${encodeFilter(accountId)}&limit=1`,
  })) as Array<Record<string, unknown>>;
  if (!row) return { ignored: "unknown_invoice", invoice: id };
  const paymentIntent = String(session.payment_intent || "");
  // Stripe delivers at least once, and a part payment leaves the invoice
  // open: the same payment arriving again must not be counted twice.
  if (paymentIntent && row.stripe_payment_intent_id === paymentIntent) return { invoice: id, alreadySettled: String(row.status) };
  // Stripe delivers at least once: an invoice already settled stays as it is.
  if (row.status === "paid" || row.status === "void") return { invoice: id, alreadySettled: row.status };
  const paid = round2((Number(row.amount_paid) || 0) + (Number(session.amount_total) || 0) / 100);
  // A payment for less than the invoice -- a quote's deposit -- is recorded
  // and the invoice stays open for the rest. Its stored pay link was for an
  // amount that is no longer what is owed, so the next send mints a new one.
  if (paid < (Number(row.total) || 0) - 0.005) {
    await supabase("billing_invoices", {
      method: "PATCH",
      query: `id=eq.${encodeFilter(id)}&account_id=eq.${encodeFilter(accountId)}`,
      body: {
        amount_paid: paid,
        payment_link_url: null,
        payment_link_id: null,
        ...(/^pi_[A-Za-z0-9]+$/.test(paymentIntent) ? { stripe_payment_intent_id: paymentIntent } : {}),
        updated_at: nowIso(),
      },
      prefer: "return=minimal",
    });
    return { invoice: id, paid, partial: true };
  }
  await updateInvoiceStatus(
    accountId,
    id,
    { status: "paid", amountPaid: Math.min(paid, Number(row.total) || paid) },
    paymentIntent,
  );
  await tellBookerAShareIsPaid(accountId, id);
  // A hire's card payment carries its bond as well as its invoice: the bond is
  // now held, in this payment, which is what it will be refunded from.
  const hireBookingId = cleanString(metadata.hire_booking_id, "", 80);
  if (hireBookingId && /^pi_[A-Za-z0-9]+$/.test(paymentIntent)) await markHireBondHeld(accountId, hireBookingId, paymentIntent);
  return { invoice: id, paid };
}

/**
 * A friend's share of a custom group just got paid: the booker hears about it.
 * Only after the invoice is marked paid, and never in a way that can fail the
 * settlement -- Stripe would redeliver, and the invoice is already right.
 */
async function tellBookerAShareIsPaid(accountId: string, invoiceId: string) {
  try {
    const [line] = (await supabase("billing_invoice_items", {
      query: `select=source_id,line_total&account_id=eq.${encodeFilter(accountId)}&invoice_id=eq.${encodeFilter(invoiceId)}&source_type=eq.group_share&limit=1`,
    })) as Array<Record<string, unknown>>;
    const sourceId = String(line?.source_id ?? "");
    const split = sourceId.lastIndexOf(":");
    if (split <= 0) return;
    const { notifyGroupSharePaid } = await import("./notification-engine.mts");
    await notifyGroupSharePaid({
      accountId,
      bookingId: sourceId.slice(0, split),
      attendeeId: sourceId.slice(split + 1),
      amount: Number(line?.line_total) || 0,
      invoiceId,
    });
  } catch (error) {
    console.error("billing_api:group_share_paid_notice_failed", accountId, invoiceId, error);
  }
}

async function invoicePdfResponse(accountId: string, id: string) {
  const invoice = await getInvoiceWithItems(accountId, id);
  if (!invoice) return json({ error: "not_found", message: "Invoice not found." }, 404);
  const branding = await resolveInvoiceBranding(accountId);
  const pdf = await renderInvoicePdf(invoice, branding);
  return new Response(Buffer.from(pdf), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${pdfFilename(invoice)}"`,
      "Cache-Control": "no-store",
    },
  });
}

// Accountant-facing PDF of the financial summary. Uses the same branding +
// pdf-lib helpers as the invoice PDF so it looks like it came from the same
// business, but lays out summary tables instead of line items.
// The report itself -- which tables, which rows -- is the document the app's
// preview shows (reportDocument.ts), so the PDF is the preview on paper.
// The query passes the sections to include; absent = all, "none" = empty.
// The report's wording on the server: the English as written, with its
// {placeholders} filled in.
const plainReportText: Translate = (label, values) =>
  label.replace(/\{(\w+)\}/g, (match, name) => (values && name in values ? String(values[name]) : match));

function parseReportSections(url: URL): Set<ReportSectionKey> {
  const raw = url.searchParams.get("sections");
  if (raw === null) return new Set(ALL_REPORT_SECTIONS);
  if (raw === "none" || raw.trim() === "") return new Set();
  const valid = new Set<string>(ALL_REPORT_SECTIONS);
  return new Set(raw.split(",").map((key) => key.trim()).filter((key) => valid.has(key)) as ReportSectionKey[]);
}

function parseExcludedCategories(url: URL): Set<string> {
  const raw = url.searchParams.get("excludeCategories");
  if (!raw) return new Set();
  return new Set(raw.split(",").map((id) => id.trim()).filter(Boolean));
}

export async function renderReportPdf(
  summary: ReportSummary,
  branding: InvoiceBranding,
  sections: Set<ReportSectionKey> = new Set(ALL_REPORT_SECTIONS),
  excludedCategories: Set<string> = new Set(),
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);

  const pageWidth = 595.28;
  const pageHeight = 841.89;
  const margin = 50;
  const contentRight = pageWidth - margin;
  const currency = summary.currency || branding.currency;
  const money = (value: number) => formatMoney(value, currency);

  const ink = rgb(0.11, 0.13, 0.16);
  const muted = rgb(0.42, 0.45, 0.5);
  const hair = rgb(0.82, 0.84, 0.87);
  const brandReadable = colorLuminance(branding.primaryColor) < 0.72;
  const brand = brandReadable ? hexToRgb(branding.primaryColor) : hexToRgb(branding.accentColor);

  const logo = await embedLogo(pdf, branding.logoDataUrl);
  let logoW = 0;
  let logoH = 0;
  if (logo) {
    const scale = Math.min(44 / logo.height, 150 / logo.width, 1);
    logoW = logo.width * scale;
    logoH = logo.height * scale;
  }

  let page = pdf.addPage([pageWidth, pageHeight]);
  let y = pageHeight - margin;

  // The standard PDF fonts only encode WinAnsi (Latin-1). A customer or
  // category name they cannot draw has those characters swapped for "?"
  // rather than failing the whole report.
  const drawable = (value: unknown) => {
    const raw = String(value ?? "");
    try {
      font.widthOfTextAtSize(raw, 10);
      return raw;
    } catch {
      return [...raw]
        .map((char) => {
          try {
            font.widthOfTextAtSize(char, 10);
            return char;
          } catch {
            return "?";
          }
        })
        .join("");
    }
  };
  const text = (value: unknown, x: number, yy: number, opts: { size?: number; bold?: boolean; color?: ReturnType<typeof rgb> } = {}) => {
    page.drawText(drawable(value), { x, y: yy, size: opts.size ?? 10, font: opts.bold ? bold : font, color: opts.color ?? ink });
  };
  const textRight = (value: string, xRight: number, yy: number, opts: { size?: number; bold?: boolean; color?: ReturnType<typeof rgb> } = {}) => {
    const size = opts.size ?? 10;
    const usedFont = opts.bold ? bold : font;
    text(value, xRight - usedFont.widthOfTextAtSize(drawable(value), size), yy, opts);
  };
  // Shortens a value with "..." until it fits the width it is given.
  const fitText = (value: string, width: number, opts: { size?: number; bold?: boolean }) => {
    const usedFont = opts.bold ? bold : font;
    let out = drawable(value);
    if (usedFont.widthOfTextAtSize(out, opts.size ?? 10) <= width) return out;
    while (out.length > 1 && usedFont.widthOfTextAtSize(`${out}...`, opts.size ?? 10) > width) out = out.slice(0, -1);
    return `${out}...`;
  };
  const hrule = (yy: number) => {
    page.drawLine({ start: { x: margin, y: yy }, end: { x: contentRight, y: yy }, thickness: 1, color: hair });
  };
  const ensureSpace = (needed: number) => {
    if (y - needed >= margin) return;
    page = pdf.addPage([pageWidth, pageHeight]);
    y = pageHeight - margin;
  };
  // Section heading, shared by every table below.
  const heading = (label: string) => {
    ensureSpace(40);
    y -= 6;
    text(label.toUpperCase(), margin, y, { size: 9, bold: true, color: muted });
    y -= 8;
    hrule(y);
    y -= 16;
  };

  // Header.
  const headerTop = y;
  if (logo) page.drawImage(logo, { x: margin, y: headerTop - logoH, width: logoW, height: logoH });
  const nameX = logo ? margin + logoW + 12 : margin;
  const nameY = logo ? headerTop - logoH / 2 - 6 : headerTop - 4;
  text(summary.businessName || branding.businessName, nameX, nameY, { size: 16, bold: true });
  textRight("FINANCIAL REPORT", contentRight, headerTop - 4, { size: 15, bold: true, color: brand });
  y = headerTop - Math.max(logoH, 22) - 8;
  textRight(`${summary.rangeStart} to ${summary.rangeEnd} · ${summary.basis === "bank" ? `Money in the bank${summary.stripePayouts.gross ? ", Stripe before fees" : ""}` : summary.basis === "payment" ? "Payment received date" : "Invoice date"}`, contentRight, y, { size: 9, color: muted });
  if (branding.taxNumber) text(`${branding.taxName} No: ${branding.taxNumber}`, margin, y, { size: 9, color: muted });
  y -= 13;
  textRight(`Generated ${String(summary.generatedAt).slice(0, 10)}`, contentRight, y, { size: 9, color: muted });
  y -= 10;
  page.drawLine({ start: { x: margin, y }, end: { x: contentRight, y }, thickness: 1.6, color: brand });
  y -= 20;

  // Filtered-report annotation, so an exported PDF is never mistaken for the
  // full picture when expense categories have been excluded.
  if (summary.expenses.excludedCategoryNames.length) {
    ensureSpace(20);
    text(`Filtered — expenses exclude: ${summary.expenses.excludedCategoryNames.join(", ")}`, margin, y, {
      size: 9,
      bold: true,
      color: rgb(0.72, 0.13, 0.13),
    });
    y -= 18;
  }

  // The tables. Number columns sit right-aligned in fixed widths from the
  // right edge; the text columns share what is left.
  const report = buildReportDocument(summary, [...sections], [...excludedCategories], plainReportText);
  for (const table of report.tables) {
    heading(table.title);
    if (!table.rows.length) {
      ensureSpace(16);
      text(report.emptyText, margin, y, { color: muted });
      y -= 22;
      continue;
    }
    const widths = table.columns.map((column) => (column.kind === "money" ? 95 : column.kind === "count" ? 75 : 0));
    const textColumns = widths.filter((width) => width === 0).length;
    const textWidth = (contentRight - margin - widths.reduce((sum, width) => sum + width, 0)) / Math.max(1, textColumns);
    const drawCells = (cells: Array<string | number>, opts: { size?: number; bold?: boolean; color?: ReturnType<typeof rgb> }) => {
      let x = margin;
      cells.forEach((cell, index) => {
        const column = table.columns[index];
        const width = widths[index] || textWidth;
        if (column.kind === "text") text(fitText(String(cell), width - 8, opts), x, y, opts);
        else textRight(column.kind === "money" && typeof cell === "number" ? money(cell) : String(cell), x + width, y, opts);
        x += width;
      });
    };
    if (table.columns.length > 2) {
      ensureSpace(32);
      drawCells(table.columns.map((column) => column.label), { size: 8, bold: true, color: muted });
      y -= 14;
    }
    for (const line of table.rows) {
      ensureSpace(16);
      if (line.bold) hrule(y + 11);
      drawCells(line.cells, { size: 10, bold: line.bold });
      y -= 16;
    }
    y -= 6;
  }

  if (branding.footerText) {
    ensureSpace(24);
    y -= 8;
    text(branding.footerText, margin, y, { size: 8, color: muted });
  }

  return pdf.save();
}

// The report on show, emailed as an attachment in the format asked for. Built
// here from the same query the PDF route reads, never from a file the browser
// sends, so what is attached is always the business's own figures.
async function emailReport(accountId: string, url: URL, body: Record<string, unknown>) {
  const to = cleanString(body?.to, "", 180).toLowerCase();
  if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
    throw Object.assign(new Error("Enter a valid email address."), { status: 400, code: "MISSING_RECIPIENT" });
  }
  const format = REPORT_FORMATS.find((option) => option === body?.format);
  if (!format) throw Object.assign(new Error("Choose PDF, CSV or spreadsheet."), { status: 400, code: "BAD_FORMAT" });

  const summary = await buildReportSummary(accountId, url);
  const branding = await resolveInvoiceBranding(accountId);
  const sections = parseReportSections(url);
  const excludedCategories = parseExcludedCategories(url);
  const report = buildReportDocument(summary, [...sections], [...excludedCategories], plainReportText);
  const file =
    format === "pdf"
      ? Buffer.from(await renderReportPdf(summary, branding, sections, excludedCategories))
      : format === "csv"
        ? Buffer.from(reportDocumentCsv(report), "utf8")
        : Buffer.from(reportDocumentXlsx(report));

  const businessName = summary.businessName || branding.businessName;
  const range = `${summary.rangeStart} to ${summary.rangeEnd}`;
  const line = `The financial report for ${businessName}, ${range}, is attached.`;
  const result = await deliverEmail({
    accountId,
    to,
    subject: `Financial report ${range} - ${businessName}`,
    text: line,
    html: `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#1a1c1f"><p style="margin:0">${escapeHtml(line)}</p></div>`,
    replyTo: branding.contactEmail || undefined,
    idempotencyKey: `report-${accountId}-${to}-${Date.now()}`,
    attachments: [{ filename: reportFileName(report, format), content: file.toString("base64") }],
  });
  if (!result.sent) {
    if (result.reason === "missing_resend_key") {
      throw Object.assign(new Error("Email sending is not configured (missing RESEND_API_KEY)."), {
        status: 503,
        code: "EMAIL_NOT_CONFIGURED",
      });
    }
    throw Object.assign(new Error(`The report could not be sent (${result.reason}).`), { status: 502, code: "EMAIL_SEND_FAILED" });
  }
  return { sent: true, to };
}

async function reportPdfResponse(accountId: string, url: URL) {
  const summary = await buildReportSummary(accountId, url);
  const branding = await resolveInvoiceBranding(accountId);
  const pdf = await renderReportPdf(summary, branding, parseReportSections(url), parseExcludedCategories(url));
  return new Response(Buffer.from(pdf), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="financial-report-${summary.rangeStart}-to-${summary.rangeEnd}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}

// --- POS (point of sale) ------------------------------------------------------
// A POS sale is money taken at the counter. It is deliberately NOT an invoice:
// separate table, separate receipt series (POS-0001), never summed into invoice
// revenue, A/R aging or the invoice reports. The same lesson can be both paid
// at the counter and pulled onto an invoice, so any shared numbering would
// double-count. Keeping the two apart at the table level is what makes that
// impossible rather than merely unlikely.

const POS_RECEIPT_PREFIX = "POS";

// Seeded once per account the first time the methods are read. Clarity Pay is
// the Stripe-backed method and is the only one the UI treats specially; the
// rest are ordinary manual methods the coach can rename, reorder or retire.
const DEFAULT_PAYMENT_METHODS = [
  { name: "Clarity Pay", kind: "clarity_pay", settles_immediately: true, sort_order: 10 },
  { name: "Cash", kind: "custom", settles_immediately: true, sort_order: 20 },
  { name: "Eftpos", kind: "custom", settles_immediately: true, sort_order: 30 },
  { name: "On account", kind: "custom", settles_immediately: false, sort_order: 40 },
  // The method a sale lands on when a voucher covered the whole thing. What
  // makes it a coupon payment in the numbers is still
  // billing_pos_transactions.coupon_amount, which posSummary nets off so the
  // cash drawer never appears to hold voucher money; the kind is so the till
  // can find it without trusting a name.
  { name: "Coupon", kind: "coupon", settles_immediately: true, sort_order: 50 },
];

// The method a lesson lands on when a pass covered it. Unlike the rest of this
// list it is not something a coach rings up: the Passes block in the checkout
// selects it, and the sale it produces is always 0 with listed_amount carrying
// what the lesson would have cost.
const PASS_METHOD = {
  name: "Pass",
  kind: "pass",
  settles_immediately: true,
  sort_order: 60,
};

/**
 * Make sure this account has the Pass method.
 *
 * The seed above only runs when an account has *no* payment methods at all, so
 * a method added to that list later never reaches an account that already has
 * one -- which is every account by now. The Coupon method had the same gap and
 * is topped up the same way, by ensureCouponPaymentMethod below.
 *
 * Passes cannot be spent without this row, so it is topped up explicitly rather
 * than left to a seed that will not fire.
 */
async function ensurePassPaymentMethod(accountId: string, rows: Record<string, unknown>[]) {
  if (rows.some((row) => row.kind === "pass")) return rows;
  const row = {
    id: randomUUID(),
    account_id: accountId,
    ...PASS_METHOD,
    active: true,
    created_at: nowIso(),
    updated_at: nowIso(),
  };
  try {
    await supabase("billing_payment_methods", { method: "POST", body: [row], prefer: "return=minimal" });
    return [...rows, row];
  } catch (error) {
    // Another request got there first. Its row is just as good as ours.
    if ((error as { supabaseStatus?: number })?.supabaseStatus !== 409) throw error;
    return supabase("billing_payment_methods", {
      query: `select=*&account_id=eq.${encodeFilter(accountId)}&order=sort_order.asc,name.asc`,
    });
  }
}

const COUPON_METHOD = {
  name: "Coupon",
  kind: "coupon",
  settles_immediately: true,
  sort_order: 50,
};

/**
 * Make sure this account has the Coupon method.
 *
 * Pressing "Pay with coupon" has to land a sale somewhere, and without this row
 * a sale settled entirely by a voucher was recorded under whichever method the
 * coach happened to tap -- usually Cash, which then over-reported the drawer.
 * An older account may hold the row under the old `custom` kind (the migration
 * re-kinds those); anything else gets one.
 */
async function ensureCouponPaymentMethod(accountId: string, rows: Record<string, unknown>[]) {
  if (rows.some((row) => row.kind === "coupon")) return rows;
  const row = {
    id: randomUUID(),
    account_id: accountId,
    ...COUPON_METHOD,
    active: true,
    created_at: nowIso(),
    updated_at: nowIso(),
  };
  try {
    await supabase("billing_payment_methods", { method: "POST", body: [row], prefer: "return=minimal" });
    return [...rows, row];
  } catch (error) {
    if ((error as { supabaseStatus?: number })?.supabaseStatus !== 409) throw error;
    return supabase("billing_payment_methods", {
      query: `select=*&account_id=eq.${encodeFilter(accountId)}&order=sort_order.asc,name.asc`,
    });
  }
}

function paymentMethodKind(value: unknown) {
  return value === "clarity_pay" || value === "pass" || value === "coupon" ? String(value) : "custom";
}

function paymentMethodRowToApi(row: Record<string, unknown>) {
  return {
    id: String(row.id ?? ""),
    name: String(row.name ?? ""),
    kind: paymentMethodKind(row.kind),
    settlesImmediately: row.settles_immediately !== false,
    sortOrder: Number(row.sort_order) || 0,
    active: row.active !== false,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// Only custom methods are editable. The Clarity Pay row is created by the seed
// and its kind is fixed: a manual method that claimed to be Stripe-backed (or
// the reverse) would silently take payments through the wrong path.
function cleanPaymentMethodPayload(raw: Record<string, unknown>) {
  return {
    name: cleanString(raw?.name, "", 60),
    settles_immediately: raw?.settlesImmediately !== false,
    sort_order: Math.round(cleanNumber(raw?.sortOrder, 100, { min: 0, max: 9999 })),
    active: raw?.active !== false,
  };
}

export async function listPaymentMethods(accountId: string) {
  const [paymentMethods, stripeConnection] = await Promise.all([
    listPaymentMethodRows(accountId),
    accountStripeConnection(accountId),
  ]);
  return {
    paymentMethods,
    // The Clarity Pay row is seeded for every account whether or not Stripe is
    // wired up, so its presence proves nothing. This is the real answer, and it
    // is what decides whether "Include payment link" arrives ticked.
    clarityPayConfigured: stripeCredentialStatus(stripeConnection).configured,
  };
}

// The methods alone. Recording a sale only needs to find the one it was paid
// by, so it skips the Stripe settings read the list screen needs.
async function listPaymentMethodRows(accountId: string) {
  let rows = await supabase("billing_payment_methods", {
    query: `select=*&account_id=eq.${encodeFilter(accountId)}&order=sort_order.asc,name.asc`,
  });
  if (!rows.length) {
    const seeded = DEFAULT_PAYMENT_METHODS.map((method) => ({
      id: randomUUID(),
      account_id: accountId,
      ...method,
      active: true,
      created_at: nowIso(),
      updated_at: nowIso(),
    }));
    try {
      await supabase("billing_payment_methods", { method: "POST", body: seeded, prefer: "return=minimal" });
      rows = seeded;
    } catch (error) {
      // A 409 means a concurrent request seeded them first - re-read rather
      // than fail the page load.
      if ((error as { supabaseStatus?: number })?.supabaseStatus !== 409) throw error;
      rows = await supabase("billing_payment_methods", {
        query: `select=*&account_id=eq.${encodeFilter(accountId)}&order=sort_order.asc,name.asc`,
      });
    }
  }
  rows = await ensurePassPaymentMethod(accountId, rows);
  rows = await ensureCouponPaymentMethod(accountId, rows);
  return rows.map(paymentMethodRowToApi);
}

async function createPaymentMethod(accountId: string, body: Record<string, unknown>) {
  const clean = cleanPaymentMethodPayload(body);
  if (!clean.name) throw Object.assign(new Error("Payment method name is required."), { status: 400 });
  const row = { id: randomUUID(), account_id: accountId, kind: "custom", ...clean, created_at: nowIso(), updated_at: nowIso() };
  try {
    await supabase("billing_payment_methods", { method: "POST", body: [row], prefer: "return=minimal" });
  } catch (error) {
    if ((error as { supabaseStatus?: number })?.supabaseStatus === 409) {
      throw Object.assign(new Error(`"${clean.name}" already exists.`), { status: 409, code: "PAYMENT_METHOD_EXISTS" });
    }
    throw error;
  }
  return { paymentMethod: paymentMethodRowToApi(row) };
}

async function updatePaymentMethod(accountId: string, id: string, body: Record<string, unknown>) {
  const clean = cleanPaymentMethodPayload(body);
  if (!clean.name) throw Object.assign(new Error("Payment method name is required."), { status: 400 });
  const rows = await supabase("billing_payment_methods", {
    method: "PATCH",
    query: `id=eq.${encodeFilter(id)}&account_id=eq.${encodeFilter(accountId)}`,
    body: { ...clean, updated_at: nowIso() },
    prefer: "return=representation",
  });
  if (!rows.length) throw Object.assign(new Error("Payment method not found."), { status: 404 });
  return { paymentMethod: paymentMethodRowToApi(rows[0]) };
}

// Every lesson a sale paid for. Older rows only have booking_id; newer ones
// carry the full list in booking_ids with the first of them mirrored into
// booking_id, so the union is right for both.
function posBookingIds(row: Record<string, unknown>) {
  const list = Array.isArray(row.booking_ids) ? (row.booking_ids as unknown[]).map((id) => String(id ?? "")) : [];
  const first = String(row.booking_id ?? "");
  return [...new Set([first, ...list].filter(Boolean))];
}

function cleanBookingIds(body: Record<string, unknown>) {
  const list = Array.isArray(body?.bookingIds) ? (body.bookingIds as unknown[]) : [];
  return [
    ...new Set(
      [body?.bookingId, ...list].map((id) => cleanString(id, "", 160)).filter(Boolean),
    ),
  ].slice(0, 50);
}

function posRowToApi(row: Record<string, unknown>) {
  return {
    id: String(row.id ?? ""),
    receiptNumber: String(row.receipt_number ?? ""),
    status: String(row.status ?? "paid"),
    paymentMethodId: String(row.payment_method_id ?? ""),
    paymentMethodName: String(row.payment_method_name ?? ""),
    paymentMethodKind: paymentMethodKind(row.payment_method_kind),
    description: String(row.description ?? ""),
    amount: Number(row.amount) || 0,
    listedAmount: row.listed_amount === null || row.listed_amount === undefined ? null : Number(row.listed_amount),
    currency: String(row.currency ?? "NZD"),
    customerId: String(row.customer_id ?? ""),
    customerName: String(row.customer_name ?? ""),
    customerEmail: String(row.customer_email ?? ""),
    bookingId: String(row.booking_id ?? ""),
    bookingIds: posBookingIds(row),
    source: String(row.source ?? "counter"),
    note: String(row.note ?? ""),
    couponId: String(row.coupon_id ?? ""),
    couponAmount: Number(row.coupon_amount) || 0,
    // How the card part arrived (QR page, Tap to Pay). Empty for manual methods
    // and for sales settled before channels were recorded.
    paymentChannel: String(row.payment_channel ?? ""),
    // True once the card money has gone back through Stripe (refunded from
    // Clarity). A sale only marked refunded, with no card behind it, is false.
    cardRefunded: Boolean(row.stripe_refund_id),
    // An online order with something to post: what was charged for it, and
    // where Stripe's page was told to send it.
    shippingAmount: Number(row.shipping_amount) || 0,
    shippingAddress: String(row.shipping_address ?? ""),
    paidAt: String(row.paid_at ?? ""),
    createdAt: String(row.created_at ?? ""),
    updatedAt: String(row.updated_at ?? ""),
  };
}

// Same "highest existing number wins" approach as invoice numbering, computed
// in JS so a 5-digit receipt doesn't lose to a zero-padded 4-digit one. Reads
// only the POS table, so the two series can never collide or influence each
// other.
async function nextReceiptNumber(accountId: string) {
  const rows = (await supabase("billing_pos_transactions", {
    query:
      `select=receipt_number&account_id=eq.${encodeFilter(accountId)}` +
      `&receipt_number=like.${encodeFilter(`${POS_RECEIPT_PREFIX}-*`)}&limit=100000`,
  })) as Array<{ receipt_number?: string }>;
  let highest = 0;
  for (const row of rows) {
    const match = new RegExp(`^${POS_RECEIPT_PREFIX}-(\\d+)$`).exec(cleanString(row?.receipt_number, "", 60));
    const sequence = match ? Number(match[1]) : NaN;
    if (Number.isFinite(sequence) && sequence > highest) highest = sequence;
  }
  const sequence = highest + 1;
  return { sequence, receiptNumber: `${POS_RECEIPT_PREFIX}-${String(sequence).padStart(4, "0")}` };
}

// --- POS line items + stock ---------------------------------------------------
// A counter sale can be several products at once. The item rows snapshot name,
// SKU and unit price, so a receipt keeps saying what was sold even after the
// product is renamed, repriced or retired.

function posItemRowToApi(row: Record<string, unknown>) {
  return {
    id: String(row.id ?? ""),
    productId: String(row.product_id ?? ""),
    name: String(row.name ?? ""),
    sku: String(row.sku ?? ""),
    quantity: Number(row.quantity) || 0,
    unitPrice: Number(row.unit_price) || 0,
    lineTotal: Number(row.line_total) || 0,
    // Percent, as sold. null on a lesson line: the business's own rate applies.
    taxRate: row.tax_rate === null || row.tax_rate === undefined ? null : Number(row.tax_rate) || 0,
  };
}

async function posItemsForTransactions(accountId: string, transactionIds: string[]) {
  const grouped: Record<string, ReturnType<typeof posItemRowToApi>[]> = {};
  if (!transactionIds.length) return grouped;
  // Same batching ceiling as the booking-link lookups: a query string is not an
  // unbounded place to put ids.
  for (let index = 0; index < transactionIds.length; index += 150) {
    const batch = transactionIds.slice(index, index + 150);
    const list = batch.map((id) => `"${id.replace(/"/g, "")}"`).join(",");
    const rows = await supabase("billing_pos_transaction_items", {
      query:
        `select=*&account_id=eq.${encodeFilter(accountId)}` +
        `&transaction_id=in.(${encodeURIComponent(list)})&order=created_at.asc`,
    });
    for (const row of rows as Array<Record<string, unknown>>) {
      const key = String(row.transaction_id ?? "");
      (grouped[key] ||= []).push(posItemRowToApi(row));
    }
  }
  return grouped;
}

// Turns the basket sent by the checkout modal into rows we are willing to
// store: every line has to name a product that belongs to this account, and the
// prices are re-read from the product rather than trusted from the client.
async function resolvePosItems(accountId: string, raw: unknown) {
  if (!Array.isArray(raw) || !raw.length) return [];
  const requested = raw.slice(0, 50).map((entry) => {
    const line = (entry || {}) as Record<string, unknown>;
    return {
      productId: cleanString(line.productId, "", 160),
      quantity: Math.round(cleanNumber(line.quantity, 1, { min: 1, max: 9999 })),
      // A price may be overridden at the counter, but only downward-or-upward
      // as an explicit number; an absent one falls back to the list price. A
      // null has to count as absent - it used to fall through and sell the line
      // for zero.
      unitPrice:
        line.unitPrice === undefined || line.unitPrice === null || line.unitPrice === ""
          ? null
          : round2(cleanNumber(line.unitPrice, 0, { min: 0 })),
      // An online order names which option of a product was bought (a size, a
      // pack). It rides on the line's name, so the receipt and the sale say it.
      variant: cleanString(line.variant, "", 80),
    };
  });

  const ids = [...new Set(requested.map((line) => line.productId).filter(Boolean))];
  if (!ids.length) throw Object.assign(new Error("A sale item must name a product."), { status: 400 });

  // A basket can mix a glove with a lesson, and the two are stored in different
  // places, so each id is looked up against the source its prefix names.
  const productIds = ids.filter((id) => !id.startsWith(LESSON_ITEM_PREFIX));
  const byId = new Map<string, { name: string; price: number; sku: string; trackStock: boolean; isVoucher: boolean; taxRate: number | null }>();

  if (productIds.length) {
    const list = productIds.map((id) => `"${id.replace(/"/g, "")}"`).join(",");
    const rows = await supabase("billing_products_services", {
      query: `select=*&account_id=eq.${encodeFilter(accountId)}&id=in.(${encodeURIComponent(list)})`,
    });
    for (const row of rows as Array<Record<string, unknown>>) {
      byId.set(String(row.id ?? ""), {
        name: String(row.name ?? ""),
        price: round2(Number(row.default_price) || 0),
        sku: String(row.sku ?? ""),
        trackStock: row.track_stock === true,
        isVoucher: row.is_voucher === true,
        taxRate: Number(row.tax_rate) || 0,
      });
    }
  }

  if (ids.length > productIds.length) {
    const { taxRate } = await resolveReportTaxConfig(accountId);
    for (const item of await lessonTypeItems(accountId, taxRate)) {
      // A lesson has no shelf and issues no voucher, so nothing here can move
      // stock or mint a coupon.
      // No rate of its own either: a lesson is taxed at the business's rate.
      byId.set(item.id, { name: item.name, price: item.price, sku: "", trackStock: false, isVoucher: false, taxRate: null });
    }
  }

  return requested.map((line) => {
    const product = byId.get(line.productId);
    if (!product) throw Object.assign(new Error("One of the items is no longer available."), { status: 400 });
    const unitPrice = line.unitPrice === null ? product.price : line.unitPrice;
    return {
      productId: line.productId,
      name: line.variant ? `${product.name} - ${line.variant}` : product.name,
      sku: product.sku,
      trackStock: product.trackStock,
      isVoucher: product.isVoucher,
      taxRate: product.taxRate,
      quantity: line.quantity,
      unitPrice,
      lineTotal: round2(unitPrice * line.quantity),
    };
  });
}

type ResolvedPosItem = Awaited<ReturnType<typeof resolvePosItems>>[number];

async function insertPosItems(accountId: string, transactionId: string, items: ResolvedPosItem[]) {
  if (!items.length) return;
  await supabase("billing_pos_transaction_items", {
    method: "POST",
    prefer: "return=minimal",
    body: items.map((item) => ({
      id: randomUUID(),
      account_id: accountId,
      transaction_id: transactionId,
      product_id: item.productId,
      name: item.name,
      sku: item.sku || null,
      quantity: item.quantity,
      unit_price: item.unitPrice,
      line_total: item.lineTotal,
      tax_rate: item.taxRate,
      created_at: nowIso(),
    })),
  });
}

// Move a sale's stock exactly once, in either direction.
//
// The guard is the stock_applied flag on the transaction, not its status: a
// sale can go paid -> refunded -> paid, and each hop has to move stock once. The
// flag is flipped with a conditional PATCH (`stock_applied=is.false`), so two
// requests arriving together produce one winner - the loser gets no rows back
// and does nothing.
type StockLine = { productId: string; quantity: number };

async function movePosStock(
  accountId: string,
  transactionId: string,
  direction: "apply" | "reverse",
  knownItems?: StockLine[],
) {
  const applying = direction === "apply";
  const known = knownItems ? await withBundleProducts(accountId, knownItems) : undefined;
  // A sale of lessons only (or no basket at all, which is every Eftpos lesson
  // checkout) has nothing on a shelf, so there is no flag worth claiming and no
  // second read of items the caller already holds.
  if (known && !known.some(stockMovable)) return;
  const claimed = await supabase("billing_pos_transactions", {
    method: "PATCH",
    query:
      `id=eq.${encodeFilter(transactionId)}&account_id=eq.${encodeFilter(accountId)}` +
      `&stock_applied=is.${applying ? "false" : "true"}`,
    body: { stock_applied: applying, updated_at: nowIso() },
    prefer: "return=representation",
  });
  if (!claimed.length) return;

  const items =
    known || (await withBundleProducts(accountId, (await posItemsForTransactions(accountId, [transactionId]))[transactionId] || []));
  for (const item of items) {
    if (!stockMovable(item)) continue;
    const delta = applying ? -item.quantity : item.quantity;
    try {
      // Returns null when the product stopped tracking stock (or was deleted),
      // in which case there is nothing to record.
      const resultingLevel = await adjustStockLevel(accountId, item.productId, delta);
      if (resultingLevel === null) continue;
      await writeStockMovement(accountId, item.productId, {
        delta,
        resultingLevel,
        kind: applying ? "sale" : "sale_reversal",
        posTransactionId: transactionId,
      });
    } catch (error) {
      // A stock write must never fail the sale itself - the money is already
      // taken. Log it and carry on; a stocktake corrects the count.
      console.error("billing_api:stock_move_failed", transactionId, item.productId, error);
    }
  }
}

// A bundle hands over the products in it, so they leave the shelf (and come
// back on a refund) exactly as if each had been rung up on its own. A refund
// reads the bundle as it is now, so editing a bundle between the sale and the
// refund returns what the bundle holds today.
async function withBundleProducts(accountId: string, items: StockLine[]): Promise<StockLine[]> {
  if (!items.some((item) => item.productId.startsWith(LESSON_ITEM_PREFIX))) return items;
  const templates = await passTemplatesForAccount(accountId);
  const products: StockLine[] = [];
  for (const item of items) {
    if (!item.productId.startsWith(LESSON_ITEM_PREFIX)) continue;
    const bundle = templates.find((entry) => entry.serviceId === item.productId.slice(LESSON_ITEM_PREFIX.length));
    for (const line of bundle?.bundleItems || []) {
      if (line.kind === "product") products.push({ productId: line.id, quantity: line.quantity * item.quantity });
    }
  }
  return [...items, ...products];
}

// A lesson has no shelf. The RPC would return null for it anyway, but asking is
// a round-trip per lesson line on every sale.
function stockMovable(item: StockLine) {
  return Boolean(item.productId && item.quantity) && !item.productId.startsWith(LESSON_ITEM_PREFIX);
}

async function syncPosStock(accountId: string, transactionId: string, status: string, knownItems?: StockLine[]) {
  await movePosStock(accountId, transactionId, status === "paid" ? "apply" : "reverse", knownItems);
}

async function listPosTransactions(accountId: string, url: URL) {
  const limit = Math.max(1, Math.min(500, cleanNumber(url.searchParams.get("limit"), 100)));
  const from = cleanString(url.searchParams.get("from"), "", 20);
  const to = cleanString(url.searchParams.get("to"), "", 20);
  // customerId narrows both sources to one client (the profile Transactions tab).
  const customerId = cleanString(url.searchParams.get("customerId"), "", 160);
  const filters = [`account_id=eq.${encodeFilter(accountId)}`];
  // created_at is a timestamp; widen a bare date bound to cover the whole day.
  if (from) filters.push(`created_at=gte.${encodeFilter(`${from}T00:00:00.000Z`)}`);
  if (to) filters.push(`created_at=lte.${encodeFilter(`${to}T23:59:59.999Z`)}`);
  if (customerId) filters.push(`customer_id=eq.${encodeFilter(customerId)}`);
  const rows = await supabase("billing_pos_transactions", {
    query: `select=*&${filters.join("&")}&order=created_at.desc&limit=${limit}`,
  });
  const transactions = rows.map(posRowToApi);
  const [itemsByTransaction, vouchersBySale] = await Promise.all([
    posItemsForTransactions(accountId, transactions.map((entry) => entry.id)),
    vouchersForSales(accountId, transactions),
  ]);
  const counter = transactions.map((entry) => ({
    ...entry,
    items: itemsByTransaction[entry.id] || [],
    vouchers: vouchersBySale[entry.id] || [],
  }));
  const optix = await listOptixPosRecords(accountId, { from, to, limit, customerId });
  // Newest first across both sources, held to the same limit as before.
  const merged = [...counter, ...optix]
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .slice(0, limit);
  return { transactions: merged };
}

// Optix lesson-pass sales, merged into the POS list as read-only records.
//
// They live in optix_pass_purchases (written by the Optix webhook), not in
// billing_pos_transactions: the money was taken inside Optix, not at the till,
// so they consume no POS receipt number and get no Mark paid / Refund actions
// (source "optix" is what the frontend gates on). The receipt column shows the
// Optix sale number instead (OPTIX-00652).
//
// Only sales classified as a lesson pass (is_pass) are merged. Every Optix
// new_sale still lands raw in optix_pass_purchases — that table is the full
// feed — but the POS list is the lessons picked out of it, so a bay-time
// top-up like "1 x Extra Hour" stays in the feed and off the POS list (and
// out of the POS summary's Optix tile, which is computed from this list).
//
// A sale is paid at purchase: Optix takes the money when new_sale fires, and
// the payload carries no invoice_id, so there is no later settlement signal.
async function listOptixPosRecords(accountId: string, range: { from: string; to: string; limit: number; customerId?: string }) {
  const filters = [`account_id=eq.${encodeFilter(accountId)}`, "event_type=eq.new_sale", "is_pass=eq.true"];
  if (range.from) filters.push(`purchased_at=gte.${encodeFilter(`${range.from}T00:00:00.000Z`)}`);
  if (range.to) filters.push(`purchased_at=lte.${encodeFilter(`${range.to}T23:59:59.999Z`)}`);
  if (range.customerId) filters.push(`person_id=eq.${encodeFilter(range.customerId)}`);
  // The table is created by the Optix migration; absent (or any read failure)
  // just means no Optix records to merge, never a broken POS list.
  const rows = (await supabase("optix_pass_purchases", {
    query:
      `select=id,sale_number,external_purchase_id,member_name,person_id,person_link_source,item_name,quantity,amount_cents,currency,purchased_at,paid_at,is_pass` +
      `&${filters.join("&")}&order=purchased_at.desc&limit=${range.limit}`,
  }).catch(() => [])) as Array<Record<string, unknown>>;
  if (!rows.length) return [];
  const defaultCurrency = await resolveDefaultCurrency(accountId);
  return rows.map((row) => {
    const quantity = Number(row.quantity) || 1;
    const name = String(row.item_name ?? "") || "Optix sale";
    const amount = round2((Number(row.amount_cents) || 0) / 100);
    return {
      id: `optix-${String(row.id ?? "")}`,
      receiptNumber: row.sale_number ? `OPTIX-${String(row.sale_number)}` : `OPTIX-${String(row.external_purchase_id ?? "")}`,
      status: "paid",
      paymentMethodId: "",
      paymentMethodName: "Optix",
      paymentMethodKind: "custom",
      description: quantity > 1 ? `${name} x${quantity}` : name,
      amount,
      listedAmount: null as number | null,
      currency: String(row.currency ?? "") || defaultCurrency,
      customerId: String(row.person_id ?? ""),
      customerName: String(row.member_name ?? ""),
      // How the client link was made. "name" is the weak one: Optix sales
      // carry no email, so it means exactly one client happened to hold that
      // name. Surfaced so a wrong match is correctable rather than invisible.
      customerLinkSource: String(row.person_link_source ?? ""),
      customerEmail: "",
      bookingId: "",
      source: "optix",
      note: "",
      couponId: "",
      couponAmount: 0,
      paidAt: String(row.paid_at ?? row.purchased_at ?? ""),
      createdAt: String(row.purchased_at ?? ""),
      updatedAt: String(row.purchased_at ?? ""),
      isLessonPass: row.is_pass === true,
      items: [] as ReturnType<typeof posItemRowToApi>[],
      vouchers: [] as Array<{ id: string; code: string }>,
    };
  });
}

async function posTransactionRow(accountId: string, id: string) {
  const rows = await supabase("billing_pos_transactions", {
    query: `select=*&id=eq.${encodeFilter(id)}&account_id=eq.${encodeFilter(accountId)}&limit=1`,
  });
  return (rows[0] as Record<string, unknown> | undefined) || null;
}

async function getPosTransaction(accountId: string, id: string) {
  const row = await posTransactionRow(accountId, id);
  if (!row) return null;
  const items = (await posItemsForTransactions(accountId, [String(row.id ?? "")]))[String(row.id ?? "")] || [];
  return { ...posRowToApi(row), items };
}

// Selling a voucher product issues a coupon for it, so a voucher bought over
// the counter is the same object as one bought on Squarespace. The code is
// generated here and handed back for the till to read out or print.
//
// Only once the sale is paid. It used to run when the sale was recorded, which
// for a Clarity Pay sale meant before the card had been charged: a QR nobody
// scanned still left a spendable code behind, and an online checkout abandoned
// on Stripe's page would have done the same for anyone who pressed Buy. Passes
// already waited for the money; a voucher is money, so it waits too.
//
// Paid effects can run more than once for one sale (the QR poll, the webhook,
// a retry), so each unit carries a reference the unique index on
// (account_id, source_line_id) holds to one code. Counted per product rather
// than per line, so the reference does not depend on the order lines are read
// back in.
/** Ends the reference of a voucher issued for the visit a product comes with. */
const INCLUDED_VISIT_REF = ":visit";

function saleCouponRef(transactionId: string, productId = "", unit = 0) {
  return productId ? `pos:${transactionId}:${productId}:${unit}` : `pos:${transactionId}:`;
}

/** The sale a voucher was issued by, from its saleCouponRef, or "". */
function saleIdFromCouponRef(ref: unknown) {
  const match = /^pos:([^:]+):/.exec(String(ref ?? ""));
  return match ? match[1] : "";
}

async function issueCouponsForSale(
  accountId: string,
  row: Record<string, unknown>,
  items: Array<StockLine & { isVoucher?: boolean; unitPrice?: number; lineTotal?: number }>,
) {
  const voucherItems = items.filter((item) => item.isVoucher && (Number(item.lineTotal) || 0) > 0);
  const transactionId = String(row.id ?? "");
  const units = new Map<string, number>();
  for (const item of voucherItems) {
    // One coupon per unit, not one per line: two vouchers bought together are
    // two gifts, and they need two codes.
    for (let copy = 0; copy < item.quantity; copy += 1) {
      const unit = units.get(item.productId) || 0;
      units.set(item.productId, unit + 1);
      try {
        await issueCoupon(accountId, {
          value: Number(item.unitPrice) || round2((Number(item.lineTotal) || 0) / Math.max(1, item.quantity)),
          currency: String(row.currency ?? ""),
          // A gift bought online names who it is for; the buyer is still on the
          // sale and on the coupon's client.
          issuedToName: String(row.gift_recipient_name || row.customer_name || ""),
          issuedToEmail: String(row.customer_email ?? ""),
          customerId: String(row.customer_id ?? ""),
          giftMessage: String(row.gift_message ?? ""),
          source: row.source === "online" ? "online" : "pos",
          productId: item.productId,
          sourceLineId: saleCouponRef(transactionId, item.productId, unit),
          note: `Sold on ${row.receipt_number}`,
        });
      } catch (error) {
        // The money is already taken; a failed coupon write must not undo the
        // sale. It shows up as a sale with no voucher, which is fixable by hand.
        console.error("billing_api:coupon_issue_failed", row.id, item.productId, error);
      }
    }
  }
  await issueIncludedVisits(accountId, row, items.filter((item) => !item.isVoucher));
}

/**
 * The visits that come with what was just sold: one voucher per unit of a
 * product that includes a service, good for that service whatever it costs on
 * the day. A service that is free needs no voucher and gets none.
 */
async function issueIncludedVisits(accountId: string, row: Record<string, unknown>, items: StockLine[]) {
  const ids = [...new Set(items.map((item) => item.productId).filter((id) => id && !id.startsWith(LESSON_ITEM_PREFIX)))];
  if (!ids.length) return;
  const list = ids.map((id) => `"${id.replace(/"/g, "")}"`).join(",");
  const products = (await supabase("billing_products_services", {
    query: `select=id,name,includes_item_id&account_id=eq.${encodeFilter(accountId)}&includes_item_id=not.is.null&id=in.(${encodeURIComponent(list)})`,
  })) as Array<Record<string, unknown>>;
  if (!products.length) return;
  const services = await readServiceList(accountId);
  const transactionId = String(row.id ?? "");
  const units = new Map<string, number>();
  for (const item of items) {
    const product = products.find((entry) => String(entry.id) === item.productId);
    const itemId = cleanString(product?.includes_item_id, "", 160);
    const service = services.find((entry) => `${LESSON_ITEM_PREFIX}${String(entry?.id || "")}` === itemId);
    const value = service && service.priceMode !== "free" ? round2(Number(service.price) || 0) : 0;
    if (!service || value <= 0) continue;
    for (let copy = 0; copy < item.quantity; copy += 1) {
      const unit = units.get(item.productId) || 0;
      units.set(item.productId, unit + 1);
      try {
        await issueCoupon(accountId, {
          value,
          currency: String(row.currency ?? ""),
          issuedToName: String(row.customer_name ?? ""),
          issuedToEmail: String(row.customer_email ?? ""),
          customerId: String(row.customer_id ?? ""),
          source: row.source === "online" ? "online" : "pos",
          sourceLineId: `${saleCouponRef(transactionId, item.productId, unit)}${INCLUDED_VISIT_REF}`,
          covers: { itemId, itemName: cleanString(service.name, "", 180) },
          note: `Included with ${cleanString(product?.name, "a product", 140)} on ${row.receipt_number}`,
        });
      } catch (error) {
        // As for a gift voucher: the sale stands, and the visit can be booked by hand.
        console.error("billing_api:included_visit_issue_failed", row.id, item.productId, error);
      }
    }
  }
}

/** Every code a sale has issued, however many times its paid effects ran. */
async function couponsForSale(accountId: string, transactionId: string) {
  const rows = (await supabase("billing_coupons", {
    query:
      `select=*&account_id=eq.${encodeFilter(accountId)}` +
      `&source_line_id=like.${encodeFilter(`${saleCouponRef(transactionId)}*`)}&order=created_at.asc`,
  })) as Array<Record<string, unknown>>;
  return rows.map(couponRowToApi);
}

/**
 * Put what a lesson voucher had left over after paying for its lesson onto the
 * client's account credit, and note it on the sale so a refund can take it
 * back. Should the credit not take, the surplus goes back on the voucher
 * instead: it is the customer's money either way, and must land somewhere.
 */
async function creditVoucherSurplus(accountId: string, row: Record<string, unknown>, couponId: string, surplus: number) {
  const saleId = String(row.id ?? "");
  try {
    const credit = await addAccountCredit(accountId, String(row.customer_id ?? ""), surplus, String(row.currency ?? ""), String(row.customer_name ?? ""));
    await supabase("billing_pos_transactions", {
      method: "PATCH",
      query: `id=eq.${encodeFilter(saleId)}&account_id=eq.${encodeFilter(accountId)}`,
      body: { credit_coupon_id: credit.id, credit_amount: surplus, updated_at: nowIso() },
      prefer: "return=minimal",
    });
    row.credit_coupon_id = credit.id;
    row.credit_amount = surplus;
    await writeCouponRedemption(accountId, credit.id, {
      amount: -surplus,
      resultingBalance: credit.balance,
      posTransactionId: saleId,
      note: `${row.receipt_number ?? ""} voucher surplus`.trim(),
    });
  } catch (error) {
    console.error("billing_api:voucher_surplus_credit_failed", accountId, saleId, error);
    const balance = await restoreCouponValue(accountId, couponId, surplus).catch(() => null);
    if (balance === null) return;
    const used = round2(Number(row.coupon_value_used) - surplus);
    await supabase("billing_pos_transactions", {
      method: "PATCH",
      query: `id=eq.${encodeFilter(saleId)}&account_id=eq.${encodeFilter(accountId)}`,
      body: { coupon_value_used: used, updated_at: nowIso() },
      prefer: "return=minimal",
    });
    row.coupon_value_used = used;
    await writeCouponRedemption(accountId, couponId, {
      amount: -surplus,
      resultingBalance: balance,
      posTransactionId: saleId,
      note: `${row.receipt_number ?? ""} surplus left on the voucher`.trim(),
    });
  }
}

// Refunding or voiding a sale puts the voucher value back; re-paying it takes
// it off again. Guarded by coupon_reversed with the same compare-and-swap as
// stock_applied, so each hop moves the balance exactly once however many times
// the status is flipped.
async function syncPosCoupon(accountId: string, row: Record<string, unknown>, status: string) {
  const couponId = cleanString(row?.coupon_id, "", 160);
  // What the sale took off the voucher. Older sales did not record it apart
  // from coupon_amount because the two were always the same.
  const used = row?.coupon_value_used;
  const amount = round2(Number(used === null || used === undefined || used === "" ? row?.coupon_amount : used) || 0);
  if (!couponId || amount <= 0) return;

  const shouldReverse = status !== "paid";
  const claimed = await supabase("billing_pos_transactions", {
    method: "PATCH",
    query:
      `id=eq.${encodeFilter(String(row.id ?? ""))}&account_id=eq.${encodeFilter(accountId)}` +
      `&coupon_reversed=is.${shouldReverse ? "false" : "true"}`,
    body: { coupon_reversed: shouldReverse, updated_at: nowIso() },
    prefer: "return=representation",
  });
  if (!claimed.length) return;

  const balance = shouldReverse
    ? await restoreCouponValue(accountId, couponId, amount)
    : await redeemCouponValue(accountId, couponId, amount);

  if (balance === null && !shouldReverse) {
    // Re-charging a coupon that no longer has the value is not something to
    // paper over: put the flag back so the state still says "not taken".
    await supabase("billing_pos_transactions", {
      method: "PATCH",
      query: `id=eq.${encodeFilter(String(row.id ?? ""))}&account_id=eq.${encodeFilter(accountId)}`,
      body: { coupon_reversed: true, updated_at: nowIso() },
      prefer: "return=minimal",
    });
    throw Object.assign(new Error("The coupon no longer has enough left to cover this sale."), {
      status: 409,
      code: "COUPON_UNAVAILABLE",
    });
  }

  await writeCouponRedemption(accountId, couponId, {
    amount: shouldReverse ? -amount : amount,
    resultingBalance: balance,
    posTransactionId: String(row.id ?? ""),
    note: `${row.receipt_number ?? ""} ${status}`.trim(),
  });

  // A lesson voucher's surplus went to the client's credit with this sale, so
  // it moves with the voucher: back off the credit on a refund (what is left of
  // it -- credit already spent stays spent), on again if the sale is re-paid.
  const creditId = cleanString(row?.credit_coupon_id, "", 160);
  const creditAmount = round2(Number(row?.credit_amount) || 0);
  const customerId = cleanString(row?.customer_id, "", 160);
  if (!creditId || creditAmount <= 0) return;
  if (shouldReverse) {
    const taken = await takeBackAccountCredit(accountId, creditId, creditAmount);
    if (taken < creditAmount) console.warn("billing_api:credit_already_spent", accountId, String(row.id ?? ""), creditAmount - taken);
    if (taken > 0) {
      await writeCouponRedemption(accountId, creditId, {
        amount: taken,
        resultingBalance: null,
        posTransactionId: String(row.id ?? ""),
        note: `${row.receipt_number ?? ""} ${status}`.trim(),
      });
    }
  } else if (canHoldCredit(customerId)) {
    const credit = await addAccountCredit(accountId, customerId, creditAmount, String(row.currency ?? ""), String(row.customer_name ?? ""));
    await writeCouponRedemption(accountId, credit.id, {
      amount: -creditAmount,
      resultingBalance: credit.balance,
      posTransactionId: String(row.id ?? ""),
      note: `${row.receipt_number ?? ""} ${status}`.trim(),
    });
  }
}

/** What only the server may say about a sale: the till cannot ring one up as "online". */
type PosSaleOrigin = {
  /** `forBookingId`: a package bought while booking, whose first credit pays for that booking once paid. */
  online?: { giftRecipientName?: string; giftMessage?: string; forBookingId?: string; shippingAmount?: number };
};

export async function createPosTransaction(
  accountId: string,
  body: Record<string, unknown>,
  origin: PosSaleOrigin = {},
) {
  // Everything here depends only on the account and the request, so it is read
  // in one go rather than one after another: at ~200 ms a round trip, the
  // serial version was most of why recording an Eftpos sale took two seconds.
  //
  // Prices come back off the product rows, not the request body, so a basket
  // can't be re-priced by whoever is holding the till's browser open. The
  // account's selected invoice currency is authoritative for both the receipt
  // and any value lot issued from it -- the browser does not get to relabel a
  // purchase into another currency. The receipt number is read before anything
  // is reserved; another till taking it first is the 409 retry below.
  const [items, accountCurrency, methods, firstReceipt, customerId] = await Promise.all([
    resolvePosItems(accountId, body?.items),
    resolveDefaultCurrency(accountId),
    listPaymentMethodRows(accountId),
    nextReceiptNumber(accountId),
    cleanString(body?.customerId, "", 160) || resolveCustomerIdByEmail(accountId, body?.customerEmail),
  ]);
  const itemsTotal = round2(items.reduce((total, item) => total + item.lineTotal, 0));

  // An explicit amount still wins - that is how a discount at the counter is
  // given - but a basket no longer needs one typed in.
  const requestedAmount = round2(cleanNumber(body?.amount, 0, { min: 0 }));
  const amount = requestedAmount > 0 ? requestedAmount : itemsTotal;

  const description =
    cleanString(body?.description, "", 300) ||
    (items.length ? items.map((item) => (item.quantity > 1 ? `${item.name} x${item.quantity}` : item.name)).join(", ").slice(0, 300) : "");
  if (!description) throw Object.assign(new Error("A description is required."), { status: 400 });

  const methodId = cleanString(body?.paymentMethodId, "", 160);
  const method = methods.find((entry) => entry.id === methodId);
  if (!method) throw Object.assign(new Error("Choose a payment method."), { status: 400 });
  if (!method.active) throw Object.assign(new Error(`${method.name} is no longer available.`), { status: 400 });

  // A pass settles the sale without money moving, so the row is written at 0
  // and `amount` stops being the thing that has to be positive -- what has to
  // be positive is the value being covered, which lands in listed_amount.
  const settledByPass = method.kind === "pass";
  // "Pay with coupon" only means the voucher paid for all of it. A voucher
  // that covers part of a sale is recorded on whichever method took the rest,
  // with coupon_amount carrying the voucher's slice.
  const settledByCoupon = method.kind === "coupon";
  if (!settledByPass && amount <= 0) {
    throw Object.assign(new Error("Enter an amount greater than zero."), { status: 400 });
  }
  if (settledByPass && amount <= 0) {
    throw Object.assign(new Error("A pass can only settle a lesson with a price."), { status: 400 });
  }

  // Money that is owed belongs on the invoice list, where it is numbered,
  // chased and aged. The checkouts save an On account sale as a draft invoice
  // (src/modules/billing/tillInvoice.ts); it is never a POS sale.
  if (method.kind === "custom" && !method.settlesImmediately) {
    throw Object.assign(new Error(`${method.name} sales are saved as invoices. Reload and try again.`), {
      status: 400,
      code: "ON_ACCOUNT_IS_AN_INVOICE",
    });
  }

  // Clarity Pay starts pending and only becomes paid once Stripe confirms it.
  // Manual methods are recorded by a human who just took the money, so they are
  // paid on creation.
  const status = method.kind === "clarity_pay" ? "pending" : "paid";
  const listedAmountRaw = body?.listedAmount;
  const source = origin.online
    ? "online"
    : ["lesson", "client", "counter"].includes(String(body?.source))
      ? String(body.source)
      : "counter";

  // Reserve the coupon BEFORE the sale row exists. The reservation is the part
  // that can legitimately fail (someone else just spent it, it expired between
  // the till reading it and pressing pay), and failing then is a refused sale
  // rather than a receipt that has to be unpicked.
  const couponId = cleanString(body?.couponId, "", 160);
  let couponAmount = 0;
  // What comes off the voucher. The same as couponAmount, except for a voucher
  // paying for the lesson or product it is for (_shared/voucher-redemption.mts).
  let couponValueUsed = 0;
  // A lesson voucher worth more than the lesson: the rest, for the client's credit.
  let surplusToCredit = 0;
  let couponBalance: number | null = null;
  if (settledByCoupon && !couponId) {
    throw Object.assign(new Error("Choose a coupon to pay with."), { status: 400, code: "COUPON_REQUIRED" });
  }
  if (couponId) {
    const voucher = await couponRowById(accountId, couponId);
    if (!voucher) throw Object.assign(new Error("That coupon was not found."), { status: 404, code: "COUPON_NOT_FOUND" });
    const requested = round2(cleanNumber(body?.couponAmount, 0, { min: 0 }));
    const redemption = voucherRedemption(
      couponRowToApi(voucher),
      voucherSaleLines(items, { serviceId: cleanString(body?.serviceId, "", 120), saleTotal: amount }),
      amount,
      { requested: requested > 0 ? requested : undefined, hasClient: canHoldCredit(customerId) },
    );
    couponAmount = redemption.pays;
    couponValueUsed = redemption.takes;
    surplusToCredit = redemption.credit;
    if (couponAmount <= 0) {
      throw Object.assign(new Error("That coupon can no longer cover this sale."), { status: 409, code: "COUPON_UNAVAILABLE" });
    }
    if (settledByCoupon && couponAmount < amount) {
      throw Object.assign(
        new Error("That coupon does not cover the whole sale. Take the rest on another method."),
        { status: 400, code: "COUPON_SHORT" },
      );
    }
    couponBalance = await redeemCouponValue(accountId, couponId, couponValueUsed);
    if (couponBalance === null) {
      throw Object.assign(new Error("That coupon can no longer cover this sale."), {
        status: 409,
        code: "COUPON_UNAVAILABLE",
      });
    }
  }

  // Same shape as the coupon reservation above, and the same reasoning: taking
  // the credit is the part that can legitimately fail -- no credits left, the
  // pass expired between the till reading it and pressing pay, another till
  // settled this booking a second ago -- and failing here is a refused sale
  // rather than a receipt somebody has to unpick afterwards.
  //
  // Which credit gets spent is decided in there, not here: oldest-expiring
  // first, under a lock on the pass.
  let reservedCredit: ReservedPassPayment | null = null;
  if (settledByPass) {
    const serviceId = cleanString(body?.serviceId, "", 120);
    const service = await serviceForPassSettlement(accountId, serviceId);
    if (!service || service.valueCents <= 0) {
      throw Object.assign(new Error("A pass can only settle a current lesson service."), {
        status: 400,
        code: "INVALID_PASS_SERVICE",
      });
    }
    reservedCredit = await reservePassForService({
      accountId,
      passId: cleanString(body?.passId, "", 120),
      bookingId: cleanString(body?.bookingId, "", 160),
      serviceId,
      serviceValueCents: service.valueCents,
      currency: accountCurrency,
      acceptsCrossRedemption: service.acceptsCrossRedemption,
      actorId: cleanString(body?.actorId, "", 160),
    });
  }

  const bookingIds = cleanBookingIds(body);
  const row = {
    id: randomUUID(),
    account_id: accountId,
    receipt_number: firstReceipt.receiptNumber,
    status,
    coupon_id: couponId || null,
    coupon_amount: couponAmount,
    coupon_value_used: couponId ? couponValueUsed : null,
    payment_method_id: method.id,
    payment_method_name: method.name,
    payment_method_kind: method.kind,
    description,
    amount: settledByPass ? 0 : amount,
    // For a basket the list price is what the items add up to, so a counter
    // discount on a bag of gear stays visible the same way it does on a lesson.
    // listed_amount already means "what it would have cost" and is already read
    // that way by the takings report, so a pass sale reuses it rather than
    // adding a column: 0 taken, `amount` worth of value delivered.
    listed_amount: settledByPass
      ? amount
      : listedAmountRaw === null || listedAmountRaw === undefined || listedAmountRaw === ""
        ? itemsTotal > 0
          ? itemsTotal
          : null
        : round2(cleanNumber(listedAmountRaw, 0, { min: 0 })),
    currency: accountCurrency,
    customer_id: customerId,
    customer_name: cleanString(body?.customerName, "", 140) || null,
    customer_email: cleanString(body?.customerEmail, "", 180) || null,
    booking_id: bookingIds[0] || null,
    booking_ids: bookingIds,
    source,
    stripe_session_id: null as string | null,
    stripe_payment_intent_id: null as string | null,
    note: cleanString(body?.note, "", 600) || null,
    gift_recipient_name: cleanString(origin.online?.giftRecipientName, "", 140) || null,
    gift_message: cleanString(origin.online?.giftMessage, "", 500) || null,
    ...(origin.online?.forBookingId ? { for_booking_id: cleanString(origin.online.forBookingId, "", 160) } : {}),
    ...(origin.online?.shippingAmount ? { shipping_amount: round2(origin.online.shippingAmount) } : {}),
    paid_at: status === "paid" ? nowIso() : null,
    created_at: nowIso(),
    updated_at: nowIso(),
  };

  for (let attempt = 0; ; attempt += 1) {
    try {
      await supabase("billing_pos_transactions", { method: "POST", body: [row], prefer: "return=minimal" });
      break;
    } catch (error) {
      // A 409 means another till claimed this receipt number between our read
      // and write. Recompute and retry, same as invoice numbering.
      if ((error as { supabaseStatus?: number })?.supabaseStatus === 409 && attempt < 5) {
        row.receipt_number = (await nextReceiptNumber(accountId)).receiptNumber;
        continue;
      }
      // The sale is not going to exist, so the value reserved above has to go
      // back on the coupon or it is lost with nothing to show for it.
      if (couponId && couponValueUsed > 0) {
        await restoreCouponValue(accountId, couponId, couponValueUsed).catch(() => null);
      }
      // Same for the credit. Reversed rather than deleted: the ledger keeps the
      // evidence that it was taken and given back, which is the difference
      // between a balance that explains itself and one that is merely correct.
      if (reservedCredit) {
        if (reservedCredit.kind === "native") {
          await reversePassRedemption(
            accountId,
            reservedCredit.redemptionId,
            "Sale could not be recorded",
            cleanString(body?.actorId, "", 160),
          ).catch(() => null);
        } else {
          await reversePassValueTransaction(
            accountId,
            reservedCredit.transactionId,
            "Sale could not be recorded",
            cleanString(body?.actorId, "", 160),
          ).catch(() => null);
        }
      }
      throw error;
    }
  }

  if (reservedCredit) {
    if (reservedCredit.kind === "native") {
      await attachRedemptionToSale(accountId, reservedCredit.redemptionId, String(row.id));
    } else {
      await attachValueTransactionToSale(accountId, reservedCredit.transactionId, String(row.id));
    }
  }

  if (couponId && couponValueUsed > 0) {
    await writeCouponRedemption(accountId, couponId, {
      amount: couponValueUsed,
      resultingBalance: couponBalance,
      posTransactionId: String(row.id),
      note: row.receipt_number,
    });
  }
  if (couponId && surplusToCredit > 0 && canHoldCredit(customerId)) {
    await creditVoucherSurplus(accountId, row, couponId, surplusToCredit);
  }

  await insertPosItems(accountId, String(row.id), items);
  // Cash and Eftpos are paid the moment they are recorded, so the stock leaves
  // the shelf and the passes and voucher codes are issued now. Clarity Pay
  // waits for its status change: a pending Clarity Pay payment is
  // not a purchase, and credits or codes handed out before it clears are
  // handed out for nothing.
  const { issuedPasses } = status === "paid" ? await applyPosPaidEffects(accountId, row, items) : { issuedPasses: [] };
  const issuedCoupons = status === "paid" ? await couponsForSale(accountId, String(row.id)) : [];

  return {
    issuedCoupons,
    issuedPasses,
    transaction: {
      ...posRowToApi(row),
      items: items.map((item) => ({
        id: "",
        productId: item.productId,
        name: item.name,
        sku: item.sku,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        lineTotal: item.lineTotal,
      })),
    },
  };
}

export async function updatePosTransactionStatus(accountId: string, id: string, body: Record<string, unknown>) {
  const status = String(body?.status || "");
  if (!["pending", "paid", "refunded", "void"].includes(status)) {
    throw Object.assign(new Error("Unknown status."), { status: 400 });
  }
  // Changing a sale a card is still paying for -- voiding it, or marking it
  // paid by hand -- would leave money taken against a void receipt, or take it
  // twice. Stand the Terminal payment down first: one that already went
  // through settles the sale instead, and one still processing stops the change
  // until Stripe decides.
  if (status !== "pending") {
    const released = await releaseTerminalAttempt(accountId, id);
    // The QR too: a sale paid on the customer's phone is settled, not voided,
    // and an unpaid one has its page closed so it cannot be paid afterwards.
    const before = await posTransactionRow(accountId, id);
    const qr = before ? await releasePosCheckout(accountId, before) : { state: "none" as const };
    if (released.state === "succeeded" || qr.state === "succeeded") {
      throw Object.assign(new Error("A card payment for this sale has just gone through, so it is now paid."), {
        status: 409,
        code: "POS_ALREADY_PAID",
      });
    }
    if (released.state === "processing") {
      throw Object.assign(new Error("A card payment for this sale is still processing. Wait for it to finish."), {
        status: 409,
        code: "TERMINAL_PROCESSING",
      });
    }
  }
  const current = await posTransactionRow(accountId, id);
  if (!current) throw Object.assign(new Error("Transaction not found."), { status: 404 });
  const patch: Record<string, unknown> = { status, updated_at: nowIso() };
  // A sale a card paid for through Clarity Pay is refunded through Stripe
  // before it says "refunded", so the receipt never claims money went back
  // that did not. If Stripe refuses, nothing here changes.
  const { refundPaymentIntentId } = posStatusChangePlan(current, status);
  if (refundPaymentIntentId) {
    const refund = await refundStripePayment(await stripeFor(accountId), refundPaymentIntentId, `pos-refund-${id}`);
    if (!refund.id || refund.status === "failed" || refund.status === "canceled") {
      throw Object.assign(new Error("Stripe could not refund this card payment. Check it in your Stripe dashboard."), {
        status: 502,
        code: "STRIPE_REFUND_FAILED",
      });
    }
    patch.stripe_refund_id = refund.id;
    patch.refunded_at = nowIso();
  }
  if (status === "paid") patch.paid_at = nowIso();
  if (body?.note !== undefined) patch.note = cleanString(body?.note, "", 600) || null;
  const rows = await supabase("billing_pos_transactions", {
    method: "PATCH",
    query: `id=eq.${encodeFilter(id)}&account_id=eq.${encodeFilter(accountId)}`,
    body: patch,
    prefer: "return=representation",
  });
  if (!rows.length) throw Object.assign(new Error("Transaction not found."), { status: 404 });
  // Marking a sale paid takes its items off the shelf and issues what it
  // bought; refunding or voiding puts the stock back. Each effect happens exactly once however many times the status
  // is flipped.
  //
  // Note what is NOT here: refunding or voiding does not take a pass back. A
  // credit already spent is a lesson that happened, and quietly removing an
  // entitlement someone may have made plans around is worse than a coach
  // voiding it deliberately from the client's profile.
  let issuedPasses: string[] = [];
  if (status === "paid") {
    ({ issuedPasses } = await applyPosPaidEffects(accountId, rows[0] as Record<string, unknown>));
  } else {
    await syncPosStock(accountId, id, status);
    await syncPosCoupon(accountId, rows[0] as Record<string, unknown>, status);
  }
  const refreshed = await getPosTransaction(accountId, id);
  if (!refreshed) throw Object.assign(new Error("Transaction not found."), { status: 404 });
  return { transaction: refreshed, issuedPasses };
}

// --- Receipts ----------------------------------------------------------------
// Every sale has one receipt, built in one place (_shared/pos-receipt.mts) and
// read three ways: emailed to the customer, opened from Transactions, and
// printed from there. No PDF -- an invoice is a document someone files, a
// receipt is a line in an inbox or a slip of paper.

/** A sale as its receipt reads: the business, the lines, the tax in the total and how it was paid. */
async function buildPosReceipt(accountId: string, id: string) {
  const transaction = await getPosTransaction(accountId, id);
  if (!transaction) throw Object.assign(new Error("Transaction not found."), { status: 404 });
  const branding = await resolveInvoiceBranding(accountId);
  const mt = messageText(branding.messageLanguage);
  const currency = transaction.currency || "NZD";
  const money = (amount: number) => formatMoney(amount, currency);
  // A pass settles a lesson with no money moving: the sale is stored at 0 with
  // the lesson's value beside it. The receipt shows the value and the pass
  // that covered it; its tax was on the receipt the pass was bought on.
  const settledByPass = transaction.paymentMethodKind === "pass";
  const total = round2(settledByPass ? Number(transaction.listedAmount) || 0 : transaction.amount);
  const shipping = round2(Number(transaction.shippingAmount) || 0);
  const couponAmount = round2(Number(transaction.couponAmount) || 0);
  const paidOnMethod = round2(Math.max(0, total - couponAmount));
  const paidAt = new Date(transaction.paidAt || transaction.createdAt || Date.now());
  // English keeps the long-standing en-NZ date; another language dates the
  // receipt in its own words, in the business's regional order.
  const dateLocale = branding.messageLanguage === "en" ? "en-NZ" : localeForCountry(branding.country || "NZ", branding.messageLanguage);

  const lines = transaction.items.length
    ? transaction.items.map((item) => ({
        name: item.name,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        lineTotal: item.lineTotal,
        taxRate: item.taxRate,
      }))
    : [{ name: transaction.description, quantity: 1, unitPrice: round2(total - shipping), lineTotal: round2(total - shipping), taxRate: null }];
  // Account credit is spent the way a voucher is, but the receipt says which.
  const fromCredit =
    couponAmount > 0 && transaction.couponId ? (await couponRowById(accountId, transaction.couponId))?.kind === "credit" : false;
  const payments = [
    couponAmount > 0 ? { label: fromCredit ? mt("Paid from account credit") : mt("Paid by gift voucher"), amount: couponAmount } : null,
    transaction.paymentMethodKind === "coupon" || (couponAmount > 0 && paidOnMethod <= 0)
      ? null
      : {
          // An online order is paid on Stripe's page, whatever the method is called here.
          label:
            transaction.paymentMethodName && transaction.source !== "online"
              ? mt("Paid by {method}", { method: transaction.paymentMethodName })
              : mt("Paid by card"),
          amount: paidOnMethod,
        },
  ].filter(Boolean) as ReceiptModel["payments"];

  const model: ReceiptModel = {
    business: {
      name: branding.businessName,
      address: branding.businessAddress,
      email: branding.contactEmail,
      taxName: branding.taxName,
      taxNumber: branding.taxNumber,
    },
    receiptNumber: transaction.receiptNumber,
    dateLabel: Number.isFinite(paidAt.getTime())
      ? paidAt.toLocaleDateString(dateLocale, { day: "numeric", month: "short", year: "numeric" })
      : "",
    customerName: transaction.customerName,
    lines,
    shipping,
    total,
    tax: settledByPass
      ? { groups: [], taxTotal: 0, discount: 0 }
      : receiptTax({ amount: total, shipping, lines, defaultRate: branding.taxRate }),
    payments,
    status: ["pending", "refunded", "void"].includes(transaction.status) ? (transaction.status as ReceiptModel["status"]) : "paid",
  };
  return { transaction, branding, mt, money, model };
}

/** The receipt as a page of its own, for the coach to read and print. */
async function posReceiptView(accountId: string, id: string) {
  const { transaction, mt, money, model } = await buildPosReceipt(accountId, id);
  return {
    receiptNumber: transaction.receiptNumber,
    customerEmail: transaction.customerEmail,
    html: receiptPage(transaction.receiptNumber, receiptHtml(model, mt, money)),
    stripeUrl: await stripePaymentUrl(accountId, (await posTransactionRow(accountId, id))?.stripe_payment_intent_id),
  };
}

/**
 * A paid invoice as a receipt: the same slip a till sale gets, so a lesson
 * reads the same whether it was paid at the counter, at booking or on an
 * invoice. The invoice itself is still the document; this is the proof of
 * payment, and it says how the money arrived.
 */
async function invoiceReceiptView(accountId: string, id: string) {
  const invoice = await getInvoiceWithItems(accountId, id);
  if (!invoice) throw Object.assign(new Error("Invoice not found."), { status: 404 });
  const branding = await resolveInvoiceBranding(accountId);
  const mt = messageText(branding.messageLanguage);
  const money = (amount: number) => formatMoney(amount, invoice.currency || "NZD");
  const paidAt = new Date(invoice.paidAt || invoice.issueDate || Date.now());
  const dateLocale = branding.messageLanguage === "en" ? "en-NZ" : localeForCountry(branding.country || "NZ", branding.messageLanguage);
  const taxByRate = new Map<number, number>();
  for (const item of invoice.items) {
    const rate = Number(item.taxRate) || 0;
    if (rate > 0) taxByRate.set(rate, round2((taxByRate.get(rate) || 0) + (Number(item.taxAmount) || 0)));
  }
  const paid = invoice.status === "paid";
  const model: ReceiptModel = {
    business: {
      name: branding.businessName,
      address: branding.businessAddress,
      email: branding.contactEmail,
      taxName: branding.taxName,
      taxNumber: branding.taxNumber,
    },
    receiptNumber: invoice.invoiceNumber,
    dateLabel: Number.isFinite(paidAt.getTime())
      ? paidAt.toLocaleDateString(dateLocale, { day: "numeric", month: "short", year: "numeric" })
      : "",
    customerName: invoice.customerName,
    lines: invoice.items.map((item) => ({
      name: item.description,
      quantity: Number(item.quantity) || 1,
      unitPrice: Number(item.unitPrice) || 0,
      lineTotal: Number(item.lineTotal) || 0,
      taxRate: Number(item.taxRate) || 0,
    })),
    shipping: 0,
    total: invoice.total,
    tax: {
      groups: [...taxByRate].map(([rate, tax]) => ({ rate, tax })).filter((group) => group.tax > 0).sort((a, b) => b.rate - a.rate),
      taxTotal: invoice.taxTotal,
      discount: invoice.discountTotal,
    },
    payments: paid
      ? [{
          label:
            invoice.paidVia === "stripe" ? mt("Paid by card")
            : invoice.paidVia === "bank" ? mt("Paid by bank transfer")
            : mt("Paid"),
          amount: invoice.amountPaid || invoice.total,
        }]
      : [],
    status: paid ? "paid" : invoice.status === "void" ? "void" : "pending",
  };
  return {
    receiptNumber: invoice.invoiceNumber,
    customerEmail: invoice.customerEmail,
    html: receiptPage(invoice.invoiceNumber, receiptHtml(model, mt, money)),
    stripeUrl: invoice.stripeUrl,
  };
}

/**
 * Email a sale's receipt. For a paid online order it is also where the buyer
 * gets what the order handed over that is not a voucher: their files, a word
 * about a package, and where anything posted is going. Vouchers go in an email
 * of their own (emailGiftVouchers), because that one is often forwarded as the
 * gift and a receipt has no business travelling with it.
 */
async function sendPosReceipt(accountId: string, id: string, to: string, idempotencyKey: string) {
  const { transaction, branding, mt, money, model } = await buildPosReceipt(accountId, id);
  const online = transaction.source === "online" && transaction.status === "paid";
  const packages = online
    ? transaction.items.filter((item) => item.productId.startsWith(LESSON_ITEM_PREFIX)).map((item) => mt("{item} is on your account.", { item: item.name }))
    : [];
  const address = online ? cleanString(transaction.shippingAddress, "", 600) : "";
  // The links are to this site, which checks the order and passes the buyer on
  // to the file, so they work for as long as the order stands.
  const origin = cleanUrl(env("URL") || "", "https://claritygolf.app").replace(/\/$/, "");
  const downloads = online
    ? (await onlineOrderDownloads(accountId, id)).map((download) => ({ ...download, url: `${origin}${download.url}` }))
    : [];
  // Small enough to travel with the email, the files are attached as well.
  // The mail provider fetches each one itself from an address that lasts an
  // hour, so an ebook never passes through this function's memory.
  const attachFiles = downloads.length > 0 && downloads.reduce((sum, download) => sum + download.file.bytes, 0) <= MAX_EMAIL_ATTACHMENT_BYTES;
  const fileAttachments: EmailAttachment[] = attachFiles
    ? await Promise.all(downloads.map(async (download) => ({ filename: download.file.name, path: await signedShopFileUrl(download.file, 60 * 60) }))).catch(
        (error) => {
          // The links still deliver; an email without attachments beats no email.
          console.error("billing_api:receipt_attachments_failed", accountId, id, error);
          return [];
        },
      )
    : [];
  const downloadsHeading = fileAttachments.length
    ? mt("Your files are attached. You can also download them here at any time:")
    : mt("Your downloads:");

  const greeting = transaction.customerName ? mt("Hi {name},", { name: transaction.customerName }) : mt("Hi there,");
  const intro = mt("Thanks for your purchase. Here is your receipt.");
  const text = [
    greeting,
    "",
    intro,
    "",
    ...receiptText(model, mt, money),
    "",
    ...packages,
    ...(downloads.length ? ["", downloadsHeading, ...downloads.map((download) => `${download.name}: ${download.url}`)] : []),
    "",
    address ? `${mt("We will post it to:")}\n${address}` : "",
    "",
    mt("Thanks,"),
    branding.businessName,
  ]
    .filter((line, index, all) => line !== "" || all[index - 1] !== "")
    .join("\n");
  const html =
    `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#1a1c1f;max-width:480px">` +
    `<p style="margin:0 0 8px">${escapeHtml(greeting)}</p>` +
    `<p style="margin:0 0 16px">${escapeHtml(intro)}</p>` +
    receiptHtml(model, mt, money) +
    packages.map((line) => `<p style="margin:16px 0 0">${escapeHtml(line)}</p>`).join("") +
    (downloads.length
      ? `<p style="margin:16px 0 8px">${escapeHtml(downloadsHeading)}</p><ul style="margin:0;padding-left:20px">` +
        downloads.map((download) => `<li><a href="${escapeHtml(download.url)}">${escapeHtml(download.name)}</a></li>`).join("") +
        `</ul>`
      : "") +
    (address ? `<p style="margin:16px 0 0;white-space:pre-line">${escapeHtml(mt("We will post it to:"))}\n${escapeHtml(address)}</p>` : "") +
    `<p style="margin:16px 0 0">${escapeHtml(mt("Thanks,"))}<br/>${escapeHtml(branding.businessName)}</p>` +
    `</div>`;

  const send = (attachments: EmailAttachment[], key: string) =>
    deliverEmail({
      accountId,
      to,
      subject: mt("Receipt {number} from {businessName}", { number: transaction.receiptNumber, businessName: branding.businessName }),
      text,
      html,
      replyTo: branding.contactEmail || undefined,
      idempotencyKey: key,
      attachments: attachments.length ? attachments : undefined,
    });
  let result = await send(fileAttachments, idempotencyKey);
  // Refused with the files attached (too big for the provider after all, or it
  // could not fetch one): the same email goes without them, and its links
  // deliver. Under its own key, because the provider remembers the first try.
  if (!result.sent && fileAttachments.length && String(result.reason || "").startsWith("resend_failed_")) {
    console.error("billing_api:receipt_email_retry_without_files", accountId, id, result.reason, result.error);
    result = await send([], `${idempotencyKey}-links`);
  }
  return { result, transaction };
}

// The receipt, sent because someone asked for it: the till's "Email a
// receipt?" and Re-send on a sale in Transactions.
//
// When the till typed the address in because the client had none, it is also
// written to their profile -- but only into an empty field. A receipt going to
// a different address than the one on file is a one-off, not a correction.
export async function emailPosReceipt(accountId: string, id: string, body: Record<string, unknown>) {
  const onFile = await posTransactionRow(accountId, id);
  if (!onFile) throw Object.assign(new Error("Transaction not found."), { status: 404 });
  const to = cleanString(body?.email, "", 180).toLowerCase() || cleanString(onFile.customer_email, "", 180);
  if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
    throw Object.assign(new Error("Enter a valid email address."), { status: 400, code: "MISSING_RECIPIENT" });
  }

  const { result, transaction } = await sendPosReceipt(accountId, id, to, `pos-receipt-${id}-${to}-${Date.now()}`);
  if (!result.sent) {
    if (result.reason === "missing_resend_key") {
      throw Object.assign(new Error("Email sending is not configured (missing RESEND_API_KEY)."), {
        status: 503,
        code: "EMAIL_NOT_CONFIGURED",
      });
    }
    throw Object.assign(new Error(`The receipt could not be sent (${result.reason}).`), {
      status: 502,
      code: "EMAIL_SEND_FAILED",
    });
  }

  // The sale itself keeps the address it was sent to, when it had none.
  if (!transaction.customerEmail) {
    await supabase("billing_pos_transactions", {
      method: "PATCH",
      query: `id=eq.${encodeFilter(id)}&account_id=eq.${encodeFilter(accountId)}`,
      body: { customer_email: to, updated_at: nowIso() },
      prefer: "return=minimal",
    }).catch(() => null);
  }

  let savedToClient = false;
  if (body?.saveToClient === true && transaction.customerId && !transaction.customerId.startsWith("appointment-")) {
    // The empty-field guard is in the filter, not a read beforehand, so a
    // profile edited in another tab a second ago is never overwritten.
    const updated = (await supabase("people", {
      method: "PATCH",
      query:
        `id=eq.${encodeFilter(transaction.customerId)}&account_id=eq.${encodeFilter(accountId)}` +
        `&or=${encodeURIComponent("(email.is.null,email.eq.)")}`,
      body: { email: to, updated_at: nowIso() },
      prefer: "return=representation",
    }).catch(() => [])) as unknown[];
    savedToClient = updated.length > 0;
  }

  return { sent: true, recipient: to, savedToClient };
}

// --- Settling a sale ---------------------------------------------------------
// What "paid" does to a sale, in one place. Manual methods (Cash, Eftpos)
// run the effects directly; a card payment goes through
// settlePosTransaction, which adds the paid transition and the tender records
// around them. Every effect here is idempotent on its own, so a retry finishes
// whatever an interrupted call left undone.

// `knownItems` is the basket the caller just wrote, when it has one -- recording
// a sale does -- so the items are not read straight back from the database.
async function applyPosPaidEffects(
  accountId: string,
  row: Record<string, unknown>,
  knownItems?: Array<StockLine & { lineTotal?: number }>,
) {
  const id = String(row.id ?? "");
  const items = knownItems || (await posItemsForTransactions(accountId, [id]))[id] || [];
  await syncPosStock(accountId, id, "paid", items);
  await syncPosCoupon(accountId, row, "paid");
  await issueCouponsForSale(accountId, row, await withVoucherFlags(accountId, items));
  return { issuedPasses: await issuePassesForPosSale(accountId, row, items) };
}

// A basket the caller just resolved knows which lines are vouchers; one read
// back from the items table does not, so the flag comes off the product rows.
async function withVoucherFlags<T extends StockLine & { isVoucher?: boolean }>(accountId: string, items: T[]) {
  if (items.every((item) => typeof item.isVoucher === "boolean")) return items;
  const ids = [...new Set(items.map((item) => item.productId).filter((id) => id && !id.startsWith(LESSON_ITEM_PREFIX)))];
  if (!ids.length) return items;
  const list = ids.map((id) => `"${id.replace(/"/g, "")}"`).join(",");
  const rows = (await supabase("billing_products_services", {
    query: `select=id,is_voucher&account_id=eq.${encodeFilter(accountId)}&id=in.(${encodeURIComponent(list)})`,
  })) as Array<Record<string, unknown>>;
  const vouchers = new Set(rows.filter((entry) => entry.is_voucher === true).map((entry) => String(entry.id)));
  return items.map((item) => ({ ...item, isVoucher: vouchers.has(item.productId) }));
}

async function posCardDueCentsFor(accountId: string, id: string) {
  const row = await posTransactionRow(accountId, id);
  if (!row) throw Object.assign(new Error("Transaction not found."), { status: 404 });
  return posCardDueCents(row);
}

async function recordPosTenders(accountId: string, purchaseRef: string, tenders: PosTender[]) {
  await supabase("billing_payment_tenders", {
    method: "POST",
    query: "on_conflict=account_id,purchase_ref,tender_kind",
    prefer: "resolution=ignore-duplicates,return=minimal",
    body: tenders.map((tender) => ({
      id: `tender-${randomUUID()}`,
      account_id: accountId,
      purchase_ref: purchaseRef,
      tender_kind: tender.kind,
      channel: tender.channel,
      amount_cents: tender.amountCents,
      currency: tender.currency,
      external_payment_ref: tender.externalRef,
      card_brand: tender.cardBrand,
      card_last4: tender.cardLast4,
      created_at: nowIso(),
    })),
  });
}

function posSettlementStore(accountId: string): SettlementStore {
  return {
    readTransaction: (id) => posTransactionRow(accountId, id),
    async claimPaid(id, patch) {
      const rows = await supabase("billing_pos_transactions", {
        method: "PATCH",
        query: `id=eq.${encodeFilter(id)}&account_id=eq.${encodeFilter(accountId)}&status=eq.pending`,
        body: { ...patch, updated_at: nowIso() },
        prefer: "return=representation",
      });
      return (rows[0] as Record<string, unknown> | undefined) || null;
    },
    applyPaidEffects: (row) => applyPosPaidEffects(accountId, row),
    recordTenders: (purchaseRef, tenders) => recordPosTenders(accountId, purchaseRef, tenders),
  };
}

/** A card has paid for this sale. Safe to call for the same payment any number of times. */
async function settlePosCardPayment(accountId: string, id: string, card: CardPayment) {
  const settled = await settlePosTransaction(posSettlementStore(accountId), id, card);
  const transaction = await getPosTransaction(accountId, id);
  if (!transaction) throw Object.assign(new Error("Transaction not found."), { status: 404 });
  return { ...settled, transaction };
}

// How long a counter QR stays payable. Long enough for Afterpay's sign-in and
// checks on the customer's phone (several minutes is normal), short enough that
// a forgotten QR is not a live payment link for a day. Stripe's floor is 30.
const POS_CHECKOUT_MINUTES = 60;

// Clarity Pay at the counter: create a Stripe Checkout session for this sale.
// The client renders the returned URL as a QR code so the customer can pay
// contactless from their own phone (Apple Pay / Google Pay), or opens it
// directly to key a card in on the till.
async function createPosCheckout(accountId: string, id: string, req: Request) {
  // "afterpay" opens the customer's phone straight on Afterpay rather than on
  // a list of ways to pay. Anything else is the usual everything-on page.
  const afterpayOnly = (await parseBody(req).catch(() => ({})))?.method === "afterpay";
  const transaction = await getPosTransaction(accountId, id);
  if (!transaction) throw Object.assign(new Error("Transaction not found."), { status: 404 });
  if (transaction.status === "paid") {
    throw Object.assign(new Error(`${transaction.receiptNumber} is already paid.`), { status: 409, code: "POS_ALREADY_PAID" });
  }
  if (transaction.status !== "pending") {
    throw Object.assign(new Error(`${transaction.receiptNumber} is ${transaction.status} and cannot be paid.`), {
      status: 409,
      code: "POS_NOT_PENDING",
    });
  }

  const credential = await stripeFor(accountId);
  requireStripeFeature(credential, "till");
  // A QR shown earlier for this sale is closed before a new one opens, or the
  // customer could pay on both. One they already paid on is the payment.
  const earlier = await posTransactionRow(accountId, id);
  if (earlier && (await releasePosCheckout(accountId, earlier)).state === "succeeded") {
    throw Object.assign(new Error(`${transaction.receiptNumber} is already paid.`), { status: 409, code: "POS_ALREADY_PAID" });
  }
  // Switching from Tap to Pay to the QR: the tap has to be finished with first,
  // or the customer could pay both ways.
  const released = await releaseTerminalAttempt(accountId, id);
  if (released.state === "succeeded") {
    throw Object.assign(new Error(`${transaction.receiptNumber} is already paid.`), { status: 409, code: "POS_ALREADY_PAID" });
  }
  if (released.state === "processing") {
    throw Object.assign(new Error("A card tap for this sale is still processing. Wait a moment and check again."), {
      status: 409,
      code: "TERMINAL_PROCESSING",
    });
  }
  // What the card owes, from the stored sale: a voucher's slice is already paid
  // and must not be charged again.
  const dueCents = await posCardDueCentsFor(accountId, id);
  if (dueCents <= 0) {
    throw Object.assign(new Error(`${transaction.receiptNumber} has nothing left for a card to pay.`), {
      status: 409,
      code: "POS_NOTHING_DUE",
    });
  }
  const branding = await resolveInvoiceBranding(accountId);
  const origin = new URL(req.url).origin;
  const receiptNumber = String(transaction.receiptNumber);
  const mt = messageText(branding.messageLanguage);

  const session = await createStripeCheckoutSessionWith(credential, {
    amount: dueCents / 100,
    currency: String(transaction.currency),
    productName: `${transaction.description} - ${branding.businessName}`,
    productDescription: transaction.customerName ? mt("For {name}", { name: transaction.customerName }) : "",
    customerEmail: transaction.customerEmail || "",
    clientReferenceId: String(transaction.id),
    metadata: { pos_transaction_id: String(transaction.id), account_id: accountId, receipt_number: receiptNumber },
    successUrl: `${origin}/pos-paid?receipt=${encodeURIComponent(receiptNumber)}`,
    cancelUrl: `${origin}/pos-cancelled?receipt=${encodeURIComponent(receiptNumber)}`,
    // A known end, so a QR left on a forgotten screen stops taking money.
    expiresInMinutes: POS_CHECKOUT_MINUTES,
    paymentMethodTypes: afterpayOnly ? ["afterpay_clearpay"] : undefined,
  }).catch((error) => {
    // Afterpay switched off for the account, or the amount outside Afterpay's
    // limits: say so in words the counter can act on.
    if (!afterpayOnly) throw error;
    throw Object.assign(
      new Error(`Afterpay can't take this payment (${error instanceof Error ? error.message : "Stripe refused it"}). Use the normal QR instead.`),
      { status: 409, code: "AFTERPAY_UNAVAILABLE" },
    );
  });

  await supabase("billing_pos_transactions", {
    method: "PATCH",
    query: `id=eq.${encodeFilter(id)}&account_id=eq.${encodeFilter(accountId)}`,
    body: { stripe_session_id: session.sessionId, updated_at: nowIso() },
    prefer: "return=minimal",
  });

  return { url: session.url, sessionId: session.sessionId, receiptNumber, afterpay: afterpayOnly };
}

// Polled by the checkout modal while the QR is on screen. Asking Stripe
// directly (rather than waiting for a webhook) means the till updates even if
// webhook delivery is delayed or the endpoint is not configured.
async function syncPosCheckout(accountId: string, id: string) {
  const transaction = await getPosTransaction(accountId, id);
  if (!transaction) throw Object.assign(new Error("Transaction not found."), { status: 404 });
  // Settled already -- by the webhook, or an earlier poll -- still shows the
  // codes, or a till that missed the moment would never see them.
  if (transaction.status === "paid") return { transaction, paid: true, issuedCoupons: await couponsForSale(accountId, id) };

  const rows = await supabase("billing_pos_transactions", {
    query: `select=stripe_session_id&id=eq.${encodeFilter(id)}&account_id=eq.${encodeFilter(accountId)}&limit=1`,
  });
  const sessionId = cleanString(rows[0]?.stripe_session_id, "", 200);
  if (!sessionId) return { transaction, paid: false };

  const session = await retrieveStripeCheckoutSession(accountId, sessionId);
  if (!session.paid) return { transaction, paid: false, expired: session.expired };

  // Stripe has confirmed. This poll runs every few seconds while the QR is on
  // screen and keeps running after the sale clears, which is exactly why
  // settling is safe to repeat.
  const settled = await settlePosCardPayment(accountId, id, {
    channel: "stripe_checkout",
    paymentIntentId: session.paymentIntentId || sessionId,
    amountCents: session.amountTotal,
  });
  return {
    transaction: settled.transaction,
    paid: true,
    issuedPasses: settled.issuedPasses,
    issuedCoupons: await couponsForSale(accountId, id),
  };
}

/**
 * Close the QR (Stripe Checkout) of a sale that is still pending, before
 * something else takes the sale over: a tap, a new QR, a void, or a payment
 * marked by hand. If the customer already paid on it, the sale is settled from
 * that payment and "succeeded" comes back, so the caller stops.
 */
async function releasePosCheckout(accountId: string, row: Record<string, unknown>) {
  const id = String(row.id ?? "");
  const sessionId = cleanString(row.stripe_session_id, "", 200);
  if (!sessionId || row.status !== "pending") return { state: "none" as const };
  const sync = await syncPosCheckout(accountId, id);
  if (sync.paid) return { state: "succeeded" as const, issuedPasses: sync.issuedPasses || [] };
  if (sync.expired) return { state: "closed" as const };
  try {
    await stripeRequest(accountId, `checkout/sessions/${encodeURIComponent(sessionId)}/expire`, { method: "POST" });
  } catch (error) {
    // Expiring fails when the session completed or expired in the meantime.
    const again = await syncPosCheckout(accountId, id);
    if (again.paid) return { state: "succeeded" as const, issuedPasses: again.issuedPasses || [] };
    if (!again.expired) throw error;
  }
  return { state: "closed" as const };
}

/**
 * Settle the QR sales nobody was watching when they were paid.
 *
 * The till's poll settles a sale while it is on screen and the webhook settles
 * it when it is not, but neither is guaranteed: a screen goes to sleep, a
 * webhook is misconfigured. This runs on a schedule and asks Stripe directly
 * about every pending sale with an open QR from the last two days. Settling is
 * idempotent, so it overlapping the poll or the webhook is harmless.
 *
 * Online orders go through confirmOnlineOrder, which also sends the buyer's
 * email and voids an order whose page has closed unpaid. Till sales are left
 * pending when their QR expires: whether to void one is the coach's call.
 */
export async function sweepPendingPosCheckouts(options: { budgetMs: number }) {
  const startedAt = Date.now();
  const since = new Date(startedAt - 48 * 60 * 60 * 1000).toISOString();
  const rows = (await supabase("billing_pos_transactions", {
    query:
      `select=id,account_id,receipt_number,source&status=eq.pending&stripe_session_id=not.is.null` +
      `&created_at=gte.${encodeFilter(since)}&order=created_at.asc&limit=200`,
  })) as Array<Record<string, unknown>>;
  const result = { pending: rows.length, checked: 0, settled: [] as string[], needsAttention: [] as string[] };
  for (const row of rows) {
    if (Date.now() - startedAt > options.budgetMs) break;
    const accountId = String(row.account_id ?? "");
    const id = String(row.id ?? "");
    const receipt = String(row.receipt_number ?? id);
    try {
      if (row.source === "online") {
        const summary = await confirmOnlineOrder(accountId, id);
        if (summary.status === "paid") result.settled.push(receipt);
      } else {
        const sync = await syncPosCheckout(accountId, id);
        if (sync.paid) result.settled.push(receipt);
      }
      result.checked += 1;
    } catch (error) {
      // A payment that does not match its sale (wrong amount, say) is refused
      // by settlePosTransaction for a person to sort out. Logged, and the rest
      // of the sweep carries on.
      result.needsAttention.push(receipt);
      console.error("pos_checkout_sweep:needs_attention", accountId, receipt, error instanceof Error ? error.message : error);
    }
  }
  return result;
}

// --- Tap to Pay (Stripe Terminal) --------------------------------------------
// Another way for Clarity Pay to collect the card part of an existing sale. The
// sale, its amount and everything paying it does stay exactly where they were:
// the phone is handed a PaymentIntent the server priced from the stored sale,
// and success comes back through settlePosCardPayment like the QR does.
//
// billing_terminal_payments holds one row per intent. At most one is open per
// sale (a partial unique index), which is what stops two taps -- or a tap and a
// QR -- from both charging.

type TerminalAttempt = {
  id: string;
  transaction_id: string;
  payment_intent_id: string | null;
  status: "open" | "succeeded" | "canceled";
  channel: "terminal_tap_to_pay" | "terminal_reader";
  created_at: string;
};

// A claimed slot whose intent never arrived (the function died between the two
// writes) stops blocking the sale after this long.
const TERMINAL_CLAIM_STALE_MS = 2 * 60 * 1000;

async function terminalCredential(accountId: string) {
  const credential = await stripeFor(accountId);
  requireStripeFeature(credential, "terminal");
  return credential;
}

async function terminalAttempts(accountId: string, transactionId: string, onlyOpen = false) {
  return (await supabase("billing_terminal_payments", {
    query:
      `select=*&account_id=eq.${encodeFilter(accountId)}&transaction_id=eq.${encodeFilter(transactionId)}` +
      `${onlyOpen ? "&status=eq.open" : ""}&order=created_at.desc&limit=1`,
  })) as TerminalAttempt[];
}

async function setTerminalAttempt(accountId: string, attemptId: string, patch: Record<string, unknown>) {
  await supabase("billing_terminal_payments", {
    method: "PATCH",
    query: `id=eq.${encodeFilter(attemptId)}&account_id=eq.${encodeFilter(accountId)}`,
    body: { ...patch, updated_at: nowIso() },
    prefer: "return=minimal",
  });
}

async function posTendersFor(accountId: string, transactionId: string) {
  const rows = (await supabase("billing_payment_tenders", {
    query:
      `select=tender_kind,channel,amount_cents,currency,card_brand,card_last4` +
      `&account_id=eq.${encodeFilter(accountId)}&purchase_ref=eq.${encodeFilter(`pos:${transactionId}`)}&order=created_at.asc`,
  }).catch(() => [])) as Array<Record<string, unknown>>;
  return rows.map((row) => ({
    kind: String(row.tender_kind ?? ""),
    channel: String(row.channel ?? ""),
    amount: (Number(row.amount_cents) || 0) / 100,
    currency: String(row.currency ?? ""),
    cardBrand: String(row.card_brand ?? ""),
    cardLast4: String(row.card_last4 ?? ""),
  }));
}

async function terminalPaidResponse(accountId: string, transactionId: string, issuedPasses: string[] = []) {
  const transaction = await getPosTransaction(accountId, transactionId);
  if (!transaction) throw Object.assign(new Error("Transaction not found."), { status: 404 });
  return {
    state: "succeeded" as const,
    transaction,
    tenders: await posTendersFor(accountId, transactionId),
    issuedPasses,
    issuedCoupons: await couponsForSale(accountId, transactionId),
  };
}

/** A Terminal intent Stripe says succeeded: settle the sale it belongs to. */
async function settleTerminalIntent(accountId: string, attempt: TerminalAttempt, intent: TerminalIntent) {
  const settled = await settlePosCardPayment(accountId, attempt.transaction_id, {
    channel: attempt.channel,
    paymentIntentId: intent.id,
    amountCents: intent.amountCents,
    cardBrand: intent.cardBrand,
    cardLast4: intent.cardLast4,
  });
  await setTerminalAttempt(accountId, attempt.id, { status: "succeeded" });
  return terminalPaidResponse(accountId, attempt.transaction_id, settled.issuedPasses);
}

type ClarityLocation = { id: string; name: string; address: string; isDefault: boolean };

async function clarityLocations(accountId: string): Promise<ClarityLocation[]> {
  const rows = await supabase("settings", {
    query: settingsSelectQuery(accountId, {
      select: "value",
      filters: [`key=eq.${encodeFilter("locationsJson")}`, "limit=1"],
    }),
  });
  let raw: unknown = [];
  try {
    raw = rows[0]?.value ? JSON.parse(rows[0].value) : [];
  } catch {
    raw = [];
  }
  return (Array.isArray(raw) ? raw : [])
    .filter((entry) => entry && typeof entry === "object" && entry.active !== false && entry.archived !== true)
    .map((entry) => ({
      id: cleanString(entry.id, "", 120),
      name: cleanString(entry.name, "", 140),
      address: cleanString(entry.address, "", 400),
      isDefault: entry.isDefault === true,
    }))
    .filter((entry) => entry.id);
}

async function accountCountry(accountId: string) {
  const rows = await supabase("settings", {
    query: settingsSelectQuery(accountId, {
      select: "value",
      filters: [`key=eq.${encodeFilter("accountCountry")}`, "limit=1"],
    }),
  });
  return cleanPhoneCountry(rows[0]?.value);
}

/**
 * The Stripe Terminal location for the Clarity location this phone is at,
 * created with Stripe the first time it is needed. Falls back to the default
 * location when the phone has not picked one (or picked one that has gone).
 */
async function terminalLocation(
  accountId: string,
  credential: Awaited<ReturnType<typeof terminalCredential>>,
  requestedId: unknown,
) {
  const locations = await clarityLocations(accountId);
  const wanted = cleanString(requestedId, "", 120);
  const location =
    locations.find((entry) => entry.id === wanted) || locations.find((entry) => entry.isDefault) || locations[0];
  if (!location) {
    throw Object.assign(new Error("Add a location with its address in Settings › Locations before using Tap to Pay."), {
      status: 409,
      code: "TERMINAL_LOCATION_REQUIRED",
    });
  }
  const mappingQuery =
    `select=stripe_terminal_location_id&account_id=eq.${encodeFilter(accountId)}` +
    `&clarity_location_id=eq.${encodeFilter(location.id)}&livemode=eq.${credential.livemode}&limit=1`;
  const existing = await supabase("billing_terminal_locations", { query: mappingQuery });
  if (existing[0]?.stripe_terminal_location_id) {
    return { clarityLocationId: location.id, name: location.name, stripeLocationId: String(existing[0].stripe_terminal_location_id) };
  }
  const stripeLocationId = await createTerminalLocation(credential, {
    displayName: location.name,
    address: location.address,
    country: await accountCountry(accountId),
    clarityLocationId: location.id,
  });
  await supabase("billing_terminal_locations", {
    method: "POST",
    query: "on_conflict=account_id,clarity_location_id,livemode",
    prefer: "resolution=ignore-duplicates,return=minimal",
    body: [
      {
        account_id: accountId,
        clarity_location_id: location.id,
        livemode: credential.livemode,
        stripe_terminal_location_id: stripeLocationId,
        created_at: nowIso(),
        updated_at: nowIso(),
      },
    ],
  });
  // Two phones setting up at once each make a Stripe location; the first
  // mapping written is the one everybody uses from then on.
  const stored = await supabase("billing_terminal_locations", { query: mappingQuery });
  return {
    clarityLocationId: location.id,
    name: location.name,
    stripeLocationId: String(stored[0]?.stripe_terminal_location_id || stripeLocationId),
  };
}

async function terminalStatus(accountId: string) {
  const connection = await accountStripeConnection(accountId);
  let capability = "";
  try {
    const credential = resolveStripeCredential(connection);
    if (credential.route === "clarity_pay") capability = await cardPaymentsCapability(credential);
  } catch (error) {
    // Not set up, or Stripe unreachable: either way the answer is "not now",
    // and terminalAvailability says why in words a coach can act on.
    console.error("billing_api:terminal_status_capability", accountId, (error as Error)?.message);
  }
  const availability = terminalAvailability(connection, capability);
  const locations = availability.available
    ? (await clarityLocations(accountId)).map(({ id, name, isDefault }) => ({ id, name, isDefault }))
    : [];
  return { ...availability, locations };
}

async function terminalLocationFor(accountId: string, body: Record<string, unknown>) {
  const credential = await terminalCredential(accountId);
  return { ...(await terminalLocation(accountId, credential, body?.locationId)), testMode: !credential.livemode };
}

async function terminalConnectionToken(accountId: string, body: Record<string, unknown>) {
  const credential = await terminalCredential(accountId);
  const location = await terminalLocation(accountId, credential, body?.locationId);
  return { secret: await createConnectionToken(credential, location.stripeLocationId) };
}

/**
 * Start (or pick back up) the card payment for a pending sale.
 *
 * The request names the sale and nothing else about the money. The amount is
 * what the stored sale says the card owes. A second call for the same sale gets
 * the same open intent back rather than a new one, so a double tap, a restart or
 * a flaky connection cannot put two charges on the go.
 */
export async function startTerminalPayment(
  accountId: string,
  actorId: string,
  body: Record<string, unknown>,
) {
  const transactionId = cleanString(body?.transactionId, "", 160);
  const credential = await terminalCredential(accountId);
  const row = await posTransactionRow(accountId, transactionId);
  if (!row) throw Object.assign(new Error("Transaction not found."), { status: 404 });
  if (row.status === "paid") return terminalPaidResponse(accountId, transactionId);
  if (row.status !== "pending") {
    throw Object.assign(new Error(`${row.receipt_number} is ${row.status} and cannot be paid.`), {
      status: 409,
      code: "POS_NOT_PENDING",
    });
  }

  // The QR may have been shown first. If the customer already paid there, that
  // is the payment; if not, it is closed so they cannot pay both ways.
  const qr = await releasePosCheckout(accountId, row);
  if (qr.state === "succeeded") return terminalPaidResponse(accountId, transactionId, qr.issuedPasses);

  const due = posCardDueCents(row);
  if (due <= 0) {
    throw Object.assign(new Error(`${row.receipt_number} has nothing left for a card to pay.`), {
      status: 409,
      code: "POS_NOTHING_DUE",
    });
  }
  const currency = cleanString(row.currency, "", 3).toUpperCase();

  const [open] = await terminalAttempts(accountId, transactionId, true);
  if (open) {
    if (!open.payment_intent_id) {
      if (Date.now() - new Date(open.created_at).getTime() < TERMINAL_CLAIM_STALE_MS) {
        throw Object.assign(new Error("This payment is already being started on another device."), {
          status: 409,
          code: "TERMINAL_BUSY",
        });
      }
      await setTerminalAttempt(accountId, open.id, { status: "canceled" });
    } else {
      const intent = await retrieveTerminalPaymentIntent(credential, open.payment_intent_id);
      if (intent.state === "succeeded") return settleTerminalIntent(accountId, open, intent);
      if (intent.state === "processing") return { state: "processing" as const };
      if ((intent.state === "open" || intent.state === "declined") && intent.amountCents === due) {
        return {
          state: "open" as const,
          paymentIntentId: intent.id,
          clientSecret: intent.clientSecret,
          amount: due / 100,
          currency,
          reused: true,
        };
      }
      // Cancelled at Stripe, or for an amount the sale no longer owes.
      const cancelled = await cancelTerminalPaymentIntent(credential, intent.id);
      if (cancelled.state === "succeeded") return settleTerminalIntent(accountId, open, cancelled);
      if (cancelled.state === "processing") return { state: "processing" as const };
      await setTerminalAttempt(accountId, open.id, { status: "canceled" });
    }
  }

  const location = await terminalLocation(accountId, credential, body?.locationId);
  const device = (body?.device || {}) as Record<string, unknown>;
  const attempt = {
    id: randomUUID(),
    account_id: accountId,
    transaction_id: transactionId,
    payment_intent_id: null as string | null,
    amount_cents: due,
    currency,
    livemode: credential.livemode,
    status: "open",
    channel: "terminal_tap_to_pay",
    device_id: cleanString(device.id, "", 120) || null,
    device_name: cleanString(device.name, "", 120) || null,
    actor_id: actorId || null,
    clarity_location_id: location.clarityLocationId,
    stripe_terminal_location_id: location.stripeLocationId,
    created_at: nowIso(),
    updated_at: nowIso(),
  };
  try {
    await supabase("billing_terminal_payments", { method: "POST", body: [attempt], prefer: "return=minimal" });
  } catch (error) {
    if ((error as { supabaseStatus?: number })?.supabaseStatus === 409) {
      throw Object.assign(new Error("This payment is already being started on another device."), {
        status: 409,
        code: "TERMINAL_BUSY",
      });
    }
    throw error;
  }

  let intent: TerminalIntent;
  try {
    intent = await createTerminalPaymentIntent(credential, {
      amountCents: due,
      currency,
      // One key per attempt: a retry of this create returns the same intent,
      // and a fresh attempt after a cancel gets a fresh one.
      idempotencyKey: `clarity-terminal-${attempt.id}`,
      description: `${cleanString(row.receipt_number, "", 60)} ${cleanString(row.description, "", 200)}`.trim(),
      // Reconciliation context only. The Clarity rows stay the record.
      metadata: {
        clarity_account_id: accountId,
        clarity_transaction_id: transactionId,
        clarity_receipt_number: cleanString(row.receipt_number, "", 60),
        booking_id: cleanString(row.booking_id, "", 160),
        customer_id: cleanString(row.customer_id, "", 160),
        source: cleanString(row.source, "", 40),
      },
    });
  } catch (error) {
    await setTerminalAttempt(accountId, attempt.id, { status: "canceled" }).catch(() => null);
    throw error;
  }
  await setTerminalAttempt(accountId, attempt.id, { payment_intent_id: intent.id });
  return {
    state: "open" as const,
    paymentIntentId: intent.id,
    clientSecret: intent.clientSecret,
    amount: due / 100,
    currency,
    reused: false,
  };
}

/**
 * Where the card payment for a sale stands, settling it if Stripe says it
 * went through.
 *
 * This is what the phone asks whenever it is unsure -- the tap finished but the
 * answer never arrived, the app was closed mid-payment, the signal dropped.
 * Stripe is asked directly, so a missing or late webhook changes nothing.
 */
export async function terminalPaymentState(accountId: string, transactionId: string) {
  const row = await posTransactionRow(accountId, transactionId);
  if (!row) throw Object.assign(new Error("Transaction not found."), { status: 404 });
  const [attempt] = await terminalAttempts(accountId, transactionId);
  if (attempt?.payment_intent_id && attempt.status !== "canceled") {
    const credential = await terminalCredential(accountId);
    const intent = await retrieveTerminalPaymentIntent(credential, attempt.payment_intent_id);
    if (intent.state === "succeeded") return settleTerminalIntent(accountId, attempt, intent);
    if (row.status === "paid") return terminalPaidResponse(accountId, transactionId);
    if (intent.state === "cancelled") {
      await setTerminalAttempt(accountId, attempt.id, { status: "canceled" });
      return { state: "cancelled" as const };
    }
    if (intent.state === "declined") return { state: "declined" as const, message: intent.declineMessage };
    return { state: intent.state };
  }
  if (row.status === "paid") return terminalPaidResponse(accountId, transactionId);
  return { state: attempt?.status === "open" ? ("open" as const) : ("none" as const) };
}

/**
 * Stripe's payment_intent.succeeded, for a Tap to Pay payment.
 *
 * The phone normally settles its own payment by asking the server
 * (terminalPaymentState). This is for when it could not: the app was closed
 * or lost signal after the tap. The event only says which intent to look at;
 * the intent is fetched fresh from Stripe and the attempt row must belong to
 * this business, so nothing in the event body is trusted beyond its id. A
 * settle already done by the phone makes this a no-op.
 *
 * Returns what happened rather than throwing on a payment that does not add up
 * (voided sale, wrong amount, second card): those need a person, and a webhook
 * error would only make Stripe redeliver the same event for days.
 */
export async function settleTerminalPaymentFromWebhook(accountId: string, paymentIntentId: string) {
  if (!/^pi_[A-Za-z0-9]+$/.test(paymentIntentId)) return { ignored: "not_a_payment_intent" };
  const rows = (await supabase("billing_terminal_payments", {
    query:
      `select=*&account_id=eq.${encodeFilter(accountId)}` +
      `&payment_intent_id=eq.${encodeFilter(paymentIntentId)}&limit=1`,
  })) as TerminalAttempt[];
  const attempt = rows[0];
  // A Clarity Pay charge that is not a Tap to Pay one (the QR, an invoice).
  if (!attempt) return { ignored: "not_a_terminal_payment" };
  const credential = await terminalCredential(accountId);
  const intent = await retrieveTerminalPaymentIntent(credential, paymentIntentId);
  if (intent.state !== "succeeded") return { ignored: `intent_${intent.state}` };
  try {
    const settled = await settleTerminalIntent(accountId, attempt, intent);
    return { settled: attempt.transaction_id, receipt: settled.transaction.receiptNumber };
  } catch (error) {
    const status = Number((error as { status?: unknown })?.status);
    if (status === 409 || status === 404) {
      console.error("billing_api:terminal_webhook_needs_attention", accountId, paymentIntentId, (error as Error).message);
      return { needsAttention: (error as { code?: string })?.code || "conflict", transaction: attempt.transaction_id };
    }
    throw error;
  }
}

/**
 * A card payment refunded in the business's Stripe dashboard (charge.refunded).
 *
 * Finds the sale that payment settled and, when the whole card part has gone
 * back, marks it refunded with the same effects as Refund in Clarity: stock
 * back on the shelf, voucher value restored. The status flip is a
 * compare-and-swap on status=paid, so a refund started from Clarity (which
 * also fires this event) and Stripe's retries never apply the effects twice.
 * See posChargeRefundAction for what counts.
 */
export async function refundPosSaleFromStripeCharge(accountId: string, charge: Record<string, unknown>) {
  const intent = charge?.payment_intent;
  const paymentIntentId = typeof intent === "string" ? intent : String((intent as { id?: unknown })?.id || "");
  if (!/^pi_[A-Za-z0-9]+$/.test(paymentIntentId)) return { ignored: "no_payment_intent" };
  const rows = (await supabase("billing_pos_transactions", {
    query:
      `select=*&account_id=eq.${encodeFilter(accountId)}` +
      `&stripe_payment_intent_id=eq.${encodeFilter(paymentIntentId)}&limit=1`,
  })) as Array<Record<string, unknown>>;
  const row = rows[0];
  // An invoice payment, a player-portal purchase: not a till sale.
  if (!row) return { ignored: "not_a_pos_sale" };

  const action = posChargeRefundAction(row, {
    amount: Number(charge?.amount) || 0,
    amountRefunded: Number(charge?.amount_refunded) || 0,
  });
  if (action === "already" || action === "partial") return { ignored: action, receipt: row.receipt_number };
  if (action === "needs_attention") {
    console.error("billing_api:stripe_refund_needs_attention", accountId, paymentIntentId, row.receipt_number, row.status);
    return { needsAttention: "sale_not_paid", receipt: row.receipt_number };
  }

  // The charge Stripe sends here does not list its refunds, so ask for the one
  // that was just made. Its id is what stops the sale being marked paid again.
  const lookup = new URLSearchParams();
  lookup.set("payment_intent", paymentIntentId);
  lookup.set("limit", "1");
  const refunds = await stripeRequestWith(await stripeFor(accountId), "refunds", { params: lookup });
  const refundId = String((refunds?.data || [])[0]?.id || "");
  if (!refundId) throw new Error(`Stripe listed no refund for ${paymentIntentId}.`);

  const id = String(row.id ?? "");
  const claimed = (await supabase("billing_pos_transactions", {
    method: "PATCH",
    query:
      `id=eq.${encodeFilter(id)}&account_id=eq.${encodeFilter(accountId)}` +
      `&status=eq.${action === "mark_refunded" ? "paid" : "refunded"}&stripe_refund_id=is.null`,
    body: { status: "refunded", stripe_refund_id: refundId, refunded_at: nowIso(), updated_at: nowIso() },
    prefer: "return=representation",
  })) as Array<Record<string, unknown>>;
  if (!claimed.length) return { ignored: "already", receipt: row.receipt_number };
  if (action === "mark_refunded") {
    await syncPosStock(accountId, id, "refunded");
    await syncPosCoupon(accountId, claimed[0], "refunded");
  }
  return { refunded: id, receipt: row.receipt_number };
}

/**
 * Stand down the open Terminal payment on a sale, if there is one.
 *
 * Only an intent Stripe still holds open is cancelled. One that went through is
 * settled and reported as such; one still processing is left alone and
 * reported, because the card may have been charged.
 */
export async function releaseTerminalAttempt(accountId: string, transactionId: string) {
  const [open] = await terminalAttempts(accountId, transactionId, true);
  if (!open) return { state: "none" as const };
  if (!open.payment_intent_id) {
    await setTerminalAttempt(accountId, open.id, { status: "canceled" });
    return { state: "cancelled" as const };
  }
  const credential = await terminalCredential(accountId);
  const intent = await cancelTerminalPaymentIntent(credential, open.payment_intent_id);
  if (intent.state === "succeeded") return settleTerminalIntent(accountId, open, intent);
  if (intent.state === "processing") return { state: "processing" as const };
  await setTerminalAttempt(accountId, open.id, { status: "canceled" });
  return { state: "cancelled" as const };
}

// bookingId -> the sale that settled it. Drives the "paid at POS" badge on
// lesson cards and the Unpaid/Paid filter on the invoice pull lists. Only paid
// sales count: a pending Clarity Pay session is not money in the till.
async function posBookingPayments(accountId: string, bookingIds: string[]) {
  if (!bookingIds.length) return { payments: {} as Record<string, unknown> };
  const wanted = bookingIds.slice(0, 400);
  const list = wanted.map((id) => `"${id.replace(/"/g, "")}"`).join(",");
  // booking_id for sales written before booking_ids existed (and for the first
  // lesson on every sale since); booking_ids for the rest of a multi-lesson one.
  // Two reads rather than one `or=`: the id list is already most of a URL, and
  // doubling it is how a lookup starts coming back 414.
  const base =
    `select=id,receipt_number,booking_id,booking_ids,amount,currency,payment_method_name,payment_method_kind,paid_at` +
    `&account_id=eq.${encodeFilter(accountId)}&status=eq.paid`;
  const [byFirst, byList] = await Promise.all([
    supabase("billing_pos_transactions", { query: `${base}&booking_id=in.(${encodeURIComponent(list)})` }),
    supabase("billing_pos_transactions", { query: `${base}&booking_ids=ov.${encodeURIComponent(`{${list}}`)}` }),
  ]);
  const rows = [...(byFirst as unknown[]), ...(byList as unknown[])];
  const wantedSet = new Set(wanted);
  const payments: Record<string, unknown> = {};
  for (const row of rows as Array<Record<string, unknown>>) {
    for (const bookingId of posBookingIds(row)) {
      if (!wantedSet.has(bookingId)) continue;
      payments[bookingId] = {
        id: row.id,
        receiptNumber: row.receipt_number,
        amount: Number(row.amount) || 0,
        currency: row.currency || "NZD",
        paymentMethodName: row.payment_method_name,
        // Carried as well as the name because a pass is not money and the two
        // must be distinguishable without reading a label somebody renamed. A
        // lesson settled with a credit shows a $0 sale, and "paid $0.00" on a
        // profile is worse than saying nothing.
        paymentMethodKind: paymentMethodKind(row.payment_method_kind),
        paidAt: row.paid_at || "",
      };
    }
  }
  return { payments };
}

/**
 * The arithmetic behind the counter-takings tiles.
 *
 * Pulled out of posSummary so the one thing here that is genuinely easy to get
 * wrong -- what counts as money and what does not -- can be tested without a
 * database. Three kinds of value pass through a till and only one of them is
 * takings:
 *
 *   * Cash, card, bank: money, and it reconciles against a float.
 *   * A voucher: money that came in earlier, when the voucher was sold. Netted
 *     off the tendering method so a $100 sale settled with a $60 voucher does
 *     not show $100 in the drawer, and reported as its own row.
 *   * A pass credit: not money at all, in either direction. The revenue was
 *     recognised when the pass was sold; counting the lesson too reads $180 for
 *     $90 of actual money. The sale is $0 -- nothing was tendered -- and what
 *     it delivered is reported beside the takings, never inside them.
 */
export function summarisePosTakings(
  paid: Array<{
    paymentMethodName?: unknown;
    paymentMethodKind?: unknown;
    amount?: unknown;
    couponAmount?: unknown;
    listedAmount?: unknown;
  }>,
) {
  // The kind travels with the bucket so a reader never has to match on the
  // name. A coach can rename "Pass" to "Passes" in Settings, and a report that
  // string-matched it would silently start reporting nothing -- the same trap
  // that made seeding this method as `custom` a bad idea in the first place.
  const byMethod = new Map<
    string,
    { paymentMethodName: string; kind: string; count: number; total: number }
  >();
  const addToMethod = (name: string, amount: number, countsAsSale: boolean, kind = "custom") => {
    if (amount <= 0 && !countsAsSale) return;
    const bucket = byMethod.get(name) || { paymentMethodName: name, kind, count: 0, total: 0 };
    if (countsAsSale) bucket.count += 1;
    bucket.total = round2(bucket.total + amount);
    byMethod.set(name, bucket);
  };

  let couponTotal = 0;
  let passCount = 0;
  let passValue = 0;
  for (const entry of paid) {
    const couponAmount = round2(cleanNumber(entry.couponAmount, 0, { min: 0 }));
    couponTotal = round2(couponTotal + couponAmount);
    if (entry.paymentMethodKind === "pass") {
      passCount += 1;
      passValue = round2(passValue + cleanNumber(entry.listedAmount, 0, { min: 0 }));
    }
    addToMethod(
      String(entry.paymentMethodName ?? ""),
      round2(cleanNumber(entry.amount, 0) - couponAmount),
      true,
      String(entry.paymentMethodKind || "custom"),
    );
  }
  if (couponTotal > 0) addToMethod("Coupons redeemed", couponTotal, false, "coupon");

  return {
    couponTotal,
    passCount,
    passValue,
    // A pass sale is $0, so it sorts last on total. That is the right place for
    // it: the tiles above it are the ones that hold money.
    byMethod: [...byMethod.values()].sort((a, b) => b.total - a.total),
    paidTotal: round2(paid.reduce((sum, entry) => sum + cleanNumber(entry.amount, 0), 0)),
  };
}

// Counter takings for a date range, split by method. Kept out of
// reports/summary on purpose: mixing it in there is exactly the double-count
// this whole section is designed to avoid.
async function posSummary(accountId: string, url: URL) {
  const { transactions } = await listPosTransactions(accountId, url);
  const paid = transactions.filter((entry) => entry.status === "paid");
  const takings = summarisePosTakings(paid as Parameters<typeof summarisePosTakings>[0]);

  return {
    currency: paid[0]?.currency || (await resolveDefaultCurrency(accountId)),
    paidCount: paid.length,
    pendingCount: transactions.filter((entry) => entry.status === "pending").length,
    // The headline stays the full value of what went out the door; the method
    // breakdown underneath is what reconciles against a till float.
    ...takings,
  };
}

// Everything billed to one client, for the Transactions tab on their profile.
//
// Money ties to a person three ways, gathered here in one response:
//   - POS sales and Optix lesson passes carrying their client id
//   - invoices addressed to them (customer_id — the picker or an email match)
//   - invoices that contain one of their lessons as a line item without being
//     addressed to them: the bulk-invoice case, where a parent or employer is
//     billed for several people's lessons at once. The lesson inside belongs
//     to this client, so the invoice shows in their history tagged
//     relation "included" rather than "billed".
async function customerTransactions(accountId: string, url: URL) {
  const personId = cleanString(url.searchParams.get("personId"), "", 160);
  if (!personId) throw Object.assign(new Error("personId is required."), { status: 400 });

  const posUrl = new URL(url.toString());
  posUrl.searchParams.set("customerId", personId);
  posUrl.searchParams.set("limit", "200");

  const [pos, billedRows, bookingRows] = await Promise.all([
    listPosTransactions(accountId, posUrl),
    supabase("billing_invoices", {
      query: `select=*&account_id=eq.${encodeFilter(accountId)}&customer_id=eq.${encodeFilter(personId)}&order=issue_date.desc,created_at.desc&limit=200`,
    }),
    // Read-only, per this function's protected rules: the client's lessons are
    // only read to find which invoices their bookings were pulled into.
    supabase("calendar_items", {
      query: `select=id&account_id=eq.${encodeFilter(accountId)}&person_id=eq.${encodeFilter(personId)}&limit=1000`,
    }),
  ]);

  const billed = (billedRows as Array<Record<string, unknown>>).map((row) => ({ ...invoiceRowToApi(row), relation: "billed" }));
  const seen = new Set(billed.map((invoice) => String(invoice.id)));

  const bookingIds = (bookingRows as Array<{ id?: unknown }>).map((row) => String(row?.id ?? "")).filter(Boolean);
  const included: Array<Record<string, unknown>> = [];
  if (bookingIds.length) {
    const invoiceIds = new Set<string>();
    for (let index = 0; index < bookingIds.length; index += 200) {
      const list = bookingIds.slice(index, index + 200).map((id) => `"${id.replace(/"/g, "")}"`).join(",");
      const links = await supabase("billing_booking_invoice_links", {
        query: `select=invoice_id&account_id=eq.${encodeFilter(accountId)}&booking_id=in.(${encodeURIComponent(list)})`,
      });
      for (const link of links as Array<Record<string, unknown>>) {
        const invoiceId = String(link.invoice_id ?? "");
        if (invoiceId && !seen.has(invoiceId)) invoiceIds.add(invoiceId);
      }
    }
    if (invoiceIds.size) {
      const list = [...invoiceIds].map((id) => `"${id.replace(/"/g, "")}"`).join(",");
      const rows = await supabase("billing_invoices", {
        query: `select=*&account_id=eq.${encodeFilter(accountId)}&id=in.(${encodeURIComponent(list)})`,
      });
      for (const row of rows as Array<Record<string, unknown>>) included.push({ ...invoiceRowToApi(row), relation: "included" });
    }
  }

  /* Vouchers filed under this person.
   *
   * Two ways, and the second is the point of the whole thing: one issued *to*
   * them, and one they *bought*. A gift is usually bought by somebody who will
   * never redeem it, so the buyer is the only name anybody remembers when the
   * card turns up months later without a code -- and searching the client list
   * for that name has to lead here.
   *
   * Matched on customer_id or the address on the voucher, because an imported
   * voucher carries the buyer's email whether or not a client was ever filed
   * for them.
   */
  const person = (await supabase("people", {
    query: `select=email&id=eq.${encodeFilter(personId)}&account_id=eq.${encodeFilter(accountId)}&limit=1`,
  })) as Array<{ email?: string }>;
  const personEmail = String(person[0]?.email || "").toLowerCase();
  const couponFilters = [`customer_id=eq.${encodeFilter(personId)}`];
  if (personEmail) couponFilters.push(`issued_to_email=ilike.${encodeFilter(personEmail)}`);
  const couponRows = (await supabase("billing_coupons", {
    query:
      `select=*&account_id=eq.${encodeFilter(accountId)}` +
      `&or=(${couponFilters.join(",")})&order=issued_at.desc&limit=100`,
  }).catch(() => [])) as Array<Record<string, unknown>>;

  const invoices = [...billed, ...included].sort((a, b) =>
    String((b as Record<string, unknown>).issueDate ?? "").localeCompare(String((a as Record<string, unknown>).issueDate ?? ""))
    || String((b as Record<string, unknown>).createdAt ?? "").localeCompare(String((a as Record<string, unknown>).createdAt ?? "")));
  return { pos: pos.transactions, invoices, coupons: couponRows.map(couponRowToApi) };
}

// --- Coupons (gift vouchers) -------------------------------------------------
// Stored value, not a discount. Someone pays for a voucher - on Squarespace via
// Stripe, or at the counter - and gets a code to spend later. The balance is
// money owed to whoever holds the code, which is why every move of it goes
// through the SQL functions in coupons-schema.sql rather than a read-then-write
// here: two tills spending the same voucher at once would otherwise both
// succeed.

function couponRowToApi(row: Record<string, unknown>) {
  const remaining = Number(row.remaining_value) || 0;
  const expiresAt = row.expires_at ? String(row.expires_at) : null;
  const expired = Boolean(expiresAt && new Date(expiresAt).getTime() <= Date.now());
  return {
    id: String(row.id ?? ""),
    code: String(row.code ?? ""),
    status: String(row.status ?? "active"),
    originalValue: Number(row.original_value) || 0,
    remainingValue: remaining,
    currency: String(row.currency ?? "NZD"),
    issuedToName: String(row.issued_to_name ?? ""),
    issuedToEmail: String(row.issued_to_email ?? ""),
    customerId: String(row.customer_id ?? ""),
    // 'credit': the client's account credit rather than a voucher.
    kind: row.kind === "credit" ? ("credit" as const) : ("voucher" as const),
    // The visit that came with a product, not a gift: booked with, never handed on.
    includedVisit: String(row.source_line_id ?? "").endsWith(INCLUDED_VISIT_REF),
    // What a voucher is for, when it is for a lesson or product rather than an amount.
    coversItemId: String(row.covers_item_id ?? ""),
    coversItemName: String(row.covers_item_name ?? ""),
    showsValue: row.shows_value !== false,
    source: String(row.source ?? "manual"),
    productId: String(row.product_id ?? ""),
    sourceLineId: String(row.source_line_id ?? ""),
    sourceInvoiceId: String(row.source_invoice_id ?? ""),
    expiresAt,
    // Derived so the till, the list and any future report all agree.
    expired,
    spendable: row.status === "active" && remaining > 0 && !expired,
    note: String(row.note ?? ""),
    // The words for the person it is for, as against the coach's own note.
    giftMessage: String(row.gift_message ?? ""),
    // The till or online sale that paid for it, when one did.
    saleId: saleIdFromCouponRef(row.source_line_id),
    issuedAt: String(row.issued_at ?? ""),
    createdAt: String(row.created_at ?? ""),
    updatedAt: String(row.updated_at ?? ""),
  };
}

// Insert with a fresh code, retrying on the unique-code index rather than
// pre-checking - the check would be a race, the index is not.
async function insertCouponRow(row: Record<string, unknown>) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await supabase("billing_coupons", { method: "POST", body: [row], prefer: "return=minimal" });
      return row;
    } catch (error) {
      const status = (error as { supabaseStatus?: number })?.supabaseStatus;
      if (status !== 409) throw error;
      // A 409 is either a duplicate code (retry with a new one) or a duplicate
      // source line, which means this purchase already has a coupon and must
      // not get a second. Which one is asked rather than assumed: every till
      // voucher carries a source line now, and taking a clash of random codes
      // for "already issued" would leave a paid-for voucher with no code.
      if (row.source_line_id) {
        const existing = (await supabase("billing_coupons", {
          query:
            `select=id&account_id=eq.${encodeFilter(String(row.account_id ?? ""))}` +
            `&source_line_id=eq.${encodeFilter(String(row.source_line_id))}&limit=1`,
        })) as unknown[];
        if (existing.length) return null;
      }
      if (attempt >= 5) throw error;
      row.code = generateCouponCode();
    }
  }
}

/** The date `months` calendar months after `from`, as an ISO string. The 31st lands on the month's last day. */
function addMonthsIso(from: Date, months: number) {
  const date = new Date(from.getTime());
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, lastDay));
  return date.toISOString();
}

/**
 * What a voucher product's vouchers are: for an amount, or for one lesson type
 * or product (named as it is now, so a card printed today says what was
 * bought), whether the card shows the value, and how many months they last.
 * An item that no longer exists makes it an amount voucher: the money is
 * still owed, and the till could never match it to anything.
 */
async function voucherProductTerms(accountId: string, productId: string) {
  const rows = (await supabase("billing_products_services", {
    query:
      `select=voucher_item_id,voucher_shows_value,voucher_expiry_months` +
      `&account_id=eq.${encodeFilter(accountId)}&id=eq.${encodeFilter(productId)}&limit=1`,
  })) as Array<Record<string, unknown>>;
  const row = rows[0];
  if (!row) return null;
  const itemId = cleanString(row.voucher_item_id, "", 160);
  const itemName = itemId ? await catalogItemName(accountId, itemId) : "";
  const months = Math.round(Number(row.voucher_expiry_months) || 0);
  return {
    itemId: itemName ? itemId : "",
    itemName,
    showsValue: !itemName || row.voucher_shows_value !== false,
    expiryMonths: months > 0 ? months : 0,
  };
}

/** A lesson type's or product's name by its till id, or "" when there is no such thing. */
async function catalogItemName(accountId: string, itemId: string) {
  if (itemId.startsWith(LESSON_ITEM_PREFIX)) {
    const serviceId = itemId.slice(LESSON_ITEM_PREFIX.length);
    const service = (await readServiceList(accountId)).find((entry) => String(entry?.id || "") === serviceId);
    return cleanString(service?.name, "", 180);
  }
  const rows = (await supabase("billing_products_services", {
    query: `select=name&account_id=eq.${encodeFilter(accountId)}&id=eq.${encodeFilter(itemId)}&limit=1`,
  })) as Array<Record<string, unknown>>;
  return cleanString(rows[0]?.name, "", 180);
}

async function issueCoupon(
  accountId: string,
  input: {
    value: number;
    code?: string;
    currency?: string;
    issuedToName?: string;
    issuedToEmail?: string;
    customerId?: string;
    source?: string;
    productId?: string;
    sourceLineId?: string;
    sourceInvoiceId?: string;
    expiresAt?: string | null;
    note?: string;
    giftMessage?: string;
    /** What it is for, when that is not the product's own voucher setup: the visit a product comes with. */
    covers?: { itemId: string; itemName: string };
  },
) {
  const value = round2(cleanNumber(input.value, 0, { min: 0 }));
  if (value <= 0) throw Object.assign(new Error("A coupon needs a value greater than zero."), { status: 400 });
  // Sold from a voucher product: what that product says its vouchers are for,
  // whether the card shows the value, and how long they last.
  const terms = input.covers
    ? { ...input.covers, showsValue: false, expiryMonths: 0 }
    : input.productId
      ? await voucherProductTerms(accountId, input.productId)
      : null;

  const row: Record<string, unknown> = {
    id: randomUUID(),
    account_id: accountId,
    code: normaliseCouponCode(input.code) ? String(input.code).toUpperCase().trim() : generateCouponCode(),
    status: "active",
    original_value: value,
    remaining_value: value,
    currency: cleanText(input.currency, await resolveDefaultCurrency(accountId), 10),
    issued_to_name: cleanString(input.issuedToName, "", 140) || null,
    issued_to_email: cleanString(input.issuedToEmail, "", 180) || null,
    customer_id: cleanString(input.customerId, "", 160) || null,
    source: ["stripe", "pos", "manual", "online"].includes(String(input.source)) ? String(input.source) : "manual",
    product_id: cleanString(input.productId, "", 160) || null,
    source_line_id: cleanString(input.sourceLineId, "", 200) || null,
    source_invoice_id: cleanString(input.sourceInvoiceId, "", 200) || null,
    expires_at: input.expiresAt
      ? new Date(String(input.expiresAt)).toISOString()
      : terms?.expiryMonths
        ? addMonthsIso(new Date(), terms.expiryMonths)
        : null,
    covers_item_id: terms?.itemId || null,
    covers_item_name: terms?.itemName || null,
    shows_value: terms ? terms.showsValue : true,
    note: cleanString(input.note, "", 400) || null,
    gift_message: cleanString(input.giftMessage, "", 500) || null,
    issued_at: nowIso(),
    created_at: nowIso(),
    updated_at: nowIso(),
  };

  const inserted = await insertCouponRow(row);
  return inserted ? couponRowToApi(inserted) : null;
}

async function listCoupons(accountId: string, url: URL) {
  const limit = Math.max(1, Math.min(500, cleanNumber(url.searchParams.get("limit"), 200)));
  const status = cleanString(url.searchParams.get("status"), "", 20);
  const filters = [`account_id=eq.${encodeFilter(accountId)}`];
  if (["active", "redeemed", "void"].includes(status)) filters.push(`status=eq.${encodeFilter(status)}`);
  const rows = await supabase("billing_coupons", {
    query: `select=*&${filters.join("&")}&order=issued_at.desc&limit=${limit}`,
  });
  return { coupons: (rows as Array<Record<string, unknown>>).map(couponRowToApi) };
}

// What the till calls when a code is typed in. Codes are stored with hyphens
// but compared without them, so the lookup normalises both sides. There is no
// index on the normalised form, so this reads the account's codes and matches
// in JS - fine at the scale of a pro shop's voucher book.
async function lookupCoupon(accountId: string, rawCode: string) {
  const needle = normaliseCouponCode(rawCode);
  if (!needle) throw Object.assign(new Error("Enter a coupon code."), { status: 400 });
  const rows = (await supabase("billing_coupons", {
    query: `select=*&account_id=eq.${encodeFilter(accountId)}&limit=5000`,
  })) as Array<Record<string, unknown>>;
  const match = rows.find((row) => normaliseCouponCode(row.code) === needle);
  if (!match) throw Object.assign(new Error("No coupon with that code."), { status: 404, code: "COUPON_NOT_FOUND" });
  return { coupon: couponRowToApi(match) };
}

async function updateCoupon(accountId: string, id: string, body: Record<string, unknown>) {
  const patch: Record<string, unknown> = { updated_at: nowIso() };
  const status = String(body?.status || "");
  // Only cancelling and un-cancelling are offered. "redeemed" is a consequence
  // of spending, never something to be set by hand.
  if (status === "void" || status === "active") patch.status = status;
  if (body?.note !== undefined) patch.note = cleanString(body?.note, "", 400) || null;
  if (body?.issuedToName !== undefined) patch.issued_to_name = cleanString(body?.issuedToName, "", 140) || null;
  if (body?.issuedToEmail !== undefined) patch.issued_to_email = cleanString(body?.issuedToEmail, "", 180) || null;
  if (body?.expiresAt !== undefined) {
    patch.expires_at = body.expiresAt ? new Date(String(body.expiresAt)).toISOString() : null;
  }
  const rows = await supabase("billing_coupons", {
    method: "PATCH",
    query: `id=eq.${encodeFilter(id)}&account_id=eq.${encodeFilter(accountId)}`,
    body: patch,
    prefer: "return=representation",
  });
  if (!rows.length) throw Object.assign(new Error("Coupon not found."), { status: 404 });
  return { coupon: couponRowToApi(rows[0]) };
}

async function writeCouponRedemption(
  accountId: string,
  couponId: string,
  entry: { amount: number; resultingBalance: number | null; posTransactionId?: string; note?: string },
) {
  await supabase("billing_coupon_redemptions", {
    method: "POST",
    prefer: "return=minimal",
    body: [
      {
        id: randomUUID(),
        account_id: accountId,
        coupon_id: couponId,
        amount: entry.amount,
        resulting_balance: entry.resultingBalance,
        pos_transaction_id: entry.posTransactionId || null,
        note: cleanString(entry.note, "", 300) || null,
        created_at: nowIso(),
      },
    ],
  });
}

async function listCouponRedemptions(accountId: string, id: string, url: URL) {
  const limit = Math.max(1, Math.min(200, cleanNumber(url.searchParams.get("limit"), 50)));
  const rows = await supabase("billing_coupon_redemptions", {
    query:
      `select=*&account_id=eq.${encodeFilter(accountId)}&coupon_id=eq.${encodeFilter(id)}` +
      `&order=created_at.desc&limit=${limit}`,
  });
  return {
    redemptions: (rows as Array<Record<string, unknown>>).map((row) => ({
      id: String(row.id ?? ""),
      amount: Number(row.amount) || 0,
      resultingBalance: row.resulting_balance === null || row.resulting_balance === undefined ? null : Number(row.resulting_balance),
      posTransactionId: String(row.pos_transaction_id ?? ""),
      note: String(row.note ?? ""),
      createdAt: String(row.created_at ?? ""),
    })),
  };
}

/**
 * Everything worth knowing about one voucher, for its preview: the gift card
 * as it prints, the sale that paid for it (who bought it, who it is for, the
 * message with it), and where it has been spent.
 */
async function couponDetails(accountId: string, id: string, url: URL) {
  const row = await couponRowById(accountId, id);
  if (!row) throw Object.assign(new Error("Voucher not found."), { status: 404 });
  const coupon = couponRowToApi(row);
  const [saleRow, productRows, designValue, history] = await Promise.all([
    coupon.saleId ? posTransactionRow(accountId, coupon.saleId) : Promise.resolve(null),
    coupon.productId
      ? (supabase("billing_products_services", {
          query: `select=name,gift_card_design&account_id=eq.${encodeFilter(accountId)}&id=eq.${encodeFilter(coupon.productId)}&limit=1`,
        }) as Promise<Array<Record<string, unknown>>>)
      : Promise.resolve([] as Array<Record<string, unknown>>),
    readSettingValue(accountId, GIFT_CARD_SETTING),
    listCouponRedemptions(accountId, id, url),
  ]);
  // The voucher's own card when its product has one, else the standard card:
  // the same choice giftVoucherEmail makes for the PDF.
  const design = cleanOwnGiftCardDesign(productRows[0]?.gift_card_design) || parseGiftCardDesign(designValue);
  return {
    coupon,
    sale: saleRow
      ? {
          id: String(saleRow.id ?? ""),
          receiptNumber: String(saleRow.receipt_number ?? ""),
          status: String(saleRow.status ?? ""),
          source: String(saleRow.source ?? ""),
          amount: Number(saleRow.amount) || 0,
          currency: String(saleRow.currency ?? coupon.currency),
          customerId: String(saleRow.customer_id ?? ""),
          customerName: String(saleRow.customer_name ?? ""),
          customerEmail: String(saleRow.customer_email ?? ""),
          recipientName: String(saleRow.gift_recipient_name ?? ""),
          giftMessage: String(saleRow.gift_message ?? ""),
          paidAt: String(saleRow.paid_at ?? saleRow.created_at ?? ""),
        }
      : null,
    giftCard: {
      design,
      text: {
        name: coupon.issuedToName,
        item: giftCardItem(coupon, productRows[0]?.name),
        code: coupon.code,
        value: coupon.showsValue ? formatMoney(coupon.originalValue, coupon.currency) : "",
      },
    },
    redemptions: history.redemptions,
  };
}

/**
 * The codes each listed sale issued, so the sales list can show and open them.
 * Read in one pass by date: a sale's vouchers are issued when it is paid, which
 * is never before it was created.
 */
async function vouchersForSales(accountId: string, sales: Array<{ id: string; createdAt: string }>) {
  const bySale: Record<string, Array<{ id: string; code: string }>> = {};
  if (!sales.length) return bySale;
  const ids = new Set(sales.map((sale) => sale.id));
  const earliest = sales.reduce((min, sale) => (sale.createdAt && sale.createdAt < min ? sale.createdAt : min), sales[0].createdAt || "");
  const rows = (await supabase("billing_coupons", {
    query:
      `select=id,code,source_line_id&account_id=eq.${encodeFilter(accountId)}` +
      `&source_line_id=like.${encodeFilter("pos:*")}` +
      (earliest ? `&issued_at=gte.${encodeFilter(earliest)}` : "") +
      `&order=created_at.asc&limit=5000`,
  })) as Array<Record<string, unknown>>;
  for (const row of rows) {
    const saleId = saleIdFromCouponRef(row.source_line_id);
    if (ids.has(saleId)) (bySale[saleId] ||= []).push({ id: String(row.id ?? ""), code: String(row.code ?? "") });
  }
  return bySale;
}

// Take value off a coupon. Returns the new balance, or null when the coupon is
// missing, cancelled, expired or short - the guard is in the SQL, so this is
// safe against two tills racing on the same code.
async function redeemCouponValue(accountId: string, couponId: string, amount: number) {
  const result = await supabase("rpc/billing_redeem_coupon", {
    method: "POST",
    body: { p_account_id: accountId, p_coupon_id: couponId, p_amount: amount },
  });
  const balance = Array.isArray(result) ? result[0] : result;
  return balance === null || balance === undefined ? null : Number(balance);
}

async function couponRowById(accountId: string, couponId: string) {
  const rows = (await supabase("billing_coupons", {
    query: `select=*&account_id=eq.${encodeFilter(accountId)}&id=eq.${encodeFilter(couponId)}&limit=1`,
  })) as Array<Record<string, unknown>>;
  return rows[0] || null;
}

/** Add to a client's account credit, opening it the first time. Returns its id and balance. */
async function addAccountCredit(accountId: string, customerId: string, amount: number, currency: string, name: string) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      const result = (await supabase("rpc/billing_add_account_credit", {
        method: "POST",
        body: {
          p_account_id: accountId,
          p_customer_id: customerId,
          p_amount: amount,
          p_currency: currency,
          p_id: randomUUID(),
          p_code: generateCouponCode(),
          // Shown wherever the credit is listed, as a voucher shows who it is for.
          p_name: cleanString(name, "", 140),
        },
      })) as Array<{ id?: unknown; balance?: unknown }>;
      const row = Array.isArray(result) ? result[0] : null;
      if (!row?.id) throw new Error("account credit was not added");
      return { id: String(row.id), balance: Number(row.balance) || 0 };
    } catch (error) {
      // A new credit's code clashing with a voucher's: try another code.
      if ((error as { supabaseStatus?: number })?.supabaseStatus !== 409 || attempt >= 5) throw error;
    }
  }
}

/** Take credit back after a refund: what is left of it, at most `amount`. Returns what was taken. */
async function takeBackAccountCredit(accountId: string, couponId: string, amount: number) {
  const result = await supabase("rpc/billing_take_back_account_credit", {
    method: "POST",
    body: { p_account_id: accountId, p_coupon_id: couponId, p_amount: amount },
  });
  return Number(Array.isArray(result) ? result[0] : result) || 0;
}

async function restoreCouponValue(accountId: string, couponId: string, amount: number) {
  const result = await supabase("rpc/billing_restore_coupon", {
    method: "POST",
    body: { p_account_id: accountId, p_coupon_id: couponId, p_amount: amount },
  });
  const balance = Array.isArray(result) ? result[0] : result;
  return balance === null || balance === undefined ? null : Number(balance);
}

/**
 * Give the vouchers already imported an owner.
 *
 * Everything issued before 2026-09-17 was filed under nobody: the import wrote
 * the *Stripe* customer into billing_coupons.customer_id, and for a guest
 * checkout Stripe sends none, so the column simply stayed empty. The codes are
 * fine and spendable; they are just unreachable from the client list, which is
 * the one place a coach looks when a card turns up months later with a name on
 * it and no code.
 *
 * WHY IT RUNS AS A PREVIEW FIRST
 *
 * Because on this account "repair" does not mean linking, it means creating.
 * Not one of the 32 buyers is an existing client -- which is exactly what a
 * gift looks like -- so the honest description of the operation is "add 29
 * people to your client list", and that is a sentence somebody should read
 * before it happens rather than after.
 *
 * Idempotent: it only touches coupons with no owner, and createVoucherBuyer
 * resolves a duplicate address to the existing person rather than failing, so
 * running it twice links the same coupons to the same people.
 */
async function repairVoucherOwners(accountId: string, body: Record<string, unknown>) {
  const preview = body?.preview === true;
  const addBuyers = body?.addBuyersAsClients !== false;

  const orphans = (await supabase("billing_coupons", {
    query:
      `select=id,code,issued_to_name,issued_to_email&account_id=eq.${encodeFilter(accountId)}` +
      `&or=(customer_id.is.null,customer_id.eq.)` +
      `&issued_to_email=not.is.null&limit=1000`,
  })) as Array<Record<string, unknown>>;

  const withEmail = orphans.filter((row) => cleanString(row.issued_to_email, "", 180));
  const known = await matchPeopleByEmail(
    accountId,
    withEmail.map((row) => cleanString(row.issued_to_email, "", 180)),
  );

  // Counted on the distinct address, not on the coupon: three vouchers from
  // one buyer are one client, and saying "32 clients would be added" when it
  // is 29 is the kind of small lie that stops a number being trusted.
  const unmatched = new Set(
    withEmail
      .map((row) => cleanString(row.issued_to_email, "", 180).toLowerCase())
      .filter((email) => email && !known.get(email)),
  );

  if (preview) {
    return {
      preview: true,
      unowned: withEmail.length,
      alreadyKnown: withEmail.filter((row) =>
        known.get(cleanString(row.issued_to_email, "", 180).toLowerCase()),
      ).length,
      clientsToAdd: addBuyers ? unmatched.size : 0,
    };
  }

  const resolved = new Map<string, string>();
  let clientsAdded = 0;
  let linked = 0;
  const failures: string[] = [];

  for (const row of withEmail) {
    const email = cleanString(row.issued_to_email, "", 180);
    const key = email.toLowerCase();
    try {
      let personId = resolved.get(key) || known.get(key)?.id || "";
      if (!personId && addBuyers) {
        personId = await createVoucherBuyer(accountId, cleanString(row.issued_to_name, "", 140), email);
        clientsAdded += 1;
      }
      if (!personId) continue;
      // Remembered so a buyer with three vouchers produces one client, not
      // three people racing the same unique index.
      resolved.set(key, personId);
      await supabase("billing_coupons", {
        method: "PATCH",
        query: `id=eq.${encodeFilter(String(row.id))}&account_id=eq.${encodeFilter(accountId)}`,
        body: { customer_id: personId, updated_at: nowIso() },
      });
      linked += 1;
    } catch (error) {
      // One unlinkable voucher must not stop the other thirty-one. The code
      // itself is untouched either way -- this only ever writes customer_id.
      console.error("billing_api:voucher_owner_repair_failed", row.id, error);
      failures.push(String(row.code || row.id));
    }
  }

  return { preview: false, linked, clientsAdded, failures: failures.length };
}

/* --- Vouchers bought online ------------------------------------------------
 *
 * Squarespace sells the voucher, Stripe takes the money, and somebody has to
 * turn that into a code the buyer can actually spend. That is this.
 *
 * WHY IT ASKS STRIPE AND NOT OUR OWN TABLES
 *
 * The obvious implementation reads billing_invoice_items, which the billing
 * sync already fills with every Stripe charge. It is also the implementation
 * that was here until 2026-09-17 and never once worked, for a reason no amount
 * of matching could fix: mapChargeLine writes `charge.description` as the line
 * text, and Stripe's description for every one of these is the literal
 * "Charge for <email>". All 102 synced charges in this account say that. The
 * product name is not in the database, has never been in the database, and
 * cannot be recovered from it.
 *
 * The old version also required the line to match a catalogue row flagged
 * is_voucher, by Stripe *price* id or by exact name -- and product sync was
 * deleted in August, so the price path was unreachable and the name path was
 * matching "Charge for x@y.com" against product names. It returned an empty
 * list whether there was nothing to do or nothing it could see, and the screen
 * called all three "already imported".
 *
 * So this goes to Stripe, reads the charge and its payment intent, and judges
 * on every string it finds rather than one nominated field. See
 * _shared/stripe-voucher-scan.mts for why it does not name a metadata key.
 *
 * Nothing is minted automatically. Every candidate is shown with the wording
 * it was judged on and where that wording came from, and a coach presses the
 * button -- because a coupon is spendable money and the classifier is a
 * keyword match.
 */

/* Where the coach's "a payment of this much was this product" rules live.
 *
 * Settings rather than a table: it is a short list a coach edits by hand, it
 * has no relationships, and it is expected to be replaced once the Squarespace
 * order can be looked up directly. A table would outlive its usefulness and
 * still need migrating away.
 */
const VOUCHER_RULES_SETTING = "billing.voucherAmountRules.v1";

async function readVoucherRules(accountId: string) {
  const rows = await supabase("settings", {
    query: settingsSelectQuery(accountId, {
      select: "key,value",
      filters: [`key=eq.${encodeFilter(VOUCHER_RULES_SETTING)}`],
    }),
  });
  const raw = (rows as Array<{ value?: string }>)[0]?.value;
  if (!raw) return [];
  try {
    return parseVoucherRules(JSON.parse(raw));
  } catch {
    // A settings value that will not parse is a value somebody or something
    // corrupted. Answering with no rules is recoverable; throwing would take
    // the whole voucher screen down with it.
    return [];
  }
}

async function writeVoucherRules(accountId: string, body: Record<string, unknown>) {
  const rules = parseVoucherRules(body?.rules).slice(0, 50);
  await supabase("settings", {
    method: "POST",
    query: SETTINGS_UPSERT_QUERY,
    prefer: "resolution=merge-duplicates",
    body: settingsUpsertRows(accountId, { [VOUCHER_RULES_SETTING]: JSON.stringify(rules) }, nowIso()),
  });
  return { rules };
}

/* --- Whose voucher is it -----------------------------------------------
 *
 * billing_coupons.customer_id is a Clarity person, the same as it is on an
 * invoice -- that is what makes a voucher findable from a client's profile
 * rather than only from the Coupons screen. It had been getting the *Stripe*
 * customer (`gcus_...`) written into it, which is not a person here and never
 * resolves to one, so every imported voucher belonged to nobody.
 *
 * Matching is by email on the exactly-one rule this codebase applies
 * everywhere identity is at stake: two clients sharing an address produce no
 * answer rather than a coin flip. Names are not matched at all here. On a
 * booking, a name match is the deliberate exception because Optix sends no
 * email; a gift voucher always carries the buyer's address, so guessing from a
 * name would buy nothing and could hand somebody else's stored value to a
 * client who happens to share a name.
 *
 * MOST BUYERS WILL NOT BE CLIENTS, AND THAT IS THE NORMAL CASE
 *
 * A gift is bought by somebody who is not the person who will redeem it, and
 * often by somebody who has never had a lesson. So "no match" is expected, not
 * a failure, and the coach can have a client filed for them anyway -- which is
 * the only way a name typed into the client list ever finds the voucher.
 */
async function matchPeopleByEmail(accountId: string, emails: string[]) {
  const wanted = [...new Set(emails.map((email) => email.trim().toLowerCase()).filter(Boolean))];
  const found = new Map<string, { id: string; name: string } | null>();
  if (!wanted.length) return found;
  for (let index = 0; index < wanted.length; index += 100) {
    const list = wanted
      .slice(index, index + 100)
      .map((email) => `"${email.replace(/"/g, "")}"`)
      .join(",");
    const rows = (await supabase("people", {
      query:
        `select=id,name,email&account_id=eq.${encodeFilter(accountId)}` +
        `&email=in.(${encodeURIComponent(list)})`,
    })) as Array<Record<string, unknown>>;
    for (const row of rows) {
      const key = String(row.email || "").toLowerCase();
      if (!key) continue;
      // Seen twice means the address identifies nobody in particular.
      found.set(
        key,
        found.has(key) ? null : { id: String(row.id), name: String(row.name || "") },
      );
    }
  }
  return found;
}

/**
 * File a client for a voucher buyer nobody knows yet.
 *
 * `external: true` and `source: 'stripe'`, the same marking the integrations
 * pipeline gives a person it invents, so these are distinguishable from
 * clients the coach entered and can be merged or promoted later.
 *
 * A duplicate-email collision is resolved by reading the row back rather than
 * failing: the account-scoped unique index means at most one person can hold
 * the address, so there is exactly one right answer and no guess involved.
 * That also makes a re-run of the import idempotent.
 */
async function createVoucherBuyer(accountId: string, name: string, email: string) {
  const cleanEmail = email.trim().toLowerCase();
  const cleanName = cleanString(name, "", 140) || cleanEmail || "Voucher buyer";
  const id = randomUUID();
  try {
    await supabase("people", {
      method: "POST",
      body: [
        {
          id,
          account_id: accountId,
          name: cleanName,
          email: cleanEmail || null,
          source: "stripe",
          external: true,
        },
      ],
    });
    return id;
  } catch (error) {
    if (!cleanEmail) throw error;
    const existing = await matchPeopleByEmail(accountId, [cleanEmail]);
    const matched = existing.get(cleanEmail);
    if (matched) return matched.id;
    throw error;
  }
}

/** How far back a scan looks by default: roughly two years of vouchers. */
const VOUCHER_SCAN_DEFAULT_DAYS = 730;
const VOUCHER_SCAN_PAGE = 100;
const VOUCHER_SCAN_MAX_PAGES = 20;
/** How many charges a scan will chase a basket for before it stops looking. */
const VOUCHER_SCAN_BASKET_CAP = 250;

async function stripeChargesSince(accountId: string, sinceEpoch: number) {
  const all: Array<Record<string, any>> = [];
  let startingAfter = "";
  for (let page = 0; page < VOUCHER_SCAN_MAX_PAGES; page += 1) {
    const params = new URLSearchParams({
      limit: String(VOUCHER_SCAN_PAGE),
      "created[gte]": String(sinceEpoch),
    });
    // The wording is as often on the intent as on the charge, and expanding it
    // here costs one request instead of one per charge.
    params.append("expand[]", "data.payment_intent");
    if (startingAfter) params.set("starting_after", startingAfter);
    const body = (await stripeRequest(accountId, "charges", { params })) as {
      data?: Array<Record<string, any>>;
      has_more?: boolean;
    };
    const data = Array.isArray(body?.data) ? body.data : [];
    all.push(...data);
    if (!body?.has_more || !data.length) break;
    startingAfter = String(data[data.length - 1].id || "");
    if (!startingAfter) break;
  }
  return all;
}

/**
 * The card payments Clarity itself took for a sale: the till's QR, Tap to Pay,
 * the online shop, a portal purchase. Each is recorded as a tender against the
 * payment intent, and none of them is a voucher waiting for a code -- a voucher
 * sold through Clarity got its code when the sale was paid. Without this an
 * online voucher sale, which names "Gift Voucher" on Stripe's page, is exactly
 * what the scan looks for, and importing it would mint a second code.
 */
async function paymentIntentsSettledByClarity(accountId: string) {
  const rows = (await supabase("billing_payment_tenders", {
    query:
      `select=external_payment_ref&account_id=eq.${encodeFilter(accountId)}` +
      `&tender_kind=eq.card&external_payment_ref=not.is.null&limit=10000`,
  }).catch(() => [])) as Array<{ external_payment_ref?: string }>;
  return new Set(rows.map((row) => String(row.external_payment_ref ?? "")).filter(Boolean));
}

function chargePaymentIntentId(charge: Record<string, any>) {
  const intent = charge?.payment_intent;
  return String((intent && typeof intent === "object" ? intent.id : intent) || "");
}

async function stripeVoucherCandidates(accountId: string, url: URL) {
  const days = Math.max(1, Math.min(1825, cleanNumber(url.searchParams.get("days"), VOUCHER_SCAN_DEFAULT_DAYS)));
  const sinceEpoch = Math.floor(Date.now() / 1000) - days * 86400;

  const [fetched, settledByClarity] = await Promise.all([
    stripeChargesSince(accountId, sinceEpoch),
    paymentIntentsSettledByClarity(accountId),
  ]);
  const charges = fetched.filter(
    (charge) => chargeIsClaimable(charge) && !settledByClarity.has(chargePaymentIntentId(charge)),
  );

  /* What was in the basket, for the charges that named nothing themselves.
   *
   * Every Squarespace sale in this account is one of those -- "Charge for
   * <email>" and an order id -- so without this the scan can only ever report
   * that it found nothing, which is the failure the whole feature replaced.
   *
   * Capped as well as parallelised. Two extra requests per charge is fine for
   * eighty and is not fine for eight hundred; past the cap the scan still
   * lists the charges, just without basket names, which is visibly "I did not
   * look that far" rather than a wrong answer.
   */
  const rules = await readVoucherRules(accountId);
  // Who, if anyone, each buyer already is. Answered before the rows are built
  // so the screen can say "new client" on the ones that will get one, rather
  // than the coach finding out afterwards how many were added.
  const knownBuyers = await matchPeopleByEmail(
    accountId,
    charges.map((charge) => String((charge.billing_details || {}).email || "")),
  );
  const needingBasket = charges.filter((charge) => !chargeWording(charge).length);
  const looked = needingBasket.slice(0, VOUCHER_SCAN_BASKET_CAP);
  const baskets = await mapLimit(looked, 6, (charge) =>
    checkoutLineItemWording(charge, (path, params) => stripeRequest(accountId, path, { params })),
  );
  const basketByCharge = new Map<string, ChargeWording[]>();
  looked.forEach((charge, index) => basketByCharge.set(String(charge.id), baskets[index]));

  // Already-issued ones are dropped rather than greyed out: the list answers
  // "what still needs a code". Keyed on the charge id, which is also the unique
  // index, so a scan and an import can never disagree about what is done.
  const issuedRows = (await supabase("billing_coupons", {
    query:
      `select=source_line_id&account_id=eq.${encodeFilter(accountId)}` +
      `&source_line_id=not.is.null&limit=5000`,
  })) as Array<{ source_line_id?: string }>;
  const issued = new Set(issuedRows.map((row) => String(row.source_line_id ?? "")));

  const candidates = charges
    .filter((charge) => !issued.has(String(charge.id)))
    .map((charge) => {
      const verdict = voucherVerdict(charge, basketByCharge.get(String(charge.id)) || []);
      const billing = (charge.billing_details || {}) as Record<string, any>;
      // A price rule only ever speaks for a payment nothing else could name.
      // Wording that came off the payment itself is evidence; a price is an
      // assumption, and an assumption must not overrule what Stripe actually
      // said was sold.
      const priced = verdict.likely
        ? null
        : matchVoucherRule(
            {
              // The amount charged, not what survived a refund: a partly
              // refunded voucher was still a purchase of that product.
              amountCents: Math.max(0, Math.round(Number(charge.amount) || 0)),
              currency: String(charge.currency || "").toUpperCase(),
              when: charge.created ? new Date(Number(charge.created) * 1000).toISOString() : "",
            },
            rules,
          );
      return {
        chargeId: String(charge.id || ""),
        orderNumber: chargeInvoiceNumber(charge),
        valueCents: chargeValueCents(charge),
        currency: String(charge.currency || "nzd").toUpperCase(),
        when: charge.created ? new Date(Number(charge.created) * 1000).toISOString() : "",
        buyerName: cleanString(billing.name, "", 140),
        buyerEmail: cleanString(billing.email, "", 180),
        label: priced ? priced.label : verdict.label,
        labelSource: priced ? "price rule" : verdict.labelSource,
        likely: verdict.likely || Boolean(priced),
        partlyRefunded: Number(charge.amount_refunded) > 0,
        buyerClientName:
          knownBuyers.get(cleanString(billing.email, "", 180).toLowerCase())?.name || "",
      };
    });

  return {
    // Split rather than flagged, because they are read differently: the first
    // list is work, the second is somewhere to look when a voucher the coach
    // knows was bought is not in the first.
    candidates: candidates.filter((entry) => entry.likely),
    otherCharges: candidates.filter((entry) => !entry.likely),
    scannedCount: charges.length,
    sinceDays: days,
    rules,
  };
}

/**
 * Mint a coupon for each confirmed charge.
 *
 * Re-running with the same ids is harmless: the unique index on
 * (account_id, source_line_id) turns a repeat into a skip rather than a second
 * code for one gift.
 *
 * The charges are fetched again rather than trusted from the request. The
 * value on a coupon is money somebody can spend, and a browser that has had
 * the list open for ten minutes is not where that number should come from --
 * nor is it where "this one was not refunded" should come from.
 */
async function importStripeVouchers(accountId: string, body: Record<string, unknown>) {
  const wanted = Array.isArray(body?.chargeIds)
    ? [...new Set(body.chargeIds.map((id) => cleanString(id, "", 200)).filter(Boolean))].slice(0, 100)
    : [];
  if (!wanted.length) throw Object.assign(new Error("Pick at least one purchase."), { status: 400 });

  // Default on, because a voucher attached to nobody cannot be found by the
  // name of the person who bought it -- which is the reason for attaching it.
  // Still a flag, because filing a hundred clients is a thing to have agreed
  // to rather than discovered.
  const addBuyers = body?.addBuyersAsClients !== false;
  const rules = await readVoucherRules(accountId);
  const issued: unknown[] = [];
  const skipped: string[] = [];
  let clientsAdded = 0;
  const settledByClarity = await paymentIntentsSettledByClarity(accountId);
  for (const chargeId of wanted) {
    const params = new URLSearchParams();
    params.append("expand[]", "payment_intent");
    const charge = (await stripeRequest(accountId, `charges/${encodeURIComponent(chargeId)}`, {
      params,
    })) as Record<string, any>;
    if (!chargeIsClaimable(charge) || settledByClarity.has(chargePaymentIntentId(charge))) {
      skipped.push(chargeId);
      continue;
    }
    const verdict = voucherVerdict(
      charge,
      await checkoutLineItemWording(charge, (path, params) =>
        stripeRequest(accountId, path, { params }),
      ),
    );
    // Same precedence as the scan: a price rule names only what nothing else
    // could, so the coupon's note says the same thing the coach agreed to.
    const priced = verdict.likely
      ? null
      : matchVoucherRule(
          {
            amountCents: Math.max(0, Math.round(Number(charge.amount) || 0)),
            currency: String(charge.currency || "").toUpperCase(),
            when: charge.created ? new Date(Number(charge.created) * 1000).toISOString() : "",
          },
          rules,
        );
    const billing = (charge.billing_details || {}) as Record<string, any>;
    const buyerName = cleanString(billing.name, "", 140);
    const buyerEmail = cleanString(billing.email, "", 180);

    /* Who this voucher is filed under.
     *
     * Never charge.customer: that is Stripe's id for the card holder
     * ("gcus_..." for a guest), not a person in this account, and writing it
     * here is what left every imported voucher belonging to nobody.
     */
    let personId = buyerEmail
      ? (await matchPeopleByEmail(accountId, [buyerEmail])).get(buyerEmail.toLowerCase())?.id || ""
      : "";
    if (!personId && addBuyers && (buyerEmail || buyerName)) {
      try {
        personId = await createVoucherBuyer(accountId, buyerName, buyerEmail);
        clientsAdded += 1;
      } catch (error) {
        // The voucher matters more than the filing. A coupon with no client is
        // still spendable and still searchable by the buyer's name on this
        // screen; losing the code because a person row would not write is the
        // worse of the two outcomes by a distance.
        console.error("billing_api:voucher_buyer_create_failed", chargeId, error);
      }
    }

    const coupon = await issueCoupon(accountId, {
      value: round2(chargeValueCents(charge) / 100),
      currency: String(charge.currency || "").toUpperCase(),
      issuedToName: buyerName,
      issuedToEmail: buyerEmail,
      customerId: personId,
      source: "stripe",
      sourceLineId: String(charge.id),
      note: `Bought online · ${priced?.label || verdict.label || chargeInvoiceNumber(charge)}`,
    });
    if (coupon) issued.push(coupon);
    else skipped.push(chargeId);
  }
  return { issued, issuedCount: issued.length, skipped: skipped.length, clientsAdded };
}

// --- Online shop -------------------------------------------------------------
// Packages and gift vouchers bought from the public shop page. An order is a
// pending till sale with source 'online', paid through Stripe Checkout and
// settled by settlePosCardPayment like the counter's QR -- see
// _shared/online-shop.mts for why. What lives here is only what is different
// about a stranger doing the ringing up: who they are, when an abandoned order
// is given up on, and the email that carries their code.

// Stripe Checkout closes after this; an unpaid online order older than
// ABANDONED_AFTER can therefore never be paid, and is voided.
const ONLINE_CHECKOUT_MINUTES = 60;
const ONLINE_ORDER_ABANDONED_AFTER_MS = 2 * 60 * 60 * 1000;
// Starting a checkout is open to anyone, so the number of unpaid orders an
// account can be handed in an hour is capped. Far above a real shop's hour.
const ONLINE_ORDERS_PER_HOUR = 30;

type OnlineShopState = {
  /** Whether a customer can actually buy right now. */
  open: boolean;
  /** Why not. */
  blocker: "" | "card_payments" | "nothing_for_sale";
  businessName: string;
  currency: string;
  items: ReturnType<typeof onlineShopItems>;
  paymentMethodId: string;
  /** Charged once on an order with something to post. Major units. */
  shippingFee: number;
};

async function readOnlineShop(accountId: string): Promise<OnlineShopState> {
  const [shippingValue, connection, services, products, currency, methods, branding, giftCardValue] = await Promise.all([
    readSettingValue(accountId, ONLINE_SHOP_SHIPPING_SETTING),
    accountStripeConnection(accountId),
    readServiceList(accountId),
    supabase("billing_products_services", {
      query:
        `select=id,name,description,default_price,active,is_voucher,sell_online,fulfilment,image_urls,listing_details,download_files,account_id,variants,track_stock,stock_level,gift_card_design,voucher_item_id,voucher_shows_value` +
        `&account_id=eq.${encodeFilter(accountId)}&sell_online=is.true`,
    }) as Promise<Array<Record<string, unknown>>>,
    resolveDefaultCurrency(accountId),
    listPaymentMethodRows(accountId),
    resolveInvoiceBranding(accountId),
    readSettingValue(accountId, GIFT_CARD_SETTING),
  ]);
  const shippingFee = round2(cleanNumber(shippingValue, 0, { min: 0, max: 100000 }));
  // Clarity Pay only, like the player portal: a business on its own Stripe
  // takes invoice payments and nothing else.
  const method = methods.find((entry) => entry.kind === "clarity_pay" && entry.active);
  const canTakeCards = stripeCredentialStatus(connection).features.portal && Boolean(method);
  const items = onlineShopItems(services, products, currency, {
    standard: parseGiftCardDesign(giftCardValue),
    itemNames: await voucherItemNames(accountId, services, products),
  });
  const blocker = !canTakeCards ? "card_payments" : !items.length ? "nothing_for_sale" : "";
  return {
    open: !blocker,
    blocker,
    businessName: branding.businessName,
    currency,
    items,
    paymentMethodId: method?.id || "",
    shippingFee,
  };
}

/**
 * What the shop's vouchers are for, by till id, so their gift card preview
 * can print it: lesson types from the service list, products read by id (a
 * voucher can be for a product that is not on the website itself).
 */
async function voucherItemNames(accountId: string, services: unknown[], products: Array<Record<string, unknown>>) {
  const ids = [
    ...new Set(
      products
        .filter((row) => row.is_voucher === true)
        .map((row) => cleanString(row.voucher_item_id, "", 160))
        .filter(Boolean),
    ),
  ];
  const names = new Map<string, string>();
  for (const id of ids.filter((entry) => entry.startsWith(LESSON_ITEM_PREFIX))) {
    const service = services.find((entry) => String((entry as Record<string, unknown>)?.id || "") === id.slice(LESSON_ITEM_PREFIX.length));
    const name = cleanString((service as Record<string, unknown> | undefined)?.name, "", 180);
    if (name) names.set(id, name);
  }
  const productIds = ids.filter((entry) => !entry.startsWith(LESSON_ITEM_PREFIX));
  if (productIds.length) {
    const rows = (await supabase("billing_products_services", {
      query:
        `select=id,name&account_id=eq.${encodeFilter(accountId)}` +
        `&id=in.(${encodeURIComponent(productIds.map((id) => `"${id.replace(/"/g, "")}"`).join(","))})`,
    })) as Array<Record<string, unknown>>;
    for (const row of rows) {
      const name = cleanString(row.name, "", 180);
      if (name) names.set(String(row.id ?? ""), name);
    }
  }
  return names;
}

/** The shop as the public page sees it. Closed means no items at all. */
export async function publicOnlineShop(accountId: string) {
  const shop = await readOnlineShop(accountId);
  return {
    open: shop.open,
    businessName: shop.businessName,
    currency: shop.currency,
    items: shop.open ? shop.items : [],
    shipping: shop.shippingFee,
  };
}

/** The coach's view: whether it is open, why not, and what a customer would see. */
async function coachOnlineShop(accountId: string) {
  const shop = await readOnlineShop(accountId);
  return { open: shop.open, blocker: shop.blocker, items: shop.items, shippingFee: shop.shippingFee };
}

/** The shipping fee. What is on the shelf is ticked on each item, not here. */
async function writeOnlineShop(accountId: string, body: Record<string, unknown>) {
  const values: Record<string, string> = {};
  if (body?.shippingFee !== undefined) values[ONLINE_SHOP_SHIPPING_SETTING] = String(round2(cleanNumber(body.shippingFee, 0, { min: 0, max: 100000 })));
  if (Object.keys(values).length) {
    await supabase("settings", {
      method: "POST",
      query: SETTINGS_UPSERT_QUERY,
      prefer: "resolution=merge-duplicates",
      body: settingsUpsertRows(accountId, values, nowIso()),
    });
  }
  return coachOnlineShop(accountId);
}

/**
 * Void the online orders nobody paid for.
 *
 * Their Checkout pages closed an hour after they opened, so Stripe can no
 * longer take money for them, and a pending sale that will never be paid only
 * clutters the sales list. No stock or credit is reserved for a pending online
 * sale; a voucher part-paying a lesson is, and is given back.
 * Runs whenever somebody starts a new order, which is when the clutter grows.
 */
async function voidAbandonedOnlineOrders(accountId: string) {
  const before = new Date(Date.now() - ONLINE_ORDER_ABANDONED_AFTER_MS).toISOString();
  await voidPendingOnlineSales(accountId, `created_at=lt.${encodeFilter(before)}`);
}

/**
 * Void the pending online sales matching `filter` (a PostgREST condition).
 * Only ones still pending, so a sale paid in the same moment stays paid. A
 * lesson paid part by voucher is the one online sale that holds something
 * while pending: its voucher value goes back here.
 */
async function voidPendingOnlineSales(accountId: string, filter: string) {
  const rows = (await supabase("billing_pos_transactions", {
    method: "PATCH",
    query: `account_id=eq.${encodeFilter(accountId)}&source=eq.online&status=eq.pending&${filter}`,
    body: { status: "void", updated_at: nowIso() },
    prefer: "return=representation",
  })) as Array<Record<string, unknown>>;
  for (const row of rows) {
    await syncPosCoupon(accountId, row, "void").catch((error) =>
      console.error("billing_api:online_void_voucher_restore_failed", accountId, row.id, error),
    );
  }
}

/** Start an order: a pending sale, and the Stripe page that pays for it. */
export async function startOnlineOrder(
  accountId: string,
  body: Record<string, unknown>,
  page: { origin: string; business: string; returnPath?: string },
) {
  const shop = await readOnlineShop(accountId);
  if (!shop.open) throw Object.assign(new Error("This shop is not open."), { status: 409, code: "SHOP_CLOSED" });
  const read = readOnlineOrder(body, shop.items, shop.shippingFee);
  if ("error" in read) throw Object.assign(new Error(read.error), { status: 400, code: "INVALID_ORDER" });
  const { order } = read;

  const hourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const recent = (await supabase("billing_pos_transactions", {
    query:
      `select=id&account_id=eq.${encodeFilter(accountId)}&source=eq.online` +
      `&created_at=gte.${encodeFilter(hourAgo)}&limit=${ONLINE_ORDERS_PER_HOUR}`,
  })) as unknown[];
  if (recent.length >= ONLINE_ORDERS_PER_HOUR) {
    throw Object.assign(new Error("The shop is busy. Try again in a little while."), { status: 429, code: "SHOP_BUSY" });
  }
  await voidAbandonedOnlineOrders(accountId).catch((error) =>
    console.error("billing_api:online_sweep_failed", accountId, error),
  );

  const branding = await resolveInvoiceBranding(accountId);
  const mt = messageText(branding.messageLanguage);
  const lineNames = order.lines.map((line) => (line.quantity > 1 ? `${orderLineName(line)} x${line.quantity}` : orderLineName(line)));
  const { transaction } = await createPosTransaction(
    accountId,
    {
      // Priced here, off the shelf, and handed over as explicit prices: a
      // variant's price is not the product row's.
      items: order.lines.map((line) => ({ productId: line.itemId, quantity: line.quantity, unitPrice: line.unitPrice, variant: line.variant?.name || "" })),
      // The whole of what the buyer pays, shipping included, so Stripe's total
      // and the sale agree and nothing reads as a counter discount.
      amount: order.total,
      listedAmount: order.total,
      description: [...lineNames, order.shipping > 0 ? mt("Shipping") : ""].filter(Boolean).join(", ").slice(0, 300),
      paymentMethodId: shop.paymentMethodId,
      customerName: order.name,
      customerEmail: order.email,
    },
    { online: { giftRecipientName: order.recipientName, giftMessage: order.message, shippingAmount: order.shipping } },
  );
  // Where the buyer lands after paying: Clarity's own shop page, or the page
  // of the business's website the order was placed from (a same-origin path
  // only, see public-shop.mts), which shows the receipt the same way.
  const shopPath = page.returnPath ? `${page.origin}${page.returnPath}` : `${page.origin}/${encodeURIComponent(page.business)}/shop`;
  let session;
  try {
    session = await createStripeCheckoutSessionWith(await stripeFor(accountId), {
      // The whole sale: a shop order has no voucher or credit paying part of it.
      amount: transaction.amount,
      currency: transaction.currency,
      productName: order.lines.length === 1 ? `${orderLineName(order.lines[0])} - ${branding.businessName}` : `${mt("Order from {businessName}", { businessName: branding.businessName })}`,
      productDescription: [order.lines.length > 1 ? lineNames.join(", ") : "", order.recipientName ? mt("For {name}", { name: order.recipientName }) : ""]
        .filter(Boolean)
        .join(". ")
        .slice(0, 500),
      customerEmail: order.email,
      clientReferenceId: transaction.id,
      metadata: { pos_transaction_id: transaction.id, account_id: accountId, receipt_number: transaction.receiptNumber },
      successUrl: `${shopPath}?order=${encodeURIComponent(transaction.id)}`,
      cancelUrl: `${shopPath}?cancelled=${encodeURIComponent(transaction.id)}`,
      expiresInMinutes: ONLINE_CHECKOUT_MINUTES,
      collectShippingAddress: order.needsShipping,
    });
  } catch (error) {
    // No page to pay on means no order. Voided rather than left pending, so the
    // sales list does not show a sale nobody could have paid.
    await voidPendingOnlineSales(accountId, `id=eq.${encodeFilter(transaction.id)}`).catch(() => null);
    throw error;
  }
  await supabase("billing_pos_transactions", {
    method: "PATCH",
    query: `id=eq.${encodeFilter(transaction.id)}&account_id=eq.${encodeFilter(accountId)}`,
    body: { stripe_session_id: session.sessionId, updated_at: nowIso() },
    prefer: "return=minimal",
  });
  return { url: session.url, orderId: transaction.id };
}

async function onlineOrderRow(accountId: string, id: string) {
  const row = await posTransactionRow(accountId, cleanString(id, "", 160));
  // Only the shop's own sales answer to the public routes. A till sale's id
  // must not become something a stranger can poll.
  return row && row.source === "online" ? row : null;
}

/**
 * File an online buyer under a client before their purchase is settled.
 *
 * A package's pass and a voucher's coupon are issued to the sale's customer,
 * so this runs first. One existing client with that email is them. Several is
 * ambiguous and is left alone: the pass is issued unassigned and waits in the
 * Pass inbox, where a person picks, which beats guessing between two people.
 * None, and a client is added under a key derived from the sale -- see
 * onlineBuyerPersonId for why two callers at once cannot make two.
 */
async function ensureOnlineBuyer(accountId: string, row: Record<string, unknown>) {
  if (cleanString(row.customer_id, "", 160)) return;
  const id = String(row.id ?? "");
  const email = cleanString(row.customer_email, "", 180).toLowerCase();
  const matches = email
    ? ((await supabase("people", {
        query: `select=id,email&account_id=eq.${encodeFilter(accountId)}&email=ilike.${encodeFilter(email)}&limit=10`,
      })) as Array<{ id?: unknown; email?: unknown }>)
        .filter((person) => String(person.email ?? "").toLowerCase() === email)
        .map((person) => String(person.id ?? ""))
    : [];
  if (matches.length > 1) return;
  let personId = matches[0] || "";
  if (!personId) {
    personId = onlineBuyerPersonId(id);
    await supabase("people", {
      method: "POST",
      query: "on_conflict=id",
      prefer: "resolution=ignore-duplicates,return=minimal",
      body: [
        {
          id: personId,
          account_id: accountId,
          name: cleanString(row.customer_name, "", 140) || email || "Online customer",
          email: email || null,
          source: "online_shop",
          external: false,
        },
      ],
    });
  }
  await supabase("billing_pos_transactions", {
    method: "PATCH",
    query: `id=eq.${encodeFilter(id)}&account_id=eq.${encodeFilter(accountId)}&customer_id=is.null`,
    body: { customer_id: personId, updated_at: nowIso() },
    prefer: "return=minimal",
  });
}

/**
 * Settle an online order Stripe says is paid. Safe to call any number of times;
 * only the call that wins the paid transition sends the email.
 */
async function settleOnlineOrder(accountId: string, row: Record<string, unknown>, card: CardPayment, shippingAddress = "") {
  const id = String(row.id ?? "");
  await ensureOnlineBuyer(accountId, row);
  // Where to post it, as Stripe's page collected it. Written before the receipt
  // so the business's copy of the order can carry it.
  if (shippingAddress && !cleanString(row.shipping_address, "", 600)) {
    await supabase("billing_pos_transactions", {
      method: "PATCH",
      query: `id=eq.${encodeFilter(id)}&account_id=eq.${encodeFilter(accountId)}`,
      body: { shipping_address: shippingAddress.slice(0, 600), updated_at: nowIso() },
      prefer: "return=minimal",
    });
  }
  const settled = await settlePosCardPayment(accountId, id, card);
  // A package bought while booking: its first credit pays for that booking.
  // Before the receipt goes, so the receipt can say so. Every settle tries --
  // it is idempotent per booking -- because the first may have lost the pass
  // write and a replay is the retry.
  await spendPackageOnBooking(accountId, id).catch((error) =>
    console.error("billing_api:package_booking_spend_failed", accountId, id, error),
  );
  if (!settled.alreadyPaid) {
    await emailOnlineOrder(accountId, id).catch((error) =>
      console.error("billing_api:online_order_email_failed", accountId, id, error),
    );
    // The shop's "new order" email is not for a lesson paid from the booking page.
    if (!cleanString(row.booking_id, "", 160)) {
      await emailOrderToBusiness(accountId, id).catch((error) =>
        console.error("billing_api:online_order_business_email_failed", accountId, id, error),
      );
    }
  }
  return settled;
}

// --- A package bought while booking --------------------------------------------
//
// The booking page's "Buy a 5-lesson package", for a lesson the package
// covers. It is an online order for the package like the shop's -- same
// Clarity Pay rule, same Stripe page, same settlement, so the pass is issued
// exactly as a shop purchase issues it -- carrying the booking it is for.
// Once paid, the pass spends one credit on that booking.

/** The packages this lesson could be paid with, when the shop can sell them. */
export async function bookingPackageOffers(accountId: string, lessonServiceId: string) {
  const shop = await readOnlineShop(accountId);
  if (!shop.open) return [];
  return packageOffersForLesson(await readServiceList(accountId), shop.currency, lessonServiceId);
}

/** Start buying a package for a booking: the sale, and the Stripe page that pays for it. */
export async function startBookingPackageOrder(
  accountId: string,
  input: { bookingId: string; lessonServiceId: string; packageServiceId: string; personId: string; name: string; email: string },
) {
  const shop = await readOnlineShop(accountId);
  if (!shop.open) throw Object.assign(new Error("Packages can't be bought online right now. You can pay on the day."), { status: 409, code: "SHOP_CLOSED" });
  const offer = packageOffersForLesson(await readServiceList(accountId), shop.currency, input.lessonServiceId)
    .find((candidate) => candidate.serviceId === input.packageServiceId);
  if (!offer) throw Object.assign(new Error("That package doesn't cover this lesson."), { status: 400, code: "PACKAGE_NOT_OFFERED" });
  if (await bookerPaymentPaid(accountId, { bookingId: input.bookingId, share: false })) {
    throw Object.assign(new Error("This lesson is already paid."), { status: 409, code: "ALREADY_PAID" });
  }
  // The shop's ceiling and sweep: every tap is a sale and a Stripe page.
  const hourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const recent = (await supabase("billing_pos_transactions", {
    query:
      `select=id&account_id=eq.${encodeFilter(accountId)}&source=eq.online` +
      `&created_at=gte.${encodeFilter(hourAgo)}&limit=${ONLINE_ORDERS_PER_HOUR}`,
  })) as unknown[];
  if (recent.length >= ONLINE_ORDERS_PER_HOUR) {
    throw Object.assign(new Error("Lots of orders right now. Try again in a little while, or pay on the day."), { status: 429, code: "SHOP_BUSY" });
  }
  await voidAbandonedOnlineOrders(accountId).catch((error) => console.error("billing_api:online_sweep_failed", accountId, error));

  const { transaction } = await createPosTransaction(
    accountId,
    {
      items: [{ productId: offer.id, quantity: 1 }],
      paymentMethodId: shop.paymentMethodId,
      // The booking's own client, so the pass lands on the person the lesson is for.
      customerId: input.personId,
      customerName: input.name,
      customerEmail: input.email,
    },
    { online: { forBookingId: input.bookingId } },
  );
  const account = await resolvePublicAccount(accountId);
  const origin = cleanUrl(env("URL") || "", "https://claritygolf.app").replace(/\/$/, "");
  const shopPath = `${origin}/${encodeURIComponent(account?.slug || accountId)}/shop`;
  let session;
  try {
    session = await createStripeCheckoutSessionWith(await stripeFor(accountId), {
      amount: transaction.amount,
      currency: transaction.currency,
      productName: `${offer.name} - ${shop.businessName}`,
      productDescription: "",
      customerEmail: input.email,
      clientReferenceId: transaction.id,
      metadata: { pos_transaction_id: transaction.id, account_id: accountId, receipt_number: transaction.receiptNumber },
      // The shop's own return page: it confirms the order and shows the receipt.
      successUrl: `${shopPath}?order=${encodeURIComponent(transaction.id)}`,
      cancelUrl: `${shopPath}?cancelled=${encodeURIComponent(transaction.id)}`,
      expiresInMinutes: ONLINE_CHECKOUT_MINUTES,
    });
  } catch (error) {
    await voidPendingOnlineSales(accountId, `id=eq.${encodeFilter(transaction.id)}`).catch(() => null);
    throw error;
  }
  await supabase("billing_pos_transactions", {
    method: "PATCH",
    query: `id=eq.${encodeFilter(transaction.id)}&account_id=eq.${encodeFilter(accountId)}`,
    body: { stripe_session_id: session.sessionId, updated_at: nowIso() },
    prefer: "return=minimal",
  });
  return { url: session.url, orderId: transaction.id };
}

/**
 * Whether a package order from the booking page has been paid, and the booking
 * covered. Settles it if Stripe says it is paid and the webhook has not got
 * there yet. Only answers for an order made for this booking.
 */
export async function bookingPackageOrderStatus(accountId: string, orderId: string, bookingId: string) {
  const row = await onlineOrderRow(accountId, orderId);
  if (!row || cleanString(row.for_booking_id, "", 160) !== bookingId) {
    throw Object.assign(new Error("That order was not found."), { status: 404, code: "ORDER_NOT_FOUND" });
  }
  const summary = await confirmOnlineOrder(accountId, orderId);
  if (summary.status !== "paid") return { paid: false, covered: false, creditsLeft: null as number | null };
  // Settled now (or by the webhook): spend the credit if that has not happened.
  await spendPackageOnBooking(accountId, orderId).catch(() => null);
  const spent = await packageCreditOnBooking(accountId, orderId);
  return { paid: true, covered: spent.covered, creditsLeft: spent.creditsLeft };
}

/** The pass a package sale issued, on its buyer, and whether this booking has taken a credit from it. */
async function packageCreditOnBooking(accountId: string, orderId: string) {
  const row = await posTransactionRow(accountId, orderId);
  const bookingId = cleanString(row?.for_booking_id, "", 160);
  const personId = cleanString(row?.customer_id, "", 160);
  if (!row || !bookingId || !personId) return { covered: false, creditsLeft: null as number | null, passId: "" };
  const items = (await posItemsForTransactions(accountId, [orderId]))[orderId] || [];
  const packageId = items.map((item) => item.productId).find((id) => id.startsWith(LESSON_ITEM_PREFIX))?.slice(LESSON_ITEM_PREFIX.length) || "";
  const [booking] = (await supabase("calendar_items", {
    query: `select=id,service_id,status&account_id=eq.${encodeFilter(accountId)}&id=eq.${encodeFilter(bookingId)}&limit=1`,
  })) as Array<Record<string, unknown>>;
  const lessonServiceId = cleanString(booking?.service_id, "", 160);
  const passes = await readPassesForPerson(accountId, personId);
  const covering = passes.filter((pass) => pass.status === "active" && passCoversService(pass, lessonServiceId));
  // The one this sale issued (or topped up) -- its allocation is noted with the
  // sale's receipt -- else any that covers the lesson.
  // Only that one: a pass the buyer already held is theirs, not this sale's,
  // and spending it would charge them twice. The receipt is matched as a whole
  // word, so R-1000 is not found inside R-10000.
  const receipt = cleanString(row.receipt_number, "", 60);
  const issued = receipt
    ? covering.find((pass) => pass.allocations.some((allocation) => allocation.note.split(/[^A-Za-z0-9-]+/).includes(receipt)))
    : undefined;
  return {
    covered: await bookingPaidByPass(accountId, bookingId),
    creditsLeft: issued ? issued.creditsAvailable : null,
    passId: issued?.id || "",
    bookingId,
    cancelled: booking?.status === "cancelled",
    packageId,
  };
}

/**
 * Spend one credit of the package this sale bought on the booking it was
 * bought for. Nothing to do for any other sale, for a booking already paid by
 * a pass, or for one since cancelled. A pass that went to the Pass inbox
 * (an email matching two clients) waits there for the coach, who settles the
 * lesson when they assign it.
 */
async function spendPackageOnBooking(accountId: string, orderId: string) {
  const row = await posTransactionRow(accountId, orderId);
  if (!row || row.status !== "paid" || !cleanString(row.for_booking_id, "", 160)) return;
  const state = await packageCreditOnBooking(accountId, orderId);
  if (state.covered || state.cancelled || !state.passId || !state.bookingId) return;
  // A credit given back by the coach (a reversal) stays given back: a webhook
  // replay or the screen's poll must not quietly spend it again.
  if (await bookingPaidByPass(accountId, state.bookingId, { includeReversed: true })) return;
  // Paid by card already (the booker's own invoice): a credit on top would pay twice.
  if ((await bookerInvoice(accountId, { bookingId: state.bookingId, share: false }))?.status === "paid") return;
  try {
    await reservePassCredit({ accountId, passId: state.passId, bookingId: state.bookingId, actorId: "system" });
  } catch (error) {
    // Another settle got there first.
    if ((error as { code?: string })?.code !== "already_redeemed") throw error;
  }
}

/** What the return page shows. The codes are the buyer's: they hold the order id. */
async function onlineOrderSummary(accountId: string, row: Record<string, unknown>) {
  const id = String(row.id ?? "");
  const paid = row.status === "paid";
  const [coupons, downloads] = paid ? await Promise.all([couponsForSale(accountId, id), onlineOrderDownloads(accountId, id)]) : [[], []];
  return {
    status: String(row.status ?? ""),
    receiptNumber: String(row.receipt_number ?? ""),
    description: String(row.description ?? ""),
    amount: Number(row.amount) || 0,
    currency: String(row.currency ?? ""),
    email: String(row.customer_email ?? ""),
    recipientName: String(row.gift_recipient_name ?? ""),
    vouchers: coupons
      .filter((coupon) => !coupon.includedVisit)
      .map((coupon) => ({ code: coupon.code, value: coupon.originalValue, currency: coupon.currency })),
    // The visits that came with what was bought, each booked with its own code.
    visits: coupons.filter((coupon) => coupon.includedVisit).map((coupon) => ({ code: coupon.code, name: coupon.coversItemName })),
    downloads: downloads.map((download) => ({ name: download.name, url: download.url })),
    shippingAddress: String(row.shipping_address ?? ""),
  };
}

/** Where a paid order fetches one of its files: the link in the receipt, and on the return page. */
function onlineOrderDownloadPath(orderId: string, productId: string, format: string) {
  return `/api/public-shop/download?order=${encodeURIComponent(orderId)}&product=${encodeURIComponent(productId)}&format=${encodeURIComponent(format.toLowerCase())}`;
}

/**
 * The files a paid order's lines hand over: every file of each downloadable
 * product, once, named as "The Clarity Method (PDF)". The url is a path on
 * this site that checks the order each time it is opened (see
 * onlineOrderDownload), so it is the same in the email and on the page, and
 * it goes on working when the coach uploads a corrected edition.
 */
async function onlineOrderDownloads(accountId: string, id: string) {
  const items = (await posItemsForTransactions(accountId, [id]))[id] || [];
  const productIds = [...new Set(items.map((item) => item.productId).filter((productId) => productId && !productId.startsWith(LESSON_ITEM_PREFIX)))];
  if (!productIds.length) return [] as Array<{ name: string; url: string; file: ShopFile }>;
  const list = productIds.map((productId) => `"${productId.replace(/"/g, "")}"`).join(",");
  const rows = (await supabase("billing_products_services", {
    query: `select=id,name,fulfilment,download_files&account_id=eq.${encodeFilter(accountId)}&id=in.(${encodeURIComponent(list)})`,
  })) as Array<Record<string, unknown>>;
  return rows
    .filter((row) => cleanFulfilment(row.fulfilment) === "download")
    .flatMap((row) =>
      cleanShopFiles(row.download_files, accountId).map((file) => ({
        name: `${String(row.name || "")} (${shopFileFormat(file.name)})`,
        url: onlineOrderDownloadPath(id, String(row.id), shopFileFormat(file.name)),
        file,
      })),
    );
}

/**
 * A buyer opening a download link: the address to send them on to, which
 * lasts a minute.
 *
 * The link carries the order id and nothing else to prove itself. That id is
 * a random UUID only the buyer was ever given (it is in their return address
 * and their receipt), which is the same trust the return page puts in it to
 * show voucher codes. The order is read by that id alone, so the link does
 * not depend on the business keeping its web address. A refunded or unpaid
 * order hands over nothing.
 */
export async function onlineOrderDownload(orderId: unknown, productId: unknown, format: unknown) {
  const notFound = () => Object.assign(new Error("That download was not found."), { status: 404, code: "DOWNLOAD_NOT_FOUND" });
  const id = cleanString(orderId, "", 160);
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound();
  const rows = (await supabase("billing_pos_transactions", {
    query: `select=id,account_id,status&id=eq.${encodeFilter(id)}&source=eq.online&limit=1`,
  })) as Array<Record<string, unknown>>;
  const order = rows[0];
  if (!order) throw notFound();
  if (order.status !== "paid") {
    throw Object.assign(new Error("This order is not paid, so its downloads are not available."), { status: 403, code: "ORDER_NOT_PAID" });
  }
  const wanted = `${onlineOrderDownloadPath(id, cleanString(productId, "", 160), cleanString(format, "", 12))}`;
  const download = (await onlineOrderDownloads(String(order.account_id ?? ""), id)).find((entry) => entry.url === wanted);
  if (!download) throw notFound();
  return signedShopFileUrl(download.file, 60);
}

/** The products of an order grouped by how they reach the buyer, for the two emails. */
async function onlineOrderFulfilment(accountId: string, id: string) {
  const items = (await posItemsForTransactions(accountId, [id]))[id] || [];
  const productIds = [...new Set(items.map((item) => item.productId).filter((productId) => productId && !productId.startsWith(LESSON_ITEM_PREFIX)))];
  const byId = new Map<string, string>();
  if (productIds.length) {
    const list = productIds.map((productId) => `"${productId.replace(/"/g, "")}"`).join(",");
    const rows = (await supabase("billing_products_services", {
      query: `select=id,fulfilment,is_voucher&account_id=eq.${encodeFilter(accountId)}&id=in.(${encodeURIComponent(list)})`,
    })) as Array<Record<string, unknown>>;
    for (const row of rows) byId.set(String(row.id), row.is_voucher === true ? "voucher" : cleanFulfilment(row.fulfilment));
  }
  const of = (kind: string) => items.filter((item) => byId.get(item.productId) === kind);
  return { items, ship: of("ship"), collect: of("collect"), download: of("download") };
}

/**
 * The business's copy of every paid online order: who bought what, who it is
 * for, the voucher codes it issued, and anything to post or have ready to
 * collect. The coach hears about every sale, not only the ones that need them
 * to do something - a voucher or package bought online is still money in.
 */
async function emailOrderToBusiness(accountId: string, id: string) {
  const row = await posTransactionRow(accountId, id);
  if (!row) return;
  const branding = await resolveInvoiceBranding(accountId);
  const to = cleanString(branding.contactEmail, "", 180) || cleanString(await readSettingValue(accountId, "notificationEmail"), "", 180) || cleanString(process.env.CLARITY_NOTIFICATION_EMAIL, "", 180);
  if (!to) return;
  const [fulfilment, coupons] = await Promise.all([onlineOrderFulfilment(accountId, id), couponsForSale(accountId, id)]);
  // The same gift card PDF the buyer was sent, so the coach sees what went out.
  const giftCards = coupons.length ? (await giftVoucherEmail(accountId, row, coupons, branding)).attachments : [];
  const currency = String(row.currency || "NZD");
  const buyer = cleanString(row.customer_name, "", 140) || "A customer";
  const buyerEmail = cleanString(row.customer_email, "", 180);
  const recipient = cleanString(row.gift_recipient_name, "", 140);
  const message = cleanString(row.gift_message, "", 500);
  const address = cleanString(row.shipping_address, "", 600);
  const shipping = Number(row.shipping_amount) || 0;
  const packages = fulfilment.items.filter((item) => item.productId.startsWith(LESSON_ITEM_PREFIX));
  const itemLine = (item: { name: string; quantity: number; lineTotal?: number }) =>
    `${item.quantity > 1 ? `${item.name} x${item.quantity}` : item.name}: ${formatMoney(item.lineTotal ?? 0, currency)}`;
  const voucherLine = (coupon: (typeof coupons)[number]) =>
    [coupon.code, formatMoney(coupon.originalValue, coupon.currency), coupon.coversItemName ? `for ${coupon.coversItemName}` : ""]
      .filter(Boolean)
      .join(" - ");

  const sections: Array<{ title: string; lines: string[] }> = [
    {
      title: "Order",
      lines: [
        ...fulfilment.items.map(itemLine),
        ...(shipping > 0 ? [`Shipping: ${formatMoney(shipping, currency)}`] : []),
        `Total paid by card: ${formatMoney(row.amount, currency)}`,
      ],
    },
    { title: "Bought by", lines: [buyerEmail ? `${buyer} <${buyerEmail}>` : buyer] },
    ...(recipient || message
      ? [{ title: "Gift", lines: [recipient ? `For ${recipient}` : "", message ? `Message: "${message}"` : ""].filter(Boolean) }]
      : []),
    ...(coupons.length
      ? [{ title: "Voucher codes issued", lines: [...coupons.map(voucherLine), ...(giftCards.length ? ["The gift card the buyer received is attached."] : [])] }]
      : []),
    ...(packages.length
      ? [{ title: "Lesson packages", lines: packages.map((item) => `${item.name} - credits added to ${buyer}'s profile`) }]
      : []),
    ...(fulfilment.ship.length
      ? [{ title: "To post", lines: [...fulfilment.ship.map((item) => `${item.name} x${item.quantity}`), address ? `Send to: ${address}` : "No address was collected."] }]
      : []),
    ...(fulfilment.collect.length
      ? [{ title: "To have ready to collect", lines: fulfilment.collect.map((item) => `${item.name} x${item.quantity}`) }]
      : []),
  ];

  const receipt = String(row.receipt_number ?? "");
  const text = [
    `${buyer} made a purchase in your online shop (${receipt}).`,
    "",
    ...sections.flatMap((section) => [`${section.title}:`, ...section.lines.map((line) => `  ${line}`), ""]),
    "The sale is under Billing > Sales.",
  ].join("\n");
  const html =
    `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#1a1c1f;max-width:480px">` +
    `<p style="margin:0 0 16px">${escapeHtml(`${buyer} made a purchase in your online shop (${receipt}).`)}</p>` +
    sections
      .map(
        (section) =>
          `<p style="margin:0 0 4px;font-weight:600">${escapeHtml(section.title)}</p>` +
          `<p style="margin:0 0 16px;white-space:pre-line">${escapeHtml(section.lines.join("\n"))}</p>`,
      )
      .join("") +
    `<p style="margin:0;color:#5b6068">The sale is under Billing &rsaquo; Sales.</p>` +
    `</div>`;

  const result = await deliverEmail({
    accountId,
    to,
    subject: `New purchase: ${buyer} - ${formatMoney(row.amount, currency)}`,
    text,
    html,
    replyTo: buyerEmail || undefined,
    idempotencyKey: `online-order-business-${id}`,
    attachments: giftCards.length ? giftCards : undefined,
  });
  if (!result.sent) console.error("billing_api:online_order_business_email_not_sent", accountId, id, result.reason);
}

/** The return page's poll: has this order been paid yet? */
export async function confirmOnlineOrder(accountId: string, orderId: unknown) {
  let row = await onlineOrderRow(accountId, String(orderId ?? ""));
  if (!row) throw Object.assign(new Error("That order was not found."), { status: 404, code: "ORDER_NOT_FOUND" });
  const sessionId = cleanString(row.stripe_session_id, "", 200);
  if (row.status === "pending" && sessionId) {
    const session = await retrieveStripeCheckoutSession(accountId, sessionId);
    if (session.paid) {
      await settleOnlineOrder(
        accountId,
        row,
        { channel: "stripe_checkout", paymentIntentId: session.paymentIntentId || sessionId, amountCents: session.amountTotal },
        session.shippingAddress,
      );
    } else if (session.expired) {
      await cancelOnlineOrder(accountId, String(row.id ?? ""));
    }
    row = (await onlineOrderRow(accountId, String(row.id ?? ""))) || row;
  }
  return onlineOrderSummary(accountId, row);
}

/**
 * The buyer came back from Stripe without paying. The order is voided unless
 * Stripe says it was paid after all -- a back button pressed after paying is
 * a paid order, not a cancelled one.
 */
export async function cancelOnlineOrder(accountId: string, orderId: unknown) {
  const row = await onlineOrderRow(accountId, String(orderId ?? ""));
  if (!row || row.status !== "pending") return { ok: true };
  const sessionId = cleanString(row.stripe_session_id, "", 200);
  if (sessionId && (await retrieveStripeCheckoutSession(accountId, sessionId)).paid) {
    return confirmOnlineOrder(accountId, row.id);
  }
  await voidPendingOnlineSales(accountId, `id=eq.${encodeFilter(String(row.id ?? ""))}`);
  return { ok: true };
}

/**
 * Stripe's checkout.session.completed for a sale: an online order, or a till
 * QR the counter stopped watching before the customer paid. The poll settles
 * either when someone is looking; this settles it when nobody is.
 *
 * A sale that does not add up (wrong amount, voided first) is reported, not
 * thrown: settlePosTransaction refuses those for a person to sort out, and a
 * webhook that fails would only have Stripe retry it for three days.
 */
export async function settlePosCheckoutFromWebhook(accountId: string, session: Record<string, unknown>) {
  const metadata = (session?.metadata || {}) as Record<string, string>;
  const id = cleanString(metadata.pos_transaction_id, "", 160);
  if (!id || metadata.account_id !== accountId) return null;
  if (session.payment_status !== "paid") return { ignored: "not_paid", sale: id };
  const row = await posTransactionRow(accountId, id);
  if (!row) return { ignored: "unknown_sale", sale: id };
  const card: CardPayment = {
    channel: "stripe_checkout",
    paymentIntentId: String(session.payment_intent || session.id || ""),
    amountCents: Number(session.amount_total) || 0,
  };
  try {
    const settled =
      row.source === "online"
        ? await settleOnlineOrder(accountId, row, card, checkoutShippingAddress(session))
        : await settlePosCardPayment(accountId, id, card);
    return { settled: id, alreadyPaid: settled.alreadyPaid };
  } catch (error) {
    if ((error as { status?: number })?.status !== 409) throw error;
    console.error("billing_api:checkout_webhook_needs_attention", accountId, id, (error as Error).message);
    return { needsAttention: (error as { code?: string }).code || "conflict", sale: id };
  }
}

/**
 * The wording and the gift cards for an order with a voucher in it.
 *
 * The words are the coach's: the first voucher in the order with its own email
 * wording supplies it line by line, and any line it leaves blank (or every
 * line, for a voucher with none) comes from the standard gift voucher template
 * under Billing › Vouchers › Templates. Each voucher is printed on its own gift card when
 * it has one, else the standard card, as one PDF per card with a page per
 * voucher. No artwork, no card: the codes are in the email either way.
 */
async function giftVoucherEmail(
  accountId: string,
  row: Record<string, unknown>,
  coupons: Array<ReturnType<typeof couponRowToApi>>,
  branding: Awaited<ReturnType<typeof resolveInvoiceBranding>>,
) {
  const productIds = [...new Set(coupons.map((coupon) => coupon.productId).filter(Boolean))];
  const [templatesValue, designValue, productRows] = await Promise.all([
    readSettingValue(accountId, "notificationTemplatesJson"),
    readSettingValue(accountId, GIFT_CARD_SETTING),
    productIds.length
      ? (supabase("billing_products_services", {
          query:
            `select=id,name,gift_card_design,gift_email&account_id=eq.${encodeFilter(accountId)}` +
            `&id=in.(${encodeURIComponent(productIds.map((id) => `"${id.replace(/"/g, "")}"`).join(","))})`,
        }) as Promise<Array<Record<string, unknown>>>)
      : Promise.resolve([] as Array<Record<string, unknown>>),
  ]);
  const ownById = new Map(
    productRows.map((product) => [
      String(product.id ?? ""),
      {
        name: cleanString(product.name, "", 160),
        design: cleanOwnGiftCardDesign(product.gift_card_design),
        email: cleanGiftEmailWording(product.gift_email),
      },
    ]),
  );
  const ownEmail = coupons.map((coupon) => ownById.get(coupon.productId)?.email).find(Boolean) || null;
  const templates = parseNotificationTemplates(templatesValue);
  const buyer = cleanString(row.customer_name, "", 140);
  const variables: Record<GiftVoucherMergeField, string> = {
    client: buyer,
    firstName: buyer.split(/\s+/)[0] || "",
    business: branding.businessName,
    recipient: cleanString(row.gift_recipient_name, "", 140) || buyer,
    receiptNumber: String(row.receipt_number ?? ""),
    total: formatMoney(row.amount, String(row.currency || "NZD")),
  };
  const wording = (field: GiftEmailField) =>
    fillMergeFields(
      ownEmail?.[field].trim() ? ownEmail[field] : notificationTemplateText(templates, "giftVoucher", field, branding.messageLanguage, "general"),
      variables,
    ).trim();

  // Vouchers on the same card share a PDF; a different card is a PDF of its own.
  const standard = parseGiftCardDesign(designValue);
  const voucherNames = new Map([...ownById].map(([id, own]) => [id, own.name]));
  const byCard = new Map<string, { design: GiftCardDesign; coupons: typeof coupons }>();
  for (const coupon of coupons) {
    const design = ownById.get(coupon.productId)?.design || standard;
    const key = JSON.stringify(design);
    const group = byCard.get(key) || { design, coupons: [] };
    group.coupons.push(coupon);
    byCard.set(key, group);
  }
  const attachments: Array<{ filename: string; content: string }> = [];
  for (const group of byCard.values()) {
    try {
      const attachment = await giftCardAttachment(accountId, group.design, group.coupons, voucherNames);
      if (attachment) attachments.push(attachment);
    } catch (error) {
      // The codes are in the email. A card that cannot be made must not stop it.
      console.error("billing_api:gift_card_failed", accountId, String(row.id ?? ""), error);
    }
  }
  return {
    ...(Object.fromEntries(GIFT_EMAIL_FIELDS.map((field) => [field, wording(field)])) as Record<GiftEmailField, string>),
    attachments,
  };
}

/**
 * What a voucher's card says it is for: the lesson or product it covers, or
 * else the name of the voucher it was sold as ("1 Hour Golf Lesson").
 */
function giftCardItem(coupon: ReturnType<typeof couponRowToApi>, voucherName: unknown) {
  return coupon.coversItemName || cleanString(voucherName, "", 160);
}

/** One gift card PDF, or null when the card has no artwork. */
async function giftCardAttachment(
  accountId: string,
  design: GiftCardDesign,
  coupons: Array<ReturnType<typeof couponRowToApi>>,
  voucherNames: Map<string, string>,
) {
  if (!design.imageUrl || !coupons.length) return null;
  // Fetched only from this business's own folder in our bucket: the address is
  // stored by the coach's browser, and the server will not fetch anywhere else.
  if (!siteMediaPathFromUrl(design.imageUrl).startsWith(`${accountId}/`)) {
    throw new Error("gift card artwork is not in this business's media folder");
  }
  const response = await fetch(design.imageUrl, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`gift card artwork answered ${response.status}`);
  const image = new Uint8Array(await response.arrayBuffer());
  const pdf = await buildGiftCardPdf(
    design,
    image,
    coupons.map((coupon) => ({
      name: coupon.issuedToName,
      item: giftCardItem(coupon, voucherNames.get(coupon.productId)),
      code: coupon.code,
      // A lesson voucher given as a gift may leave its price off the card.
      value: coupon.showsValue ? formatMoney(coupon.originalValue, coupon.currency) : "",
    })),
  );
  return {
    filename: coupons.length === 1 ? `gift-voucher-${coupons[0].code}.pdf` : `gift-vouchers-${coupons[0].code}.pdf`,
    content: Buffer.from(pdf).toString("base64"),
  };
}

/** Prose as paragraphs: a blank line starts a new one, a single line break stays a break. */
function paragraphsHtml(text: string, style: string) {
  return text
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => `<p style="${style}">${escapeHtml(part).replace(/\n/g, "<br/>")}</p>`)
    .join("");
}

/**
 * What a paid online order sends its buyer: the receipt, and when the order
 * has a voucher in it, the voucher in an email of its own. Both go to the
 * address the buyer gave at checkout. One failing does not stop the other.
 */
async function emailOnlineOrder(accountId: string, id: string) {
  const row = await posTransactionRow(accountId, id);
  const to = cleanString(row?.customer_email, "", 180);
  if (!row || !to) return;
  const issued = await couponsForSale(accountId, id);
  const coupons = issued.filter((coupon) => !coupon.includedVisit);
  if (coupons.length) {
    await emailGiftVouchers(accountId, row, coupons, to).catch((error) =>
      console.error("billing_api:gift_voucher_email_failed", accountId, id, error),
    );
  }
  const visits = issued.filter((coupon) => coupon.includedVisit);
  if (visits.length) {
    await emailIncludedVisits(accountId, row, visits, to).catch((error) =>
      console.error("billing_api:included_visit_email_failed", accountId, id, error),
    );
  }
  const { result } = await sendPosReceipt(accountId, id, to, `online-order-${id}`);
  if (!result.sent) console.error("billing_api:online_order_email_not_sent", accountId, id, result.reason);
}

/** The business's public booking page, or "" when it has no address to give. */
async function bookingPageUrl(accountId: string) {
  const [configured, slug] = await Promise.all([
    readSettingValue(accountId, "accountBookingUrl"),
    readSettingValue(accountId, "accountCalendarSlug"),
  ]);
  try {
    const url = new URL(cleanUrl(configured || env("CLARITY_BOOKING_URL") || "https://book.claritygolf.app", ""));
    // The booking page finds its business from the first path segment; an
    // older address at the host root is given it (as rescheduleUrlFor does).
    const calendarSlug = cleanString(slug, accountId, 120).toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
    if ((url.pathname === "/" || !url.pathname) && calendarSlug) url.pathname = `/${calendarSlug}`;
    return url.toString();
  } catch {
    return "";
  }
}

/** A voucher's Book now link: the booking page, which reads the code and offers to pay with it. */
function voucherBookingUrl(bookingUrl: string, code: string) {
  if (!bookingUrl) return "";
  const url = new URL(bookingUrl);
  url.searchParams.set("voucher", code);
  return url.toString();
}

/** "Book your installation": the link that books each visit a purchase came with, already paid for. */
async function emailIncludedVisits(
  accountId: string,
  row: Record<string, unknown>,
  visits: Array<ReturnType<typeof couponRowToApi>>,
  to: string,
) {
  const branding = await resolveInvoiceBranding(accountId);
  const mt = messageText(branding.messageLanguage);
  const bookingUrl = await bookingPageUrl(accountId);
  const name = cleanString(row.customer_name, "", 140);
  const intro = mt("Your order includes a visit from us. It is already paid for: pick a time that suits you.");
  const lines = visits.map((visit) => ({
    label: mt("Book your {item}", { item: visit.coversItemName }),
    url: voucherBookingUrl(bookingUrl, visit.code),
    code: mt("Booking code: {code}", { code: visit.code }),
  }));
  const result = await deliverEmail({
    accountId,
    to,
    subject: mt("Book your {item} - {businessName}", { item: visits[0].coversItemName, businessName: branding.businessName }),
    text: [name ? mt("Hi {name},", { name }) : "", intro, "", ...lines.flatMap((line) => [`${line.label}: ${line.url}`, line.code, ""]), mt("Thanks,"), branding.businessName]
      .filter((line, index, all) => line !== "" || all[index - 1] !== "")
      .join("\n"),
    html:
      `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#1a1c1f">` +
      (name ? `<p style="margin:0 0 8px">${escapeHtml(mt("Hi {name},", { name }))}</p>` : "") +
      `<p style="margin:0 0 8px">${escapeHtml(intro)}</p>` +
      lines
        .map(
          (line) =>
            `<p style="margin:12px 0 4px"><a href="${escapeHtml(line.url)}" style="display:inline-block;background:#07100a;color:#ffffff;` +
            `padding:9px 16px;text-decoration:none;border-radius:7px;font-weight:700">${escapeHtml(line.label)}</a></p>` +
            `<p style="margin:0 0 8px;color:#6a6d72">${escapeHtml(line.code)}</p>`,
        )
        .join("") +
      `<p style="margin:12px 0 0">${escapeHtml(mt("Thanks,"))}<br/>${escapeHtml(branding.businessName)}</p></div>`,
    replyTo: branding.contactEmail || undefined,
    idempotencyKey: `included-visit-${String(row.id ?? "")}`,
  });
  if (!result.sent) console.error("billing_api:included_visit_email_not_sent", accountId, row.id, result.reason);
}

/**
 * The gift voucher email, in the coach's words: the codes, who they are for,
 * the buyer's message and the gift card. No prices beyond what the voucher
 * itself shows and no receipt -- this is the email that gets forwarded.
 */
async function emailGiftVouchers(
  accountId: string,
  row: Record<string, unknown>,
  coupons: Array<ReturnType<typeof couponRowToApi>>,
  to: string,
) {
  const id = String(row.id ?? "");
  const branding = await resolveInvoiceBranding(accountId);
  const mt = messageText(branding.messageLanguage);
  const gift = await giftVoucherEmail(accountId, row, coupons, branding);
  const recipient = cleanString(row.gift_recipient_name, "", 140);
  const message = cleanString(row.gift_message, "", 500);
  const bookingUrl = await bookingPageUrl(accountId);
  const voucherLines = coupons.map((coupon) => ({
    code: mt("Gift voucher code: {code}", { code: coupon.code }),
    // The booking page with the code already in hand, so booking with it pays for the lesson.
    bookUrl: voucherBookingUrl(bookingUrl, coupon.code),
    // What it is for, when it is for a lesson or product, and its value only
    // when the voucher shows it: the email is often forwarded as the gift.
    covers: coupon.coversItemName ? mt("Redeemable for {item}", { item: coupon.coversItemName }) : "",
    worth: coupon.showsValue ? mt("Worth {amount}", { amount: formatMoney(coupon.originalValue, coupon.currency) }) : "",
  }));
  const attachedLine = gift.attachments.length ? mt("Your gift card is attached, ready to print or pass on.") : "";

  const text = [
    gift.heading,
    "",
    gift.body,
    "",
    ...voucherLines.flatMap((line) => [line.code, line.covers, line.worth, line.bookUrl ? `${mt("Book now")}: ${line.bookUrl}` : ""].filter(Boolean)),
    recipient ? mt("For {name}", { name: recipient }) : "",
    message ? `"${message}"` : "",
    attachedLine,
    "",
    gift.signoff,
  ]
    .filter((line, index, all) => line !== "" || all[index - 1] !== "")
    .join("\n");
  const html =
    `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#1a1c1f;max-width:480px">` +
    `<h1 style="margin:0 0 12px;font-size:20px;line-height:1.3">${escapeHtml(gift.heading)}</h1>` +
    paragraphsHtml(gift.body, "margin:0 0 16px") +
    voucherLines
      .map(
        (line) =>
          `<div style="margin:0 0 16px;padding:12px 16px;border:1px solid #d9dce1;border-radius:8px">` +
          `<p style="margin:0;font-size:18px;font-weight:600;letter-spacing:0.04em">${escapeHtml(line.code)}</p>` +
          (line.covers ? `<p style="margin:4px 0 0">${escapeHtml(line.covers)}</p>` : "") +
          (line.worth ? `<p style="margin:4px 0 0;color:#5b6068">${escapeHtml(line.worth)}</p>` : "") +
          (recipient ? `<p style="margin:4px 0 0">${escapeHtml(mt("For {name}", { name: recipient }))}</p>` : "") +
          (message ? `<p style="margin:8px 0 0;font-style:italic">${escapeHtml(message)}</p>` : "") +
          (line.bookUrl
            ? `<p style="margin:12px 0 0"><a href="${escapeHtml(line.bookUrl)}" style="display:inline-block;background:#07100a;color:#ffffff;padding:9px 16px;text-decoration:none;border-radius:7px;font-weight:700">${escapeHtml(mt("Book now"))}</a></p>`
            : "") +
          `</div>`,
      )
      .join("") +
    (attachedLine ? `<p style="margin:0 0 16px">${escapeHtml(attachedLine)}</p>` : "") +
    paragraphsHtml(gift.signoff, "margin:16px 0 0") +
    `</div>`;

  const result = await deliverEmail({
    accountId,
    to,
    subject: gift.subject,
    text,
    html,
    replyTo: branding.contactEmail || undefined,
    idempotencyKey: `online-order-${id}-voucher`,
    attachments: gift.attachments.length ? gift.attachments : undefined,
  });
  if (!result.sent) console.error("billing_api:gift_voucher_email_not_sent", accountId, id, result.reason);
}

// --- Quotes -------------------------------------------------------------------
// A priced offer to a lead (see _shared/quotes.mts). Priced with the invoice's
// own line maths and drawn with the invoice's own PDF, so an accepted quote
// and the invoice raised from it cannot disagree.

/** The request's lines and details, priced. Throws a 400 when there is nothing to quote. */
async function quoteContentFromBody(accountId: string, body: Record<string, unknown>): Promise<QuoteContent> {
  const tax = await resolveReportTaxConfig(accountId);
  const taxInclusive = typeof body?.taxInclusive === "boolean" ? body.taxInclusive : tax.taxInclusive;
  const lines = (Array.isArray(body?.items) ? (body.items as InvoiceItemInput[]) : [])
    // A line prices at the business's tax rate unless it says otherwise.
    .map((item) => cleanInvoiceItem({ ...item, taxRate: item?.taxRate ?? tax.taxRate, sourceType: "manual" }, taxInclusive))
    .filter((item) => item.description && item.quantity > 0);
  if (!lines.length) throw Object.assign(new Error("Add at least one line to the quote."), { status: 400 });
  const customerName = cleanString(body?.customerName, "", 140);
  if (!customerName) throw Object.assign(new Error("A quote needs the customer's name."), { status: 400 });
  const subtotal = round2(lines.reduce((sum, line) => sum + Math.max(0, round2(line.quantity * line.unit_price) - line.discount_amount), 0));
  const taxTotal = round2(lines.reduce((sum, line) => sum + line.tax_amount, 0));
  return {
    leadId: cleanString(body?.leadId, "", 80),
    customerName,
    customerEmail: cleanString(body?.customerEmail, "", 180),
    customerPhone: cleanString(body?.customerPhone, "", 40),
    customerAddress: cleanString(body?.customerAddress, "", 240),
    items: lines.map((line) => ({
      description: line.description,
      quantity: line.quantity,
      unitPrice: line.unit_price,
      taxRate: line.tax_rate,
      taxAmount: line.tax_amount,
      lineTotal: line.line_total,
    })),
    taxInclusive,
    currency: tax.currency,
    subtotal,
    taxTotal,
    total: round2(subtotal + (taxInclusive ? 0 : taxTotal)),
    depositPercent: round2(cleanNumber(body?.depositPercent, 0, { min: 0, max: 100 })),
    customerNote: cleanString(body?.customerNote, "", 2000),
    validUntil: cleanIsoDate(body?.validUntil) || "",
  };
}

/** A quote in the shape the invoice PDF draws. */
function quoteAsPdfInvoice(quote: Quote): InvoiceApi {
  return {
    ...invoiceRowToApi({
      id: quote.id,
      invoice_number: quote.quoteNumber,
      status: quote.status,
      customer_name: quote.customerName,
      customer_email: quote.customerEmail,
      customer_phone: quote.customerPhone,
      issue_date: (quote.sentAt || quote.createdAt).slice(0, 10),
      due_date: quote.validUntil || null,
      currency: quote.currency,
      subtotal: quote.subtotal,
      tax_total: quote.taxTotal,
      tax_inclusive: quote.taxInclusive,
      total: quote.total,
      customer_note: [quote.customerAddress, quote.customerNote].filter(Boolean).join("\n\n"),
    }),
    items: quote.items.map((line, index) => ({
      id: `${quote.id}-${index}`,
      sourceType: "manual",
      sourceId: null,
      description: line.description,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      taxRate: line.taxRate,
      taxAmount: line.taxAmount,
      discountAmount: 0,
      lineTotal: line.lineTotal,
      serviceDate: "",
      tag: "",
    })),
  } as InvoiceApi;
}

async function saveQuote(accountId: string, id: string, body: Record<string, unknown>) {
  const content = await quoteContentFromBody(accountId, body);
  const quote = id ? await updateQuote(accountId, id, content) : await createQuote(accountId, content);
  if (!quote) throw Object.assign(new Error("That quote can't be changed: it was not found, or it has been accepted."), { status: 409 });
  return { quote };
}

async function quotePdfResponse(accountId: string, id: string) {
  const quote = await readQuote(accountId, id);
  if (!quote) return json({ error: "not_found", message: "Quote not found." }, 404);
  const pdf = await renderInvoicePdf(quoteAsPdfInvoice(quote), await resolveInvoiceBranding(accountId), "quote");
  return new Response(Buffer.from(pdf), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${quote.quoteNumber}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}

/** Sent, and its lead moved on to Quoted. The lead only moves forward. */
async function quoteWentOut(accountId: string, quote: Quote) {
  const sent = await markQuoteSent(accountId, quote.id);
  if (quote.leadId) {
    const lead = (await listLeads(accountId)).find((entry) => entry.id === quote.leadId);
    if (lead && (lead.stage === "lead" || lead.stage === "contacted")) await updateLead(accountId, lead.id, { stage: "quoted" });
  }
  return sent ?? quote;
}

/**
 * Email the quote as a PDF with its link, then mark it sent. With
 * `linkOnly` nothing is emailed: the business is about to text the link
 * itself, and the quote has to be open to the customer before they tap it.
 */
async function sendQuote(accountId: string, id: string, body: Record<string, unknown>, origin: string) {
  const quote = await readQuote(accountId, id);
  if (!quote) throw Object.assign(new Error("Quote not found."), { status: 404 });
  const quoteUrl = `${origin}/quote/${quote.token}`;
  if (body?.linkOnly === true) return { quote: await quoteWentOut(accountId, quote), emailed: false, quoteUrl };
  const to = cleanString(body?.email, "", 180) || quote.customerEmail;
  if (!to) throw Object.assign(new Error("This quote has no customer email to send to."), { status: 400, code: "MISSING_RECIPIENT" });

  const branding = await resolveInvoiceBranding(accountId);
  const pdf = await renderInvoicePdf(quoteAsPdfInvoice(quote), branding, "quote");
  const mt = messageText(branding.messageLanguage);
  const lines = [
    mt("Hi {name},", { name: quote.customerName }),
    "",
    mt("Please find attached quote {number} for {amount}.", { number: quote.quoteNumber, amount: formatMoney(quote.total, quote.currency) }),
    quote.validUntil ? mt("Valid until: {date}", { date: quote.validUntil }) : "",
    "",
    mt("View and accept your quote online: {url}", { url: quoteUrl }),
    mt("Or reply to this email with any questions."),
    "",
    mt("Thanks,"),
    branding.businessName,
  ];
  const linkLine = lines[5];
  await emailInvoicePdf({
    accountId,
    to,
    subject: mt("Quote {number} from {businessName}", { number: quote.quoteNumber, businessName: branding.businessName }),
    text: lines.filter(Boolean).join("\n"),
    html:
      `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#1a1c1f">` +
      lines
        .map((line) =>
          line === ""
            ? "<br/>"
            : line === linkLine
              ? `<p style="margin:8px 0 16px"><a href="${escapeHtml(quoteUrl)}" style="display:inline-block;background:#1a1c1f;color:#ffffff;` +
                `text-decoration:none;font-weight:bold;padding:12px 20px;border-radius:6px">${escapeHtml(mt("View quote"))}</a></p>`
              : `<p style="margin:0 0 8px">${escapeHtml(line)}</p>`,
        )
        .join("") +
      `</div>`,
    replyTo: branding.contactEmail || undefined,
    pdf,
    filename: `${quote.quoteNumber}.pdf`,
    idempotencyKey: `quote-send-${id}-${Date.now()}`,
  });

  return { quote: await quoteWentOut(accountId, quote), emailed: true, recipient: to, quoteUrl };
}

// The customer's side of a quote, at /quote/<token>. The token is the
// credential: nobody signs in, and nothing here takes an account from the
// request.

/** What the customer's page shows. Nothing of the business's own notes or ids. */
async function publicQuoteBody(accountId: string, quote: Quote) {
  const branding = await resolveInvoiceBranding(accountId);
  const invoice = quote.invoiceId ? await getInvoiceWithItems(accountId, quote.invoiceId) : null;
  const depositAmount = quoteDepositAmount(quote);
  const paid = Number(invoice?.amountPaid) || 0;
  let cardPayments = true;
  try {
    await stripeFor(accountId);
  } catch {
    cardPayments = false;
  }
  return {
    businessName: branding.businessName,
    logoDataUrl: branding.logoDataUrl,
    contactEmail: branding.contactEmail,
    taxName: branding.taxName,
    quoteNumber: quote.quoteNumber,
    status: quote.status,
    expired: quote.status === "sent" && quoteExpired(quote, nowIso().slice(0, 10)),
    customerName: quote.customerName,
    customerAddress: quote.customerAddress,
    items: quote.items.map((line) => ({ description: line.description, quantity: line.quantity, unitPrice: line.unitPrice, lineTotal: line.lineTotal })),
    taxInclusive: quote.taxInclusive,
    currency: quote.currency,
    subtotal: quote.subtotal,
    taxTotal: quote.taxTotal,
    total: quote.total,
    customerNote: quote.customerNote,
    validUntil: quote.validUntil,
    depositPercent: quote.depositPercent,
    depositAmount,
    depositPaid: depositAmount > 0 && (invoice?.status === "paid" || paid >= depositAmount),
    cardPayments,
    // How to pay the deposit when there is no card payment to send them to.
    paymentInstructions: quote.status === "accepted" && !cardPayments
      ? [branding.paymentInstructions, branding.bankAccount].filter(Boolean).join("\n")
      : "",
  };
}

export async function publicQuoteView(token: string) {
  const found = await readQuoteByToken(token);
  return found ? { quote: await publicQuoteBody(found.accountId, found.quote) } : null;
}

export async function publicQuotePdf(token: string): Promise<{ pdf: Uint8Array; filename: string } | null> {
  const found = await readQuoteByToken(token);
  if (!found) return null;
  const pdf = await renderInvoicePdf(quoteAsPdfInvoice(found.quote), await resolveInvoiceBranding(found.accountId), "quote");
  return { pdf, filename: `${found.quote.quoteNumber}.pdf` };
}

/**
 * The customer accepts. The quote becomes a real invoice for the whole job,
 * its lead moves to Accepted and the business is told. Where a deposit is
 * asked for and cards are set up, the answer carries the link to pay it.
 * Safe to call again: an accepted quote just gets its deposit link back.
 */
export async function acceptPublicQuote(token: string, origin: string) {
  const found = await readQuoteByToken(token);
  if (!found) return null;
  const { accountId } = found;
  let quote = found.quote;
  if (quote.status === "declined") throw Object.assign(new Error("This quote is no longer open."), { status: 409 });

  if (quote.status === "sent") {
    if (quoteExpired(quote, nowIso().slice(0, 10))) {
      throw Object.assign(new Error("This quote has run out. Ask for an updated one."), { status: 409 });
    }
    const claimed = await claimQuoteAcceptance(accountId, quote.id);
    if (claimed) {
      try {
        const created = await createInvoice(accountId, {
          autoNumber: true,
          status: "sent",
          customerName: quote.customerName,
          customerEmail: quote.customerEmail,
          customerPhone: quote.customerPhone,
          currency: quote.currency,
          taxInclusive: quote.taxInclusive,
          reference: quote.quoteNumber,
          customerNote: quote.customerNote,
          items: quote.items.map((line) => ({ description: line.description, quantity: line.quantity, unitPrice: line.unitPrice, taxRate: line.taxRate })),
        });
        await setQuoteInvoice(accountId, quote.id, String((created as { id?: unknown })?.id ?? ""));
      } catch (error) {
        await releaseQuoteAcceptance(accountId, quote.id);
        throw error;
      }
      // Telling people is not allowed to undo an acceptance that has happened.
      try {
        if (quote.leadId) {
          const lead = (await listLeads(accountId)).find((entry) => entry.id === quote.leadId);
          if (lead && ["lead", "contacted", "quoted"].includes(lead.stage)) await updateLead(accountId, lead.id, { stage: "accepted" });
        }
        const branding = await resolveInvoiceBranding(accountId);
        await sendCoachPush(
          accountId,
          (language) => {
            const mt = messageText(language);
            return {
              title: mt("Quote accepted"),
              body: mt("{name} accepted quote {number} for {amount}.", {
                name: quote.customerName,
                number: quote.quoteNumber,
                amount: formatMoney(quote.total, quote.currency),
              }),
              url: "/?view=leads",
              tag: `quote-accepted-${quote.id}`,
            };
          },
          branding.messageLanguage,
        );
      } catch (error) {
        console.error("billing_api:quote_accepted_notice_failed", accountId, quote.id, error);
      }
    }
    quote = (await readQuote(accountId, quote.id)) ?? quote;
  }

  // The deposit's card link: made once, offered again on every return.
  let payUrl = "";
  const body = await publicQuoteBody(accountId, quote);
  if (quote.invoiceId && body.depositAmount > 0 && !body.depositPaid && body.cardPayments) {
    payUrl = quote.depositLinkUrl;
    if (!payUrl) {
      // The quote is accepted whether or not Stripe answers. Without a link
      // the page offers "Pay deposit" again, which comes back through here.
      try {
        const mt = messageText((await resolveInvoiceBranding(accountId)).messageLanguage);
        const link = await createStripePaymentLink({
          amount: body.depositAmount,
          currency: quote.currency,
          productName: mt("Deposit for quote {number} - {businessName}", { number: quote.quoteNumber, businessName: body.businessName }),
          metadata: { invoice_id: quote.invoiceId, account_id: accountId, quote_number: quote.quoteNumber },
          redirectUrl: `${origin}/quote/${quote.token}?paid=1`,
        }, accountId);
        payUrl = link.url;
        await setQuoteDepositLink(accountId, quote.id, payUrl);
      } catch (error) {
        console.error("billing_api:quote_deposit_link_failed", accountId, quote.id, error);
      }
    }
  }
  return { quote: body, payUrl };
}

// --- Hire --------------------------------------------------------------------
//
// Booking something out by the day (see _shared/hire.mts). The booking lives
// in its own table; the money is an ordinary invoice, so paying, receipts and
// reports need nothing of their own.

/** What a hire page needs to know about the business and its money. */
export async function hireBusiness(accountId: string) {
  const [branding, tax, settings] = await Promise.all([
    resolveInvoiceBranding(accountId),
    resolveReportTaxConfig(accountId),
    readSettingsMap(accountId),
  ]);
  let cardPayments = true;
  try {
    await stripeFor(accountId);
  } catch {
    cardPayments = false;
  }
  return {
    enabled: resolveMarket(marketConfigFromSettings(settings)).capabilities.hire,
    businessName: branding.businessName,
    contactEmail: branding.contactEmail,
    messageLanguage: branding.messageLanguage,
    currency: tax.currency,
    taxName: tax.taxName,
    taxRate: tax.taxRate,
    taxInclusive: tax.taxInclusive,
    cardPayments,
    today: todayIn(cleanString(settings.accountTimezone, "", 80) || "UTC"),
  };
}

/** The public hire page's address, or "" when the business has no booking address. */
export async function hirePageUrl(accountId: string) {
  const base = await bookingPageUrl(accountId);
  return base ? `${base.replace(/\/+$/, "")}/hire` : "";
}

function hireDateLabel(date: string, language: string) {
  try {
    return new Intl.DateTimeFormat(language || "en", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
  } catch {
    return date;
  }
}

function hireDatesLabel(booking: Pick<HireBooking, "startDate" | "endDate">, language: string) {
  const start = hireDateLabel(booking.startDate, language);
  return booking.startDate === booking.endDate ? start : `${start} - ${hireDateLabel(booking.endDate, language)}`;
}

/** Put a hire on an invoice: a day's price times the days, then a line for each extra. Answers with the invoice's id and total. */
async function invoiceHire(accountId: string, booking: HireBooking, business: Awaited<ReturnType<typeof hireBusiness>>) {
  const created = (await createInvoice(accountId, {
    autoNumber: true,
    status: "sent",
    customerName: booking.customerName,
    customerEmail: booking.customerEmail,
    customerPhone: booking.customerPhone,
    currency: booking.currency,
    taxInclusive: business.taxInclusive,
    items: [
      {
        description: `${booking.itemName}, ${hireDatesLabel(booking, business.messageLanguage)}`,
        quantity: booking.days,
        unitPrice: booking.dayPrice,
        taxRate: business.taxRate,
      },
      // A per-day extra is billed for each day it is out.
      ...booking.extras.map((line) => ({
        description: line.name,
        quantity: line.quantity * (line.priceMode === "day" ? booking.days : 1),
        unitPrice: line.unitPrice,
        taxRate: business.taxRate,
      })),
    ],
  })) as { id?: unknown; total?: unknown };
  const invoiceId = String(created?.id ?? "");
  await setHireInvoice(accountId, booking.id, invoiceId);
  return { id: invoiceId, total: Number(created?.total) || booking.total };
}

/**
 * Book a hire. Online bookings are always invoiced, and offered a card link
 * when the business takes cards; a booking staff make is invoiced only when
 * they ask. The booking stands whether or not the invoice, the link or the
 * email then work: the days are held, and staff can see what is missing.
 */
export async function bookHire(
  accountId: string,
  body: Record<string, unknown>,
  options: { source: "staff" | "online"; returnUrl?: string },
) {
  const business = await hireBusiness(accountId);
  if (!business.enabled) throw Object.assign(new Error("Hire is not available."), { status: 404 });
  const online = options.source === "online";

  const item = (await listHireItems(accountId)).find((entry) => entry.id === cleanString(body?.itemId, "", 80));
  if (!item || (online && !item.active)) throw Object.assign(new Error("That is not available to hire."), { status: 404 });
  const startDate = cleanHireDate(body?.startDate);
  const endDate = cleanHireDate(body?.endDate);
  const problem = hireDatesProblem(startDate, endDate, online ? business.today : "");
  if (problem) throw Object.assign(new Error(problem), { status: 400 });
  const customerName = cleanString(body?.customerName, "", 140);
  const customerEmail = cleanEmail(body?.customerEmail, "");
  const customerPhone = cleanString(body?.customerPhone, "", 40);
  if (!customerName) throw Object.assign(new Error("Add the customer's name."), { status: 400 });
  if (online && (!customerEmail || !customerPhone)) {
    throw Object.assign(new Error("Add your email address and phone number."), { status: 400 });
  }
  // Whoever hires a vehicle is asked for their licence; staff can add it later.
  const licenceNumber = cleanString(body?.licenceNumber, "", 40);
  if (online && !licenceNumber) throw Object.assign(new Error("Add your driver licence number."), { status: 400 });

  // Extras have a stock to share between hires, so "are there enough left?"
  // and the booking itself happen one at a time for a business.
  let booking = await withLock(`hire:${accountId}`, async () => {
    const extras = await listHireExtras(accountId);
    const lines = hireExtraLines(extras, body?.extras as HireExtraChoice[], hireDays(startDate, endDate), online);
    if (lines.length) {
      const holders = (await listHireBookings(accountId, startDate)).filter((entry) => entry.status === "booked");
      const short = extraShortfall(extras, lines, holders, startDate, endDate);
      if (short) {
        throw Object.assign(new Error(`Only ${short.left} of ${short.extra.name} are free on those days.`), { status: 409 });
      }
    }
    return createHireBooking(accountId, item, {
      itemId: item.id,
      startDate,
      endDate,
      customerName,
      customerEmail,
      customerPhone,
      note: cleanString(body?.note, "", 1000),
      currency: business.currency,
      source: options.source,
      licenceNumber,
    }, lines);
  });

  // The bond is held, not earned: it is paid with the hire but kept off the invoice.
  let amountDue = booking.total + booking.bond;
  let payUrl = "";
  const mt = messageText(business.messageLanguage);
  const dates = hireDatesLabel(booking, business.messageLanguage);
  if (booking.total > 0 && (online || body?.invoice === true)) {
    try {
      const invoice = await invoiceHire(accountId, booking, business);
      booking = { ...booking, invoiceId: invoice.id };
      amountDue = round2(invoice.total + booking.bond);
      if (online && business.cardPayments && options.returnUrl) {
        const link = await createStripePaymentLink({
          amount: amountDue,
          currency: booking.currency,
          productName: mt("{item} hire - {businessName}", { item: booking.itemName, businessName: business.businessName }),
          productDescription: booking.bond > 0
            ? `${dates} · ${mt("Includes a refundable bond of {amount}", { amount: formatMoney(booking.bond, booking.currency) })}`
            : dates,
          metadata: { invoice_id: invoice.id, account_id: accountId, hire_booking_id: booking.id },
          redirectUrl: options.returnUrl,
        }, accountId);
        payUrl = link.url;
      }
    } catch (error) {
      console.error("billing_api:hire_invoice_failed", accountId, booking.id, error);
    }
  }

  try {
    if (booking.customerEmail) {
      await deliverEmail({
        accountId,
        to: booking.customerEmail,
        subject: mt("Your hire is booked - {businessName}", { businessName: business.businessName }),
        text: [
          mt("Hi {name},", { name: booking.customerName }),
          "",
          mt("Your hire is booked with {businessName}.", { businessName: business.businessName }),
          `${booking.itemName}, ${dates}`,
          ...booking.extras.map((line) => `${line.quantity} x ${line.name}`),
          ...(booking.bond > 0 ? [mt("Refundable bond: {amount}", { amount: formatMoney(booking.bond, booking.currency) })] : []),
          ...(amountDue > 0 ? [mt("Total: {amount}", { amount: formatMoney(amountDue, booking.currency) })] : []),
          ...(payUrl ? ["", mt("Pay online: {url}", { url: payUrl })] : []),
          "",
          mt("Thanks,"),
          business.businessName,
        ].join("\n"),
        replyTo: business.contactEmail || undefined,
        idempotencyKey: `hire-booked-${booking.id}`,
      });
    }
    if (online) {
      await sendCoachPush(
        accountId,
        (language) => {
          const mt = messageText(language);
          return {
            title: mt("New hire booking"),
            body: mt("{name} booked {item}: {dates}.", { name: booking.customerName, item: booking.itemName, dates: hireDatesLabel(booking, language) }),
            url: "/?view=hire",
            tag: `hire-booked-${booking.id}`,
          };
        },
        business.messageLanguage,
      );
    }
  } catch (error) {
    console.error("billing_api:hire_notice_failed", accountId, booking.id, error);
  }
  return { booking, amountDue, payUrl };
}

/**
 * Cancel a hire and free its days. An invoice nobody has paid anything
 * towards is voided with it; one with money on it is left for the business
 * to refund, and `refundDue` says so.
 */
export async function cancelHire(accountId: string, id: string) {
  const booking = await cancelHireBooking(accountId, id);
  if (!booking) return null;
  let refundDue = false;
  if (booking.invoiceId) {
    const invoice = await getInvoiceWithItems(accountId, booking.invoiceId);
    if (invoice && (Number(invoice.amountPaid) > 0 || invoice.status === "paid")) refundDue = true;
    else if (invoice && invoice.status !== "void") await updateInvoiceStatus(accountId, booking.invoiceId, { status: "void" });
  }
  return { booking, refundDue, bondHeld: booking.bondStatus === "held" };
}

/** Staff took the bond themselves (cash, bank transfer). */
export async function takeHireBond(accountId: string, id: string) {
  return (await markHireBondHeld(accountId, id)) ? { ok: true } : null;
}

/**
 * Give a held bond back, less anything kept for damage or fuel. A bond paid by
 * card goes back to that card; one taken by hand is only recorded as returned,
 * for the business to hand back itself.
 */
export async function returnHireBond(accountId: string, id: string, body: Record<string, unknown>) {
  const booking = await readHireBooking(accountId, id);
  if (!booking || booking.bondStatus !== "held") return null;
  const kept = round2(Math.min(booking.bond, cleanNumber(body?.kept, 0, { min: 0 })));
  const note = cleanString(body?.note, "", 300);
  if (kept > 0 && !note) throw Object.assign(new Error("Say why some of the bond is being kept."), { status: 400 });
  const returned = round2(booking.bond - kept);
  const claim = await claimHireBondReturn(accountId, id, returned, note);
  if (!claim) return null;
  if (claim.paymentIntent && returned > 0) {
    try {
      await refundStripePayment(await stripeFor(accountId), claim.paymentIntent, `hire-bond-${id}`, returned);
    } catch (error) {
      await releaseHireBondReturn(accountId, id);
      console.error("billing_api:hire_bond_refund_failed", accountId, id, error);
      throw Object.assign(new Error("The refund did not go through, so the bond is still held. Please try again."), { status: 502 });
    }
  }
  return { returned, kept, toCard: Boolean(claim.paymentIntent) && returned > 0 };
}

// --- Router ------------------------------------------------------------------

export default async function handler(req: Request) {
  const url = new URL(req.url);
  const action = url.pathname.replace(/^\/api\/billing\/?/, "").replace(/\/$/, "");

  try {
    // The business this request acts for, from the same actor resolver Booking
    // uses, so there is one notion of "the current business" rather than two
    // that can disagree. Billing once derived it from global settings, and every
    // till resolved to the original business whoever was signed in.
    const actor = await requireCoachActor(req);
    const accountId = actor.accountId;

    if (action === "products" && req.method === "GET") return json(await listProducts(accountId));
    if (action === "products" && req.method === "POST") return json(await createProduct(accountId, await parseBody(req)));
    // A digital product's file: where the browser sends its bytes. See _shared/shop-files.mts.
    if (action === "product-files" && req.method === "POST") return json(await startShopFileUpload(accountId, await parseBody(req)));
    // Stock sub-actions come first: the generic products/:id handler below would
    // otherwise read "id/stock" as the id.
    if (action.startsWith("products/") && action.endsWith("/stock") && req.method === "POST") {
      return json(await adjustProductStock(accountId, action.slice("products/".length, -"/stock".length), await parseBody(req)));
    }
    if (action.startsWith("products/") && action.endsWith("/stock-movements") && req.method === "GET") {
      return json(await listStockMovements(accountId, action.slice("products/".length, -"/stock-movements".length), url));
    }
    if (action.startsWith("products/") && (req.method === "PUT" || req.method === "PATCH")) {
      return json(await updateProduct(accountId, action.slice("products/".length), await parseBody(req)));
    }

    // Coupons (gift vouchers). Sub-actions before the generic :id handlers.
    if (action === "coupons" && req.method === "GET") return json(await listCoupons(accountId, url));
    if (action === "coupons" && req.method === "POST") {
      const body = await parseBody(req);
      const coupon = await issueCoupon(accountId, { ...body, source: "manual" });
      if (!coupon) throw Object.assign(new Error("That coupon already exists."), { status: 409 });
      return json({ coupon }, 201);
    }
    if (action === "coupons/rules" && req.method === "GET") {
      return json({ rules: await readVoucherRules(accountId) });
    }
    if (action === "coupons/rules" && (req.method === "PUT" || req.method === "POST")) {
      return json(await writeVoucherRules(accountId, await parseBody(req)));
    }
    if (action === "coupons/repair-owners" && req.method === "POST") {
      return json(await repairVoucherOwners(accountId, await parseBody(req)));
    }
    if (action === "coupons/stripe-candidates" && req.method === "GET") {
      return json(await stripeVoucherCandidates(accountId, url));
    }
    if (action === "coupons/import" && req.method === "POST") {
      return json(await importStripeVouchers(accountId, await parseBody(req)));
    }
    if (action === "coupons/lookup" && req.method === "GET") {
      return json(await lookupCoupon(accountId, url.searchParams.get("code") || ""));
    }
    if (action.startsWith("coupons/") && action.split("/").length === 2 && req.method === "GET") {
      return json(await couponDetails(accountId, action.slice("coupons/".length), url));
    }
    if (action.startsWith("coupons/") && (req.method === "PUT" || req.method === "PATCH")) {
      return json(await updateCoupon(accountId, action.slice("coupons/".length), await parseBody(req)));
    }

    if (action === "discounts" && req.method === "GET") return json(await listDiscounts(accountId));
    if (action === "business-names" && req.method === "GET") return json(await listBusinessNames(accountId));
    if (action === "business-names" && req.method === "POST") return json(await saveBusinessName(accountId, "", await parseBody(req)));
    if (action === "business-names/allocate" && req.method === "PUT") return json(await allocateToBusiness(accountId, await parseBody(req)));
    if (action.startsWith("business-names/") && req.method === "PUT") {
      return json(await saveBusinessName(accountId, action.slice("business-names/".length), await parseBody(req)));
    }
    if (action.startsWith("business-names/") && req.method === "DELETE") {
      return json(await deleteBusinessName(accountId, action.slice("business-names/".length)));
    }

    if (action === "income-categories" && req.method === "GET") return json(await listIncomeCategories(accountId));
    if (action === "income-categories" && req.method === "POST") {
      return json(await saveIncomeCategory(accountId, "", await parseBody(req)));
    }
    if (action.startsWith("income-categories/") && (req.method === "PUT" || req.method === "PATCH")) {
      return json(await saveIncomeCategory(accountId, action.slice("income-categories/".length), await parseBody(req)));
    }

    if (action === "discounts" && req.method === "POST") return json(await createDiscount(accountId, await parseBody(req)));
    if (action.startsWith("discounts/") && (req.method === "PUT" || req.method === "PATCH")) {
      return json(await updateDiscount(accountId, action.slice("discounts/".length), await parseBody(req)));
    }

    if (action === "expense-categories" && req.method === "GET") return json(await listExpenseCategories(accountId));
    if (action === "expense-categories" && req.method === "POST") {
      return json(await createExpenseCategory(accountId, await parseBody(req)));
    }
    if (action.startsWith("expense-categories/") && (req.method === "PUT" || req.method === "PATCH")) {
      return json(await updateExpenseCategory(accountId, action.slice("expense-categories/".length), await parseBody(req)));
    }

    if (action === "expenses" && req.method === "GET") return json(await listExpenses(accountId, url));
    if (action === "expenses" && req.method === "POST") return json(await createExpense(accountId, await parseBody(req)), 201);
    if (action === "expenses/import" && req.method === "POST") return json(await importExpenses(accountId, await parseBody(req)));
    if (action.startsWith("expenses/") && (req.method === "PUT" || req.method === "PATCH")) {
      return json(await updateExpense(accountId, action.slice("expenses/".length), await parseBody(req)));
    }
    if (action.startsWith("receipts/") && req.method === "GET") {
      return json(await getExpenseReceipt(accountId, action.slice("receipts/".length)));
    }
    if (action === "business-profiles" && req.method === "GET") return json(await listBusinessProfiles(accountId));
    if (action === "business-profiles" && req.method === "POST") {
      return json(await saveBusinessProfile(accountId, "", await parseBody(req)), 201);
    }
    if (action.startsWith("business-profiles/")) {
      const [profileId, step] = action.slice("business-profiles/".length).split("/");
      if (step === "aliases" && req.method === "POST") return json(await addBusinessAlias(accountId, profileId, await parseBody(req)), 201);
      if (step === "merge" && req.method === "POST") return json(await mergeBusinessProfiles(accountId, profileId, await parseBody(req)));
      if (!step && req.method === "PUT") return json(await saveBusinessProfile(accountId, profileId, await parseBody(req)));
      if (!step && req.method === "PATCH") return json(await quickSetBusinessProfile(accountId, profileId, await parseBody(req)));
      if (!step && req.method === "DELETE") return json(await deleteBusinessProfile(accountId, profileId));
    }

    if (action === "quotes" && req.method === "GET") {
      return json({ quotes: await listQuotes(accountId, cleanString(url.searchParams.get("leadId"), "", 80)) });
    }
    if (action === "quotes" && req.method === "POST") return json(await saveQuote(accountId, "", await parseBody(req)), 201);
    if (action.startsWith("quotes/") && action.endsWith("/send") && req.method === "POST") {
      return json(await sendQuote(accountId, action.slice("quotes/".length, -"/send".length), await parseBody(req), new URL(req.url).origin));
    }
    if (action.startsWith("quotes/") && action.endsWith("/pdf") && req.method === "GET") {
      return await quotePdfResponse(accountId, action.slice("quotes/".length, -"/pdf".length));
    }
    if (action.startsWith("quotes/") && req.method === "PUT") {
      return json(await saveQuote(accountId, action.slice("quotes/".length), await parseBody(req)));
    }
    if (action.startsWith("quotes/") && req.method === "DELETE") {
      return (await deleteQuote(accountId, action.slice("quotes/".length)))
        ? json({ ok: true })
        : json({ error: "conflict", message: "That quote can't be deleted: it was not found, or it has been accepted." }, 409);
    }

    if (action === "invoices" && req.method === "GET") return json(await listInvoices(accountId, url));
    if (action === "invoices" && req.method === "POST") return json(await createInvoice(accountId, await parseBody(req)), 201);
    // The next number in the series (continues the imported Stripe numbering).
    // Must precede the generic invoices/:id GET, which would treat it as an id.
    if (action === "invoices/next-number" && req.method === "GET") {
      return json(await nextInvoiceNumber(accountId, url.searchParams.get("prefix")));
    }
    // Sub-actions (.../send, .../pdf) must be matched before the generic
    // invoices/:id handlers, which would otherwise treat "id/send" as the id.
    if (action.startsWith("invoices/") && action.endsWith("/send") && req.method === "POST") {
      const invoiceId = action.slice("invoices/".length, -"/send".length);
      return json(await sendInvoice(accountId, invoiceId, await parseBody(req), new URL(req.url).origin));
    }
    if (action.startsWith("invoices/") && action.endsWith("/pdf") && req.method === "GET") {
      const invoiceId = action.slice("invoices/".length, -"/pdf".length);
      return await invoicePdfResponse(accountId, invoiceId);
    }
    if (action.startsWith("invoices/") && action.endsWith("/receipt") && req.method === "GET") {
      return json(await invoiceReceiptView(accountId, action.slice("invoices/".length, -"/receipt".length)));
    }
    if (action.startsWith("invoices/") && action.endsWith("/checkout") && req.method === "POST") {
      const invoiceId = action.slice("invoices/".length, -"/checkout".length);
      return json(await createInvoiceCheckout(accountId, invoiceId, req));
    }
    if (action.startsWith("invoices/") && req.method === "GET") {
      const invoice = await getInvoiceWithItems(accountId, action.slice("invoices/".length));
      if (!invoice) return json({ error: "not_found", message: "Invoice not found." }, 404);
      return json({ invoice });
    }
    // PUT edits a draft's contents; PATCH changes only its status.
    if (action.startsWith("invoices/") && req.method === "PUT") {
      const invoice = await updateInvoiceDraft(accountId, action.slice("invoices/".length), await parseBody(req));
      return json({ invoice });
    }
    if (action.startsWith("invoices/") && req.method === "PATCH") {
      const invoice = await updateInvoiceStatus(accountId, action.slice("invoices/".length), await parseBody(req));
      return json({ invoice });
    }
    if (action.startsWith("invoices/") && req.method === "DELETE") {
      return json(await deleteInvoice(accountId, action.slice("invoices/".length)));
    }

    // POS. Its own namespace and its own tables - nothing under pos/ touches
    // billing_invoices, and nothing above this line reads billing_pos_transactions.
    if (action === "online-shop" && req.method === "GET") return json(await coachOnlineShop(accountId));
    if (action === "online-shop" && (req.method === "PUT" || req.method === "POST")) {
      return json(await writeOnlineShop(accountId, await parseBody(req)));
    }

    if (action === "pos/payment-methods" && req.method === "GET") return json(await listPaymentMethods(accountId));
    if (action === "pos/payment-methods" && req.method === "POST") {
      return json(await createPaymentMethod(accountId, await parseBody(req)), 201);
    }
    if (action.startsWith("pos/payment-methods/") && (req.method === "PUT" || req.method === "PATCH")) {
      return json(await updatePaymentMethod(accountId, action.slice("pos/payment-methods/".length), await parseBody(req)));
    }

    if (action === "pos/summary" && req.method === "GET") return json(await posSummary(accountId, url));
    if (action === "pos/booking-payments" && req.method === "GET") {
      const ids = (url.searchParams.get("bookingIds") || "").split(",").map((id) => id.trim()).filter(Boolean);
      return json(await posBookingPayments(accountId, ids));
    }

    if (action === "pos/transactions" && req.method === "GET") return json(await listPosTransactions(accountId, url));
    if (action === "pos/transactions" && req.method === "POST") {
      return json(await createPosTransaction(accountId, await parseBody(req)), 201);
    }
    // Sub-actions must be matched before the generic transactions/:id handlers,
    // which would otherwise read "id/checkout" as the id.
    if (action.startsWith("pos/transactions/") && action.endsWith("/checkout") && req.method === "POST") {
      const transactionId = action.slice("pos/transactions/".length, -"/checkout".length);
      return json(await createPosCheckout(accountId, transactionId, req));
    }
    if (action.startsWith("pos/transactions/") && action.endsWith("/receipt") && req.method === "GET") {
      return json(await posReceiptView(accountId, action.slice("pos/transactions/".length, -"/receipt".length)));
    }
    if (action.startsWith("pos/transactions/") && action.endsWith("/receipt") && req.method === "POST") {
      const transactionId = action.slice("pos/transactions/".length, -"/receipt".length);
      return json(await emailPosReceipt(accountId, transactionId, await parseBody(req)));
    }
    if (action.startsWith("pos/transactions/") && action.endsWith("/checkout-status") && req.method === "GET") {
      const transactionId = action.slice("pos/transactions/".length, -"/checkout-status".length);
      return json(await syncPosCheckout(accountId, transactionId));
    }
    // Tap to Pay. Every route here needs Clarity Pay (requireStripeFeature
    // "terminal") except status, which is how a phone finds out it does not.
    if (action === "terminal/status" && req.method === "GET") return json(await terminalStatus(accountId));
    if (action === "terminal/location" && req.method === "POST") {
      return json(await terminalLocationFor(accountId, await parseBody(req)));
    }
    if (action === "terminal/connection-token" && req.method === "POST") {
      return json(await terminalConnectionToken(accountId, await parseBody(req)));
    }
    if (action === "terminal/payment-intent" && req.method === "POST") {
      return json(await startTerminalPayment(accountId, actor.authUserId, await parseBody(req)));
    }
    if (action.startsWith("terminal/payment-intent/") && action.endsWith("/status") && req.method === "GET") {
      return json(await terminalPaymentState(accountId, action.slice("terminal/payment-intent/".length, -"/status".length)));
    }
    if (action === "terminal/cancel" && req.method === "POST") {
      const body = await parseBody(req);
      return json(await releaseTerminalAttempt(accountId, cleanString(body?.transactionId, "", 160)));
    }

    if (action.startsWith("pos/transactions/") && req.method === "GET") {
      const transaction = await getPosTransaction(accountId, action.slice("pos/transactions/".length));
      if (!transaction) return json({ error: "not_found", message: "Transaction not found." }, 404);
      return json({ transaction });
    }
    if (action.startsWith("pos/transactions/") && req.method === "PATCH") {
      return json(await updatePosTransactionStatus(accountId, action.slice("pos/transactions/".length), await parseBody(req)));
    }

    if (action === "customer-transactions" && req.method === "GET") {
      return json(await customerTransactions(accountId, url));
    }

    if (action === "booking-links" && req.method === "GET") {
      const ids = (url.searchParams.get("bookingIds") || "").split(",").map((id) => id.trim()).filter(Boolean);
      return json(await checkBookingLinks(accountId, ids));
    }

    if (action === "reports/dashboard" && req.method === "GET") return json(await dashboardReport(accountId, url));
    if (action === "reports/dashboard-config" && req.method === "GET") return json(await readDashboardConfig(accountId));
    if (action === "reports/dashboard-config" && (req.method === "PUT" || req.method === "POST")) {
      return json(await writeDashboardConfig(accountId, await parseBody(req)));
    }
    if (action === "reports/favourites" && req.method === "GET") return json(await listReportFavourites(accountId));
    if (action === "reports/favourites" && req.method === "POST") return json(await saveReportFavourite(accountId, await parseBody(req)));
    if (action.startsWith("reports/favourites/") && req.method === "DELETE") {
      return json(await deleteReportFavourite(accountId, action.slice("reports/favourites/".length)));
    }
    if (action === "reports/summary" && req.method === "GET") return json(await buildReportSummary(accountId, url));
    if (action === "reports/summary/pdf" && req.method === "GET") return reportPdfResponse(accountId, url);
    if (action === "reports/summary/email" && req.method === "POST") return json(await emailReport(accountId, url, await parseBody(req)));

    return json({ error: "not_found", message: "Billing route not found." }, 404);
  } catch (error) {
    console.error("billing_api:failed", action, error);
    const status = Number((error as { status?: unknown })?.status);
    const httpStatus = Number.isInteger(status) && status >= 400 && status <= 599 ? status : 500;
    return json(
      {
        error: (error as { code?: string })?.code || "billing_api_error",
        message: error instanceof Error ? error.message : "Billing request failed.",
        // Structured detail a caller can act on rather than only display - the
        // booking/invoice conflicts behind a 409, for one.
        ...((error as { details?: Record<string, unknown> })?.details || {}),
      },
      httpStatus,
    );
  }
}

export const config: Config = {
  path: "/api/billing/*",
};
