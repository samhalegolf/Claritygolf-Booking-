// What the business hires out, on a page of its site.
//
// The visitor goes through it the way they go through the shop, without
// leaving the page: the things to hire as cards with their photos, then a calendar of the days
// the chosen one is free and the extras that can go out with it, then their
// details. Booking holds the days at once. A business that takes cards sends
// the hirer to Stripe's page to pay and back here to a thank you; one that
// does not shows the booking as made, to be paid directly.
//
// What can be hired, its prices and the days already gone come from the
// server on every load, and the booking is checked and priced again there
// (public-hire.mts), exactly as the hire page at /<business>/hire is.
//
// In the website editor the flow can be walked through like a visitor would,
// up to the last button: nothing is booked from the editor.

import { useEffect, useState } from "react";

import type { SiteHireBlock } from "../../../netlify/functions/_shared/site/document.mts";
import { MAX_HIRE_DAYS, hireDays, hireTotal } from "../../../netlify/functions/_shared/hire-dates.mts";
import { extrasTotal, hireExtraLines, type HireExtraChoice } from "../../../netlify/functions/_shared/hire-extras.mts";
import { t, tn } from "../../lib/i18n";
import HireExtrasPicker from "../hire/HireExtrasPicker";
import { hireDatesLabel, hireIsFree, hireMonthDays, hireMonthLabel, hireMonthOf, hireMonthShift, type HireBooked, type HirePublicPage, type TakenDays } from "../hire/hireModel";
import { money } from "./ShopBlock";
import { bookSiteHire, fetchHire } from "./siteApi";
import type { SiteBusiness } from "./SiteRenderer";

const VALID_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** How far ahead the calendar turns. */
const MONTHS_AHEAD = 18;

type Details = { name: string; email: string; phone: string; licence: string; note: string };

/**
 * A month of days for one thing: the days it is already out are struck
 * through, and a click picks the first day, then the last.
 */
function HireCalendar({
  today,
  taken,
  startDate,
  endDate,
  onPick,
}: {
  today: string;
  taken: TakenDays[];
  startDate: string;
  endDate: string;
  onPick: (startDate: string, endDate: string) => void;
}) {
  const [month, setMonth] = useState(() => hireMonthOf(startDate || today));
  // The next click is the hire's last day rather than a fresh first day.
  const [extending, setExtending] = useState(false);
  const { blanks, days } = hireMonthDays(month);
  const out = (date: string) => taken.some((entry) => entry.startDate <= date && date <= entry.endDate);

  function pick(date: string) {
    if (extending && date >= startDate) {
      onPick(startDate, date);
      setExtending(false);
      return;
    }
    onPick(date, date);
    setExtending(true);
  }

  return (
    <div className="site-hire-calendar">
      <div className="site-hire-month">
        <button type="button" aria-label={t("Previous month")} disabled={month <= hireMonthOf(today)} onClick={() => setMonth(hireMonthShift(month, -1))}>
          ‹
        </button>
        <strong>{hireMonthLabel(month)}</strong>
        <button type="button" aria-label={t("Next month")} disabled={month >= hireMonthShift(hireMonthOf(today), MONTHS_AHEAD)} onClick={() => setMonth(hireMonthShift(month, 1))}>
          ›
        </button>
      </div>
      <div className="site-hire-days">
        {Array.from({ length: blanks }, (_, index) => (
          <span key={`blank-${index}`} />
        ))}
        {days.map((date) => {
          const gone = out(date);
          const chosen = Boolean(startDate) && startDate <= date && date <= endDate;
          const label = hireDatesLabel(date, date);
          return (
            <button
              type="button"
              key={date}
              className={`${gone ? "is-out" : ""}${chosen ? " is-chosen" : ""}`.trim() || undefined}
              aria-label={gone ? t("{date}, not available", { date: label }) : label}
              aria-pressed={chosen}
              disabled={gone || date < today}
              onClick={() => pick(date)}
            >
              {Number(date.slice(8))}
            </button>
          );
        })}
      </div>
      <p className="site-shop-note">{extending ? t("Now pick the last day, or carry on for a single day.") : t("Pick your first day, then your last.")}</p>
    </div>
  );
}

