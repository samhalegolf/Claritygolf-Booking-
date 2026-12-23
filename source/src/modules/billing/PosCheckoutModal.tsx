import { Loading } from "../shared/Loading";
// POS checkout modal - the "mini invoice" that opens from a lesson card, a
// client profile, or the New Sale button in Billing.
//
// Unlike the other billing slice components (which are presentational, with
// App.tsx owning the fetching), this one owns its own requests. The checkout
// flow is a self-contained conversation with /api/billing/pos/* - create the
// sale, open a Stripe session, poll it until it settles - and threading four
// pieces of transient state plus a poll timer back through App.tsx would add
// noise there without making anything reusable. It talks to no other endpoint,
// so nothing else in the app depends on that state.
//
// A sale paid at the counter is never an invoice: it lands in
// billing_pos_transactions with its own POS-#### receipt number and is never
// summed into invoice revenue or aging. Money that is owed (On account) is the
// other way round: it is saved as a draft invoice, never as a POS sale.

import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Check, ChevronDown, ChevronUp, ExternalLink, Minus, Pencil, Plus, RotateCcw, X } from "lucide-react";
import { ClarityPassesCredits } from "../shared/ClarityIcons";
import type {
  BillingCatalogItem,
  BillingCoupon,
  PassOption,
  PosCheckoutContext,
  PosPaymentMethod,
  PosTransaction,
} from "./types";
import { remainingAfterCoupon } from "./couponMath";
import { canHoldCredit, voucherRedemption, voucherSaleLines } from "../../../netlify/functions/_shared/voucher-redemption.mts";
import { CouponPicker, useSpendableCoupons } from "./CouponPicker";
import { ReceiptEmailPrompt } from "./ReceiptEmailPrompt";
import { catalogItemTag } from "./catalogSearch";
import { createTillInvoice, isOnAccount, localDateValue } from "./tillInvoice";
import type { TillInvoice, TillInvoiceLine } from "./tillInvoice";
import { checkAgainMessage, pollStoppedMessage, postPosJson, renderQrSvg, usePosPaymentPoll } from "./posCheckoutPoll";
import { TerminalPayment, tapIsBusy } from "./TerminalPayment";
import { onAndroid } from "../../native/clarityTerminal";
import { tapToPayName, tenderLabel, useTapToPay, type PosTender, type TapState } from "./terminal";
import { addToBasket, basketTotal, describeBasket, isLowStock, lineTotal, round2, setBasketQuantity } from "./stockMath";
import type { BasketLine } from "./stockMath";
import { t, tn, readerLocale } from "../../lib/i18n";
import { activeTerminology } from "../../lib/activeMarket";


export type PosCheckoutModalProps = {
  context: PosCheckoutContext;
  currency: string;
  formatMoney: (amount: number, currency?: string) => string;
  onClose: () => void;
  // Fired once a sale exists (paid or pending) so the caller can refresh its
  // lists. May fire twice for a Clarity Pay sale: once on create, once on paid.
  onCompleted: (transaction: PosTransaction) => void;
  // An On account sale was saved as a draft invoice.
  onInvoiceSaved: (saved: { id: string; invoiceNumber: string; bookingIds: string[] }) => void;
  // Days from today an On account invoice is due, from Billing Settings.
  paymentTermsDays: number;
  // The account's tax rate, for the lesson line of an On account invoice.
  taxRate: number;
  onToast: (message: string) => void;
  // customerId -> name, so the coupon search finds a voucher by its client.
  clientNames?: ReadonlyMap<string, string>;
  // An emailed receipt saved a new address to the client's profile.
  onClientEmailSaved?: (clientId: string, email: string) => void;
};

const NO_CLIENT_NAMES: ReadonlyMap<string, string> = new Map();

/** Credits the customer could spend today, across every live pass they hold. */
function spendableCredits(passes: { status: string; creditsAvailable: number }[] | undefined) {
  if (!Array.isArray(passes)) return null;
  return passes
    .filter((pass) => pass.status === "active")
    .reduce((sum, pass) => sum + Math.max(0, Number(pass.creditsAvailable) || 0), 0);
}

