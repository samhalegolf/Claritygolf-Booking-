/**
 * The day arithmetic of a hire. No database: the screens use it too.
 *
 * Dates are plain days ("2026-12-24"), in the business's own timezone. A hire
 * from the 24th to the 26th is out on three days and both ends count.
 */

export const MAX_HIRE_DAYS = 60;

/** A real calendar day written YYYY-MM-DD, or "". */
export function cleanHireDate(value: unknown): string {
  const text = String(value ?? "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return "";
  const date = new Date(`${text}T00:00:00Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== text ? "" : text;
}

/** How many days a hire is out for, both ends counted. 0 when the dates make no sense. */
export function hireDays(startDate: string, endDate: string): number {
  const start = cleanHireDate(startDate);
  const end = cleanHireDate(endDate);
  if (!start || !end || end < start) return 0;
  return Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000) + 1;
}

export function hireTotal(dayPrice: number, days: number): number {
  return Math.round(dayPrice * days * 100) / 100;
}

/** Today's date where the business is. */
export function todayIn(timeZone: string, now = new Date()): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: timeZone || "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

/** Why these dates cannot be hired, or "" when they can. Whether the item is free is a separate question. */
export function hireDatesProblem(startDate: string, endDate: string, today: string): string {
  const days = hireDays(startDate, endDate);
  if (!days) return "Choose the day the hire starts and the day it ends.";
  if (startDate < today) return "A hire can't start in the past.";
  if (days > MAX_HIRE_DAYS) return `A hire can be up to ${MAX_HIRE_DAYS} days.`;
  return "";
}

/** True when two hires of the same item would have it out on the same day. */
export function hireOverlaps(a: { startDate: string; endDate: string }, b: { startDate: string; endDate: string }): boolean {
  return a.startDate <= b.endDate && b.startDate <= a.endDate;
}

/** The day `days` after `date` (before it, when negative). */
export function addHireDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}
