// What the booker sees once their booking is made: the booking, each friend
// on a group booking with a way to send them their invite, and paying -- now
// or on the day. The booking is already made by the time this shows; nothing
// here can unmake it, and nothing here is required. The booker chose how to
// pay before confirming (booking.payment): paying now, the Stripe page is
// already open and this screen waits on it; on the day, it says so, and the
// choice can still be changed here.
import { useEffect, useRef, useState } from "react";
import { Check, Mail, Share2, X } from "lucide-react";
import { apiFetch } from "../auth/apiFetch";
import { quotedMoney as money, type Account } from "./BookingFrame";
import { t, tn } from "../../lib/i18n";

export type ConfirmedFriend = { id: string; name: string; url: string };
export type ConfirmedGroup = { payment: "booker" | "split"; total: number; attendees: ConfirmedFriend[] };
/**
 * How the booker chose to pay before confirming. "now" with a payUrl is a
 * Stripe page already open for this booking; with `paid`, Stripe said it was
 * already settled; with `error`, the payment could not be started and the
 * booker is told, with the Pay button there to try again. "voucher" carries
 * the gift voucher code they booked with: `voucher` is what it pays, when the
 * server has said, and `paid` means it covered the lesson and has been used.
 */
export type ConfirmedPayment = { choice: "now" | "day" | "voucher"; payUrl?: string; checkoutId?: string; paid?: boolean; error?: string; voucherCode?: string; voucher?: VoucherQuote };
/** What a gift voucher would pay of this lesson, before it is used. */
export type VoucherQuote = { code: string; pays: number; rest: number; coversLesson: boolean; left: number; cardForRest: boolean };
export type ConfirmedBooking = {
  appointmentId: string;
  /** What the screen acts with. Empty if the server could not issue one: then there is nothing to send with. */
  token: string;
  lessonName: string;
  when: string;
  business: string;
  booker: { name: string; email: string };
  group: ConfirmedGroup | null;
  /** What the booker pays if they pay online. 0: nothing to pay (a free lesson). */
  amountDue: number;
  /** The lesson's price as the page quotes it, for a private lesson. */
  priceLabel: string;
  payment?: ConfirmedPayment | null;
};

type Invite = { method: "email" | "link"; email?: string };
/** A package that covers this lesson: buying it pays for this booking with its first credit. */
type PackageOffer = { serviceId: string; name: string; price: number; credits: number; expiryMonths: number | null; includes: string[]; saving: number };
const VALID_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function initial(name: string) {
  return (name.trim()[0] || "?").toUpperCase();
}