export function HireBlock({
  block,
  business,
  preview,
  returnPath,
  returnQuery,
}: {
  block: SiteHireBlock;
  business: SiteBusiness;
  preview: boolean;
  /** This page's path, where the hirer comes back to after paying. */
  returnPath: string;
  returnQuery?: URLSearchParams;
}) {
  const [hire, setHire] = useState<"loading" | "error" | HirePublicPage>("loading");
  const [stage, setStage] = useState<"catalogue" | "dates" | "details">("catalogue");
  const [itemId, setItemId] = useState("");
  // Which of the chosen thing's photos is the big one.
  const [photo, setPhoto] = useState(0);
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [extraChoices, setExtraChoices] = useState<HireExtraChoice[]>([]);
  const [details, setDetails] = useState<Details>({ name: "", email: "", phone: "", licence: "", note: "" });
  const [booking, setBooking] = useState(false);
  const [error, setError] = useState("");
  const [booked, setBooked] = useState<HireBooked | null>(null);
  // Back from the card page, until the hirer starts another hire.
  const [justPaid, setJustPaid] = useState(() => !preview && returnQuery?.get("paid") === "1");

  useEffect(() => {
    if (!business.slug) return;
    let cancelled = false;
    fetchHire(business.slug)
      .then((data) => !cancelled && setHire(data))
      .catch(() => !cancelled && setHire("error"));
    return () => {
      cancelled = true;
    };
  }, [business.slug]);

  const page = typeof hire === "object" ? hire : null;
  const items = page?.open ? page.items : [];
  const item = items.find((entry) => entry.id === itemId) || null;
  const taken = (page?.taken ?? []).filter((entry) => entry.itemId === itemId);
  const days = hireDays(startDate, endDate);
  const free = Boolean(item) && hireIsFree(taken, itemId, startDate, endDate);
  const tooLong = days > MAX_HIRE_DAYS;
  const datesReady = Boolean(item) && days > 0 && free && !tooLong;
  const extras = page?.extras ?? [];
  const extraLines = hireExtraLines(extras, extraChoices, days, true);
  const total = item ? hireTotal(item.dayPrice, days) + extrasTotal(extraLines) : 0;
  const bond = item?.bond ?? 0;
  const payNow = Boolean(page?.cardPayments) && total > 0;
  const currency = page?.currency || "";
  const plain = (amount: number) => money(amount, currency);
  // A business that quotes before tax has it named, or the card would be charged more than the page said.
  const quoted = (amount: number) => (page && !page.taxInclusive && page.taxRate > 0 && page.taxName ? `${plain(amount)} + ${page.taxName}` : plain(amount));
  const canBook =
    datesReady && details.name.trim() !== "" && VALID_EMAIL.test(details.email.trim()) && details.phone.trim() !== "" && details.licence.trim() !== "" && !booking;
  const set = (key: keyof Details) => (event: { target: { value: string } }) => setDetails((current) => ({ ...current, [key]: event.target.value }));

  function choose(id: string) {
    setItemId(id);
    setPhoto(0);
    setStartDate("");
    setEndDate("");
    setExtraChoices([]);
    setError("");
    setStage("dates");
  }

  function startAgain() {
    setBooked(null);
    setJustPaid(false);
    setBooking(false);
    setItemId("");
    setStage("catalogue");
  }

  async function book() {
    if (preview || !item || !canBook) return;
    setBooking(true);
    setError("");
    try {
      const result = await bookSiteHire(business.slug, {
        itemId: item.id,
        startDate,
        endDate,
        customerName: details.name.trim(),
        customerEmail: details.email.trim(),
        customerPhone: details.phone.trim(),
        licenceNumber: details.licence.trim(),
        note: details.note.trim(),
        extras: extraChoices,
        returnPath,
      });
      // The days are held either way; paying is the next page.
      if (result.payUrl) window.location.assign(result.payUrl);
      else {
        setBooked(result);
        // Those days are gone now: the next look at the calendar shows it.
        void fetchHire(business.slug).then(setHire).catch(() => undefined);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("Hire is unavailable. Please try again shortly."));
      setBooking(false);
    }
  }

  if (justPaid || booked) {
    return (
      <div className="site-shop-receipt">
        <h3 className="site-heading">{justPaid ? t("Thank you") : t("Your hire is booked")}</h3>
        {booked ? (
          <>
            <p>
              <strong>{booked.booking.itemName}</strong>
            </p>
            <p>
              {hireDatesLabel(booked.booking.startDate, booked.booking.endDate)} · {tn(booked.booking.days, "{count} day", "{count} days")}
            </p>
            {booked.amountDue > 0 ? <p>{t("To pay: {amount}", { amount: plain(booked.amountDue) })}</p> : null}
            {booked.booking.bond > 0 ? <p>{t("That includes a refundable bond of {amount}.", { amount: plain(booked.booking.bond) })}</p> : null}
            <p>{t("We have emailed you the details.")}</p>
          </>
        ) : (
          <p>{t("Your hire is booked and your receipt is on its way by email.")}</p>
        )}
        <button type="button" className="site-shop-change" onClick={startAgain}>
          {t("Hire something else")}
        </button>
      </div>
    );
  }

  const summary = item && datesReady ? `${hireDatesLabel(startDate, endDate)} · ${tn(days, "{count} day", "{count} days")}` : "";
  const totals = datesReady ? (
    <dl className="site-shop-totals">
      {bond > 0 ? (
        <>
          <dt>{t("Refundable bond")}</dt>
          <dd>{plain(bond)}</dd>
        </>
      ) : null}
      <dt>{t("Hire")}</dt>
      <dd>{quoted(total)}</dd>
    </dl>
  ) : null;

  return (
    <div className="site-shop-body site-hire">
      {hire === "loading" ? <div className="site-placeholder" /> : null}
      {hire === "error" ? <p className="site-shop-note">{t("Hire is unavailable. Please try again shortly.")}</p> : null}
      {page && !items.length && !preview ? <p className="site-shop-note">{t("Nothing is available to hire at the moment.")}</p> : null}
      {preview && page && !page.open ? <p className="site-shop-note">{t("Hire is not switched on for this business, so visitors see nothing to hire here.")}</p> : null}
      {preview && page?.open && !items.length ? <p className="site-shop-note">{t("Nothing is set up to hire yet. Add what you hire out under Hire and it shows here.")}</p> : null}
      {preview && items.length && !page?.cardPayments ? <p className="site-shop-note">{t("Card payments are not set up yet, so a visitor can book here but pays you directly.")}</p> : null}

      {stage === "catalogue" && items.length ? (
        <div className="site-shop-grid">
          {items.map((entry) => (
            <div className={`site-shop-card${entry.imageUrls[0] ? " has-image" : ""}`} key={entry.id}>
              {entry.imageUrls[0] ? (
                <button type="button" className="site-shop-open" aria-label={entry.name} onClick={() => choose(entry.id)}>
                  <img className="site-shop-image" src={entry.imageUrls[0]} alt="" loading="lazy" />
                </button>
              ) : null}
              <strong>{entry.name}</strong>
              {entry.bond > 0 ? <span className="site-shop-detail">{t("{amount} refundable bond", { amount: plain(entry.bond) })}</span> : null}
              {entry.description ? <p>{entry.description}</p> : null}
              <span className="site-shop-price">{t("{amount} per day", { amount: quoted(entry.dayPrice) })}</span>
              <button type="button" className="site-button is-primary" onClick={() => choose(entry.id)}>
                {t("Check dates")}
              </button>
            </div>
          ))}
        </div>
      ) : null}

      {item && stage === "dates" ? (
        <form
          className="site-shop-form site-hire-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (datesReady) setStage("details");
          }}
        >
          <div className="site-shop-form-head">
            <strong>{item.name}</strong>
            <button type="button" className="site-shop-change" onClick={() => setStage("catalogue")}>
              {t("See everything")}
            </button>
          </div>
          {item.imageUrls.length ? (
            <div className="site-shop-photos">
              <img className="site-shop-photo" src={item.imageUrls[photo] || item.imageUrls[0]} alt={item.name} />
              {item.imageUrls.length > 1 ? (
                <div className="site-shop-thumbs">
                  {item.imageUrls.map((url, index) => (
                    <button type="button" key={url} className={index === photo ? "is-current" : undefined} aria-label={t("Photo {number}", { number: index + 1 })} onClick={() => setPhoto(index)}>
                      <img src={url} alt="" loading="lazy" />
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
          {item.description ? <p className="site-shop-note">{item.description}</p> : null}
          <HireCalendar
            today={page?.today || ""}
            taken={taken}
            startDate={startDate}
            endDate={endDate}
            onPick={(start, end) => {
              setStartDate(start);
              setEndDate(end);
            }}
          />
          {days > 0 && tooLong ? <p className="site-shop-error">{t("A hire can be up to {count} days.", { count: MAX_HIRE_DAYS })}</p> : null}
          {days > 0 && !tooLong && !free ? <p className="site-shop-error">{t("{item} is already out on some of those days.", { item: item.name })}</p> : null}
          {datesReady ? (
            <HireExtrasPicker
              choices={extraChoices}
              days={days}
              endDate={endDate}
              extras={extras}
              holders={page?.taken ?? []}
              money={quoted}
              onChange={setExtraChoices}
              startDate={startDate}
            />
          ) : null}
          {summary ? <p className="site-hire-summary">{summary}</p> : null}
          {totals}
          <button type="submit" className="site-button is-primary" disabled={!datesReady}>
            {t("Continue")}
          </button>
        </form>
      ) : null}

      {item && stage === "details" ? (
        <form
          className="site-shop-form site-hire-form"
          onSubmit={(event) => {
            event.preventDefault();
            void book();
          }}
        >
          <div className="site-shop-form-head">
            <strong>{t("Your details")}</strong>
            <button type="button" className="site-shop-change" onClick={() => setStage("dates")}>
              {t("Change the days")}
            </button>
          </div>
          <p className="site-hire-summary">
            <strong>{item.name}</strong>
            <br />
            {summary}
            {extraLines.map((line) => (
              <span key={line.extraId}>
                <br />
                {line.quantity} × {line.name}
              </span>
            ))}
          </p>
          {totals}
          <label>
            <span>{t("Your name *")}</span>
            <input value={details.name} maxLength={140} autoComplete="name" onChange={set("name")} />
          </label>
          <label>
            <span>{t("Email *")}</span>
            <input type="email" value={details.email} maxLength={180} autoComplete="email" onChange={set("email")} />
          </label>
          <label>
            <span>{t("Phone *")}</span>
            <input type="tel" value={details.phone} maxLength={40} autoComplete="tel" onChange={set("phone")} />
          </label>
          <label>
            <span>{t("Driver licence number *")}</span>
            <input value={details.licence} maxLength={40} autoComplete="off" onChange={set("licence")} />
          </label>
          <label>
            <span>{t("Anything we should know? (optional)")}</span>
            <textarea value={details.note} rows={3} maxLength={1000} onChange={set("note")} />
          </label>
          {error ? <p className="site-shop-error">{error}</p> : null}
          {preview ? <p className="site-shop-note">{t("Nothing is booked from the editor. On your published page this button books the hire.")}</p> : null}
          <button type="submit" className="site-button is-primary" disabled={preview || !canBook}>
            {booking
              ? payNow
                ? t("Taking you to secure payment…")
                : t("Booking…")
              : payNow
                ? bond > 0
                  ? t("Book and pay {amount} + bond", { amount: quoted(total) })
                  : t("Book and pay {amount}", { amount: quoted(total) })
                : t("Book it")}
          </button>
        </form>
      ) : null}
    </div>
  );
}
