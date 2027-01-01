// Hire (its own item in the main menu, for a business that rents things out).
//
// What can be hired, a planner of who has what over the coming fortnight, and
// the bookings. A hire is by the day and belongs to the thing hired, not to
// anybody's diary, so none of this touches the calendar.

import { ChevronLeft, ChevronRight, Link2, Pencil, Plus, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { formatMoney } from "../../lib/money";
import { t, tn } from "../../lib/i18n";
import { activeLocale } from "../../lib/activeCountry";
import { addHireDays, hireDays, hireTotal } from "../../../netlify/functions/_shared/hire-dates.mts";
import { hireDatesLabel, hireDayRange, hireIsFree, hireOn, type HireBooking, type HireItem } from "./hireModel";
import HireExtrasPicker, { extraPriceLabel } from "./HireExtrasPicker";
import { extrasTotal, hireExtraLines, type HireExtra, type HireExtraChoice } from "../../../netlify/functions/_shared/hire-extras.mts";
import { MAX_PRODUCT_PHOTOS } from "../../../netlify/functions/_shared/online-shop.mts";
import { PhotoPicker } from "../shared/PhotoPicker";
import "./hire.css";

type ItemDraft = { id: string; name: string; description: string; dayPrice: string; bond: string; imageUrls: string[]; active: boolean };
type BondReturn = { id: string; kept: string; note: string };
type ExtraDraft = { id: string; name: string; description: string; price: string; priceMode: "day" | "hire"; stock: string; active: boolean };
type BookingDraft = { itemId: string; startDate: string; endDate: string; customerName: string; customerPhone: string; customerEmail: string; licenceNumber: string; note: string; invoice: boolean; extras: HireExtraChoice[] };
type HireData = { items: HireItem[]; extras: HireExtra[]; bookings: HireBooking[]; today: string; currency: string; pageUrl: string };

const PLANNER_DAYS = 14;

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { ...init, headers: { "Content-Type": "application/json" } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body?.message || t("Something went wrong. Please try again."));
  return body as T;
}

function daysLabel(days: number) {
  return tn(days, "{count} day", "{count} days");
}

