// What the Hire screens know about a hire. The day arithmetic is the
// server's own (hire-dates.mts), so a screen and the server never disagree
// about how long a hire is or whether two clash.

import { activeLocale } from "../../lib/activeCountry";
import { addHireDays, hireDays, hireOverlaps } from "../../../netlify/functions/_shared/hire-dates.mts";
import type { HireExtra, HireExtraChoice, HireExtraLine } from "../../../netlify/functions/_shared/hire-extras.mts";

export type HireItem = { id: string; name: string; description: string; dayPrice: number; bond: number; imageUrls: string[]; active: boolean };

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

/** Something a visitor can hire, as the public pages are told about it. */
export type HirePublicItem = { id: string; name: string; description: string; dayPrice: number; bond: number; imageUrls: string[] };

/** What a public hire page is given: what can be hired, what it costs and the days already gone. */
export type HirePublicPage = {
  open: boolean;
  businessName: string;
  today: string;
  currency: string;
  taxName: string;
  taxRate: number;
  taxInclusive: boolean;
  cardPayments: boolean;
  items: HirePublicItem[];
  extras: HireExtra[];
  taken: TakenDays[];
};

/** The answer to a booking made on a public page. `payUrl` is the card page, when the business takes cards. */
export type HireBooked = { booking: { itemName: string; startDate: string; endDate: string; days: number; bond: number }; amountDue: number; payUrl: string };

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

// --- A month at a time, for a calendar of days to hire -----------------------
//
// A month is "2026-12". Like the hire's own days it is plain text, so nothing
// here depends on the timezone of whoever is looking.

/** The month a day is in. */
export function hireMonthOf(date: string): string {
  return date.slice(0, 7);
}

/** The month `by` months on (or back). */
export function hireMonthShift(month: string, by: number): string {
  const [year, index] = month.split("-").map(Number);
  return new Date(Date.UTC(year, index - 1 + by, 1)).toISOString().slice(0, 7);
}

/** Every day of a month, and how many empty squares come before the 1st in a week that starts on Monday. */
export function hireMonthDays(month: string): { blanks: number; days: string[] } {
  const [year, index] = month.split("-").map(Number);
  const count = new Date(Date.UTC(year, index, 0)).getUTCDate();
  return {
    blanks: (new Date(Date.UTC(year, index - 1, 1)).getUTCDay() + 6) % 7,
    days: Array.from({ length: count }, (_, day) => `${month}-${String(day + 1).padStart(2, "0")}`),
  };
}

/** "December 2026". */
export function hireMonthLabel(month: string, locale = activeLocale()): string {
  return new Date(`${month}-01T00:00:00Z`).toLocaleDateString(locale, { month: "long", year: "numeric", timeZone: "UTC" });
}
