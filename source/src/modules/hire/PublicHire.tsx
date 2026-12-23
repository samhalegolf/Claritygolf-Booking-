// The public hire page, beside a business's booking page at /<business>/hire.
//
// Pick what to hire, the first and last day, and who you are. The page is the
// booking page's own frame and markup, so it wears the same brand.

import "../../appStyles";
import "./hire.css";
import "./publicHire.css";
import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { apiFetch } from "../auth/apiFetch";
import { Loading, loadingLabel } from "../shared/Loading";
import { BookingFrame, money, quotedMoney, type Account, type Brand } from "../public-booking/BookingFrame";
import { publicApi, publicBookingPath, publicHireBusiness } from "../public-booking/bookingScreen";
import { t, tn } from "../../lib/i18n";
import { resolvedMarketFromWire } from "../../../netlify/functions/_shared/market-profile.mts";
import { hireDays, hireTotal, MAX_HIRE_DAYS } from "../../../netlify/functions/_shared/hire-dates.mts";
import { hireDatesLabel, hireIsFree, type TakenDays } from "./hireModel";
import HireExtrasPicker from "./HireExtrasPicker";
import { extrasTotal, hireExtraLines, type HireExtra, type HireExtraChoice } from "../../../netlify/functions/_shared/hire-extras.mts";

type PublicItem = { id: string; name: string; description: string; dayPrice: number; bond: number };
type HirePageData = {
  open: boolean;
  businessName: string;
  today: string;
  currency: string;
  taxName: string;
  taxRate: number;
  taxInclusive: boolean;
  cardPayments: boolean;
  items: PublicItem[];
  extras: HireExtra[];
  taken: TakenDays[];
};
type Booked = { booking: { itemName: string; startDate: string; endDate: string; days: number; bond: number }; amountDue: number; payUrl: string };
type Details = { name: string; email: string; phone: string; licence: string; note: string };

const VALID_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function hireCall<T>(body?: unknown): Promise<T> {
  const response = await apiFetch(publicApi("/api/public-hire"), body === undefined
    ? undefined
    : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof data?.message === "string" ? data.message : t("Hire is unavailable. Please try again shortly."));
  return data as T;
}