export default function HirePage() {
  const [data, setData] = useState<HireData | null>(null);
  const [loadState, setLoadState] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [itemDraft, setItemDraft] = useState<ItemDraft | null>(null);
  const [extraDraft, setExtraDraft] = useState<ExtraDraft | null>(null);
  const [bookingDraft, setBookingDraft] = useState<BookingDraft | null>(null);
  const [bondReturn, setBondReturn] = useState<BondReturn | null>(null);
  const [plannerFrom, setPlannerFrom] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const result = await request<HireData>("/api/hire");
      setData(result);
      setPlannerFrom((current) => current || result.today);
      setLoadState("ready");
    } catch {
      setLoadState("error");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const items = data?.items ?? [];
  const extras = data?.extras ?? [];
  const bookings = data?.bookings ?? [];
  const today = data?.today ?? "";
  const currency = data?.currency;
  const live = useMemo(() => bookings.filter((booking) => booking.status === "booked" && booking.endDate >= today), [bookings, today]);
  // A hire that is over or cancelled stays on the list while its bond is still held.
  const listed = useMemo(
    () => bookings.filter((booking) => (booking.status === "booked" && booking.endDate >= today) || booking.bondStatus === "held"),
    [bookings, today],
  );
  const plannerDays = useMemo(() => (plannerFrom ? hireDayRange(plannerFrom, PLANNER_DAYS) : []), [plannerFrom]);

  // Save, then read everything again: the server is what knows which days are free.
  async function run(action: () => Promise<unknown>, done?: () => void) {
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await action();
      done?.();
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("Something went wrong. Please try again."));
    } finally {
      setSaving(false);
    }
  }

  const saveItem = (draft: ItemDraft) =>
    run(
      () =>
        request(draft.id ? `/api/hire/items/${draft.id}` : "/api/hire/items", {
          method: draft.id ? "PUT" : "POST",
          body: JSON.stringify({ name: draft.name.trim(), description: draft.description.trim(), dayPrice: Number(draft.dayPrice) || 0, bond: Number(draft.bond) || 0, imageUrls: draft.imageUrls, active: draft.active }),
        }),
      () => setItemDraft(null),
    );

  const deleteItem = (item: HireItem) => {
    if (!window.confirm(t("Delete {name}?", { name: item.name }))) return;
    void run(() => request(`/api/hire/items/${item.id}`, { method: "DELETE" }));
  };

  const saveExtra = (draft: ExtraDraft) =>
    run(
      () =>
        request(draft.id ? `/api/hire/extras/${draft.id}` : "/api/hire/extras", {
          method: draft.id ? "PUT" : "POST",
          body: JSON.stringify({
            name: draft.name.trim(),
            description: draft.description.trim(),
            price: Number(draft.price) || 0,
            priceMode: draft.priceMode,
            stock: draft.stock.trim() === "" ? null : Number(draft.stock),
            active: draft.active,
          }),
        }),
      () => setExtraDraft(null),
    );

  const deleteExtra = (extra: HireExtra) => {
    if (!window.confirm(t("Delete {name}?", { name: extra.name }))) return;
    void run(() => request(`/api/hire/extras/${extra.id}`, { method: "DELETE" }));
  };

  const saveBooking = (draft: BookingDraft) =>
    run(
      () => request("/api/hire/bookings", { method: "POST", body: JSON.stringify(draft) }),
      () => setBookingDraft(null),
    );

  const cancelBooking = (booking: HireBooking) => {
    if (!window.confirm(t("Cancel {name}'s hire of {item}?", { name: booking.customerName, item: booking.itemName }))) return;
    void run(async () => {
      const result = await request<{ refundDue: boolean; bondHeld: boolean }>(`/api/hire/bookings/${booking.id}/cancel`, { method: "POST" });
      if (result.refundDue) setNotice(t("Cancelled. This hire was paid for, so refund it from Billing."));
      else if (result.bondHeld) setNotice(t("Cancelled. The bond is still held: return it below."));
    });
  };

  const bondTaken = (booking: HireBooking) =>
    void run(() => request(`/api/hire/bookings/${booking.id}/bond-taken`, { method: "POST" }));

  const returnBond = (booking: HireBooking, draft: BondReturn) =>
    run(
      async () => {
        const result = await request<{ returned: number; toCard: boolean }>(`/api/hire/bookings/${booking.id}/bond-return`, {
          method: "POST",
          body: JSON.stringify({ kept: Number(draft.kept) || 0, note: draft.note.trim() }),
        });
        const amount = formatMoney(result.returned, booking.currency || currency);
        setNotice(result.toCard ? t("{amount} refunded to the customer's card.", { amount }) : t("Bond marked as returned. Give {amount} back to the customer yourself.", { amount }));
      },
      () => setBondReturn(null),
    );

  async function copyPageLink() {
    if (!data?.pageUrl) return;
    try {
      await navigator.clipboard.writeText(data.pageUrl);
      setNotice(t("Hire page link copied."));
    } catch {
      setError(t("Could not copy the link."));
    }
  }

  const startBooking = (itemId = "", startDate = "") =>
    setBookingDraft({ itemId: itemId || items.find((item) => item.active)?.id || "", startDate, endDate: startDate, customerName: "", customerPhone: "", customerEmail: "", licenceNumber: "", note: "", invoice: true, extras: [] });

  const draftItem = bookingDraft ? items.find((item) => item.id === bookingDraft.itemId) : undefined;
  const draftDays = bookingDraft ? hireDays(bookingDraft.startDate, bookingDraft.endDate) : 0;
  const draftTotal = bookingDraft && draftItem
    ? hireTotal(draftItem.dayPrice, draftDays) + extrasTotal(hireExtraLines(extras, bookingDraft.extras, draftDays, false))
    : 0;
  const draftFree = bookingDraft ? hireIsFree(live, bookingDraft.itemId, bookingDraft.startDate, bookingDraft.endDate) : false;

  return (
    <div className="hire-page">
      <div className="hire-header">
        <button className="primary-button" disabled={!items.length} onClick={() => startBooking()} type="button">
          <Plus size={16} aria-hidden="true" />
          {t("New hire booking")}
        </button>
        <button className="outline-button" onClick={() => setItemDraft({ id: "", name: "", description: "", dayPrice: "", bond: "", imageUrls: [], active: true })} type="button">
          <Plus size={16} aria-hidden="true" />
          {t("Add something to hire")}
        </button>
        <button className="outline-button" onClick={() => setExtraDraft({ id: "", name: "", description: "", price: "", priceMode: "hire", stock: "", active: true })} type="button">
          <Plus size={16} aria-hidden="true" />
          {t("Add an extra")}
        </button>
        {data?.pageUrl ? (
          <button className="outline-button" onClick={() => void copyPageLink()} type="button">
            <Link2 size={16} aria-hidden="true" />
            {t("Copy hire page link")}
          </button>
        ) : null}
      </div>

      {error ? <p className="email-status failed" role="alert">{error}</p> : null}
      {notice ? <p className="email-status" role="status">{notice}</p> : null}
      {loadState === "loading" ? <p className="muted">{t("Loading hire…")}</p> : null}
      {loadState === "error" ? (
        <button className="outline-button" onClick={() => void load()} type="button">{t("Try again")}</button>
      ) : null}

      {itemDraft ? (
        <article className="data-card hire-form">
          <div className="data-card-header compact">
            <h2>{itemDraft.id ? t("Change what's for hire") : t("Add something to hire")}</h2>
            <button aria-label={t("Close")} className="icon-button" onClick={() => setItemDraft(null)} type="button"><X size={16} /></button>
          </div>
          <div className="service-form-grid">
            <label className="settings-field">
              <span>{t("Name")}</span>
              <input className="w-name" onChange={(event) => setItemDraft({ ...itemDraft, name: event.target.value })} placeholder={t("Long-wheelbase van")} value={itemDraft.name} />
            </label>
            <label className="settings-field">
              <span>{t("Price per day")}</span>
              <input className="w-price" inputMode="decimal" min="0" onChange={(event) => setItemDraft({ ...itemDraft, dayPrice: event.target.value })} step="0.01" type="number" value={itemDraft.dayPrice} />
            </label>
            <label className="settings-field">
              <span>{t("Refundable bond")}</span>
              <input className="w-price" inputMode="decimal" min="0" onChange={(event) => setItemDraft({ ...itemDraft, bond: event.target.value })} placeholder={t("None")} step="0.01" type="number" value={itemDraft.bond} />
            </label>
          </div>
          <label className="settings-field">
            <span>{t("Description")}</span>
            <textarea onChange={(event) => setItemDraft({ ...itemDraft, description: event.target.value })} value={itemDraft.description} />
          </label>
          <PhotoPicker
            photos={itemDraft.imageUrls}
            onChange={(imageUrls) => setItemDraft((current) => (current ? { ...current, imageUrls } : current))}
            help={t("Up to {max} photos, shown where it is hired on your website. The first is the cover.", { max: MAX_PRODUCT_PHOTOS })}
          />
          <label className="hire-check">
            <input checked={itemDraft.active} onChange={(event) => setItemDraft({ ...itemDraft, active: event.target.checked })} type="checkbox" />
            {t("Available to hire online")}
          </label>
          <button className="primary-button" disabled={saving || !itemDraft.name.trim()} onClick={() => void saveItem(itemDraft)} type="button">
            {saving ? t("Saving…") : t("Save")}
          </button>
        </article>
      ) : null}

      {extraDraft ? (
        <article className="data-card hire-form">
          <div className="data-card-header compact">
            <h2>{extraDraft.id ? t("Change an extra") : t("Add an extra")}</h2>
            <button aria-label={t("Close")} className="icon-button" onClick={() => setExtraDraft(null)} type="button"><X size={16} /></button>
          </div>
          <div className="service-form-grid">
            <label className="settings-field">
              <span>{t("Name")}</span>
              <input className="w-name" onChange={(event) => setExtraDraft({ ...extraDraft, name: event.target.value })} placeholder={t("Charger cable")} value={extraDraft.name} />
            </label>
            <label className="settings-field">
              <span>{t("Price")}</span>
              <input className="w-price" inputMode="decimal" min="0" onChange={(event) => setExtraDraft({ ...extraDraft, price: event.target.value })} step="0.01" type="number" value={extraDraft.price} />
            </label>
            <label className="settings-field">
              <span>{t("Charged")}</span>
              <select className="w-name" onChange={(event) => setExtraDraft({ ...extraDraft, priceMode: event.target.value === "day" ? "day" : "hire" })} value={extraDraft.priceMode}>
                <option value="hire">{t("Once per hire")}</option>
                <option value="day">{t("Per day")}</option>
              </select>
            </label>
            <label className="settings-field">
              <span>{t("How many you have")}</span>
              <input className="w-price" inputMode="numeric" min="0" onChange={(event) => setExtraDraft({ ...extraDraft, stock: event.target.value })} placeholder={t("No limit")} type="number" value={extraDraft.stock} />
            </label>
          </div>
          <label className="settings-field">
            <span>{t("Description")}</span>
            <textarea onChange={(event) => setExtraDraft({ ...extraDraft, description: event.target.value })} value={extraDraft.description} />
          </label>
          <label className="hire-check">
            <input checked={extraDraft.active} onChange={(event) => setExtraDraft({ ...extraDraft, active: event.target.checked })} type="checkbox" />
            {t("Offered online")}
          </label>
          <button className="primary-button" disabled={saving || !extraDraft.name.trim()} onClick={() => void saveExtra(extraDraft)} type="button">
            {saving ? t("Saving…") : t("Save")}
          </button>
        </article>
      ) : null}

      {bookingDraft ? (
        <article className="data-card hire-form">
          <div className="data-card-header compact">
            <h2>{t("New hire booking")}</h2>
            <button aria-label={t("Close")} className="icon-button" onClick={() => setBookingDraft(null)} type="button"><X size={16} /></button>
          </div>
          <div className="service-form-grid">
            <label className="settings-field">
              <span>{t("What")}</span>
              <select className="w-name" onChange={(event) => setBookingDraft({ ...bookingDraft, itemId: event.target.value })} value={bookingDraft.itemId}>
                {items.map((item) => (
                  <option key={item.id} value={item.id}>{item.name}</option>
                ))}
              </select>
            </label>
            <label className="settings-field">
              <span>{t("First day")}</span>
              <input
                className="w-date"
                onChange={(event) => setBookingDraft({ ...bookingDraft, startDate: event.target.value, endDate: bookingDraft.endDate < event.target.value ? event.target.value : bookingDraft.endDate })}
                type="date"
                value={bookingDraft.startDate}
              />
            </label>
            <label className="settings-field">
              <span>{t("Last day")}</span>
              <input className="w-date" min={bookingDraft.startDate} onChange={(event) => setBookingDraft({ ...bookingDraft, endDate: event.target.value })} type="date" value={bookingDraft.endDate} />
            </label>
          </div>
          {draftDays && draftItem ? (
            <p className={draftFree ? "hire-summary" : "email-status failed"}>
              {draftFree
                ? `${daysLabel(draftDays)} · ${formatMoney(draftTotal, currency)}${draftItem.bond > 0 ? ` + ${t("{amount} bond", { amount: formatMoney(draftItem.bond, currency) })}` : ""}`
                : t("{item} is already out on some of those days.", { item: draftItem.name })}
            </p>
          ) : null}
          {draftDays && draftFree ? (
            <HireExtrasPicker
              choices={bookingDraft.extras}
              days={draftDays}
              endDate={bookingDraft.endDate}
              extras={extras}
              holders={live}
              money={(amount) => formatMoney(amount, currency)}
              onChange={(choices) => setBookingDraft({ ...bookingDraft, extras: choices })}
              startDate={bookingDraft.startDate}
            />
          ) : null}
          <div className="service-form-grid">
            <label className="settings-field">
              <span>{t("Name")}</span>
              <input autoComplete="off" className="w-name" onChange={(event) => setBookingDraft({ ...bookingDraft, customerName: event.target.value })} value={bookingDraft.customerName} />
            </label>
            <label className="settings-field">
              <span>{t("Phone")}</span>
              <input autoComplete="off" className="w-name" onChange={(event) => setBookingDraft({ ...bookingDraft, customerPhone: event.target.value })} type="tel" value={bookingDraft.customerPhone} />
            </label>
            <label className="settings-field">
              <span>{t("Email")}</span>
              <input autoComplete="off" className="w-email" onChange={(event) => setBookingDraft({ ...bookingDraft, customerEmail: event.target.value })} type="email" value={bookingDraft.customerEmail} />
            </label>
            <label className="settings-field">
              <span>{t("Driver licence number")}</span>
              <input autoComplete="off" className="w-name" onChange={(event) => setBookingDraft({ ...bookingDraft, licenceNumber: event.target.value })} value={bookingDraft.licenceNumber} />
            </label>
          </div>
          <label className="settings-field">
            <span>{t("Note")}</span>
            <textarea onChange={(event) => setBookingDraft({ ...bookingDraft, note: event.target.value })} value={bookingDraft.note} />
          </label>
          <label className="hire-check">
            <input checked={bookingDraft.invoice} onChange={(event) => setBookingDraft({ ...bookingDraft, invoice: event.target.checked })} type="checkbox" />
            {t("Create an invoice for it")}
          </label>
          <button className="primary-button" disabled={saving || !draftFree || !bookingDraft.customerName.trim()} onClick={() => void saveBooking(bookingDraft)} type="button">
            {saving ? t("Saving…") : t("Book it")}
          </button>
        </article>
      ) : null}

      {loadState === "ready" && !items.length && !itemDraft ? (
        <p className="hire-empty">{t("Nothing to hire yet. Add what you rent out, with its price per day, and it can be booked here and on your hire page.")}</p>
      ) : null}

      {items.length ? (
        <article className="data-card hire-planner-card">
          <div className="data-card-header compact">
            <h2>{t("Planner")}</h2>
            <div className="hire-planner-nav">
              <button aria-label={t("Earlier")} className="icon-button" onClick={() => setPlannerFrom(addHireDays(plannerFrom, -PLANNER_DAYS))} type="button"><ChevronLeft size={16} /></button>
              <button className="outline-button" onClick={() => setPlannerFrom(today)} type="button">{t("Today")}</button>
              <button aria-label={t("Later")} className="icon-button" onClick={() => setPlannerFrom(addHireDays(plannerFrom, PLANNER_DAYS))} type="button"><ChevronRight size={16} /></button>
            </div>
          </div>
          <div className="hire-planner" style={{ gridTemplateColumns: `minmax(120px, 1.6fr) repeat(${PLANNER_DAYS}, minmax(34px, 1fr))` }}>
            <span />
            {plannerDays.map((date) => {
              const day = new Date(`${date}T00:00:00Z`);
              return (
                <span className={`hire-planner-day ${date === today ? "is-today" : ""}`} key={date}>
                  <small>{day.toLocaleDateString(activeLocale(), { weekday: "narrow", timeZone: "UTC" })}</small>
                  {day.getUTCDate()}
                </span>
              );
            })}
            {items.map((item) => (
              <div className="hire-planner-row" key={item.id}>
                <strong className={item.active ? "" : "is-off"}>{item.name}</strong>
                {plannerDays.map((date) => {
                  const booking = hireOn(bookings, item.id, date);
                  return booking ? (
                    <span className={`hire-planner-cell is-out ${booking.paid ? "is-paid" : ""}`} key={date} title={`${booking.customerName} · ${hireDatesLabel(booking.startDate, booking.endDate)}`}>
                      {booking.startDate === date || date === plannerDays[0] ? booking.customerName.slice(0, 1).toUpperCase() : ""}
                    </span>
                  ) : (
                    <button aria-label={t("Book {item} on {date}", { item: item.name, date })} className="hire-planner-cell" key={date} onClick={() => startBooking(item.id, date)} type="button" />
                  );
                })}
              </div>
            ))}
          </div>
        </article>
      ) : null}

      {items.length ? (
        <article className="data-card">
          <div className="data-card-header compact"><h2>{t("Bookings")}</h2></div>
          {listed.length ? (
            <ul className="hire-list">
              {listed.map((booking) => (
                <li key={booking.id}>
                  <div>
                    <strong>{booking.itemName}</strong>
                    <span>{hireDatesLabel(booking.startDate, booking.endDate)} · {daysLabel(booking.days)} · {formatMoney(booking.total, booking.currency || currency)}</span>
                    <span>{[booking.customerName, booking.customerPhone, booking.customerEmail].filter(Boolean).join(" · ")}</span>
                    {booking.extras.length ? <span>{booking.extras.map((line) => `${line.quantity} × ${line.name}`).join(", ")}</span> : null}
                    {booking.licenceNumber ? <span>{t("Licence: {number}", { number: booking.licenceNumber })}</span> : null}
                    {booking.note ? <span className="hire-note">{booking.note}</span> : null}
                  </div>
                  <div className="hire-list-side">
                    {booking.source === "online" ? <span className="hire-tag">{t("Booked online")}</span> : null}
                    <span className={`hire-tag ${booking.paid ? "is-paid" : ""}`}>{booking.paid ? t("Paid") : booking.invoiceId ? t("Invoiced") : t("Not invoiced")}</span>
                    {booking.status === "cancelled" ? <span className="hire-tag">{t("Cancelled")}</span> : null}
                    {booking.bondStatus === "due" ? <span className="hire-tag">{t("Bond due: {amount}", { amount: formatMoney(booking.bond, booking.currency || currency) })}</span> : null}
                    {booking.bondStatus === "held" ? <span className="hire-tag is-paid">{t("Bond held: {amount}", { amount: formatMoney(booking.bond, booking.currency || currency) })}</span> : null}
                    {booking.bondStatus === "returned" ? <span className="hire-tag">{t("Bond returned")}</span> : null}
                    {booking.bondStatus === "due" && booking.status === "booked" ? (
                      <button className="outline-button" disabled={saving} onClick={() => bondTaken(booking)} type="button">{t("Bond taken")}</button>
                    ) : null}
                    {booking.bondStatus === "held" ? (
                      <button className="outline-button" disabled={saving} onClick={() => setBondReturn({ id: booking.id, kept: "", note: "" })} type="button">{t("Return bond")}</button>
                    ) : null}
                    {booking.status === "booked" ? (
                      <button className="outline-button" disabled={saving} onClick={() => cancelBooking(booking)} type="button">{t("Cancel")}</button>
                    ) : null}
                  </div>
                  {bondReturn?.id === booking.id ? (
                    <div className="hire-bond-return">
                      <label className="settings-field">
                        <span>{t("Keep back (damage, fuel)")}</span>
                        <input className="w-price" inputMode="decimal" max={booking.bond} min="0" onChange={(event) => setBondReturn({ ...bondReturn, kept: event.target.value })} placeholder="0" step="0.01" type="number" value={bondReturn.kept} />
                      </label>
                      {Number(bondReturn.kept) > 0 ? (
                        <label className="settings-field">
                          <span>{t("Why")}</span>
                          <input className="w-prose" onChange={(event) => setBondReturn({ ...bondReturn, note: event.target.value })} value={bondReturn.note} />
                        </label>
                      ) : null}
                      <button
                        className="primary-button"
                        disabled={saving || Number(bondReturn.kept) > booking.bond || (Number(bondReturn.kept) > 0 && !bondReturn.note.trim())}
                        onClick={() => void returnBond(booking, bondReturn)}
                        type="button"
                      >
                        {booking.bondOnCard
                          ? t("Refund {amount} to card", { amount: formatMoney(Math.max(0, booking.bond - (Number(bondReturn.kept) || 0)), booking.currency || currency) })
                          : t("Mark {amount} returned", { amount: formatMoney(Math.max(0, booking.bond - (Number(bondReturn.kept) || 0)), booking.currency || currency) })}
                      </button>
                      <button className="outline-button" onClick={() => setBondReturn(null)} type="button">{t("Not now")}</button>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="hire-empty">{t("No hires booked.")}</p>
          )}
        </article>
      ) : null}

      {items.length ? (
        <article className="data-card">
          <div className="data-card-header compact"><h2>{t("For hire")}</h2></div>
          <ul className="hire-list">
            {items.map((item) => (
              <li key={item.id}>
                <div>
                  <strong>{item.name}</strong>
                  <span>
                    {t("{amount} per day", { amount: formatMoney(item.dayPrice, currency) })}
                    {item.bond > 0 ? ` · ${t("{amount} bond", { amount: formatMoney(item.bond, currency) })}` : ""}
                  </span>
                  {item.description ? <span>{item.description}</span> : null}
                </div>
                <div className="hire-list-side">
                  {item.active ? null : <span className="hire-tag">{t("Not online")}</span>}
                  <button aria-label={t("Edit {name}", { name: item.name })} className="icon-button" onClick={() => setItemDraft({ id: item.id, name: item.name, description: item.description, dayPrice: String(item.dayPrice), bond: item.bond ? String(item.bond) : "", imageUrls: item.imageUrls, active: item.active })} type="button"><Pencil size={16} /></button>
                  <button aria-label={t("Delete {name}", { name: item.name })} className="icon-button" disabled={saving} onClick={() => deleteItem(item)} type="button"><Trash2 size={16} /></button>
                </div>
              </li>
            ))}
          </ul>
        </article>
      ) : null}
      {extras.length ? (
        <article className="data-card">
          <div className="data-card-header compact"><h2>{t("Extras")}</h2></div>
          <ul className="hire-list">
            {extras.map((extra) => (
              <li key={extra.id}>
                <div>
                  <strong>{extra.name}</strong>
                  <span>
                    {extraPriceLabel(extra, (amount) => formatMoney(amount, currency))}
                    {extra.stock !== null ? ` · ${t("{count} in stock", { count: extra.stock })}` : ""}
                  </span>
                  {extra.description ? <span>{extra.description}</span> : null}
                </div>
                <div className="hire-list-side">
                  {extra.active ? null : <span className="hire-tag">{t("Not online")}</span>}
                  <button aria-label={t("Edit {name}", { name: extra.name })} className="icon-button" onClick={() => setExtraDraft({ id: extra.id, name: extra.name, description: extra.description, price: String(extra.price), priceMode: extra.priceMode, stock: extra.stock === null ? "" : String(extra.stock), active: extra.active })} type="button"><Pencil size={16} /></button>
                  <button aria-label={t("Delete {name}", { name: extra.name })} className="icon-button" disabled={saving} onClick={() => deleteExtra(extra)} type="button"><Trash2 size={16} /></button>
                </div>
              </li>
            ))}
          </ul>
        </article>
      ) : null}
    </div>
  );
}
