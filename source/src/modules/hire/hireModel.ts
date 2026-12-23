// What the Hire screens know about a hire. The day arithmetic is the
// server's own (hire-dates.mts), so a screen and the server never disagree
// about how long a hire is or whether two clash.

import { activeLocale } from "../../lib/activeCountry";
import { addHireDays, hireDays, hireOverlaps } from "../../../netlify/functions/_shared/hire-dates.mts";
import type { HireExtraChoice, HireExtraLine } from "../../../netlify/functions/_shared/hire-extras.mts";

export type HireItem = { id: string; name: string; description: string; dayPrice: number; bond: number; active: boolean };

export type HireBooking = {
  id: string;
  itemId: string;
  itemName: string;
  startDate: string;
  endDate: string;
  days: number;
  status: "booked" | "cancelled";
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  note: string;
  extras: HireExtraLine[];
  total: number;
  currency: string;
  source: "staff" | "online";
  invoiceId: string;
  paid: boolean;
  /** The refundable bond, kept apart from `total`. */
  bond: number;
  bondStatus: "none" | "due" | "held" | "returned";
  /** It sits in a card payment, so returning it refunds the card. */
  bondOnCard: boolean;
  bondReturned: number;
  bondNote: string;
  licenceNumber: string;
};

/** Days an item is already out, and the extras out with it. */
export type TakenDays = { itemId: string; startDate: string; endDate: string; extras: HireExtraChoice[] };

/** True when the item is free for every one of those days. */
export function hireIsFree(taken: TakenDays[], itemId: string, startDate: string, endDate: string): boolean {
  if (!hireDays(startDate, endDate)) return false;
  return !taken.some((entry) => entry.itemId === itemId && hireOverlaps(entry, { startDate, endDate }));
}

/** "24 Dec", or "24 Dec - 26 Dec" when it runs longer than a day. */
export function hireDatesLabel(startDate: string, endDate: string, locale = activeLocale()): string {
  const label = (date: string) =>
    new Date(`${date}T00:00:00Z`).toLocaleDateString(locale, { day: "numeric", month: "short", timeZone: "UTC" });
  return startDate === endDate ? label(startDate) : `${label(startDate)} - ${label(endDate)}`;
}

/** `count` days in a row, starting at `from`. */
export function hireDayRange(from: string, count: number): string[] {
  return Array.from({ length: count }, (_, index) => addHireDays(from, index));
}

/** The booking that has this item out on this day, if any. */
export function hireOn(bookings: HireBooking[], itemId: string, date: string): HireBooking | undefined {
  return bookings.find(
    (booking) => booking.status === "booked" && booking.itemId === itemId && booking.startDate <= date && date <= booking.endDate,
  );
}