export default function PublicHire() {
  const business = publicHireBusiness();
  const query = new URLSearchParams(window.location.search);
  const justPaid = query.get("paid") === "1";

  const [brand, setBrand] = useState<Brand>({});
  const [account, setAccount] = useState<Account>({});
  const [page, setPage] = useState<HirePageData | null>(null);
  const [pageState, setPageState] = useState<"loading" | "open" | "closed" | "error">("loading");
  const [itemId, setItemId] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [extraChoices, setExtraChoices] = useState<HireExtraChoice[]>([]);
  const [details, setDetails] = useState<Details>({ name: "", email: "", phone: "", licence: "", note: "" });
  const [booking, setBooking] = useState(false);
  const [error, setError] = useState("");
  const [booked, setBooked] = useState<Booked | null>(null);

  useEffect(() => {
    let cancelled = false;
    // The brand is the booking page's. Without it the page still works, in plain colours.
    apiFetch(publicApi("/api/public-booking-catalog"))
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => { if (!cancelled && data) { setBrand(data.brand ?? {}); setAccount((current) => ({ ...current, ...(data.account ?? {}) })); } })
      .catch(() => undefined);
    hireCall<HirePageData>()
      .then((data) => {
        if (cancelled) return;
        setPage(data);
        // Money is drawn from the hire's own answer, so prices are right even if the brand never arrives.
        setAccount((current) => ({
          ...current,
          businessName: current.businessName || data.businessName,
          invoiceSettings: { currency: data.currency, taxName: data.taxName, taxRate: data.taxRate, taxInclusive: data.taxInclusive },
        }));
        setPageState(data.open && data.items.length ? "open" : "closed");
      })
      .catch(() => { if (!cancelled) setPageState("error"); });
    return () => { cancelled = true; };
  }, []);

  const items = page?.items ?? [];
  const item = items.find((entry) => entry.id === itemId) || null;
  const days = hireDays(startDate, endDate);
  const free = Boolean(item && page) && hireIsFree(page?.taken ?? [], itemId, startDate, endDate);
  const tooLong = days > MAX_HIRE_DAYS;
  const datesReady = Boolean(item) && days > 0 && free && !tooLong;
  const extras = page?.extras ?? [];
  const total = item ? hireTotal(item.dayPrice, days) + extrasTotal(hireExtraLines(extras, extraChoices, days, true)) : 0;
  const canBook = datesReady && details.name.trim() !== "" && VALID_EMAIL.test(details.email.trim()) && details.phone.trim() !== "" && details.licence.trim() !== "" && !booking;
  const bond = item?.bond ?? 0;
  const payNow = Boolean(page?.cardPayments) && total > 0;
  const theme = brand.bookingTheme === "dark" ? "dark" : "light";
  const terms = resolvedMarketFromWire(account.market, account.terminology).terminology;
  const brandName = account.businessName || account.coachName || "";
  const embed = window.location.search.includes("embed=booking") ? "?embed=booking" : "";
  const bookingHref = `${publicBookingPath(business, "main")}${embed}`;
  const upcoming = (page?.taken ?? []).filter((entry) => entry.itemId === itemId);
  const set = (key: keyof Details) => (event: { target: { value: string } }) =>
    setDetails((current) => ({ ...current, [key]: event.target.value }));

  async function book() {
    if (!item || !canBook) return;
    setBooking(true);
    setError("");
    try {
      const result = await hireCall<Booked>({
        itemId: item.id,
        startDate,
        endDate,
        customerName: details.name.trim(),
        customerEmail: details.email.trim(),
        customerPhone: details.phone.trim(),
        licenceNumber: details.licence.trim(),
        note: details.note.trim(),
        extras: extraChoices,
        returnPath: window.location.pathname,
        embed: Boolean(embed),
      });
      // The days are held either way; paying is the next page.
      if (result.payUrl) window.location.assign(result.payUrl);
      else setBooked(result);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("Hire is unavailable. Please try again shortly."));
      setBooking(false);
    }
  }

  const header = (
    <>
      <div className="booking-brand">
        {brand.showLogo && brand.logoPreview ? <img src={brand.logoPreview} alt={t("{brandName} logo", { brandName })} /> : <strong>{brandName}</strong>}
        <em>{account.venueShortName}</em>
      </div>
      <div className="booking-toolbar">
        <a className="booking-login-trigger" href={bookingHref}>{t("Book a {serviceSingular}", { serviceSingular: terms.serviceSingular.toLowerCase() })}</a>
      </div>
    </>
  );

  if (justPaid || booked) {
    return (
      <BookingFrame brand={brand}>
        <main className={`public-booking booking-theme-${theme}`}>
          {header}
          <div className="booking-card booking-confirmation">
            <Check size={24} />
            <h1>{justPaid ? t("Thank you") : t("Your hire is booked")}</h1>
            {booked ? (
              <>
                <p><strong>{booked.booking.itemName}</strong></p>
                <p>{hireDatesLabel(booked.booking.startDate, booked.booking.endDate)} · {tn(booked.booking.days, "{count} day", "{count} days")}</p>
                {booked.amountDue > 0 ? <p>{t("To pay: {amount}", { amount: money(booked.amountDue, account) })}</p> : null}
                {booked.booking.bond > 0 ? <p>{t("That includes a refundable bond of {amount}.", { amount: money(booked.booking.bond, account) })}</p> : null}
                <p>{t("We have emailed you the details.")}</p>
              </>
            ) : (
              <p>{t("Your hire is booked and your receipt is on its way by email.")}</p>
            )}
            <a className="primary-button" href={window.location.pathname + embed}>{t("Back to hire")}</a>
          </div>
        </main>
      </BookingFrame>
    );
  }

  return (
    <BookingFrame brand={brand}>
      <main className={`public-booking booking-theme-${theme}`}>
        {header}
        {pageState === "loading" ? <Loading what={t("hire")} /> : null}
        {pageState === "error" ? <p className="email-status failed" role="alert">{t("Hire is unavailable. Please try again shortly.")}</p> : null}
        {pageState === "closed" ? (
          <div className="booking-card booking-confirmation">
            <h1>{t("Nothing is available to hire at the moment.")}</h1>
          </div>
        ) : null}
        {pageState === "open" ? (
          <div className="booking-columns booking-progressive-flow">
            <section className="booking-progressive-section is-open">
              <div className="booking-progressive-title">
                <span className="booking-progressive-title-label">{t("1. Choose")}</span>
                <span className="booking-progressive-title-state">
                  {item ? <button className="booking-progressive-change" onClick={() => setItemId("")} type="button">{t("Change")}</button> : t("In progress")}
                </span>
              </div>
              <div className="booking-progressive-body">
                <div className="service-picker">
                  {(item ? [item] : items).map((candidate) => (
                    <button className={candidate.id === itemId ? "selected-service" : ""} key={candidate.id} onClick={() => setItemId(candidate.id === itemId ? "" : candidate.id)} type="button">
                      <strong>{candidate.name}</strong>
                      <em>
                        {t("{amount} per day", { amount: quotedMoney(candidate.dayPrice, account) })}
                        {candidate.bond > 0 ? ` · ${t("{amount} refundable bond", { amount: money(candidate.bond, account) })}` : ""}
                      </em>
                      {candidate.description ? <small>{candidate.description}</small> : null}
                    </button>
                  ))}
                </div>
              </div>
            </section>
            <section className={`booking-progressive-section ${item ? "is-open" : ""}`}>
              <div className="booking-progressive-title">
                <span className="booking-progressive-title-label">{t("2. Days")}</span>
                <span className="booking-progressive-title-state">{item ? (datesReady ? tn(days, "{count} day", "{count} days") : t("In progress")) : t("Locked")}</span>
              </div>
              {item ? (
                <div className="booking-progressive-body">
                  <div className="booking-form hire-dates">
                    <label>
                      <span>{t("First day")}</span>
                      <input
                        className="w-date"
                        min={page?.today}
                        onChange={(event) => { setStartDate(event.target.value); if (endDate < event.target.value) setEndDate(event.target.value); }}
                        type="date"
                        value={startDate}
                      />
                    </label>
                    <label>
                      <span>{t("Last day")}</span>
                      <input className="w-date" min={startDate || page?.today} onChange={(event) => setEndDate(event.target.value)} type="date" value={endDate} />
                    </label>
                  </div>
                  {days > 0 && tooLong ? <p className="email-status failed" role="alert">{t("A hire can be up to {count} days.", { count: MAX_HIRE_DAYS })}</p> : null}
                  {days > 0 && !tooLong && !free ? <p className="email-status failed" role="alert">{t("{item} is already out on some of those days.", { item: item.name })}</p> : null}
                  {datesReady ? (
                    <HireExtrasPicker
                      choices={extraChoices}
                      days={days}
                      endDate={endDate}
                      extras={extras}
                      holders={page?.taken ?? []}
                      money={(amount) => quotedMoney(amount, account)}
                      onChange={setExtraChoices}
                      startDate={startDate}
                    />
                  ) : null}
                  {datesReady ? <p className="hire-total">{tn(days, "{count} day", "{count} days")} · <strong>{quotedMoney(total, account)}</strong></p> : null}
                  {datesReady && bond > 0 ? <p className="hire-fine-print">{t("Plus a refundable bond of {amount}, returned after the hire.", { amount: money(bond, account) })}</p> : null}
                  {upcoming.length ? (
                    <p className="hire-fine-print">
                      {t("Already booked:")} {upcoming.map((entry) => hireDatesLabel(entry.startDate, entry.endDate)).join(", ")}
                    </p>
                  ) : null}
                </div>
              ) : null}
            </section>
            <section className={`booking-progressive-section ${datesReady ? "is-open" : ""}`}>
              <div className="booking-progressive-title">
                <span className="booking-progressive-title-label">{t("3. Your details")}</span>
                <span className="booking-progressive-title-state">{datesReady ? (booking ? loadingLabel() : t("In progress")) : t("Locked")}</span>
              </div>
              {datesReady ? (
                <div className="booking-progressive-body">
                  <div className="booking-form">
                    <input autoComplete="name" className="w-name" onChange={set("name")} placeholder={t("Your name *")} value={details.name} />
                    <input autoComplete="email" className="w-email" onChange={set("email")} placeholder={t("Email *")} type="email" value={details.email} />
                    <input autoComplete="tel" className="w-name" onChange={set("phone")} placeholder={t("Phone *")} type="tel" value={details.phone} />
                    <input autoComplete="off" className="w-name" maxLength={40} onChange={set("licence")} placeholder={t("Driver licence number *")} value={details.licence} />
                    <textarea aria-label={t("Anything we should know? (optional)")} className="booking-notes" maxLength={1000} onChange={set("note")} placeholder={t("Anything we should know? (optional)")} rows={3} value={details.note} />
                    {error ? <p className="email-status failed" role="alert">{error}</p> : null}
                    <button className="primary-button confirm-booking" disabled={!canBook} onClick={() => void book()} type="button">
                      {booking ? (payNow ? t("Taking you to secure payment…") : t("Booking…")) : payNow ? (bond > 0 ? t("Book and pay {amount} + bond", { amount: quotedMoney(total, account) }) : t("Book and pay {amount}", { amount: quotedMoney(total, account) })) : t("Book it")}
                    </button>
                  </div>
                </div>
              ) : null}
            </section>
          </div>
        ) : null}
      </main>
    </BookingFrame>
  );
}
