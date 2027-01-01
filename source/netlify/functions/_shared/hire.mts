/**
 * Hire: things rented out by the day, and the bookings of them. See the hire
 * migration for why this is not part of the calendar.
 *
 * Dates are plain days ("2026-12-24"), in the business's own timezone. A hire
 * from the 24th to the 26th is out on three days and both ends count.
 */
import { randomBytes } from "node:crypto";

import { db } from "./settings-store.mts";
import { hireDays, hireTotal } from "./hire-dates.mts";

import type { HireExtra, HireExtraLine } from "./hire-extras.mts";
import { extrasTotal } from "./hire-extras.mts";
import { cleanImageUrls } from "./online-shop.mts";

export * from "./hire-dates.mts";
export * from "./hire-extras.mts";

export type HireItem = {
  id: string;
  name: string;
  description: string;
  dayPrice: number;
  /** A refundable amount held while it is out. 0: none. */
  bond: number;
  /** Its photos, in order; the first is the cover. */
  imageUrls: string[];
  active: boolean;
};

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
  dayPrice: number;
  /** The extras that go out with it, as agreed at booking. */
  extras: HireExtraLine[];
  /** The hire and its extras together. */
  total: number;
  currency: string;
  source: "staff" | "online";
  invoiceId: string;
  /** Its invoice has been paid in full. */
  paid: boolean;
  /** The refundable bond: how much, and where it is. Never part of `total`. */
  bond: number;
  bondStatus: HireBondStatus;
  /** Whether the bond sits in a card payment it can be refunded from. */
  bondOnCard: boolean;
  /** What went back to the customer, once returned. */
  bondReturned: number;
  bondNote: string;
  /** The hirer's driver licence number. */
  licenceNumber: string;
  createdAt: string;
};

/** due: not taken yet. held: the business has it. returned: it went back, less anything kept. */
export type HireBondStatus = "none" | "due" | "held" | "returned";

export type HireItemInput = Pick<HireItem, "name" | "description" | "dayPrice" | "bond" | "imageUrls" | "active">;

export type HireBookingInput = Pick<
  HireBooking,
  "itemId" | "startDate" | "endDate" | "customerName" | "customerEmail" | "customerPhone" | "note" | "currency" | "source" | "licenceNumber"
>;

// The driver hands a DATE back as a Date at midnight in the server's own
// timezone, so it is read back with the local getters, never as UTC.
function day(value: unknown): string {
  if (!(value instanceof Date)) return String(value ?? "").slice(0, 10);
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
}

function rowToItem(row: Record<string, unknown>): HireItem {
  return {
    id: String(row.id),
    name: String(row.name ?? ""),
    description: String(row.description ?? ""),
    dayPrice: Number(row.day_price) || 0,
    bond: Number(row.bond) || 0,
    imageUrls: cleanImageUrls(row.image_urls),
    active: row.active !== false,
  };
}

function rowToBooking(row: Record<string, unknown>): HireBooking {
  const startDate = day(row.start_date);
  const endDate = day(row.end_date);
  return {
    id: String(row.id),
    itemId: String(row.item_id),
    itemName: String(row.item_name ?? ""),
    startDate,
    endDate,
    days: hireDays(startDate, endDate),
    status: row.status === "cancelled" ? "cancelled" : "booked",
    customerName: String(row.customer_name ?? ""),
    customerEmail: String(row.customer_email ?? ""),
    customerPhone: String(row.customer_phone ?? ""),
    note: String(row.note ?? ""),
    dayPrice: Number(row.day_price) || 0,
    extras: Array.isArray(row.extras) ? (row.extras as HireExtraLine[]) : [],
    total: Number(row.total) || 0,
    currency: String(row.currency ?? ""),
    source: row.source === "online" ? "online" : "staff",
    invoiceId: String(row.invoice_id ?? ""),
    paid: row.invoice_status === "paid",
    bond: Number(row.bond) || 0,
    bondStatus: (["due", "held", "returned"] as const).find((status) => status === row.bond_status) ?? "none",
    bondOnCard: Boolean(row.bond_payment_intent),
    bondReturned: Number(row.bond_returned) || 0,
    bondNote: String(row.bond_note ?? ""),
    licenceNumber: String(row.licence_number ?? ""),
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at ?? ""),
  };
}

function requireAccount(accountId: string, action: string) {
  if (!accountId) throw new Error(`${action}: accountId is required`);
}

export async function listHireItems(accountId: string): Promise<HireItem[]> {
  requireAccount(accountId, "listHireItems");
  const rows = await db().sql`SELECT * FROM hire_items WHERE account_id = ${accountId} ORDER BY name`;
  return rows.map(rowToItem);
}

