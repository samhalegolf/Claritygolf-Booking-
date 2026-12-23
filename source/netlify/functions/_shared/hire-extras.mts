/**
 * Hired extras: the arithmetic. No database, so the screens use it too.
 *
 * An extra is priced per day ("day") or once for the whole hire ("hire"), and
 * may have a limited stock. Stock is counted day by day: three cables out on
 * Monday and three different ones on Friday need three cables, not six.
 */
import { addHireDays, hireDays, hireOverlaps } from "./hire-dates.mts";

export const MAX_EXTRA_QUANTITY = 99;

export type HireExtraPriceMode = "day" | "hire";

export type HireExtra = {
  id: string;
  name: string;
  description: string;
  price: number;
  priceMode: HireExtraPriceMode;
  /** How many the business has. null: it never runs out. */
  stock: number | null;
  active: boolean;
};

/** What a customer asked for. */
export type HireExtraChoice = { extraId: string; quantity: number };

/** An extra as a booking keeps it: its own copy of the name and price. */
export type HireExtraLine = {
  extraId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  priceMode: HireExtraPriceMode;
  lineTotal: number;
};

/** A hire already holding extras over some days. */
export type HireExtraHolder = { startDate: string; endDate: string; extras: HireExtraChoice[] };

export function cleanExtraChoices(raw: unknown): HireExtraChoice[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map<string, number>();
  for (const entry of raw) {
    const extraId = String((entry as HireExtraChoice)?.extraId ?? "").slice(0, 80);
    const quantity = Math.floor(Number((entry as HireExtraChoice)?.quantity));
    if (!extraId || !Number.isFinite(quantity) || quantity <= 0) continue;
    byId.set(extraId, Math.min(MAX_EXTRA_QUANTITY, (byId.get(extraId) ?? 0) + quantity));
  }
  return [...byId].map(([extraId, quantity]) => ({ extraId, quantity }));
}

/** What a quantity of an extra costs over a hire of `days`. */
export function extraLineTotal(price: number, priceMode: HireExtraPriceMode, quantity: number, days: number): number {
  return Math.round(price * quantity * (priceMode === "day" ? days : 1) * 100) / 100;
}

/** The chosen extras priced for this hire. Anything unknown or not on offer is dropped. */
export function hireExtraLines(extras: HireExtra[], choices: HireExtraChoice[], days: number, onlyActive: boolean): HireExtraLine[] {
  return cleanExtraChoices(choices).flatMap((choice) => {
    const extra = extras.find((entry) => entry.id === choice.extraId);
    if (!extra || (onlyActive && !extra.active)) return [];
    return [{
      extraId: extra.id,
      name: extra.name,
      quantity: choice.quantity,
      unitPrice: extra.price,
      priceMode: extra.priceMode,
      lineTotal: extraLineTotal(extra.price, extra.priceMode, choice.quantity, days),
    }];
  });
}

export function extrasTotal(lines: Pick<HireExtraLine, "lineTotal">[]): number {
  return Math.round(lines.reduce((sum, line) => sum + line.lineTotal, 0) * 100) / 100;
}

/**
 * How many of an extra are free for every day of these dates, given the hires
 * already holding some. null when it never runs out.
 */
export function extraLeft(extra: Pick<HireExtra, "id" | "stock">, holders: HireExtraHolder[], startDate: string, endDate: string): number | null {
  if (extra.stock === null) return null;
  const days = hireDays(startDate, endDate);
  const using = holders.filter((holder) => hireOverlaps(holder, { startDate, endDate }) && holder.extras.some((line) => line.extraId === extra.id));
  let busiest = 0;
  for (let index = 0; index < days; index += 1) {
    const date = addHireDays(startDate, index);
    const out = using
      .filter((holder) => holder.startDate <= date && date <= holder.endDate)
      .reduce((sum, holder) => sum + holder.extras.filter((line) => line.extraId === extra.id).reduce((n, line) => n + line.quantity, 0), 0);
    busiest = Math.max(busiest, out);
  }
  return Math.max(0, extra.stock - busiest);
}

/** The first chosen extra there are not enough of, or null when all can be had. */
export function extraShortfall(extras: HireExtra[], choices: HireExtraChoice[], holders: HireExtraHolder[], startDate: string, endDate: string) {
  for (const choice of cleanExtraChoices(choices)) {
    const extra = extras.find((entry) => entry.id === choice.extraId);
    if (!extra) continue;
    const left = extraLeft(extra, holders, startDate, endDate);
    if (left !== null && choice.quantity > left) return { extra, left };
  }
  return null;
}