export function BookingConfirmed({ booking, account, onlinePayments, api, onBookAnother, onDone }: {
  booking: ConfirmedBooking;
  account: Account;
  onlinePayments: boolean;
  api: (path: string) => string;
  onBookAnother: () => void;
  onDone?: () => void;
}) {
  const group = booking.group;
  const split = group?.payment === "split";
  const size = group ? group.attendees.length + 1 : 1;
  const share = group && size ? Math.round((group.total / size) * 100) / 100 : 0;
  const bookerFirst = booking.booker.name.trim().split(/\s+/)[0] || t("Your friend");

  const [invites, setInvites] = useState<Record<string, Invite>>({});
  const [openId, setOpenId] = useState("");
  const [emailMode, setEmailMode] = useState(false);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [inviteError, setInviteError] = useState("");
  // A page embedded on a website without permission to share or copy: the
  // link is shown to copy by hand, and the booker says when it has gone.
  const [manualLink, setManualLink] = useState<{ id: string; text: string } | null>(null);

  // "now", "day", "voucher", or "pkg:<package id>".
  const [payChoice, setPayChoice] = useState<string>(booking.payment?.choice ?? "");
  const [offers, setOffers] = useState<PackageOffer[]>([]);
  // The package order in flight, once Pay with a package is pressed, and what it left.
  const [packageOrder, setPackageOrder] = useState<{ orderId: string; offer: PackageOffer } | null>(null);
  const [packageLeft, setPackageLeft] = useState<number | null>(null);
  // Bought, but no credit was spent on this lesson (the pass is waiting for
  // the coach to assign it): the screen must not say the lesson is covered.
  const [packageCovered, setPackageCovered] = useState(true);
  const [payState, setPayState] = useState<"idle" | "starting" | "waiting" | "paid">(
    booking.payment?.paid ? "paid" : booking.payment?.payUrl ? "waiting" : "idle",
  );
  const [payError, setPayError] = useState(booking.payment?.error ?? "");
  const [payUrl, setPayUrl] = useState(booking.payment?.payUrl ?? "");
  // The Stripe checkout this screen opened, so the server can ask Stripe about it.
  const checkoutId = useRef(booking.payment?.checkoutId ?? "");
  const polling = useRef<number | null>(null);
  // Paying with a gift voucher: the code as typed, what the server says it
  // pays, and the order to ask after when a card is paying the rest.
  const [voucherCode, setVoucherCode] = useState(booking.payment?.voucherCode ?? "");
  const [voucher, setVoucher] = useState<VoucherQuote | null>(booking.payment?.voucher ?? null);
  const [voucherChecking, setVoucherChecking] = useState(false);
  const [paidWithVoucher, setPaidWithVoucher] = useState(booking.payment?.choice === "voucher" && booking.payment.paid === true);
  const voucherOrderId = useRef("");

  const post = async (path: string, body: Record<string, unknown>) => {
    const response = await apiFetch(api(path), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ booking: booking.appointmentId, token: booking.token, ...body }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.ok === false) throw Object.assign(new Error(data.message || t("Something went wrong. Please try again.")), { status: response.status });
    return data;
  };

  const toggle = (id: string) => {
    setInviteError("");
    setManualLink(null);
    setEmailMode(false);
    setDraft(invites[id]?.email ?? "");
    setOpenId((current) => (current === id ? "" : id));
  };

  async function sendEmail(friend: ConfirmedFriend) {
    const email = draft.trim();
    if (!VALID_EMAIL.test(email) || sending) return;
    setSending(true); setInviteError("");
    try {
      await post("/api/public-booking-invite", { attendeeId: friend.id, method: "email", email });
      setInvites((current) => ({ ...current, [friend.id]: { method: "email", email } }));
      setOpenId(""); setEmailMode(false); setDraft("");
    } catch (cause) {
      setInviteError(cause instanceof Error ? cause.message : t("The invite could not be sent."));
    } finally {
      setSending(false);
    }
  }

  // The share sheet has to open straight from the tap -- Safari refuses one
  // that waits on the network -- so it opens first with the link already in
  // hand, and the server only hears afterwards that it went.
  async function shareLink(friend: ConfirmedFriend) {
    setInviteError("");
    const first = friend.name.trim().split(/\s+/)[0];
    const message = [
      first ? t("Hi {name},", { name: first }) : "",
      t("{booker} booked you into {lesson} with {business}, {when}.", { booker: bookerFirst, lesson: booking.lessonName, business: booking.business, when: booking.when }),
      split
        ? t("Your share is {share}. Pay and confirm your spot here:", { share: money(share, account) })
        : t("It's covered. Confirm your spot here:"),
    ].filter(Boolean).join(" ");
    let shared = false;
    try {
      if (navigator.share) {
        await navigator.share({ title: booking.lessonName, text: message, url: friend.url });
        shared = true;
      }
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === "AbortError") return;
    }
    if (!shared) {
      try {
        await navigator.clipboard.writeText(`${message}\n${friend.url}`);
        shared = true;
      } catch {
        setManualLink({ id: friend.id, text: `${message}\n${friend.url}` });
        return;
      }
    }
    markShared(friend);
  }

  function markShared(friend: ConfirmedFriend) {
    setInvites((current) => ({ ...current, [friend.id]: { method: "link" } }));
    setOpenId("");
    setManualLink(null);
    // Recording it is for the coach's view; the friend already has their link.
    post("/api/public-booking-invite", { attendeeId: friend.id, method: "link" }).catch(() => {});
  }

  const checkPaid = async () => {
    try {
      const data = packageOrder
        ? await post("/api/public-booking-pay", { action: "package-status", orderId: packageOrder.orderId })
        : await post("/api/public-booking-pay", { action: "status", checkoutId: checkoutId.current, orderId: voucherOrderId.current });
      // The card page for the rest closed unpaid: the voucher is untouched again.
      if (!data.paid && data.closed) {
        voucherOrderId.current = "";
        setPaidWithVoucher(false);
        setPayState("idle");
        setPayUrl("");
        setPayError(t("The payment page closed before it was paid. Your voucher hasn't been used."));
        return;
      }
      if (data.paid) {
        if (packageOrder) {
          setPackageLeft(typeof data.creditsLeft === "number" ? data.creditsLeft : null);
          setPackageCovered(data.covered === true);
        }
        setPayState("paid");
        if (polling.current) window.clearInterval(polling.current);
        polling.current = null;
      }
    } catch (cause) {
      // A network blip: the next check will tell. The server saying no (the
      // booking was cancelled, the screen expired) will not change, so stop.
      const status = (cause as { status?: number })?.status ?? 0;
      if (status >= 400 && status < 500) {
        setPayState("idle");
        setPayUrl("");
        setPayError(cause instanceof Error ? cause.message : t("Something went wrong. Please try again."));
      }
    }
  };

  // Stripe opens in a tab of its own so this screen, and the invites on it,
  // stay put. It is opened inside the tap (a popup opened later is blocked) and
  // pointed at the payment once the server has it.
  async function payNow() {
    if (payState === "starting") return;
    setPayError(""); setPayState("starting");
    const tab = window.open("", "_blank");
    try {
      const data = await post("/api/public-booking-pay", { action: "start" });
      if (data.paid) { tab?.close(); setPayState("paid"); return; }
      // No tab (a pop-up blocker): Stripe will not load inside this page, so
      // the screen offers a plain link to it instead -- a tapped link opens.
      if (tab) tab.location.href = data.payUrl;
      setPayUrl(data.payUrl);
      checkoutId.current = String(data.checkoutId || "");
      voucherOrderId.current = "";
      setPackageOrder(null);
      setPayState("waiting");
    } catch (cause) {
      tab?.close();
      setPayState("idle");
      setPayError(cause instanceof Error ? cause.message : t("Payment could not be started. You can pay on the day."));
    }
  }

  // What the typed code would pay. Nothing is spent until Pay is pressed.
  async function checkVoucher() {
    if (voucherChecking || !voucherCode.trim()) return;
    setPayError(""); setVoucherChecking(true);
    try {
      const data = await post("/api/public-booking-pay", { action: "voucher", voucherCode: voucherCode.trim() });
      if (data.paid) setPayState("paid");
      else setVoucher(data.voucher as VoucherQuote);
    } catch (cause) {
      setVoucher(null);
      setPayError(cause instanceof Error ? cause.message : t("Something went wrong. Please try again."));
    } finally {
      setVoucherChecking(false);
    }
  }

  // Pay with the voucher. One that covers the lesson is done there and then;
  // otherwise the Stripe tab opens for the rest, as payNow does.
  async function payWithVoucher(quote: VoucherQuote) {
    if (payState === "starting") return;
    setPayError(""); setPayState("starting");
    const tab = quote.rest > 0 ? window.open("", "_blank") : null;
    try {
      const data = await post("/api/public-booking-pay", { action: "start", voucherCode: quote.code });
      setPaidWithVoucher(true);
      if (data.paid) { tab?.close(); setPayState("paid"); return; }
      if (tab) tab.location.href = data.payUrl;
      setPayUrl(data.payUrl);
      voucherOrderId.current = String(data.orderId || "");
      checkoutId.current = "";
      setPackageOrder(null);
      setPayState("waiting");
    } catch (cause) {
      tab?.close();
      setPayState("idle");
      setPaidWithVoucher(false);
      // The voucher may have changed since it was checked: ask again before another try.
      setVoucher(null);
      setPayError(cause instanceof Error ? cause.message : t("Payment could not be started. You can pay on the day."));
    }
  }

  // The same Stripe tab as payNow, for a package that covers this lesson.
  async function payWithPackage(offer: PackageOffer) {
    if (payState === "starting") return;
    setPayError(""); setPayState("starting");
    const tab = window.open("", "_blank");
    try {
      const data = await post("/api/public-booking-pay", { action: "package", packageId: offer.serviceId });
      if (tab) tab.location.href = data.url;
      setPayUrl(data.url);
      setPackageOrder({ orderId: data.orderId, offer });
      setPayState("waiting");
    } catch (cause) {
      tab?.close();
      setPayState("idle");
      setPayError(cause instanceof Error ? cause.message : t("Payment could not be started. You can pay on the day."));
    }
  }

  // Polling starts once there is something to poll for, and polls that thing:
  // set up here rather than in the tap so it sees the package order just made.
  useEffect(() => {
    if (payState !== "waiting") return;
    const timer = window.setInterval(checkPaid, 4000);
    polling.current = timer;
    return () => { window.clearInterval(timer); if (polling.current === timer) polling.current = null; };
  }, [payState, packageOrder]);

  // Packages that would pay for this lesson. Private lessons only; nothing to
  // show when the business does not sell packages online.
  useEffect(() => {
    if (!booking.token || group || booking.amountDue <= 0 || !onlinePayments) return;
    let cancelled = false;
    post("/api/public-booking-pay", { action: "offers" })
      .then((data) => { if (!cancelled && Array.isArray(data.offers)) setOffers(data.offers as PackageOffer[]); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [booking.appointmentId]);

  // Booked with a voucher code that has not been checked yet (it did not cover
  // the lesson outright, or the check failed): say what it pays.
  useEffect(() => {
    if (booking.token && booking.payment?.choice === "voucher" && !booking.payment.paid && !booking.payment.voucher && !booking.payment.error) void checkVoucher();
  }, [booking.appointmentId]);

  useEffect(() => {
    const onFocus = () => { if (payState === "waiting") void checkPaid(); };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [payState]);
  useEffect(() => () => { if (polling.current) window.clearInterval(polling.current); }, []);

  const canAct = Boolean(booking.token);
  const offerPayment = booking.amountDue > 0;
  const dueLabel = group ? money(booking.amountDue, account) : booking.priceLabel || money(booking.amountDue, account);
  const chosenOffer = offers.find((offer) => payChoice === `pkg:${offer.serviceId}`) || null;
  const paidWithPackage = payState === "paid" && packageOrder !== null;
  // A voucher pays a whole lesson, not a share of a split one.
  const voucherOffered = !split;
  const voucherPaidAll = paidWithVoucher && (!voucher || voucher.rest <= 0);
  // While a Stripe page is open for one choice, the others stay put: the open
  // page is what will be paid, and the screen must keep describing it.
  const choiceLocked = payState === "starting" || payState === "waiting";
  const bookerSub = paidWithPackage
    ? packageCovered ? t("Paid with your new package") : t("Package bought")
    : payState === "paid"
    ? voucherPaidAll ? t("Paid with your gift voucher") : t("Paid {amount}", { amount: dueLabel })
    : payChoice === "day"
      ? t("Paying {amount} on the day", { amount: dueLabel })
      : booking.booker.email;

  return <div className="booking-confirmed">
    <div className="booking-card booking-confirmed-summary">
      <dl>
        <div><dt>{t("Lesson")}</dt><dd>{booking.lessonName}</dd></div>
        <div><dt>{t("When")}</dt><dd>{booking.when}</dd></div>
        {group ? <div><dt>{t("Total")}</dt><dd>{split ? t("{total} · {share} each", { total: money(group.total, account), share: money(share, account) }) : t("{total} · covered by you", { total: money(group.total, account) })}</dd></div> : null}
      </dl>
    </div>

    {group ? <section className="booking-confirmed-section" aria-labelledby="booking-group-heading">
      <h2 id="booking-group-heading">{t("Your group")}</h2>
      <p className="booking-confirmed-help">{canAct
        ? split
          ? t("Send each person their invite by email, or share their own link. Each invite carries their {share} share, which they can pay through it or on the day.", { share: money(share, account) })
          : t("You're covering everyone, so each invite just asks them to confirm their spot.")
        : t("Your coach has everyone's names. Ask them if you'd like invites sent.")}</p>
      <div className="booking-person is-booker">
        <span className="booking-person-initial" aria-hidden="true">{initial(booking.booker.name)}</span>
        <span className="booking-person-text"><strong>{t("{name} (you)", { name: booking.booker.name })}</strong><small>{bookerSub}</small></span>
      </div>
      {group.attendees.map((friend) => {
        const invite = invites[friend.id];
        const open = openId === friend.id;
        const email = invite?.email ?? "";
        const sub = !invite
          ? split ? t("{share} share", { share: money(share, account) }) : t("Covered by {name}", { name: bookerFirst })
          : invite.method === "email"
            ? split ? t("Pay link emailed to {email}", { email }) : t("Invite emailed to {email}", { email })
            : split ? t("Pay link shared") : t("Invite shared");
        const validDraft = VALID_EMAIL.test(draft.trim());
        return <div className={`booking-person${open ? " is-open" : ""}`} key={friend.id}>
          <div className="booking-person-row">
            <span className="booking-person-initial" aria-hidden="true">{initial(friend.name)}</span>
            <span className="booking-person-text"><strong>{friend.name}</strong><small>{sub}</small></span>
            {canAct ? <button
              aria-expanded={open}
              aria-label={open ? t("Close invite options") : invite ? t("Sent. Send {name}'s invite again", { name: friend.name }) : t("Invite {name}", { name: friend.name })}
              className={`booking-person-invite${invite && !open ? " is-sent" : ""}`}
              onClick={() => toggle(friend.id)}
              type="button"
            >{open ? t("Close") : invite ? <><Check size={16} />{t("Sent")}</> : t("Invite")}</button> : null}
          </div>
          {open ? <div className="booking-person-panel">
            <div className="booking-person-methods">
              <button aria-pressed={emailMode} className={emailMode ? "is-chosen" : ""} onClick={() => setEmailMode(true)} type="button"><Mail size={17} />{t("Email")}</button>
              <button onClick={() => void shareLink(friend)} type="button"><Share2 size={17} />{t("Share link")}</button>
            </div>
            {emailMode ? <div className="booking-person-email">
              <input aria-label={t("Email for {name}", { name: friend.name })} autoComplete="off" autoFocus inputMode="email" onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") void sendEmail(friend); }} placeholder={t("Their email")} type="email" value={draft} />
              <button className="primary-button" disabled={!validDraft || sending} onClick={() => void sendEmail(friend)} type="button">{sending ? t("Sending…") : t("Send")}</button>
            </div> : null}
            {manualLink?.id === friend.id ? <div className="booking-person-manual">
              <p className="booking-confirmed-help">{t("Copy this and send it to {name} however you like:", { name: friend.name })}</p>
              <textarea aria-label={t("Invite message for {name}", { name: friend.name })} onFocus={(event) => event.currentTarget.select()} readOnly rows={4} value={manualLink.text} />
              <button className="primary-button" onClick={() => markShared(friend)} type="button">{t("I've sent it")}</button>
            </div> : null}
            {inviteError ? <p className="email-status failed" role="alert"><X size={17} />{inviteError}</p> : null}
          </div> : null}
        </div>;
      })}
    </section> : null}

    {offerPayment ? <section className="booking-confirmed-section" aria-labelledby="booking-pay-heading">
      <h2 id="booking-pay-heading">{t("Your payment")}</h2>
      <p className="booking-confirmed-help">{group ? (split ? t("Your share of the split") : t("You're covering the whole group")) : booking.lessonName}</p>
      {paidWithPackage ? <div className="booking-confirmed-section">
          {packageCovered
            ? <p className="booking-paid" role="status"><Check size={18} /><span className="booking-person-text"><strong>{t("Package bought · this lesson is covered")}</strong><small>{packageLeft !== null ? tn(packageLeft, "{count} lesson left on your package", "{count} lessons left on your package") : t("Receipt emailed")}</small></span></p>
            : <p className="booking-paid" role="status"><Check size={18} /><span className="booking-person-text"><strong>{t("Package bought")}</strong><small>{t("Your coach will put it towards this lesson.")}</small></span></p>}
          <button className="primary-button" onClick={onBookAnother} type="button">{t("Book your next lesson")}</button>
        </div>
        : payState === "paid" ? <p className="booking-paid" role="status"><Check size={18} /><strong>{voucherPaidAll ? t("Paid with your gift voucher") : t("Paid {amount}", { amount: dueLabel })}</strong><small>{t("Receipt emailed")}</small></p>
        : canAct && (onlinePayments || voucherOffered) ? <div className="booking-pay-options" role="radiogroup" aria-label={t("How do you want to pay?")}>
          {onlinePayments ? <button aria-checked={payChoice === "now"} className={payChoice === "now" ? "is-chosen" : ""} disabled={choiceLocked && payChoice !== "now"} onClick={() => setPayChoice("now")} role="radio" type="button">
            <span><strong>{offers.length ? t("Pay for this lesson") : t("Pay now")}</strong><small>{t("By card online")}</small></span><em>{dueLabel}</em>
          </button> : null}
          {offers.map((offer) => {
            const chosen = payChoice === `pkg:${offer.serviceId}`;
            const perLesson = Math.round((offer.price / offer.credits) * 100) / 100;
            return <button aria-checked={chosen} className={`booking-pay-package${chosen ? " is-chosen" : ""}`} disabled={choiceLocked && !chosen} key={offer.serviceId} onClick={() => setPayChoice(`pkg:${offer.serviceId}`)} role="radio" type="button">
              <span className="booking-pay-package-head">
                <span>
                  <strong>{offer.includes.length ? offer.name : t("Buy a {count}-lesson package", { count: offer.credits })}{offer.saving > 0 ? <b className="booking-pay-saving">{t("Save {amount}", { amount: money(offer.saving, account) })}</b> : null}</strong>
                  <small>{offer.includes.length ? offer.includes.join(" · ") : t("{each} a lesson instead of {price}", { each: money(perLesson, account), price: dueLabel })}</small>
                </span>
                <em>{money(offer.price, account)}</em>
              </span>
              {chosen ? <span className="booking-pay-package-detail">
                <span>{t("This lesson uses your first credit.")}</span>
                {offer.credits > 1 ? <span>{offer.expiryMonths
                  ? tn(offer.credits - 1, "{count} more for your next lesson, to use within {months} months.", "{count} more for your next lessons, to use within {months} months.", { months: offer.expiryMonths })
                  : tn(offer.credits - 1, "{count} more for your next lesson, whenever you like.", "{count} more for your next lessons, whenever you like.")}</span> : null}
              </span> : null}
            </button>;
          })}
          {voucherOffered ? <button aria-checked={payChoice === "voucher"} className={payChoice === "voucher" ? "is-chosen" : ""} disabled={choiceLocked && payChoice !== "voucher"} onClick={() => setPayChoice("voucher")} role="radio" type="button">
            <span><strong>{t("Use a gift voucher")}</strong><small>{t("Enter the code on your voucher")}</small></span>
          </button> : null}
          {payChoice === "voucher" && !choiceLocked ? <div className="booking-person-email">
            <input aria-label={t("Gift voucher code")} autoCapitalize="characters" autoComplete="off" onChange={(event) => { setVoucherCode(event.target.value); setVoucher(null); }} onKeyDown={(event) => { if (event.key === "Enter") void checkVoucher(); }} placeholder={t("Gift voucher code")} value={voucherCode} />
            {voucher ? null : <button className="primary-button" disabled={!voucherCode.trim() || voucherChecking} onClick={() => void checkVoucher()} type="button">{voucherChecking ? t("Checking…") : t("Apply")}</button>}
          </div> : null}
          {payChoice === "voucher" && voucher ? <p className="booking-confirmed-help" role="status">{voucher.rest <= 0
            ? voucher.coversLesson || voucher.left <= 0 ? t("Your voucher covers this lesson.") : t("Your voucher covers this lesson, with {left} left on it.", { left: money(voucher.left, account) })
            : voucher.cardForRest ? t("Your voucher pays {amount}. The remaining {rest} is paid by card.", { amount: money(voucher.pays, account), rest: money(voucher.rest, account) })
            : t("Your voucher pays {amount} of this lesson. Bring it on the day and pay the remaining {rest} then.", { amount: money(voucher.pays, account), rest: money(voucher.rest, account) })}</p> : null}
          <button aria-checked={payChoice === "day"} className={payChoice === "day" ? "is-chosen" : ""} disabled={choiceLocked} onClick={() => setPayChoice("day")} role="radio" type="button">
            <span><strong>{t("Pay on the day")}</strong><small>{t("Pay at the lesson")}</small></span>
          </button>
          {(payChoice === "now" || payChoice === "voucher" || chosenOffer) && payState === "waiting" && payUrl
            ? <a className="primary-button" href={payUrl} rel="noopener" target="_blank">{t("Open payment again")}</a>
            : payChoice === "voucher" && voucher && (voucher.rest <= 0 || voucher.cardForRest) ? <button className="primary-button" disabled={payState === "starting"} onClick={() => void payWithVoucher(voucher)} type="button">{payState === "starting" ? (voucher.rest > 0 ? t("Opening payment…") : t("Paying…")) : voucher.rest > 0 ? t("Use voucher & pay {amount}", { amount: money(voucher.rest, account) }) : t("Pay with voucher")}</button>
            : payChoice === "now" ? <button className="primary-button" disabled={payState === "starting"} onClick={() => void payNow()} type="button">{payState === "starting" ? t("Opening payment…") : t("Pay {amount}", { amount: dueLabel })}</button>
            : chosenOffer ? <button className="primary-button" disabled={payState === "starting"} onClick={() => void payWithPackage(chosenOffer)} type="button">{payState === "starting" ? t("Opening payment…") : t("Buy package · {amount}", { amount: money(chosenOffer.price, account) })}</button> : null}
          {payState === "waiting" ? <p className="booking-confirmed-help" role="status">{t("Finish paying in the tab that opened. This updates once it's through.")}</p> : null}
          {payError ? <p className="email-status failed" role="alert"><X size={17} />{payError}</p> : null}
        </div>
        : <p className="booking-confirmed-help">{t("Pay {amount} at the lesson.", { amount: dueLabel })}</p>}
    </section> : null}

    <div className="booking-confirmed-bar" role="status">
      <span className="booking-confirmed-tick" aria-hidden="true"><Check size={18} /></span>
      <span className="booking-person-text"><strong>{t("Booking confirmed")}</strong><small>{booking.booker.email ? t("Confirmation emailed to {email}", { email: booking.booker.email }) : t("Your confirmation is on its way by email.")}</small></span>
      <button className="booking-progressive-change" onClick={onDone ?? onBookAnother} type="button">{onDone ? t("Done") : t("Book another")}</button>
    </div>
  </div>;
}