export async function saveHireItem(accountId: string, id: string, input: HireItemInput): Promise<HireItem | null> {
  requireAccount(accountId, "saveHireItem");
  const rows = id
    ? await db().sql`
        UPDATE hire_items SET name = ${input.name}, description = ${input.description}, day_price = ${input.dayPrice},
          bond = ${input.bond}, image_urls = ${JSON.stringify(input.imageUrls)}::jsonb, active = ${input.active}, updated_at = NOW()
        WHERE account_id = ${accountId} AND id = ${id} RETURNING *`
    : await db().sql`
        INSERT INTO hire_items (id, account_id, name, description, day_price, bond, image_urls, active)
        VALUES (${`hire-${randomBytes(8).toString("hex")}`}, ${accountId}, ${input.name}, ${input.description}, ${input.dayPrice},
          ${input.bond}, ${JSON.stringify(input.imageUrls)}::jsonb, ${input.active})
        RETURNING *`;
  return rows[0] ? rowToItem(rows[0]) : null;
}

/** Remove an item that has never been hired. One with bookings is switched off instead, by the caller. */
export async function deleteHireItem(accountId: string, id: string): Promise<"deleted" | "has_bookings" | "not_found"> {
  requireAccount(accountId, "deleteHireItem");
  const used = await db().sql`SELECT 1 FROM hire_bookings WHERE account_id = ${accountId} AND item_id = ${id} LIMIT 1`;
  if (used.length) return "has_bookings";
  const rows = await db().sql`DELETE FROM hire_items WHERE account_id = ${accountId} AND id = ${id} RETURNING id`;
  return rows.length ? "deleted" : "not_found";
}

export type HireExtraInput = Pick<HireExtra, "name" | "description" | "price" | "priceMode" | "stock" | "active">;

function rowToExtra(row: Record<string, unknown>): HireExtra {
  return {
    id: String(row.id),
    name: String(row.name ?? ""),
    description: String(row.description ?? ""),
    price: Number(row.price) || 0,
    priceMode: row.price_mode === "day" ? "day" : "hire",
    stock: row.stock === null || row.stock === undefined ? null : Number(row.stock),
    active: row.active !== false,
  };
}

export async function listHireExtras(accountId: string): Promise<HireExtra[]> {
  requireAccount(accountId, "listHireExtras");
  const rows = await db().sql`SELECT * FROM hire_extras WHERE account_id = ${accountId} ORDER BY name`;
  return rows.map(rowToExtra);
}

export async function saveHireExtra(accountId: string, id: string, input: HireExtraInput): Promise<HireExtra | null> {
  requireAccount(accountId, "saveHireExtra");
  const rows = id
    ? await db().sql`
        UPDATE hire_extras SET name = ${input.name}, description = ${input.description}, price = ${input.price},
          price_mode = ${input.priceMode}, stock = ${input.stock}, active = ${input.active}, updated_at = NOW()
        WHERE account_id = ${accountId} AND id = ${id} RETURNING *`
    : await db().sql`
        INSERT INTO hire_extras (id, account_id, name, description, price, price_mode, stock, active)
        VALUES (${`hirex-${randomBytes(8).toString("hex")}`}, ${accountId}, ${input.name}, ${input.description}, ${input.price},
          ${input.priceMode}, ${input.stock}, ${input.active})
        RETURNING *`;
  return rows[0] ? rowToExtra(rows[0]) : null;
}

/** Bookings keep their own copy of an extra, so one can always be removed. */
export async function deleteHireExtra(accountId: string, id: string): Promise<boolean> {
  requireAccount(accountId, "deleteHireExtra");
  const rows = await db().sql`DELETE FROM hire_extras WHERE account_id = ${accountId} AND id = ${id} RETURNING id`;
  return rows.length > 0;
}

/** Bookings that end on or after `fromDate`, and any older one still holding a bond, soonest first. */
export async function listHireBookings(accountId: string, fromDate: string): Promise<HireBooking[]> {
  requireAccount(accountId, "listHireBookings");
  const rows = await db().sql`
    SELECT hb.*, bi.status AS invoice_status
    FROM hire_bookings hb
    LEFT JOIN billing_invoices bi ON bi.id = hb.invoice_id AND bi.account_id = hb.account_id
    WHERE hb.account_id = ${accountId} AND (hb.end_date >= ${fromDate} OR hb.bond_status = 'held')
    ORDER BY hb.start_date, hb.created_at LIMIT 1000`;
  return rows.map(rowToBooking);
}

export class HireUnavailableError extends Error {
  status = 409;
  code = "HIRE_UNAVAILABLE";
  constructor() {
    super("Those days have just been taken. Choose different days.");
  }
}