function initialsOf(name: string) {
  const parts = name.trim().split(/[\s@.]+/).filter(Boolean);
  return ((parts[0]?.[0] || "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

export function PosCheckoutModal({
  context,
  currency,
  formatMoney,
  onClose,
  onCompleted,
  onInvoiceSaved,
  paymentTermsDays,
  taxRate,
  onToast,
  clientNames = NO_CLIENT_NAMES,
  onClientEmailSaved,
}: PosCheckoutModalProps) {
  const [methods, setMethods] = useState<PosPaymentMethod[]>([]);
  const [methodsLoaded, setMethodsLoaded] = useState(false);
  const [methodId, setMethodId] = useState("");

  // Passes this customer holds. The options are only ever fetched for a
  // booking: a pass settles a lesson, and there is no booking to settle on a
  // counter sale. The balance is read for any named customer, so the Pass
  // button can say how many credits they hold even when it cannot spend one.
  const [passOptions, setPassOptions] = useState<PassOption[]>([]);
  const [passBalance, setPassBalance] = useState<number | null>(null);
  const [passId, setPassId] = useState("");
  // The Pass button is chosen; the list of their passes opens under the grid.
  const [payingByPass, setPayingByPass] = useState(false);

  const [description, setDescription] = useState(context.description);
  // Held as a string so the field can be cleared and retyped without the value
  // snapping back to 0 on every keystroke.
  const [amountInput, setAmountInput] = useState(context.amount > 0 ? String(context.amount) : "");
  const [customerName, setCustomerName] = useState(context.customerName || "");
  const [customerEmail, setCustomerEmail] = useState(context.customerEmail || "");
  const [note, setNote] = useState("");

  // The basket. Empty for a lesson or a free-form sale; a lesson can still have
  // a glove added to it, which is why this sits alongside the amount rather
  // than replacing it.
  const [lines, setLines] = useState<BasketLine[]>([]);
  const [products, setProducts] = useState<BillingCatalogItem[]>([]);
  const [productSearch, setProductSearch] = useState("");

  // A held gift voucher, exactly as on the Sell screen: held until "Pay with
  // coupon" is chosen, then either the whole payment or credit put down before
  // the rest is taken on another method.
  const couponBook = useSpendableCoupons();
  const [coupon, setCoupon] = useState<BillingCoupon | null>(null);
  const [couponApplied, setCouponApplied] = useState(false);
  const [payByCoupon, setPayByCoupon] = useState(false);
  const [confirmingCoupon, setConfirmingCoupon] = useState(false);

  const [stage, setStage] = useState<"form" | "tap" | "qr" | "done" | "onAccount">("form");
  // The draft invoice an On account sale became.
  const [invoice, setInvoice] = useState<TillInvoice | null>(null);
  // Tap to Pay: only ever ready inside the staff app (iPhone or Android). Everywhere else
  // the Clarity Pay route is the QR, exactly as before.
  const tapToPay = useTapToPay();
  const [tapState, setTapState] = useState<TapState | null>(null);
  const [tenders, setTenders] = useState<PosTender[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [transaction, setTransaction] = useState<PosTransaction | null>(null);
  const [checkoutUrl, setCheckoutUrl] = useState("");
  const [qrAfterpay, setQrAfterpay] = useState(false);

  const descriptionTouched = useRef(false);

  // What the form keeps folded away until asked. A lesson arrives priced, so
  // its amount reads as a total; a free-form sale has nothing to show yet, so
  // its amount field starts ready to type into.
  const [editingCustomer, setEditingCustomer] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [editingAmount, setEditingAmount] = useState(!(context.amount > 0));
  const [extrasOpen, setExtrasOpen] = useState(false);

  const amount = Number(amountInput);
  const amountValid = Number.isFinite(amount) && amount > 0;
  const selectedMethod = methods.find((method) => method.id === methodId) || null;
  const couponMethod = methods.find((method) => method.kind === "coupon") || null;
  // The lesson is sent as its type and the amount, so the voucher matches it
  // the way the server will (_shared/voucher-redemption.mts).
  const redemption =
    coupon && amountValid
      ? voucherRedemption(coupon, voucherSaleLines(lines, { serviceId: context.serviceId, saleTotal: amount }), amount, {
          hasClient: canHoldCredit(context.customerId),
        })
      : null;
  const couponAmount = redemption?.pays ?? 0;
  const couponCovers = couponAmount > 0 && couponAmount >= amount;
  const appliedCoupon = couponApplied ? couponAmount : 0;
  const dueNow = amountValid ? remainingAfterCoupon(amount, appliedCoupon) : 0;
  const selectedPassOption = passOptions.find((option) => option.passId === passId) || null;
  const usablePassOptions = passOptions.filter((option) => option.covered);
  const canSettleByPass = Boolean(context.bookingId && context.serviceId);
  // The badge answers "can this lesson be paid with a pass", so on a lesson it
  // counts only credits that cover it. Counting every credit the client holds
  // is how a badge read "5" over a list where nothing could be chosen.
  const lessonPassCredits = usablePassOptions
    .filter((option) => option.paymentKind === "native")
    .reduce((sum, option) => sum + Math.max(0, option.creditsAvailable), 0);
  const passBadge = canSettleByPass && passBalance !== null ? lessonPassCredits : passBalance;
  // Why the Pass button is greyed, said on the button rather than left to guess.
  // Credits that exist but do not cover this lesson do not grey it out: the
  // list underneath says which pass covers what, which is the question.
  const passUnavailableReason = !canSettleByPass
    ? t("Passes pay for a booked {serviceSingular}", { serviceSingular: activeTerminology().serviceSingular.toLowerCase() })
    : passBalance === 0 && !passOptions.length
      ? t("No credits left")
      : "";
  const passCoverageNote =
    canSettleByPass && !passUnavailableReason && passOptions.length > 0 && !usablePassOptions.length
      ? passBalance
        ? tn(passBalance, "1 credit, not for this {serviceSingular}", "{count} credits, none for this {serviceSingular}", { serviceSingular: activeTerminology().serviceSingular.toLowerCase() })
        : t("No credits left")
      : "";
  const linesTotal = basketTotal(lines);
  // Products are added *to* whatever opened the modal, not instead of it - a
  // lesson card with a glove rung up owes the lesson plus the glove.
  const baseAmount = context.amount > 0 ? context.amount : 0;
  const listedAmount = lines.length ? round2((context.listedAmount ?? 0) + linesTotal) : context.listedAmount;
  const amountChanged = listedAmount !== null && amountValid && Math.abs(amount - listedAmount) > 0.005;

  const productMatches = useMemo(() => {
    const needle = productSearch.trim().toLowerCase();
    // Packages belong here as well as on the shelf: a customer in for a lesson
    // buying a block of them is the most ordinary way one gets sold, and until
    // now this picker filtered them out, so the only route was the counter.
    //
    // Unshown by default though -- with no search this is the "add a glove"
    // shortcut, and a package is not an impulse buy.
    const sellable = products.filter(
      (product) => (product.kind === "product" || product.kind === "package") && product.active !== false,
    );
    if (!needle) return sellable.filter((product) => product.kind === "product").slice(0, 6);
    return sellable
      .filter((product) =>
        [product.name, product.sku, product.supplier]
          .filter(Boolean)
          .some((field) => String(field).toLowerCase().includes(needle)),
      )
      .slice(0, 8);
  }, [products, productSearch]);

  // With nothing on the order yet (a free-form sale), what it is for is the
  // first thing to type, so the description sits in the order itself. Once a
  // lesson or a product names the sale it moves under the extras row.
  const describeInline = !context.description && !lines.length;
  const extrasSummary = [
    !passId && coupon ? coupon.code : "",
    note.trim() ? t("Note") : "",
    !describeInline && descriptionTouched.current ? t("Receipt text") : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const ctaHint = passId || payByCoupon
    ? ""
    : selectedMethod?.kind === "clarity_pay"
      ? tapToPay.ready
        ? onAndroid()
          ? t("Customer taps their card on this phone. The QR is there if they'd rather.")
          : t("Customer taps their card on this iPhone. The QR is there if they'd rather.")
        : t("Shows a QR code the customer scans to pay.")
      : selectedMethod && isOnAccount(selectedMethod)
        ? t("Saved as a draft invoice, to email now or later and be paid then.")
        : "";

  const qrMarkup = useMemo(() => (checkoutUrl ? renderQrSvg(checkoutUrl) : ""), [checkoutUrl]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch("/api/billing/pos/payment-methods", {
          credentials: "same-origin",
          cache: "no-store",
        });
        if (!response.ok) throw new Error(t("Could not load payment methods."));
        const data = (await response.json()) as { paymentMethods?: PosPaymentMethod[] };
        if (cancelled) return;
        const active = (data.paymentMethods || []).filter((method) => method.active);
        setMethods(active);
        // The pass method is never picked from the grid -- it is what the Use
        // pass block selects -- so it is not offered as a way to pay by hand.
        // Choosing it without a pass would write a $0 sale settled by nothing.
        setMethodId(
          (current) => current || active.find((method) => method.kind !== "pass" && method.kind !== "coupon")?.id || "",
        );
      } catch (loadError) {
        if (!cancelled) setError(loadError instanceof Error ? loadError.message : t("Could not load payment methods."));
      } finally {
        if (!cancelled) setMethodsLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // What this customer could pay with instead of money. The server decides
  // which passes cover this service -- the till is not allowed an opinion about
  // what a credit may buy.
  useEffect(() => {
    const personId = context.customerId || "";
    if (!personId) return;
    const forLesson = Boolean(context.bookingId && context.serviceId);
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch(
          forLesson
            ? `/api/passes?personId=${encodeURIComponent(personId)}&serviceId=${encodeURIComponent(context.serviceId || "")}`
            : `/api/passes?personId=${encodeURIComponent(personId)}&balance=1`,
          { credentials: "same-origin", cache: "no-store" },
        );
        if (!response.ok) throw new Error();
        const data = (await response.json()) as {
          options?: PassOption[];
          passes?: { status: string; creditsAvailable: number }[];
        };
        if (cancelled) return;
        setPassOptions(forLesson && Array.isArray(data.options) ? data.options : []);
        setPassBalance(spendableCredits(data.passes));
      } catch {
        // Paying by any other method still works, but say so rather than leave
        // a Pass button with nothing behind it.
        if (!cancelled) setError(t("Could not load their passes. Pay another way or reopen the checkout."));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [context.customerId, context.bookingId, context.serviceId]);

  // Products are optional to the flow, so a failed load leaves the picker empty
  // rather than blocking a sale that may not involve any stock at all.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch("/api/billing/products", { credentials: "same-origin", cache: "no-store" });
        if (!response.ok) return;
        const data = (await response.json()) as { products?: BillingCatalogItem[] };
        if (!cancelled) setProducts(Array.isArray(data.products) ? data.products : []);
      } catch {
        // No products picker this time; the amount field still works.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Ringing an item up rewrites the amount. Anything typed afterwards stays put
  // until the basket changes again - that is how a counter discount is given.
  // The description follows the basket the same way, until someone types their
  // own, at which point it is theirs and we stop touching it.
  function applyLines(next: BasketLine[]) {
    setLines(next);
    const total = round2(baseAmount + basketTotal(next));
    setAmountInput(total > 0 ? String(total) : "");
    if (!descriptionTouched.current) {
      setDescription([context.description, describeBasket(next)].filter(Boolean).join(", "));
    }
  }

  // Poll Stripe while the QR is on screen. The hook holds both callbacks in refs
  // - onCompleted is a plain function from App.tsx and gets a new identity on
  // every App render, which would otherwise rebuild the interval every few
  // seconds and reset the timeout clock.
  const checkPaymentNow = usePosPaymentPoll(
    stage === "qr" ? transaction?.id || "" : "",
    (paid) => {
      setError("");
      setTransaction(paid);
      setStage("done");
      onCompleted(paid);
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

  function releaseCoupon() {
    setCoupon(null);
    setCouponApplied(false);
    setPayByCoupon(false);
    setConfirmingCoupon(false);
  }

  async function takePayment() {
    // Paying with a pass swaps the method out from under the grid: the sale is
    // recorded against the Pass method, not whatever was highlighted before.
    // A coupon that covers the whole sale does the same with the Coupon method.
    const passMethod = methods.find((method) => method.kind === "pass") || null;
    if (payByCoupon && coupon && !couponCovers) {
      // Not enough on it: confirm before anything is recorded.
      setExtrasOpen(true);
      setConfirmingCoupon(true);
      return;
    }
    const payingMethod = passId ? passMethod : payByCoupon ? couponMethod : selectedMethod;
    if (passId && !passMethod) {
      setError(t("This account has no Pass payment method yet. Reopen the checkout and try again."));
      return;
    }
    if (payByCoupon && !couponMethod) {
      setError(t("This account has no Coupon payment method yet. Reopen the checkout and try again."));
      return;
    }
    const spendCoupon = !passId && Boolean(coupon) && (payByCoupon || couponApplied);
    if (!payingMethod) {
      setError(t("Choose a payment method."));
      return;
    }
    if (!description.trim()) {
      if (!describeInline) setExtrasOpen(true);
      setError(t("Add a description so the receipt makes sense later."));
      return;
    }
    if (!amountValid) {
      setEditingAmount(true);
      setError(t("Enter an amount greater than zero."));
      return;
    }
    if (isOnAccount(payingMethod)) {
      void putOnAccount();
      return;
    }
    setBusy(true);
    setError("");
    try {
      // If the sale was already created and only the Stripe step failed, reuse
      // it. Pressing Charge again must not mint a second receipt number.
      //
      // The response carries more than the sale: ringing a package up issues a
      // pass, and the coach should hear that from the till rather than find out
      // later on the client's profile.
      const created = transaction
        ? null
        : ((await postPosJson("/api/billing/pos/transactions", {
            description: description.trim(),
            amount,
            listedAmount,
            items: lines.map((line) => ({
              productId: line.productId,
              quantity: line.quantity,
              unitPrice: line.unitPrice,
            })),
            currency,
            paymentMethodId: payingMethod.id,
            couponId: spendCoupon ? coupon?.id || "" : "",
            couponAmount: spendCoupon ? couponAmount : 0,
            passId,
            serviceId: context.serviceId || "",
            customerId: context.customerId || "",
            customerName: customerName.trim(),
            customerEmail: customerEmail.trim(),
            bookingId: context.bookingId || "",
            source: context.source,
            note: note.trim(),
          })) as { transaction?: PosTransaction; issuedPasses?: string[] });

      const sale = transaction || created?.transaction;
      if (!sale) throw new Error(t("Payment could not be recorded."));
      setTransaction(sale);
      onCompleted(sale);
      if (spendCoupon) couponBook.reload();
      if (created?.issuedPasses?.length) {
        onToast(
          created.issuedPasses.length === 1
            ? t("{issuedPasses} added to their profile.", { issuedPasses: created.issuedPasses[0] })
            : t("{issuedPasses} added to their profile.", { issuedPasses: created.issuedPasses.join(", ") }),
        );
      }

      if (payingMethod.kind !== "clarity_pay") {
        setStage("done");
        return;
      }
      if (tapToPay.ready) {
        setStage("tap");
        return;
      }
      await showQr(sale);
    } catch (paymentError) {
      setError(paymentError instanceof Error ? paymentError.message : t("Payment could not be recorded."));
    } finally {
      setBusy(false);
    }
  }

  // On account: the money is owed, so the sale is saved onto the invoice list
  // as a draft rather than recorded here. The done screen offers to email it,
  // which is what makes it sent.
  async function putOnAccount() {
    if (!customerName.trim()) {
      setEditingCustomer(true);
      setError(t("Add the customer first - an invoice is addressed to someone."));
      return;
    }
    const catalogItem = (productId: string) => products.find((product) => product.id === productId);
    if (lines.some((line) => catalogItem(line.productId)?.isVoucher === true)) {
      setError(t("Gift vouchers can't be invoiced - take payment for them at the till."));
      return;
    }
    if (coupon) {
      setError(t("Remove the coupon first - it can only be spent on a sale paid at the till."));
      return;
    }
    const items: TillInvoiceLine[] = lines.map((line) => {
      const item = catalogItem(line.productId);
      return {
        // A package keeps its lesson-type id so paying the invoice issues the credits.
        sourceType: "product",
        sourceId: item?.sourceServiceId || line.productId,
        description: line.name,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        taxRate: Number(item?.taxRate ?? taxRate) || 0,
      };
    });
    // Whatever the products don't account for is the lesson (or the free-form
    // sale). A total typed below the products comes off as a discount.
    const rest = round2(amount - linesTotal);
    if (context.bookingId || context.description || !lines.length || rest > 0) {
      items.unshift({
        // Linked to the booking, which is what marks the lesson invoiced.
        sourceType: context.bookingId ? "booking" : "manual",
        sourceId: context.bookingId || "",
        description: context.description || description.trim(),
        quantity: 1,
        unitPrice: Math.max(0, rest),
        taxRate,
      });
    }
    setBusy(true);
    setError("");
    try {
      const created = await createTillInvoice({
        customerId: context.customerId || "",
        customerName,
        customerEmail,
        dueDate: localDateValue(paymentTermsDays),
        currency,
        items,
        discountAmount: Math.max(0, -rest),
      });
      setInvoice(created);
      setStage("onAccount");
      onInvoiceSaved({
        id: created.id,
        invoiceNumber: created.invoiceNumber,
        bookingIds: context.bookingId ? [context.bookingId] : [],
      });
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : t("Could not save the invoice."));
    } finally {
      setBusy(false);
    }
  }

  // The QR for a pending Clarity Pay sale. Also the way out of Tap to Pay: the
  // server stands the tap down first, so the customer can only pay one way.
  // `afterpay` opens the customer's phone straight on Afterpay instead of on
  // Stripe's list of ways to pay. The server closes any earlier QR first.
  async function showQr(sale: PosTransaction, afterpay = false) {
    const checkout = (await postPosJson(
      `/api/billing/pos/transactions/${encodeURIComponent(sale.id)}/checkout`,
      afterpay ? { method: "afterpay" } : {},
    )) as { url?: string };
    if (!checkout.url) throw new Error(t("Stripe did not return a checkout link."));
    setCheckoutUrl(checkout.url);
    setQrAfterpay(afterpay);
    setStage("qr");
  }

  async function switchQr(afterpay: boolean) {
    if (!transaction) return;
    setBusy(true);
    setError("");
    try {
      await showQr(transaction, afterpay);
    } catch (qrError) {
      setError(qrError instanceof Error ? qrError.message : t("Could not show the QR."));
    } finally {
      setBusy(false);
    }
  }

  async function switchToQr() {
    if (!transaction) return;
    setBusy(true);
    setError("");
    try {
      await showQr(transaction);
    } catch (qrError) {
      setError(qrError instanceof Error ? qrError.message : t("Could not show the QR."));
    } finally {
      setBusy(false);
    }
  }

  function tapPaid(paid: Extract<TapState, { kind: "succeeded" }>) {
    setTransaction(paid.transaction);
    setTenders(paid.tenders);
    setStage("done");
    onCompleted(paid.transaction);
    if (paid.issuedPasses.length) onToast(t("{issuedPasses} added to their profile.", { issuedPasses: paid.issuedPasses.join(", ") }));
  }

  // Abandoning a Clarity Pay sale voids the pending record rather than leaving
  // an orphan in the transaction list.
  async function cancelPendingSale() {
    if (!transaction) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/billing/pos/transactions/${encodeURIComponent(transaction.id)}`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "void" }),
      });
      const data = (await response.json().catch(() => null)) as { transaction?: PosTransaction; message?: string } | null;
      if (!response.ok) {
        // Refused because a card is paying for it right now, or just did.
        // Stay open so the coach sees how it ends.
        setError(data?.message || t("Could not cancel the sale."));
        setBusy(false);
        // The usual reason is that the customer's phone payment has just gone
        // through and the server settled the sale instead: show it as paid.
        void checkPaymentNow();
        return;
      }
      if (data?.transaction) onCompleted(data.transaction);
      onToast(t("{receiptNumber} cancelled.", { receiptNumber: transaction.receiptNumber }));
    } catch {
      onToast(t("Could not cancel the sale - check the POS list."));
    }
    setBusy(false);
    onClose();
  }

  // A Clarity Pay sale that never cleared has to be voided on the way out,
  // otherwise a pending row and a live Stripe session are left behind with
  // nothing watching them. This covers both walking away from the QR and
  // abandoning after the Stripe step failed.
  const abandonable =
    Boolean(transaction) && transaction?.status === "pending" && transaction?.paymentMethodKind === "clarity_pay";

  function closeModal() {
    // Never while a card may be mid-charge.
    if (stage === "tap" && tapIsBusy(tapState)) return;
    if (abandonable) {
      void cancelPendingSale();
      return;
    }
    onClose();
  }

  const heading =
    stage === "onAccount" ? t("Saved as an invoice") : stage === "done" ? t("Payment recorded") : stage === "qr" || stage === "tap" ? t("Waiting for payment") : t("Checkout");

  // Backdrop dismissal is disabled while the QR is up so a stray tap on a till
  // screen can't void a payment the customer is mid-way through.
  return (
    <div className="details-overlay" role="presentation" onPointerDown={stage === "qr" || stage === "tap" ? undefined : closeModal}>
      <aside
        className="details-panel details-modal pos-checkout-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="pos-checkout-title"
        onPointerDown={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === "Escape") closeModal();
        }}
      >
        <div className="pos-checkout-head">
          <h2 id="pos-checkout-title">{heading}</h2>
          <button className="icon-button small" onClick={closeModal} type="button" aria-label={t("Close checkout")}>
            <X size={17} />
          </button>
        </div>

        {error && <p className="pos-error">{error}</p>}

        {stage === "form" && (
          <>
            {/* Who is paying. On a lesson this is already known, so it reads as
                one line and only turns into fields when someone asks to change it. */}
            {editingCustomer ? (
              <div className="settings-field-row pos-customer-edit">
                <div className="settings-field">
                  <label htmlFor="pos-customer-name">{t("Customer")}</label>
                  <input
                    id="pos-customer-name"
                    value={customerName}
                    onChange={(event) => setCustomerName(event.target.value)}
                    placeholder={t("Optional")}
                    autoFocus
                  />
                </div>
                <div className="settings-field">
                  <label htmlFor="pos-customer-email">{t("Email")}</label>
                  <input
                    id="pos-customer-email"
                    type="email"
                    value={customerEmail}
                    onChange={(event) => setCustomerEmail(event.target.value)}
                    placeholder={t("Optional")}
                  />
                </div>
              </div>
            ) : customerName.trim() || customerEmail.trim() ? (
              <div className="pos-customer">
                <span className="pos-customer-initials" aria-hidden="true">
                  {initialsOf(customerName || customerEmail)}
                </span>
                <span className="pos-customer-text">
                  <strong>{customerName.trim() || customerEmail.trim()}</strong>
                  {customerName.trim() && customerEmail.trim() && <em>{customerEmail.trim()}</em>}
                </span>
                <button className="pos-text-button" onClick={() => setEditingCustomer(true)} type="button">{t("Change")}</button>
              </div>
            ) : (
              <button className="pos-text-button pos-add-customer" onClick={() => setEditingCustomer(true)} type="button">
                <Plus size={14} />{" "}{t("Add customer")}</button>
            )}

            {/* The order: what opened the checkout, anything rung up on top of
                it, and the total. Search and the amount field stay folded away
                until they are wanted. */}
            <div className="pos-order">
              {context.description ? (
                <div className="pos-order-line">
                  <span className="pos-order-name">
                    <strong>{context.serviceName || context.description}</strong>
                    {context.serviceName && customerName.trim() && <em>{customerName.trim()}</em>}
                  </span>
                  {baseAmount > 0 && <strong className="pos-order-price">{formatMoney(baseAmount, currency)}</strong>}
                </div>
              ) : (
                describeInline && (
                  <div className="settings-field pos-order-describe">
                    <label htmlFor="pos-description">{t("What is being paid for")}</label>
                    <input
                      id="pos-description"
                      value={description}
                      onChange={(event) => {
                        descriptionTouched.current = true;
                        setDescription(event.target.value);
                      }}
                      placeholder={t("e.g. Club fitting")}
                    />
                  </div>
                )
              )}

              {lines.map((line) => (
                <div key={line.productId} className="pos-order-line">
                  <span className="pos-order-name">
                    <strong>{line.name}</strong>
                    <em>{t("{unitPrice} each", { unitPrice: formatMoney(line.unitPrice, currency) })}</em>
                  </span>
                  <div className="pos-basket-qty">
                    <button
                      className="icon-button small"
                      onClick={() => applyLines(setBasketQuantity(lines, line.productId, line.quantity - 1))}
                      type="button"
                      aria-label={t("One fewer {name}", { name: line.name })}
                    >
                      <Minus size={14} />
                    </button>
                    <b>{line.quantity}</b>
                    <button
                      className="icon-button small"
                      onClick={() => applyLines(setBasketQuantity(lines, line.productId, line.quantity + 1))}
                      type="button"
                      aria-label={t("One more {name}", { name: line.name })}
                    >
                      <Plus size={14} />
                    </button>
                  </div>
                  <strong className="pos-order-price">{formatMoney(lineTotal(line), currency)}</strong>
                  <button
                    className="icon-button small"
                    onClick={() => applyLines(setBasketQuantity(lines, line.productId, 0))}
                    type="button"
                    aria-label={t("Remove {name}", { name: line.name })}
                  >
                    <X size={14} />
                  </button>
                </div>
              ))}

              {searchOpen ? (
                <div className="pos-order-search">
                  <div className="pos-order-search-bar">
                    <input
                      aria-label={t("Search products and packages")}
                      value={productSearch}
                      onChange={(event) => setProductSearch(event.target.value)}
                      placeholder={t("Search products and packages")}
                      autoFocus
                    />
                    <button
                      className="pos-text-button"
                      onClick={() => {
                        setSearchOpen(false);
                        setProductSearch("");
                      }}
                      type="button"
                    >{t("Done")}</button>
                  </div>
                  <div className="pos-product-options">
                    {productMatches.map((product) => (
                      <button
                        key={product.id}
                        className="pos-product-option"
                        onClick={() => {
                          applyLines(addToBasket(lines, product));
                          setSearchOpen(false);
                          setProductSearch("");
                        }}
                        type="button"
                      >
                        <span>
                          {product.name}
                          {product.kind === "package" && <ClarityPassesCredits size={12} />}
                          {isLowStock(product) && <AlertTriangle size={12} />}
                        </span>
                        <em>
                          {catalogItemTag(product) ? `${catalogItemTag(product)} - ` : ""}
                          {formatMoney(product.price, currency)}
                          {product.trackStock ? t(" - {value} left", { value: product.stockLevel ?? 0 }) : ""}
                        </em>
                      </button>
                    ))}
                    {!productMatches.length && (
                      <p className="field-help">
                        {productSearch.trim()
                          ? t("Nothing matches that. Packages are found by name -- try the package's own name.")
                          : t("Nothing on the shelf yet? Add items under Billing > Products > New Product.")}
                      </p>
                    )}
                  </div>
                </div>
              ) : (
                <button className="pos-order-add" onClick={() => setSearchOpen(true)} type="button">
                  <Plus size={15} />{" "}{t("Add product or package")}</button>
              )}

              <div className="pos-order-total">
                <span className="pos-order-total-label">{t("Total")}{amountChanged && listedAmount !== null && (
                    <button
                      className="pos-text-button"
                      type="button"
                      onClick={() => setAmountInput(String(listedAmount))}
                    >
                      <RotateCcw size={12} />{" "}{t("Reset to {listedAmount}", { listedAmount: formatMoney(listedAmount, currency) })}</button>
                  )}
                </span>
                {editingAmount ? (
                  <input
                    className="pos-order-amount"
                    aria-label={t("Amount")}
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="0.01"
                    value={amountInput}
                    onChange={(event) => setAmountInput(event.target.value)}
                    onBlur={() => {
                      if (amountValid) setEditingAmount(false);
                    }}
                    autoFocus={context.amount > 0}
                    placeholder="0.00"
                  />
                ) : (
                  <button
                    className="pos-order-amount-button"
                    type="button"
                    onClick={() => setEditingAmount(true)}
                    aria-label={t("Total {value}. Change amount", { value: amountValid ? formatMoney(amount, currency) : "" })}
                  >
                    {amountValid ? formatMoney(amount, currency) : t("Set amount")}
                    <Pencil size={13} />
                  </button>
                )}
              </div>
              {appliedCoupon > 0 && (
                <div className="pos-order-coupon">
                  <span>{t("Coupon")}{" "}{coupon?.code}</span>
                  <span>{t("-{appliedCoupon} · {dueNow} due", { appliedCoupon: formatMoney(appliedCoupon, currency), dueNow: formatMoney(dueNow, currency) })}</span>
                </div>
              )}
            </div>

            <div className="pos-pay">
              <span className="pos-section-label">
                {payingByPass ? t("Paying with a pass") : appliedCoupon > 0 ? t("Remaining {dueNow} paid by", { dueNow: formatMoney(dueNow, currency) }) : t("Pay with")}
              </span>

              {!methodsLoaded && <Loading what={t("payment methods")} className="field-help" />}
              {methodsLoaded && !methods.length && (
                <p className="field-help">{t("No payment methods yet - add one under Billing > Settings.")}</p>
              )}
              <div className="pos-method-grid">
                {/* Passes are a way to pay like any other, with the customer's
                    spendable credits on the corner so nobody has to open their
                    profile to find out whether they have any left. */}
                {context.customerId && methods.some((method) => method.kind === "pass") && (
                  <button
                    type="button"
                    className={`pos-method-button pos-method-pass${payingByPass ? " active" : ""}`}
                    disabled={Boolean(passUnavailableReason)}
                    title={passUnavailableReason || undefined}
                    aria-pressed={payingByPass}
                    aria-label={
                      passBadge === null
                        ? t("Pass")
                        : passBadge === 1
                          ? t("Pass, 1 credit available")
                          : t("Pass, {count} credits available", { count: passBadge })
                    }
                    onClick={() => {
                      setPayingByPass(true);
                      // The one that would be spent anyway is preselected: a
                      // matching entitlement before balance, as the server orders them.
                      setPassId((current) =>
                        usablePassOptions.some((option) => option.passId === current)
                          ? current
                          : (usablePassOptions.find((option) => option.paymentKind === "native") || usablePassOptions[0])?.passId || "",
                      );
                      // A lesson is settled by a pass or by money, not both.
                      releaseCoupon();
                    }}
                  >
                    <span className="pos-method-pass-name">
                      <ClarityPassesCredits size={14} />
                      {t("Pass")}
                    </span>
                    {passUnavailableReason || passCoverageNote ? (
                      <span className="pos-method-tag">{passUnavailableReason || passCoverageNote}</span>
                    ) : null}
                    {passBadge !== null && (
                      <span className={`pos-method-badge${passBadge === 0 ? " is-empty" : ""}`} aria-hidden="true">
                        {passBadge > 99 ? "99+" : passBadge}
                      </span>
                    )}
                  </button>
                )}
                {coupon && !couponApplied && !payingByPass && couponAmount > 0 && (
                  <button
                    type="button"
                    className={`pos-method-button${payByCoupon ? " active" : ""}`}
                    onClick={() => {
                      setPayByCoupon(true);
                      setConfirmingCoupon(false);
                    }}
                  >
                    <span>{t("Coupon")}</span>
                    <span className="pos-method-tag">{coupon.code}</span>
                  </button>
                )}
                {methods.filter((method) => method.kind !== "pass" && method.kind !== "coupon").map((method) => (
                  <button
                    key={method.id}
                    type="button"
                    className={`pos-method-button${method.id === methodId && !payingByPass && !payByCoupon ? " active" : ""}`}
                    onClick={() => {
                      setPayingByPass(false);
                      setPassId("");
                      setPayByCoupon(false);
                      setConfirmingCoupon(false);
                      setMethodId(method.id);
                    }}
                  >
                    <span>{method.name}</span>
                    {method.kind === "clarity_pay" ? (
                      <span className="pos-method-tag">{t("Card / QR")}</span>
                    ) : (
                      !method.settlesImmediately && <span className="pos-method-tag">{t("Owed")}</span>
                    )}
                  </button>
                ))}
              </div>

              {payingByPass && passOptions.length > 0 && (
                <div className="pos-pass-list">
                  {passOptions.map((option) => (
                    <button
                      key={option.passId}
                      type="button"
                      className={`pos-pass-option${option.passId === passId ? " active" : ""}`}
                      disabled={!option.covered}
                      aria-pressed={option.passId === passId}
                      onClick={() => setPassId(option.passId)}
                    >
                      <span className="pos-pass-name">
                        <ClarityPassesCredits size={15} />
                        {option.name}
                      </span>
                      <span className="pos-pass-meta">
                        {option.covered
                          ? (option.paymentKind === "cross_redemption"
                              ? t("Use Clarity balance · {amount} available", { amount: formatMoney(option.availableValueCents / 100, option.currency || currency) })
                              : t("{available} of {allocated} left", { available: option.creditsAvailable, allocated: option.creditsAllocated })) +
                            (option.nextExpiry
                              ? t(" · expires {date}", { date: new Date(option.nextExpiry).toLocaleDateString(readerLocale(), {
                                  day: "numeric",
                                  month: "short",
                                  year: "numeric",
                                }) })
                              : "")
                          : option.reason}
                      </span>
                    </button>
                  ))}
                  {!usablePassOptions.length ? (
                    <p className="field-help">
                      {t("None of their passes covers this {serviceSingular}. Change what a pass covers from the Passes tab on their profile, or pay another way.", { serviceSingular: activeTerminology().serviceSingular.toLowerCase() })}
                    </p>
                  ) : null}
                  {passId ? (
                    <p className="field-help">
                      {selectedPassOption?.paymentKind === "cross_redemption" ? (
                        <>{(selectedPassOption.remainingCreditsAfter ?? 0) === 1 ? t("Using balance will leave 1 whole entitlement") : t("Using balance will leave {count} whole entitlements", { count: selectedPassOption.remainingCreditsAfter ?? 0 })}
                          {selectedPassOption.residualValueCentsAfter
                            ? t(" and {value} credit", { value: formatMoney(selectedPassOption.residualValueCentsAfter / 100, selectedPassOption.currency || currency) })
                            : ""}
                          .
                        </>
                      ) : (
                        <>{t("One native entitlement will be used. Flexible credit stays untouched.")}</>
                      )}
                    </p>
                  ) : null}
                </div>
              )}
            </div>

            {/* Everything a sale rarely needs, folded into one row. The row says
                what is set inside it so nothing hides unnoticed. */}
            <div className="pos-extras">
              <button
                className="pos-extras-toggle"
                type="button"
                aria-expanded={extrasOpen}
                aria-controls="pos-extras-body"
                onClick={() => setExtrasOpen((current) => !current)}
              >
                <span>{passId ? t("Note & receipt text") : t("Coupon, note & receipt text")}</span>
                <em>{extrasOpen ? "" : extrasSummary || t("Optional")}</em>
                {extrasOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
              </button>
              {extrasOpen && (
                <div className="pos-extras-body" id="pos-extras-body">
                  {!passId && (
                    <div className="settings-field">
                      <label>{t("Coupon")}</label>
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
                          setPayByCoupon(false);
                        }}
                        onRelease={releaseCoupon}
                        disabled={busy}
                      />
                      {confirmingCoupon && coupon && (
                        <div className="pos-coupon-confirm">
                          <p>{t("{code} has {remainingValue} on it, which covers {couponAmount} of {amount}. Put it down as paid credit and choose how the remaining {value} is paid?", { code: coupon.code, remainingValue: formatMoney(coupon.remainingValue, coupon.currency), couponAmount: formatMoney(couponAmount, currency), amount: formatMoney(amount, currency), value: formatMoney(amount - couponAmount, currency) })}</p>
                          <div className="panel-actions">
                            <button className="outline-button" onClick={() => setConfirmingCoupon(false)} type="button">{t("Back")}</button>
                            <button
                              className="primary-button"
                              onClick={() => {
                                setCouponApplied(true);
                                setPayByCoupon(false);
                                setConfirmingCoupon(false);
                              }}
                              type="button"
                            >{t("Use {couponAmount} credit", { couponAmount: formatMoney(couponAmount, currency) })}</button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {!describeInline && (
                    <div className="settings-field">
                      <label htmlFor="pos-description">{t("Receipt description")}</label>
                      <input
                        id="pos-description"
                        value={description}
                        onChange={(event) => {
                          descriptionTouched.current = true;
                          setDescription(event.target.value);
                        }}
                        placeholder={t("What is being paid for")}
                      />
                    </div>
                  )}

                  <div className="settings-field">
                    <label htmlFor="pos-note">{t("Note")}</label>
                    <input
                      id="pos-note"
                      value={note}
                      onChange={(event) => setNote(event.target.value)}
                      placeholder={t("Optional - shows on the POS list only")}
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="pos-checkout-footer">
              <button
                className="primary-button"
                disabled={busy || confirmingCoupon || (payingByPass ? !passId : !selectedMethod && !payByCoupon)}
                onClick={takePayment}
                type="button"
              >
                {busy
                  ? t("Working...")
                  : passId
                    ? t("Use pass")
                    : payByCoupon
                      ? couponCovers
                        ? t("Pay {amount} with coupon", { amount: formatMoney(amount, currency) })
                        : t("Pay with coupon")
                      : selectedMethod?.kind === "clarity_pay"
                        ? amountValid
                          ? tapToPay.ready
                            ? onAndroid()
                              ? `Tap to Pay · ${formatMoney(dueNow, currency)}`
                              : t("Tap to Pay on iPhone · {amount}", { amount: formatMoney(dueNow, currency) })
                            : t("Charge {amount}", { amount: formatMoney(dueNow, currency) })
                          : tapToPay.ready
                            ? tapToPayName()
                            : t("Charge")
                        : selectedMethod && isOnAccount(selectedMethod)
                          ? amountValid
                            ? t("Invoice {amount}", { amount: formatMoney(dueNow, currency) })
                            : t("Save as invoice")
                          : amountValid
                            ? t("Record {amount}", { amount: formatMoney(dueNow, currency) })
                            : t("Record payment")}
              </button>
              {ctaHint && <p className="field-help">{ctaHint}</p>}
            </div>
          </>
        )}

        {stage === "tap" && transaction && tapToPay.ready && (
          <>
            <p className="muted">
              {transaction.customerName ? `${transaction.customerName} - ` : ""}
              {transaction.receiptNumber}
            </p>
            {(transaction.couponAmount ?? 0) > 0 && (
              <p className="field-help">{t("{amount}, less {value} on a voucher.", { amount: formatMoney(transaction.amount, transaction.currency), value: formatMoney(transaction.couponAmount ?? 0, transaction.currency) })}</p>
            )}
            <TerminalPayment
              transactionId={transaction.id}
              amount={remainingAfterCoupon(transaction.amount, transaction.couponAmount ?? 0)}
              currency={transaction.currency}
              status={tapToPay.status}
              formatMoney={formatMoney}
              onPaid={tapPaid}
              onShowQr={switchToQr}
              onCancelSale={cancelPendingSale}
              onStateChange={setTapState}
            />
          </>
        )}

        {stage === "qr" && transaction && (
          <>
            <p className="muted">
              {formatMoney(remainingAfterCoupon(transaction.amount, transaction.couponAmount ?? 0), transaction.currency)} -{" "}
              {transaction.receiptNumber}
            </p>
            <p className="field-help">
              {qrAfterpay
                ? t("Customer scans this and signs in to Afterpay on their own phone. This screen updates on its own the moment it clears.")
                : t("Customer scans this with their phone camera and pays with Apple Pay, Google Pay or a card. This screen updates on its own the moment it clears.")}
            </p>
            {qrMarkup && <div className="pos-qr" aria-label={t("Payment QR code")} dangerouslySetInnerHTML={{ __html: qrMarkup }} />}
            <div className="panel-actions">
              <button className="outline-button" disabled={busy} onClick={cancelPendingSale} type="button">{t("Cancel sale")}</button>
              <button className="outline-button" disabled={busy || checkingPayment} onClick={() => void checkAgain()} type="button">
                <RotateCcw size={15} />{" "}{t("Check again")}</button>
              <button className="outline-button" disabled={busy} onClick={() => void switchQr(!qrAfterpay)} type="button">
                {qrAfterpay ? t("Card QR instead") : t("Afterpay QR instead")}</button>
              <a className="outline-button" href={checkoutUrl} target="_blank" rel="noreferrer noopener">
                <ExternalLink size={15} />{" "}{t("Pay on this device")}</a>
              {tapToPay.ready && (
                <button className="outline-button" disabled={busy} onClick={() => setStage("tap")} type="button">{tapToPayName()}</button>
              )}
            </div>
          </>
        )}

        {stage === "done" && transaction && (
          <>
            <div className="pos-done">
              <Check size={22} />
              <div>
                <strong>{formatMoney(transaction.amount, transaction.currency)}</strong>
                <span>
                  {transaction.paymentMethodName} - {transaction.receiptNumber}
                </span>
              </div>
            </div>
            {tenders.length > 0 ? (
              <ul className="pos-tenders">
                {tenders.map((tender) => (
                  <li key={`${tender.kind}-${tender.channel}`}>
                    <span>{tenderLabel(tender)}</span>
                    <span>{formatMoney(tender.amount, tender.currency || transaction.currency)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              (transaction.couponAmount ?? 0) > 0 && (
                <p className="field-help">{t("{value} of it paid by coupon", { value: formatMoney(transaction.couponAmount ?? 0, transaction.currency) })}{coupon ? ` ${coupon.code}` : ""}.
                </p>
              )
            )}
            <ReceiptEmailPrompt
              key={transaction.id}
              target={{ kind: "receipt", transactionId: transaction.id }}
              email={customerEmail.trim() || transaction.customerEmail || ""}
              clientId={context.customerId || ""}
              clientName={customerName.trim()}
              onClientEmailSaved={onClientEmailSaved}
            />
            <div className="panel-actions">
              <button className="primary-button" onClick={onClose} type="button">{t("Done")}</button>
            </div>
          </>
        )}

        {stage === "onAccount" && invoice && (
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
                includePaymentLink: methods.some((method) => method.kind === "clarity_pay"),
              }}
              email={customerEmail.trim()}
              clientId={context.customerId || ""}
              clientName={customerName.trim()}
            />
            <div className="panel-actions">
              <button className="primary-button" onClick={onClose} type="button">{t("Done")}</button>
            </div>
          </>
        )}
      </aside>
    </div>
  );
}
