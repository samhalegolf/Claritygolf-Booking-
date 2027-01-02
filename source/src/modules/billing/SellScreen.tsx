import { Loading } from "../shared/Loading";
// Sell - the full-screen till.
//
// Two panes: the catalog on the left (search, category tabs, tiles) taking the
// room, the docket on the right (what is being bought, the customer, and the Pay
// button) as a fixed column. The small PosCheckoutModal still exists and
// still makes sense from a lesson card or a client profile, where the sale is
// already defined and a modal is less disruptive than changing screens. This is
// for walk-ups, where nothing is known until someone puts a glove on the counter.
//
// Like PosCheckoutModal, this owns its own fetching: it is a self-contained
// conversation with /api/billing/pos/* and /api/billing/products, and threading
// a docket plus a payment state machine plus a poll timer through App.tsx would
// add noise there without making anything reusable.

import { createElement, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ChevronDown,
  ExternalLink,
  Minus,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import {
  ClarityCalendar,
  ClarityPassesCredits,
  ClarityPayments,
  ClarityProducts,
  ClarityProfile,
  ClarityServices,
  ClarityStore,
  type IconComponent,
} from "../shared/ClarityIcons";
import { usePhoneLayout } from "../phone/phoneLayout";
import { PhoneStepSwipe } from "../phone/PhoneStepSwipe";
import type { BillingCatalogItem, BillingCatalogKind, BillingCoupon, PosPaymentMethod, PosTransaction } from "./types";
import { remainingAfterCoupon } from "./couponMath";
import { canHoldCredit, voucherRedemption, voucherSaleLines } from "../../../netlify/functions/_shared/voucher-redemption.mts";
import { CouponPicker, useSpendableCoupons } from "./CouponPicker";
import { ReceiptEmailPrompt } from "./ReceiptEmailPrompt";
import { catalogItemTag } from "./catalogSearch";
import { createTillInvoice, invoiceRequest, isOnAccount, localDateValue, sendTillInvoice } from "./tillInvoice";
import type { TillInvoice, TillInvoiceLine } from "./tillInvoice";
import { tillLessonGroups, tillLessonIsUpcoming, tillLessonWhen } from "./tillLessons";
import type { TillLesson } from "./tillLessons";
import {
  addCustomSellLine,
  addSellLine,
  cashSuggestions,
  changeDue,
  isLowStock,
  lineTotal,
  sellTaxIncluded,
  sellTotal,
  setSellPrice,
  setSellQuantity,
} from "./stockMath";
import { catalogTiles, offTabMatchCount } from "./catalogSearch";
import type { SellLine } from "./stockMath";
import { checkAgainMessage, pollStoppedMessage, postPosJson, renderQrSvg, usePosPaymentPoll } from "./posCheckoutPoll";
import { TerminalPayment } from "./TerminalPayment";
import { tapToPayName, tenderLabel, useTapToPay, type PosTender, type TapState } from "./terminal";
import { t, tn } from "../../lib/i18n";
import { activeTerminology } from "../../lib/activeMarket";


export type SellScreenProps = {
  currency: string;
  taxName: string;
  defaultTaxRate: number;
  // The catalog comes from App, which already fetches and owns it. The till
  // used to fetch its own copy on mount and then never refresh it, so a lesson
  // price changed elsewhere left the counter selling the old one until the tab
  // was reloaded. One copy, one refresh.
  catalog: BillingCatalogItem[];
  catalogState: "idle" | "loading" | "loaded" | "error";
  onReloadCatalog: () => void;
  formatMoney: (amount: number, currency?: string) => string;
  clients: Array<{ id: string; name: string; email?: string }>;
  // Creates a client record from the till and returns it attached. Null means
  // the write failed and the caller has already said so.
  onCreateClient: (name: string) => Promise<{ id: string; name: string; email?: string } | null>;
  onSaleCompleted: (transaction: PosTransaction) => void;
  onToast: (message: string) => void;
  // Lessons with no payment on record, past and upcoming. Built by App, which
  // holds the calendar and the paid/invoiced maps; searched here by name.
  lessons: TillLesson[];
  // Opens the client's profile over the till. Closing it lands back here with
  // the sale untouched, because the till never unmounts.
  onOpenClientProfile: (clientId: string) => void;
  // A receipt emailed to an address the client did not have yet saved it to
  // their profile; App updates its copy so the till and the list agree.
  onClientEmailSaved: (clientId: string, email: string) => void;
  // On a phone the current sale is a page of its own over the catalogue. App
  // holds which one is showing, because its topbar Back and the swipe step
  // between them.
  phoneSaleOpen: boolean;
  onPhoneSaleOpenChange: (open: boolean) => void;
  // Days from today an invoice from the till is due, from Billing Settings.
  paymentTermsDays: number;
  // An invoice was created from the till (Invoice button or On account). App
  // marks its lessons as invoiced so they drop off the unpaid list, and
  // refreshes its invoice list.
  onInvoiceSaved: (saved: { id: string; invoiceNumber: string; bookingIds: string[] }) => void;
};


type TabKey = "all" | BillingCatalogKind;

const TABS: Record<TabKey, { label: string; Icon: IconComponent }> = {
  all: { label: t("All"), Icon: ClarityStore },
  product: { label: t("Products"), Icon: ClarityProducts },
  service: { label: t("Services"), Icon: ClarityServices },
  package: { label: t("Packages"), Icon: ClarityPassesCredits },
};

const TAB_ORDER: TabKey[] = ["all", "product", "service", "package"];

// Parked dockets live on the till, not in the database. A parked sale is a
// half-finished thought belonging to whoever is standing at this counter right
// now; it does not need to survive a device change, and keeping it local means
// no schema and no way for a stale park to reappear on someone else's screen.
const PARKED_KEY = "clarity.sell.parked.v1";

type ParkedSale = {
  id: string;
  label: string;
  parkedAt: string;
  lines: SellLine[];
  customerName: string;
  customerEmail: string;
  customerId: string;
  // A voucher held against the sale is parked with it. Only held, never spent:
  // nothing comes off a voucher until the sale is recorded, so a parked sale
  // cannot be sitting on anyone's money.
  coupon?: BillingCoupon | null;
  couponApplied?: boolean;
};

function readParked(): ParkedSale[] {
  try {
    const raw = window.localStorage.getItem(PARKED_KEY);
    const parsed = raw ? (JSON.parse(raw) as ParkedSale[]) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeParked(sales: ParkedSale[]) {
  try {
    window.localStorage.setItem(PARKED_KEY, JSON.stringify(sales));
  } catch {
    // A full or disabled localStorage shouldn't take the till down; the sale on
    // screen is unaffected, only the parking of it.
  }
}

export function SellScreen({
  currency,
  taxName,
  defaultTaxRate,
  catalog,
  catalogState,
  onReloadCatalog,
  formatMoney,
  clients,
  onCreateClient,
  onSaleCompleted,
  onToast,
  lessons,
  onOpenClientProfile,
  onClientEmailSaved,
  phoneSaleOpen,
  onPhoneSaleOpenChange,
  paymentTermsDays,
  onInvoiceSaved,
}: SellScreenProps) {
  const phoneLayout = usePhoneLayout();
  const payPanelRef = useRef<HTMLElement>(null);
  const [methods, setMethods] = useState<PosPaymentMethod[]>([]);

  const [lines, setLines] = useState<SellLine[]>([]);
  const [tab, setTab] = useState<TabKey>("product");
  const [search, setSearch] = useState("");

  const [customerId, setCustomerId] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [customerSearch, setCustomerSearch] = useState("");
  const [customerSaving, setCustomerSaving] = useState(false);

  const [customName, setCustomName] = useState("");
  const [customAmount, setCustomAmount] = useState("");
  const [customOpen, setCustomOpen] = useState(false);

  const [parked, setParked] = useState<ParkedSale[]>(() => (typeof window === "undefined" ? [] : readParked()));

  // A voucher held against this sale. Held is all it is until "Pay with
  // coupon" is pressed: then either it covers everything and the sale is done,
  // or it is put down as paid credit (couponApplied) and the rest is taken on a
  // normal method. Its value only comes off the voucher when the sale is
  // recorded, in the same request -- which is why this lives outside payStage.
  const [coupon, setCoupon] = useState<BillingCoupon | null>(null);
  const [couponApplied, setCouponApplied] = useState(false);
  const couponBook = useSpendableCoupons();

  // Folded client groups the coach has opened in the lesson results.
  const [openLessonGroups, setOpenLessonGroups] = useState<string[]>([]);

  // Payment overlay. "closed" -> "method" -> ("coupon" to confirm a part
  // payment, "cash" for tendering) -> ("tap" in the staff app, else
  // "qr") -> "done". The Invoice button goes "closed" -> "invoice" ->
  // "invoiced" instead: nothing is taken at the counter, the customer is
  // emailed an invoice and pays it later. Choosing On account goes "method" ->
  // "onAccount": the sale is saved as a draft invoice, and emailing it from
  // there moves it to sent.
  const [payStage, setPayStage] = useState<
    "closed" | "method" | "coupon" | "cash" | "tap" | "qr" | "done" | "invoice" | "invoiced" | "onAccount"
  >("closed");
  const [invoiceEmail, setInvoiceEmail] = useState("");
  const [invoiceDueDate, setInvoiceDueDate] = useState("");
  const [invoicePayLink, setInvoicePayLink] = useState(false);
  // Set once the invoice exists, so a failed email is retried as a resend
  // rather than a second invoice with a second number.
  const [invoice, setInvoice] = useState<TillInvoice | null>(null);
  const [invoiceRecipient, setInvoiceRecipient] = useState("");
  const [invoiceLinked, setInvoiceLinked] = useState(false);
  const tapToPay = useTapToPay();
  const [tenders, setTenders] = useState<PosTender[]>([]);
  const [methodId, setMethodId] = useState("");
  const [tendered, setTendered] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sale, setSale] = useState<PosTransaction | null>(null);
  const [checkoutUrl, setCheckoutUrl] = useState("");
  const [qrAfterpay, setQrAfterpay] = useState(false);
  // Codes minted by this sale (a voucher product was rung up). Read out on the
  // done screen so they can be written on the card before it leaves.
  const [issuedCoupons, setIssuedCoupons] = useState<BillingCoupon[]>([]);
  const [issuedPasses, setIssuedPasses] = useState<string[]>([]);

  const searchRef = useRef<HTMLInputElement | null>(null);

  const total = sellTotal(lines);
  const taxIncluded = sellTaxIncluded(lines);
  const itemCount = lines.reduce((count, line) => count + line.quantity, 0);
  const selectedMethod = methods.find((method) => method.id === methodId) || null;
  // Capped by the balance and by the sale: a $100 voucher against a $40 sale
  // spends $40 and keeps $60, it does not hand out change. A voucher for a
  // lesson or product in the basket pays for it at today's price instead. The
  // server decides the same way when the sale is recorded.
  const redemption = coupon
    ? voucherRedemption(coupon, voucherSaleLines(lines.filter((line) => line.productId)), total, { hasClient: canHoldCredit(customerId) })
    : null;
  // The pass, lesson or product the held voucher is for, when the till sells it.
  const coveredItem = coupon?.coversItemId
    ? catalog.find((item) => item.id === coupon.coversItemId && item.active !== false && item.isVoucher !== true)
    : undefined;
  const couponAmount = redemption?.pays ?? 0;
  const couponCovers = Boolean(coupon) && couponAmount > 0 && couponAmount >= total;
  // Only credit that has been put down counts against what is owed. A held
  // voucher is shown, not subtracted.
  const appliedCoupon = couponApplied ? couponAmount : 0;
  const dueNow = remainingAfterCoupon(total, appliedCoupon);
  const couponMethod = methods.find((method) => method.kind === "coupon") || null;
  // The grid is for money. Coupon has its own button, and Pass settles a
  // booked lesson from the checkout modal, not a walk-up docket.
  const payMethods = methods.filter((method) => method.kind !== "coupon" && method.kind !== "pass");
  const bookingIds = lines.map((line) => line.bookingId || "").filter(Boolean);
  const clientNames = useMemo(() => new Map(clients.map((client) => [client.id, client.name])), [clients]);
  const lessonGroups = useMemo(
    () => tillLessonGroups(lessons, search, new Set(bookingIds)),
    // bookingIds is derived from lines; keyed on its contents, not its identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lessons, search, bookingIds.join(",")],
  );
  // Credits land on a profile. With nobody attached there is no profile, and
  // the server skips issuing rather than fail a sale -- so the till asks first.
  const needsCustomerForPackage = !customerId && lines.some((line) => line.kind === "package");
  const tenderedValue = Number(tendered);
  const change = changeDue(tenderedValue, dueNow);

  // Opening the till is a good moment to make sure the prices on the tiles are
  // the ones in the database - somebody may have changed a lesson price while
  // this tab sat on the counter.
  useEffect(() => {
    onReloadCatalog();
    // Deliberately on mount only; onReloadCatalog is a plain function from App
    // and gets a new identity on every App render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch("/api/billing/pos/payment-methods", {
          credentials: "same-origin",
          cache: "no-store",
        });
        if (cancelled || !response.ok) return;
        const methodData = (await response.json()) as { paymentMethods?: PosPaymentMethod[] };
        setMethods((methodData.paymentMethods || []).filter((method) => method.active));
      } catch {
        // No methods means the Pay button explains itself; nothing to do here.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // The rule lives in catalogSearch.ts so it can be tested as a rule: a coach
  // searching for something that exists and being shown an empty shelf is
  // exactly the sort of thing that should fail a test rather than a sale.
  const tiles = useMemo(() => catalogTiles(catalog, tab, search), [catalog, tab, search]);
  const offTabMatches = useMemo(() => offTabMatchCount(tiles, tab, search), [tiles, tab, search]);

  const clientMatches = useMemo(() => {
    const needle = customerSearch.trim().toLowerCase();
    if (!needle) return [];
    return clients
      .filter((client) => !client.id.startsWith("appointment-"))
      .filter((client) =>
        [client.name, client.email].filter(Boolean).some((field) => String(field).toLowerCase().includes(needle)),
      )
      .slice(0, 6);
  }, [clients, customerSearch]);

  function attachCustomer(client: { id: string; name: string; email?: string }) {
    setCustomerId(client.id);
    setCustomerName(client.name);
    setCustomerEmail(client.email || "");
    setCustomerSearch("");
  }

  // The "+ Add" row under the suggestions. Creates a real client record rather
  // than pinning a loose name to the sale, so the next visit finds them.
  async function addCustomer() {
    const name = customerSearch.trim();
    if (!name) return;
    setCustomerSaving(true);
    try {
      const created = await onCreateClient(name);
      if (created) attachCustomer(created);
    } finally {
      setCustomerSaving(false);
    }
  }

  function resetSale() {
    setIssuedPasses([]);
    setLines([]);
    setCustomerId("");
    setCustomerName("");
    setCustomerEmail("");
    setCustomerSearch("");
    setSale(null);
    setCheckoutUrl("");
    setTendered("");
    setError("");
    setCoupon(null);
    setCouponApplied(false);
    setIssuedCoupons([]);
    setTenders([]);
    setInvoice(null);
    setInvoiceRecipient("");
    setInvoiceLinked(false);
    setPayStage("closed");
    // A new sale starts at the catalogue on a phone.
    onPhoneSaleOpenChange(false);
    searchRef.current?.focus();
  }

  function addItem(item: BillingCatalogItem) {
    setLines((current) => addSellLine(current, item));
    setSearch("");
    searchRef.current?.focus();
  }

  // A lesson goes on as its own line, tied to its booking, so paying the sale
  // is what marks that lesson paid. Rung up against its lesson type when that
  // type is still in the catalog; as plain money when it is not, so a retired
  // lesson type never makes an old lesson impossible to settle.
  function addLesson(lesson: TillLesson) {
    if (lines.some((line) => line.bookingId === lesson.bookingId)) return;
    const inCatalog = Boolean(lesson.catalogItemId) && catalog.some((item) => item.id === lesson.catalogItemId);
    setLines((current) => [
      ...current,
      {
        key: `booking:${lesson.bookingId}`,
        productId: inCatalog ? lesson.catalogItemId : "",
        name: lesson.serviceName || activeTerminology().serviceSingular,
        detail: tillLessonWhen(lesson.startsAt),
        sku: "",
        kind: "service",
        quantity: 1,
        unitPrice: lesson.price,
        taxRate: defaultTaxRate,
        bookingId: lesson.bookingId,
      },
    ]);
    // Paying for someone's lesson is paying as them, unless the coach has
    // already said who is paying.
    if (!customerName && lesson.personId) {
      setCustomerId(lesson.personId);
      setCustomerName(lesson.clientName);
      setCustomerEmail(lesson.clientEmail);
      setCustomerSearch("");
    }
  }

  function toggleLessonGroup(key: string) {
    setOpenLessonGroups((current) =>
      current.includes(key) ? current.filter((entry) => entry !== key) : [...current, key],
    );
  }

  function addCustom() {
    const amount = Number(customAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      onToast(t("Enter an amount for the custom item."));
      return;
    }
    setLines((current) => addCustomSellLine(current, customName, amount, defaultTaxRate));
    setCustomName("");
    setCustomAmount("");
    setCustomOpen(false);
  }

  // --- Parking ---------------------------------------------------------------

  function parkSale() {
    if (!lines.length) return;
    const entry: ParkedSale = {
      id: `park-${Date.now()}`,
      label: customerName.trim() || lines.map((line) => line.name).join(", ").slice(0, 40),
      parkedAt: new Date().toISOString(),
      lines,
      customerId,
      customerName,
      customerEmail,
      coupon,
      couponApplied,
    };
    const next = [entry, ...parked].slice(0, 12);
    setParked(next);
    writeParked(next);
    resetSale();
    onToast(t("Sale parked."));
  }

  function resumeSale(entry: ParkedSale) {
    // Anything already on screen would be silently thrown away, so it gets
    // parked first rather than lost.
    if (lines.length) parkSale();
    setLines(entry.lines);
    setCustomerId(entry.customerId);
    setCustomerName(entry.customerName);
    setCustomerEmail(entry.customerEmail);
    // The held voucher comes back as held. Whether it is still spendable is
    // settled by the server at pay time; the balance may have moved since.
    setCoupon(entry.coupon || null);
    setCouponApplied(Boolean(entry.coupon && entry.couponApplied));
    const next = parked.filter((item) => item.id !== entry.id);
    setParked(next);
    writeParked(next);
  }

  function discardParked(entry: ParkedSale) {
    const next = parked.filter((item) => item.id !== entry.id);
    setParked(next);
    writeParked(next);
  }

  // --- Payment ---------------------------------------------------------------

  function openPayment() {
    if (!lines.length) return;
    if (needsCustomerForPackage) {
      onToast(t("Add the customer first - a package puts credits on their profile."));
      return;
    }
    setError("");
    setTendered("");
    setMethodId((current) => current || payMethods[0]?.id || "");
    setPayStage("method");
  }

  // "Pay with coupon". Enough on it: the sale is recorded on the Coupon method
  // and is done. Not enough: ask, then put what it has down as paid credit and
  // let the coach choose how the rest is paid.
  function payWithCoupon() {
    if (!coupon || couponAmount <= 0) return;
    setError("");
    if (couponCovers) {
      if (!couponMethod) {
        setError(t("This account has no Coupon payment method yet. Close this and press Pay again."));
        return;
      }
      setMethodId(couponMethod.id);
      void takePayment(couponMethod);
      return;
    }
    setPayStage("coupon");
  }

  function confirmCouponCredit() {
    setCouponApplied(true);
    setPayStage("method");
  }

  function chooseMethod(method: PosPaymentMethod, afterpay = false) {
    setMethodId(method.id);
    setError("");
    if (isOnAccount(method)) {
      void putOnAccount();
      return;
    }
    // Cash is the only method where the till needs to work out change, so it is
    // the only one that gets a tender step.
    if (method.kind === "custom" && /cash/i.test(method.name) && dueNow > 0) {
      setTendered("");
      setPayStage("cash");
      return;
    }
    void takePayment(method, afterpay);
  }

  async function takePayment(method: PosPaymentMethod, afterpay = false) {
    setBusy(true);
    setError("");
    try {
      const description = lines
        .map((line) => {
          const label = line.detail ? `${line.name} (${line.detail})` : line.name;
          return line.quantity > 1 ? `${label} x${line.quantity}` : label;
        })
        .join(", ")
        .slice(0, 300);
      // The voucher is only spent when it was chosen to be: as the whole
      // payment, or as credit put down before the rest.
      const spendCoupon = Boolean(coupon) && (method.kind === "coupon" || couponApplied);

      // Reuse an already-created sale if only the Stripe step failed - pressing
      // Pay again must not mint a second receipt number.
      const response =
        sale
          ? null
          : ((await postPosJson("/api/billing/pos/transactions", {
            description,
            amount: total,
            listedAmount: total,
            couponId: spendCoupon ? coupon?.id || "" : "",
            couponAmount: spendCoupon ? couponAmount : 0,
            bookingIds,
            items: lines
              .filter((line) => line.productId)
              .map((line) => ({ productId: line.productId, quantity: line.quantity, unitPrice: line.unitPrice })),
            currency,
            paymentMethodId: method.id,
            customerId,
            customerName: customerName.trim(),
            customerEmail: customerEmail.trim(),
            source: "counter",
          })) as {
            transaction?: PosTransaction;
            issuedCoupons?: BillingCoupon[];
            issuedPasses?: string[];
          });

      const created = sale || response?.transaction;
      if (!created) throw new Error(t("The sale could not be recorded."));
      if (response?.issuedCoupons?.length) setIssuedCoupons(response.issuedCoupons);
      // Selling a package puts credits under the customer's name without anyone
      // asking for it. Saying so is the difference between that feeling
      // automatic and feeling like nothing happened.
      if (response?.issuedPasses?.length) setIssuedPasses(response.issuedPasses);
      setSale(created);
      onSaleCompleted(created);
      // Balances moved; the next search should see them.
      if (spendCoupon) couponBook.reload();

      if (method.kind !== "clarity_pay") {
        setPayStage("done");
        return;
      }
      // Afterpay has no tap: the customer signs in to it on their own phone.
      if (tapToPay.ready && !afterpay) {
        setPayStage("tap");
        return;
      }
      await showQr(created, afterpay);
    } catch (paymentError) {
      setError(paymentError instanceof Error ? paymentError.message : t("The sale could not be recorded."));
    } finally {
      setBusy(false);
    }
  }

  // The QR for a pending Clarity Pay sale, and the way out of Tap to Pay: the
  // server stands the tap down first, so the customer can only pay one way.
  // `afterpay` opens the customer's phone straight on Afterpay, where they sign
  // in privately, instead of on Stripe's list of ways to pay. A new QR always
  // closes the old one first (server side), so only one can be paid.
  async function showQr(pending: PosTransaction, afterpay = false) {
    const checkout = (await postPosJson(
      `/api/billing/pos/transactions/${encodeURIComponent(pending.id)}/checkout`,
      afterpay ? { method: "afterpay" } : {},
    )) as { url?: string };
    if (!checkout.url) throw new Error(t("Stripe did not return a checkout link."));
    setCheckoutUrl(checkout.url);
    setQrAfterpay(afterpay);
    setPayStage("qr");
  }

  async function switchQr(afterpay: boolean) {
    if (!sale) return;
    setBusy(true);
    setError("");
    try {
      await showQr(sale, afterpay);
    } catch (qrError) {
      setError(qrError instanceof Error ? qrError.message : t("Could not show the QR."));
    } finally {
      setBusy(false);
    }
  }

  async function switchToQr() {
    if (!sale) return;
    setBusy(true);
    setError("");
    try {
      await showQr(sale);
    } catch (qrError) {
      setError(qrError instanceof Error ? qrError.message : t("Could not show the QR."));
    } finally {
      setBusy(false);
    }
  }

  function tapPaid(paid: Extract<TapState, { kind: "succeeded" }>) {
    setSale(paid.transaction);
    setTenders(paid.tenders);
    if (paid.issuedPasses.length) setIssuedPasses(paid.issuedPasses);
    if (paid.issuedCoupons.length) setIssuedCoupons(paid.issuedCoupons);
    setPayStage("done");
    onSaleCompleted(paid.transaction);
  }

  const checkPaymentNow = usePosPaymentPoll(
    payStage === "qr" ? sale?.id || "" : "",
    (paid, coupons) => {
      setError("");
      setSale(paid);
      if (coupons.length) setIssuedCoupons(coupons);
      setPayStage("done");
      onSaleCompleted(paid);
    },
    (reason) => setError(pollStoppedMessage(reason)),
  );
  const [checkingPayment, setCheckingPayment] = useState(false);
  async function checkAgain() {
    setCheckingPayment(true);
    setError("");
    const result = await checkPaymentNow();
    setCheckingPayment(false);
    if (result !== "paid") setError(checkAgainMessage(result));
  }

  // --- Invoice ---------------------------------------------------------------

  // A gift voucher's code is minted when the till records the sale, and a paid
  // invoice has no way to mint one, so vouchers are paid for at the counter.
  const hasVoucherLine = lines.some(
    (line) => line.productId && catalog.some((item) => item.id === line.productId && item.isVoucher === true),
  );

  // Why this docket can't go on an invoice, or "" when it can.
  function invoiceBlocker() {
    if (!customerName.trim()) return t("Add the customer first - an invoice is addressed to someone.");
    if (hasVoucherLine) return t("Gift vouchers can't be invoiced - take payment for them at the till.");
    if (coupon) return t("Remove the coupon first - it can only be spent on a sale paid at the till.");
    return "";
  }

  function invoiceLines(): TillInvoiceLine[] {
    return lines.map((line) => {
      const item = line.productId ? catalog.find((entry) => entry.id === line.productId) : undefined;
      return {
        // A lesson line is linked to its booking, which is what marks the
        // lesson invoiced. A package keeps its lesson-type id so paying the
        // invoice issues the credits.
        sourceType: line.bookingId ? "booking" : line.productId ? "product" : "manual",
        sourceId: line.bookingId || item?.sourceServiceId || line.productId || "",
        description: line.detail ? `${line.name} (${line.detail})` : line.name,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        taxRate: line.taxRate,
      };
    });
  }

  const hasClarityPay = methods.some((method) => method.kind === "clarity_pay");

  // On account: the money is owed, so the sale is saved straight onto the
  // invoice list as a draft. The done screen offers to email it, which is what
  // makes it sent; saying no leaves it as a draft to send later.
  async function putOnAccount() {
    const blocked = invoiceBlocker();
    if (blocked) {
      setError(blocked);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const created = await createTillInvoice({
        customerId,
        customerName,
        customerEmail,
        dueDate: localDateValue(paymentTermsDays),
        currency,
        items: invoiceLines(),
      });
      setInvoice(created);
      setPayStage("onAccount");
      onInvoiceSaved({ id: created.id, invoiceNumber: created.invoiceNumber, bookingIds });
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : t("Could not save the invoice."));
    } finally {
      setBusy(false);
    }
  }

  function openInvoice() {
    if (!lines.length) return;
    const blocked = invoiceBlocker();
    if (blocked) {
      onToast(blocked);
      return;
    }
    setError("");
    setInvoiceEmail(customerEmail);
    setInvoiceDueDate(localDateValue(paymentTermsDays));
    // Same default as the invoice editor: a pay-online link whenever Clarity
    // Pay is set up.
    setInvoicePayLink(hasClarityPay);
    setPayStage("invoice");
  }

  async function sendAsInvoice() {
    const email = invoiceEmail.trim();
    if (!email) {
      setError(t("Enter the email address to send the invoice to."));
      return;
    }
    setBusy(true);
    setError("");
    let created = invoice;
    try {
      if (!created) {
        created = await createTillInvoice({
          customerId,
          customerName,
          customerEmail: email,
          dueDate: invoiceDueDate,
          currency,
          items: invoiceLines(),
        });
        setInvoice(created);
      }
      const sent = await sendTillInvoice(created.id, email, invoicePayLink);
      setInvoiceRecipient(sent.recipient || email);
      setInvoiceLinked(Boolean(sent.paymentLinkUrl));
      setPayStage("invoiced");
      onInvoiceSaved({ id: created.id, invoiceNumber: created.invoiceNumber, bookingIds });
    } catch (invoiceError) {
      const message = invoiceError instanceof Error ? invoiceError.message : t("Could not send invoice.");
      setError(
        created
          ? `${message} ${t("{number} is saved as a draft - press Send again to retry.", { number: created.invoiceNumber })}`
          : message,
      );
    } finally {
      setBusy(false);
    }
  }

  // Backing out of an invoice that was created but never emailed deletes it:
  // it is still a draft, and leaving it would hold this sale's lessons on an
  // invoice nobody received.
  async function closeInvoice() {
    if (invoice) {
      setBusy(true);
      try {
        // Checked first: if the email did go out and only the answer was lost,
        // the invoice is sent and must stay.
        const current = (await invoiceRequest(`/api/billing/invoices/${encodeURIComponent(invoice.id)}`, "GET")) as {
          invoice?: { status?: string };
        };
        if (current.invoice?.status === "draft") {
          await invoiceRequest(`/api/billing/invoices/${encodeURIComponent(invoice.id)}`, "DELETE");
        } else {
          onInvoiceSaved({ id: invoice.id, invoiceNumber: invoice.invoiceNumber, bookingIds });
          onToast(t("{number} was sent.", { number: invoice.invoiceNumber }));
          setBusy(false);
          resetSale();
          return;
        }
      } catch {
        onToast(t("{number} is still saved as a draft under Billing > Invoices.", { number: invoice.invoiceNumber }));
      }
      setBusy(false);
      setInvoice(null);
    }
    setError("");
    setPayStage("closed");
  }

  // A Clarity Pay sale that never cleared has to be voided on the way out,
  // otherwise a pending row and a live Stripe session are left behind with
  // nothing watching them.
  async function cancelPendingSale() {
    if (!sale) {
      setPayStage("closed");
      return;
    }
    setBusy(true);
    try {
      const response = await fetch(`/api/billing/pos/transactions/${encodeURIComponent(sale.id)}`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "void" }),
      });
      const data = (await response.json().catch(() => null)) as { transaction?: PosTransaction; message?: string } | null;
      if (!response.ok) {
        // Refused because a card is paying for it right now, or just did.
        // Stay on the payment so the coach sees how it ends.
        setError(data?.message || t("Could not cancel the sale."));
        setBusy(false);
        // The usual reason is that the customer's phone payment has just gone
        // through and the server settled the sale instead: show it as paid.
        void checkPaymentNow();
        return;
      }
      if (data?.transaction) onSaleCompleted(data.transaction);
      onToast(`${sale.receiptNumber} cancelled.`);
      // Voiding puts any voucher value back; show the restored balance.
      if (sale.couponId) couponBook.reload();
    } catch {
      onToast(t("Could not cancel the sale - check the POS list."));
    }
    setBusy(false);
    setSale(null);
    setCheckoutUrl("");
    setQrAfterpay(false);
    setPayStage("closed");
  }

  // The payment's steps on a phone, for its Back arrow and swipe: a cash or
  // coupon step goes back to choosing how to pay, which goes back to the sale.
  // Card and QR are in flight and have their own way out; a finished sale's
  // Back is Done.
  const payBackStep =
    payStage === "cash" || payStage === "coupon"
      ? { label: "", go: () => setPayStage("method") }
      : payStage === "method"
        ? { label: "", go: () => setPayStage("closed") }
        : payStage === "invoice"
          ? { label: "", go: () => void closeInvoice() }
          : payStage === "done" || payStage === "invoiced" || payStage === "onAccount"
          ? { label: "", go: resetSale }
          : null;

  const qrMarkup = useMemo(() => (checkoutUrl ? renderQrSvg(checkoutUrl) : ""), [checkoutUrl]);

  return (
    <section className={`sell-screen${phoneSaleOpen ? " is-phone-sale" : ""}`}>
      {/* --- Catalog --------------------------------------------------------- */}
      <div className="sell-catalog">
        <div className="sell-search">
          <Search size={16} />
          <input
            ref={searchRef}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t("Search or scan")}
            // A barcode scanner types the code and presses Enter. One exact SKU
            // match on Enter rings it straight up, which is the whole point of
            // having a scanner at the counter.
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              const needle = search.trim().toLowerCase();
              if (!needle) return;
              const exact = catalog.find((item) => (item.sku || "").toLowerCase() === needle);
              if (exact) addItem(exact);
              else if (tiles.length === 1) addItem(tiles[0]);
            }}
          />
          {Boolean(search) && (
            <button className="icon-button small" onClick={() => setSearch("")} type="button" aria-label={t("Clear search")}>
              <X size={14} />
            </button>
          )}
          <button className="outline-button" onClick={() => setCustomOpen((open) => !open)} type="button">
            <Plus size={15} />{" "}{t("Custom")}</button>
        </div>

        {customOpen && (
          <div className="sell-custom-panel">
            <label className="settings-field">
              <span>{t("What is it")}</span>
              <input
                value={customName}
                onChange={(event) => setCustomName(event.target.value)}
                placeholder={t("e.g. One-off item")}
              />
            </label>
            <label className="settings-field">
              <span>{t("Amount ({currency})", { currency })}</span>
              <input
                type="number"
                min="0"
                step="0.01"
                value={customAmount}
                onChange={(event) => setCustomAmount(event.target.value)}
              />
            </label>
            <button className="outline-button" onClick={addCustom} type="button">{t("Add to sale")}</button>
          </div>
        )}

        <div className="sell-tabs" role="tablist" aria-label={t("Catalog categories")}>
          {TAB_ORDER.filter(
            (key) => key === "all" || catalog.some((item) => item.kind === key && item.active !== false),
          ).map((key) => (
            <button
              key={key}
              className={tab === key ? "active" : ""}
              onClick={() => setTab(key)}
              role="tab"
              aria-selected={tab === key}
              type="button"
            >
              {createElement(TABS[key].Icon, { size: 14 })}
              {TABS[key].label}
            </button>
          ))}
        </div>

        {(catalogState === "loading" || catalogState === "idle") && <Loading what={t("the catalog")} className="field-help" />}
        {catalogState === "error" && (
          <p className="field-help">{t("Could not load the catalog.")}{" "}<button className="link-button" onClick={onReloadCatalog} type="button">{t("Retry")}</button>
          </p>
        )}
        {catalogState === "loaded" && offTabMatches > 0 && (
          <p className="field-help">
            {offTabMatches === 1
              ? t("1 match from another category is shown below.")
              : t("{offTabMatches} matches from other categories are shown below.", { offTabMatches })}
          </p>
        )}
        {catalogState === "loaded" && !tiles.length && !lessonGroups.length && (
          <p className="field-help">{t("Nothing here. Try another category, or add items under Billing > Products > New Product.")}</p>
        )}

        {lessonGroups.length > 0 && (
          <div className="sell-lessons" aria-label={t("Unpaid {servicePlural}", { servicePlural: activeTerminology().servicePlural.toLowerCase() })}>
            <h3>
              <ClarityCalendar size={14} />{" "}{t("{servicePlural} with no payment recorded", { servicePlural: activeTerminology().servicePlural })}</h3>
            {lessonGroups.map((group) => {
              const open = !group.collapsed || openLessonGroups.includes(group.key);
              const groupTotal = group.lessons.reduce((sum, lesson) => sum + lesson.price, 0);
              return (
                <div key={group.key} className="sell-lesson-group">
                  {group.collapsed && (
                    <div className="sell-lesson-group-head">
                      <button
                        className="sell-lesson-group-toggle"
                        onClick={() => toggleLessonGroup(group.key)}
                        aria-expanded={open}
                        type="button"
                      >
                        <ChevronDown size={15} className={open ? "open" : ""} />
                        <strong>{group.clientName}</strong>
                        <em>{t("{length} {servicePlural} - {groupTotal}", { servicePlural: activeTerminology().servicePlural.toLowerCase(), length: group.lessons.length, groupTotal: formatMoney(groupTotal, currency) })}</em>
                      </button>
                      <button
                        className="outline-button"
                        onClick={() => group.lessons.forEach((lesson) => addLesson(lesson))}
                        type="button"
                      >{t("Add all")}</button>
                    </div>
                  )}
                  {open &&
                    group.lessons.map((lesson) => (
                      <button
                        key={lesson.bookingId}
                        className="sell-lesson"
                        onClick={() => addLesson(lesson)}
                        type="button"
                      >
                        <span>
                          <strong>
                            {group.collapsed ? lesson.serviceName : `${lesson.clientName} - ${lesson.serviceName}`}
                          </strong>
                          <em>
                            {tillLessonWhen(lesson.startsAt)}
                            {tillLessonIsUpcoming(lesson.startsAt) ? t(" - upcoming") : ""}
                            {lesson.ownerLabel ? ` - booked in ${lesson.ownerLabel}` : ""}
                          </em>
                        </span>
                        <b>{formatMoney(lesson.price, currency)}</b>
                      </button>
                    ))}
                </div>
              );
            })}
          </div>
        )}

        <div className="sell-grid">
          {tiles.map((item) => {
            const low = isLowStock(item);
            return (
              <button key={item.id} className="sell-tile" onClick={() => addItem(item)} type="button">
                <span className="sell-tile-name">{item.name}</span>
                {catalogItemTag(item) && <span className="sell-tile-kind">{catalogItemTag(item)}</span>}
                <span className="sell-tile-price">{formatMoney(item.price, currency)}</span>
                {item.trackStock && (
                  <span className={`sell-tile-stock${low ? " low" : ""}`}>
                    {low && <AlertTriangle size={11} />}
                    {item.stockLevel ?? 0}{" "}{t("left")}</span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* --- Docket ---------------------------------------------------------- */}
      <div className="sell-docket">
        <div className="sell-docket-head">
          <h2>{t("Current sale")}</h2>
          {lines.length > 0 && (
            <button className="text-link-button" onClick={resetSale} type="button">
              <Trash2 size={14} />{" "}{t("Discard")}</button>
          )}
        </div>

        {customerName ? (
          <div className="sell-customer-chip">
            {customerId && !customerId.startsWith("appointment-") ? (
              <button
                className="profile-silhouette-button"
                onClick={() => onOpenClientProfile(customerId)}
                type="button"
                title={t("Open their profile")}
                aria-label={t("Open their profile")}
              >
                <ClarityProfile size={15} />
              </button>
            ) : (
              <ClarityProfile size={15} />
            )}
            {customerId && !customerId.startsWith("appointment-") ? (
              <button
                className="sell-customer-open"
                onClick={() => onOpenClientProfile(customerId)}
                type="button"
                title={t("Open their profile")}
              >
                <strong>{customerName}</strong>
                {customerEmail && <em>{customerEmail}</em>}
              </button>
            ) : (
              <span>
                <strong>{customerName}</strong>
                {customerEmail && <em>{customerEmail}</em>}
              </span>
            )}
            <button
              className="icon-button small"
              onClick={() => {
                setCustomerId("");
                setCustomerName("");
                setCustomerEmail("");
              }}
              type="button"
              aria-label={t("Remove customer")}
            >
              <X size={13} />
            </button>
          </div>
        ) : (
          <div className="sell-customer-search">
            <Search size={15} />
            <input
              value={customerSearch}
              onChange={(event) => setCustomerSearch(event.target.value)}
              placeholder={t("Search customers")}
            />
            {Boolean(customerSearch.trim()) && (
              <div className="sell-customer-results">
                {clientMatches.map((client) => (
                  <button
                    key={client.id}
                    className="sell-customer-match"
                    onClick={() => attachCustomer(client)}
                    type="button"
                  >
                    <strong>{client.name}</strong>
                    <em>{client.email || "no email"}</em>
                  </button>
                ))}
                {!clientMatches.length && <p className="field-help">{t("No client by that name.")}</p>}
                <button
                  className="sell-customer-add"
                  disabled={customerSaving}
                  onClick={() => void addCustomer()}
                  type="button"
                >
                  <Plus size={14} />
                  {customerSaving ? t("Adding...") : t("Add \"{customerSearch}\" as a new client", { customerSearch: customerSearch.trim() })}
                </button>
              </div>
            )}
          </div>
        )}

        <div className="sell-lines">
          {!lines.length && (
            <div className="sell-empty">
              <ClarityProducts size={26} />
              <p>{t("Nothing on the docket yet.")}</p>
              <span>{t("Tap an item on the right, or scan a barcode into the search box.")}</span>
            </div>
          )}
          {lines.map((line) => (
            <div key={line.key} className="sell-line">
              <div className="sell-line-name">
                <strong>{line.name}</strong>
                <em>
                  {line.detail
                    ? line.detail
                    : [
                        catalogItemTag(catalog.find((item) => item.id === line.productId)),
                        `${line.sku ? `${line.sku} - ` : ""}${formatMoney(line.unitPrice, currency)} each`,
                      ]
                        .filter(Boolean)
                        .join(" - ")}
                </em>
              </div>
              {line.bookingId ? (
                <div className="sell-line-qty">
                  <b>1</b>
                </div>
              ) : (
              <div className="sell-line-qty">
                <button
                  className="icon-button small"
                  onClick={() => setLines((current) => setSellQuantity(current, line.key, line.quantity - 1))}
                  type="button"
                  aria-label={t("One fewer {name}", { name: line.name })}
                >
                  <Minus size={13} />
                </button>
                <b>{line.quantity}</b>
                <button
                  className="icon-button small"
                  onClick={() => setLines((current) => setSellQuantity(current, line.key, line.quantity + 1))}
                  type="button"
                  aria-label={t("One more {name}", { name: line.name })}
                >
                  <Plus size={13} />
                </button>
              </div>
              )}
              <input
                className="sell-line-price"
                type="number"
                min="0"
                step="0.01"
                value={line.unitPrice}
                onChange={(event) => setLines((current) => setSellPrice(current, line.key, Number(event.target.value)))}
                aria-label={t("Price for {name}", { name: line.name })}
              />
              <strong className="sell-line-total">{formatMoney(lineTotal(line), currency)}</strong>
              <button
                className="icon-button small"
                onClick={() => setLines((current) => setSellQuantity(current, line.key, 0))}
                type="button"
                aria-label={t("Remove {name}", { name: line.name })}
              >
                <X size={13} />
              </button>
            </div>
          ))}
        </div>

        <div className="sell-totals">
          {taxIncluded > 0 && (
            <div className="sell-total-row muted">
              <span>{t("Includes")}{" "}{taxName || "tax"}</span>
              <span>{formatMoney(taxIncluded, currency)}</span>
            </div>
          )}
          <div className={`sell-total-row${appliedCoupon > 0 ? "" : " grand"}`}>
            <span>{t("Total")}{itemCount > 0 && <em>{" "}{tn(itemCount, "{count} item", "{count} items")}</em>}
            </span>
            <span>{formatMoney(total, currency)}</span>
          </div>
          {appliedCoupon > 0 && coupon && (
            <>
              <div className="sell-total-row coupon">
                <span>
                  <ClarityPassesCredits size={13} />{" "}{t("Paid by coupon {code}", { code: coupon.code })}</span>
                <span>-{formatMoney(appliedCoupon, currency)}</span>
              </div>
              <div className="sell-total-row grand">
                <span>{t("To pay")}</span>
                <span>{formatMoney(dueNow, currency)}</span>
              </div>
            </>
          )}
        </div>

        <CouponPicker
          book={couponBook}
          held={coupon}
          redemption={redemption}
          applied={couponApplied}
          clientNames={clientNames}
          formatMoney={formatMoney}
          onHold={(picked) => {
            setCoupon(picked);
            setCouponApplied(false);
          }}
          onRelease={() => {
            setCoupon(null);
            setCouponApplied(false);
          }}
          onAddCoveredItem={coveredItem ? () => addItem(coveredItem) : undefined}
        />
        {needsCustomerForPackage && (
          <p className="field-help">{t("A package puts credits on a profile - add the customer before taking payment.")}</p>
        )}

        <div className="sell-actions">
          <button
            className="outline-button"
            disabled={!lines.length}
            onClick={parkSale}
            type="button"
            title={t("Put this sale aside and start another. It waits under Parked on this device.")}
          >{t("Park sale")}</button>
          <button
            className="outline-button"
            disabled={!lines.length}
            onClick={openInvoice}
            type="button"
            title={t("Email this sale to the customer as an invoice, with your payment instructions, to pay later.")}
          >{t("Invoice")}</button>
          <button className="sell-pay-button" disabled={!lines.length} onClick={openPayment} type="button">{t("Pay {dueNow}", { dueNow: formatMoney(dueNow, currency) })}</button>
        </div>

        {parked.length > 0 && (
          <div className="sell-parked">
            <h3>{t("Parked ({length})", { length: parked.length })}</h3>
            {parked.map((entry) => (
              <div key={entry.id} className="sell-parked-item">
                <button onClick={() => resumeSale(entry)} type="button">
                  <strong>{entry.label || t("Parked sale")}</strong>
                  <em>{tn(entry.lines.length, "{count} line", "{count} lines")} -{" "}
                    {formatMoney(sellTotal(entry.lines), currency)}
                  </em>
                </button>
                <button
                  className="icon-button small"
                  onClick={() => discardParked(entry)}
                  type="button"
                  aria-label={t("Discard parked sale")}
                >
                  <X size={13} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Phone only (hidden by the stylesheet everywhere else): on the
          catalogue page, the sale so far and Pay, above the tab bar. Tapping
          the sale opens it as its own page; Back or a swipe right returns. */}
      {!phoneSaleOpen && (
        <div className="sell-phone-bar">
          <button className="sell-phone-bar-sale" onClick={() => onPhoneSaleOpenChange(true)} type="button">
            <strong>{t("Current sale")}</strong>
            <span>{tn(itemCount, "{count} item", "{count} items")}</span>
          </button>
          <button className="sell-pay-button" disabled={!lines.length} onClick={openPayment} type="button">{t("Pay {dueNow}", { dueNow: formatMoney(dueNow, currency) })}</button>
        </div>
      )}

      {/* --- Payment --------------------------------------------------------- */}
      {payStage !== "closed" && (
        <div className="details-overlay sell-pay-overlay" role="presentation">
          {phoneLayout && payBackStep ? (
            <PhoneStepSwipe panelRef={payPanelRef} back={payBackStep} forward={null} paper={false} />
          ) : null}
          <aside className="details-panel details-modal sell-pay-panel" role="dialog" aria-modal="true" ref={payPanelRef}>
            <div className="panel-header">
              {phoneLayout && payBackStep ? (
                <button type="button" className="phone-back-button" onClick={payBackStep.go} aria-label={t("Back")}>
                  <ArrowLeft size={22} />
                </button>
              ) : null}
              <span>{payStage === "invoice" || payStage === "invoiced" || payStage === "onAccount" ? t("Invoice") : t("Payment")}</span>
              {!phoneLayout && payStage !== "qr" && payStage !== "tap" && (
                <button
                  className="icon-button small"
                  disabled={busy && payStage === "invoice"}
                  onClick={() =>
                    payStage === "done" || payStage === "invoiced" || payStage === "onAccount"
                      ? resetSale()
                      : payStage === "invoice"
                        ? void closeInvoice()
                        : setPayStage("closed")
                  }
                  type="button"
                  aria-label={t("Close payment")}
                >
                  <X size={17} />
                </button>
              )}
            </div>

            {error && <p className="pos-error">{error}</p>}

            {payStage === "method" && (
              <>
                <h2 className="sell-pay-total">{formatMoney(dueNow, currency)}</h2>
                {appliedCoupon > 0 && coupon && (
                  <div className="sell-coupon-paid">
                    <Check size={15} />
                    <span>{t("{appliedCoupon} paid by coupon {code}", { appliedCoupon: formatMoney(appliedCoupon, currency), code: coupon.code })}</span>
                    <button
                      className="text-link-button"
                      disabled={busy}
                      onClick={() => setCouponApplied(false)}
                      type="button"
                    >{t("Undo")}</button>
                  </div>
                )}
                {coupon && !couponApplied && couponAmount > 0 && (
                  <button className="sell-coupon-pay" disabled={busy} onClick={payWithCoupon} type="button">
                    <ClarityPassesCredits size={16} />
                    <span>
                      <strong>{t("Pay with coupon")}</strong>
                      <em>{t("{code} - {remainingValue} available", { code: coupon.code, remainingValue: formatMoney(coupon.remainingValue, coupon.currency) })}{couponCovers ? "" : t(" (covers {couponAmount})", { couponAmount: formatMoney(couponAmount, currency) })}
                      </em>
                    </span>
                  </button>
                )}
                <p className="field-help">
                  {appliedCoupon > 0 ? t("How is the rest being paid?") : t("How is it being paid?")}
                </p>
                <div className="pos-method-grid">
                  {payMethods.map((method) => (
                    <button
                      key={method.id}
                      className="pos-method-button"
                      disabled={busy}
                      onClick={() => chooseMethod(method)}
                      type="button"
                    >
                      {method.kind === "clarity_pay" && <ClarityPayments size={15} />}
                      {method.name}
                      {isOnAccount(method) && <span className="pos-method-tag">{t("invoice")}</span>}
                    </button>
                  ))}
                  {/* Afterpay goes through Clarity Pay too, but straight to a QR
                      that opens Afterpay on the customer's phone. */}
                  {payMethods
                    .filter((method) => method.kind === "clarity_pay")
                    .slice(0, 1)
                    .map((method) => (
                      <button
                        key={`${method.id}-afterpay`}
                        className="pos-method-button"
                        disabled={busy}
                        onClick={() => chooseMethod(method, true)}
                        type="button"
                      >
                        <ClarityPayments size={15} />
                        {t("Afterpay")}
                      </button>
                    ))}
                </div>
                {!payMethods.length && <p className="field-help">{t("No payment methods - add one under Billing > Settings.")}</p>}
              </>
            )}

            {payStage === "invoice" && (
              <>
                <h2 className="sell-pay-total">{formatMoney(total, currency)}</h2>
                <p className="field-help">
                  {t("{name} is emailed an invoice with your payment instructions. Nothing is taken at the counter.", { name: customerName })}
                </p>
                <div className="settings-field">
                  <label htmlFor="sell-invoice-email">{t("Send to")}</label>
                  <input
                    id="sell-invoice-email"
                    type="email"
                    value={invoiceEmail}
                    disabled={busy || Boolean(invoice)}
                    onChange={(event) => setInvoiceEmail(event.target.value)}
                    placeholder={t("customer@email.com")}
                    autoFocus={!invoiceEmail}
                  />
                </div>
                <div className="settings-field">
                  <label htmlFor="sell-invoice-due">{t("Due date")}</label>
                  <input
                    id="sell-invoice-due"
                    type="date"
                    value={invoiceDueDate}
                    disabled={busy || Boolean(invoice)}
                    onChange={(event) => setInvoiceDueDate(event.target.value)}
                  />
                </div>
                <label className="sell-invoice-link" title={t("Email a Clarity Pay link with this invoice so the client can pay it online")}>
                  <input
                    checked={invoicePayLink}
                    disabled={busy}
                    onChange={(event) => setInvoicePayLink(event.target.checked)}
                    type="checkbox"
                  />
                  <span>{t("Include payment link")}</span>
                </label>
                <div className="panel-actions">
                  <button className="outline-button" disabled={busy} onClick={() => void closeInvoice()} type="button">{t("Back")}</button>
                  <button
                    className="primary-button"
                    disabled={busy || !invoiceEmail.trim()}
                    onClick={() => void sendAsInvoice()}
                    type="button"
                  >
                    {busy ? t("Sending...") : t("Send invoice")}
                  </button>
                </div>
              </>
            )}

            {payStage === "invoiced" && invoice && (
              <>
                <div className="pos-done">
                  <Check size={22} />
                  <div>
                    <strong>{formatMoney(invoice.total, invoice.currency)}</strong>
                    <span>{t("Invoice {number}", { number: invoice.invoiceNumber })}</span>
                  </div>
                </div>
                <p className="field-help">
                  {invoiceLinked
                    ? t("Emailed to {email} with a link to pay online.", { email: invoiceRecipient })
                    : t("Emailed to {email}.", { email: invoiceRecipient })}{" "}
                  {t("It shows as owed under Billing > Invoices until it is paid.")}
                </p>
                <div className="panel-actions">
                  <button className="primary-button" onClick={resetSale} type="button">
                    <ClarityStore size={16} />{t("New sale")}</button>
                </div>
              </>
            )}

            {payStage === "onAccount" && invoice && (
              <>
                <div className="pos-done">
                  <Check size={22} />
                  <div>
                    <strong>{formatMoney(invoice.total, invoice.currency)}</strong>
                    <span>{t("On account - invoice {number}", { number: invoice.invoiceNumber })}</span>
                  </div>
                </div>
                <p className="field-help">
                  {t("Saved under Billing > Invoices as a draft. Emailing it now marks it sent; otherwise send it from there later.")}
                </p>
                <ReceiptEmailPrompt
                  key={invoice.id}
                  target={{
                    kind: "invoice",
                    invoiceId: invoice.id,
                    invoiceNumber: invoice.invoiceNumber,
                    includePaymentLink: hasClarityPay,
                  }}
                  email={customerEmail}
                  clientId={customerId}
                  clientName={customerName}
                />
                <div className="panel-actions">
                  <button className="primary-button" onClick={resetSale} type="button">
                    <ClarityStore size={16} />{t("New sale")}</button>
                </div>
              </>
            )}

            {payStage === "coupon" && coupon && (
              <>
                <h2 className="sell-pay-total">{formatMoney(couponAmount, currency)}</h2>
                <p>{t("{code} has {remainingValue} on it, which covers {couponAmount} of this {total} sale.", { code: coupon.code, remainingValue: formatMoney(coupon.remainingValue, coupon.currency), couponAmount: formatMoney(couponAmount, currency), total: formatMoney(total, currency) })}</p>
                <p className="field-help">{t("Put it down as paid credit and choose how the remaining {value} is paid. The voucher is charged when the sale is completed, so backing out leaves it untouched.", { value: formatMoney(total - couponAmount, currency) })}</p>
                <div className="panel-actions">
                  <button className="outline-button" onClick={() => setPayStage("method")} type="button">{t("Back")}</button>
                  <button className="primary-button" onClick={confirmCouponCredit} type="button">{t("Use {couponAmount} credit", { couponAmount: formatMoney(couponAmount, currency) })}</button>
                </div>
              </>
            )}

            {payStage === "cash" && (
              <>
                <h2 className="sell-pay-total">{formatMoney(dueNow, currency)}</h2>
                <div className="settings-field">
                  <label htmlFor="sell-tendered">{t("Cash received")}</label>
                  <input
                    id="sell-tendered"
                    className="sell-tendered"
                    type="number"
                    min="0"
                    step="0.01"
                    value={tendered}
                    onChange={(event) => setTendered(event.target.value)}
                    autoFocus
                  />
                </div>
                <div className="sell-cash-suggestions">
                  {cashSuggestions(dueNow).map((value) => (
                    <button key={value} onClick={() => setTendered(String(value))} type="button">
                      {formatMoney(value, currency)}
                    </button>
                  ))}
                </div>
                <div className={`sell-change${change < 0 ? " short" : ""}`}>
                  <span>{change < 0 ? t("Still to pay") : t("Change")}</span>
                  <strong>{formatMoney(Math.abs(change), currency)}</strong>
                </div>
                <div className="panel-actions">
                  <button className="outline-button" onClick={() => setPayStage("method")} type="button">{t("Back")}</button>
                  <button
                    className="primary-button"
                    disabled={busy || !selectedMethod || tendered === "" || change < 0}
                    onClick={() => selectedMethod && void takePayment(selectedMethod)}
                    type="button"
                  >
                    {busy ? t("Working...") : t("Complete sale")}
                  </button>
                </div>
              </>
            )}

            {payStage === "tap" && sale && tapToPay.ready && (
              <TerminalPayment
                transactionId={sale.id}
                amount={remainingAfterCoupon(sale.amount, sale.couponAmount ?? 0)}
                currency={sale.currency}
                status={tapToPay.status}
                formatMoney={formatMoney}
                onPaid={tapPaid}
                onShowQr={switchToQr}
                onCancelSale={() => void cancelPendingSale()}
              />
            )}

            {payStage === "qr" && sale && (
              <>
                {/* What the QR charges: the voucher's slice is already paid. */}
                <h2 className="sell-pay-total">
                  {formatMoney(remainingAfterCoupon(sale.amount, sale.couponAmount ?? 0), sale.currency)}
                </h2>
                <p className="field-help">
                  {qrAfterpay
                    ? t("Customer scans this and signs in to Afterpay on their own phone. This screen updates on its own the moment it clears.")
                    : t("Customer scans this and pays with Apple Pay, Google Pay or a card. This screen updates on its own the moment it clears.")}
                </p>
                {qrMarkup && (
                  <div className="pos-qr" aria-label={t("Payment QR code")} dangerouslySetInnerHTML={{ __html: qrMarkup }} />
                )}
                <div className="panel-actions">
                  <button className="outline-button" disabled={busy} onClick={() => void cancelPendingSale()} type="button">{t("Cancel sale")}</button>
                  <button className="outline-button" disabled={busy || checkingPayment} onClick={() => void checkAgain()} type="button">
                    <RotateCcw size={15} />{" "}{t("Check again")}</button>
                  <button className="outline-button" disabled={busy} onClick={() => void switchQr(!qrAfterpay)} type="button">
                    {qrAfterpay ? t("Card QR instead") : t("Afterpay QR instead")}</button>
                  <a className="outline-button" href={checkoutUrl} target="_blank" rel="noreferrer noopener">
                    <ExternalLink size={15} />{" "}{t("Pay on this device")}</a>
                  {tapToPay.ready && (
                    <button className="outline-button" disabled={busy} onClick={() => setPayStage("tap")} type="button">{tapToPayName()}</button>
                  )}
                </div>
              </>
            )}

            {payStage === "done" && sale && (
              <>
                <div className="pos-done">
                  <Check size={22} />
                  <div>
                    <strong>{formatMoney(sale.amount, sale.currency)}</strong>
                    <span>
                      {sale.paymentMethodName} - {sale.receiptNumber}
                    </span>
                  </div>
                </div>
                {tenders.length > 0 ? (
                  <ul className="pos-tenders">
                    {tenders.map((tender) => (
                      <li key={`${tender.kind}-${tender.channel}`}>
                        <span>{tenderLabel(tender)}</span>
                        <span>{formatMoney(tender.amount, tender.currency || sale.currency)}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  (sale.couponAmount ?? 0) > 0 && (
                    <p className="field-help">{t("{value} of it paid by coupon", { value: formatMoney(sale.couponAmount ?? 0, sale.currency) })}{coupon ? ` ${coupon.code}` : ""}.
                    </p>
                  )
                )}
                {tendered !== "" && change > 0 && (
                  <div className="sell-change">
                    <span>{t("Change")}</span>
                    <strong>{formatMoney(change, currency)}</strong>
                  </div>
                )}
                {issuedCoupons.length > 0 && (
                  <div className="sell-issued-coupons">
                    <strong>
                      {issuedCoupons.length === 1 ? t("Voucher code") : t("Voucher codes")}
                    </strong>
                    {issuedCoupons.map((issued) => (
                      <span key={issued.id}>
                        {issued.code} - {formatMoney(issued.originalValue, issued.currency)}
                      </span>
                    ))}
                    <em>{t("Write these on the card before it goes out the door.")}</em>
                  </div>
                )}
                {issuedPasses.length > 0 && (
                  <p className="field-help">
                    {issuedPasses.length === 1
                      ? t("{issuedPasses} is now on their profile.", { issuedPasses: issuedPasses[0] })
                      : t("{issuedPasses} are now on their profile.", { issuedPasses: issuedPasses.join(", ") })}
                  </p>
                )}
                <ReceiptEmailPrompt
                  key={sale.id}
                  target={{ kind: "receipt", transactionId: sale.id }}
                  email={customerEmail || sale.customerEmail || ""}
                  clientId={customerId}
                  clientName={customerName}
                  onClientEmailSaved={(clientId, email) => {
                    if (clientId === customerId) setCustomerEmail(email);
                    onClientEmailSaved(clientId, email);
                  }}
                />
                <div className="panel-actions">
                  <button className="primary-button" onClick={resetSale} type="button">
                    <ClarityStore size={16} />{t("New sale")}</button>
                </div>
              </>
            )}
          </aside>
        </div>
      )}
    </section>
  );
}