/**
 * Book the item for those days at its price today. The database refuses a
 * booking that overlaps another (hire_bookings_no_overlap), so two people
 * booking the same day cannot both succeed.
 */
export async function createHireBooking(accountId: string, item: HireItem, input: HireBookingInput, extras: HireExtraLine[] = []): Promise<HireBooking> {
  requireAccount(accountId, "createHireBooking");
  const days = hireDays(input.startDate, input.endDate);
  const total = Math.round((hireTotal(item.dayPrice, days) + extrasTotal(extras)) * 100) / 100;
  try {
    const rows = await db().sql`
      INSERT INTO hire_bookings (
        id, account_id, item_id, item_name, start_date, end_date,
        customer_name, customer_email, customer_phone, note, day_price, extras, total, currency, source,
        bond, bond_status, licence_number
      ) VALUES (
        ${`hirebk-${randomBytes(9).toString("hex")}`}, ${accountId}, ${item.id}, ${item.name}, ${input.startDate}, ${input.endDate},
        ${input.customerName}, ${input.customerEmail}, ${input.customerPhone}, ${input.note},
        ${item.dayPrice}, ${JSON.stringify(extras)}::jsonb, ${total}, ${input.currency}, ${input.source},
        ${item.bond}, ${item.bond > 0 ? "due" : "none"}, ${input.licenceNumber}
      )
      RETURNING *`;
    return rowToBooking(rows[0]);
  } catch (error) {
    // 23P01: the exclusion constraint.
    if ((error as { code?: string })?.code === "23P01") throw new HireUnavailableError();
    throw error;
  }
}

export async function cancelHireBooking(accountId: string, id: string): Promise<HireBooking | null> {
  requireAccount(accountId, "cancelHireBooking");
  const rows = await db().sql`
    UPDATE hire_bookings SET status = 'cancelled', updated_at = NOW()
    WHERE account_id = ${accountId} AND id = ${id} RETURNING *`;
  return rows[0] ? rowToBooking(rows[0]) : null;
}

export async function setHireInvoice(accountId: string, id: string, invoiceId: string): Promise<void> {
  requireAccount(accountId, "setHireInvoice");
  await db().sql`UPDATE hire_bookings SET invoice_id = ${invoiceId}, updated_at = NOW() WHERE account_id = ${accountId} AND id = ${id}`;
}

/**
 * The bond has been taken. From a card payment when `paymentIntent` is given
 * (which is then what it is refunded from), by hand otherwise. Only a bond
 * that is still due moves, so the same payment arriving twice changes nothing.
 */
export async function markHireBondHeld(accountId: string, id: string, paymentIntent = ""): Promise<boolean> {
  requireAccount(accountId, "markHireBondHeld");
  const rows = await db().sql`
    UPDATE hire_bookings SET bond_status = 'held', bond_payment_intent = ${paymentIntent || null}, updated_at = NOW()
    WHERE account_id = ${accountId} AND id = ${id} AND bond_status = 'due' RETURNING id`;
  return rows.length > 0;
}

/**
 * Claim a held bond for returning: it moves to returned in one step, so two
 * clicks cannot both refund it. Answers with the card payment to refund from
 * ("" for a bond taken by hand), or null when there was no held bond to return.
 */
export async function claimHireBondReturn(accountId: string, id: string, returned: number, note: string): Promise<{ paymentIntent: string } | null> {
  requireAccount(accountId, "claimHireBondReturn");
  const rows = await db().sql`
    UPDATE hire_bookings SET bond_status = 'returned', bond_returned = ${returned}, bond_note = ${note}, updated_at = NOW()
    WHERE account_id = ${accountId} AND id = ${id} AND bond_status = 'held' RETURNING bond_payment_intent`;
  return rows[0] ? { paymentIntent: String(rows[0].bond_payment_intent ?? "") } : null;
}

/** The refund did not go through: the bond is still held. */
export async function releaseHireBondReturn(accountId: string, id: string): Promise<void> {
  requireAccount(accountId, "releaseHireBondReturn");
  await db().sql`
    UPDATE hire_bookings SET bond_status = 'held', bond_returned = NULL, bond_note = '', updated_at = NOW()
    WHERE account_id = ${accountId} AND id = ${id} AND bond_status = 'returned'`;
}

export async function readHireBooking(accountId: string, id: string): Promise<HireBooking | null> {
  requireAccount(accountId, "readHireBooking");
  const rows = await db().sql`SELECT * FROM hire_bookings WHERE account_id = ${accountId} AND id = ${id}`;
  return rows[0] ? rowToBooking(rows[0]) : null;
}
