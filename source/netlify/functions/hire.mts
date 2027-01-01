import type { Config } from "@netlify/functions";

import { bookHire, cancelHire, hireBusiness, hirePageUrl, returnHireBond, takeHireBond } from "./billing-api.mts";
import { requireCoachActor } from "./_shared/coach-auth.mts";
import {
  addHireDays,
  deleteHireExtra,
  deleteHireItem,
  listHireBookings,
  listHireExtras,
  listHireItems,
  saveHireExtra,
  saveHireItem,
} from "./_shared/hire.mts";
import { json } from "./_shared/http.mts";
import { cleanImageUrls } from "./_shared/online-shop.mts";
import { cleanString } from "./_shared/values.mts";

/**
 * Hire, for anyone signed in to the business.
 *
 *   GET    /api/hire                        what can be hired, and its bookings from a month back
 *   POST   /api/hire/items                  add something to hire
 *   PUT    /api/hire/items/:id              change it
 *   DELETE /api/hire/items/:id              remove it (only if it was never hired)
 *   POST   /api/hire/extras                 add an extra that can go out with a hire
 *   PUT    /api/hire/extras/:id             change it
 *   DELETE /api/hire/extras/:id             remove it
 *   POST   /api/hire/bookings               book it out
 *   POST   /api/hire/bookings/:id/cancel    cancel a booking and free its days
 *   POST   /api/hire/bookings/:id/bond-taken    the bond was taken by hand
 *   POST   /api/hire/bookings/:id/bond-return   give the bond back, less anything kept
 */

function itemFromBody(body: Record<string, unknown>) {
  return {
    name: cleanString(body?.name, "", 120),
    description: cleanString(body?.description, "", 500),
    dayPrice: money(body?.dayPrice),
    bond: money(body?.bond),
    imageUrls: cleanImageUrls(body?.imageUrls),
    active: body?.active !== false,
  };
}

function money(value: unknown) {
  const amount = Number(value);
  return Number.isFinite(amount) ? Math.min(100_000, Math.max(0, Math.round(amount * 100) / 100)) : 0;
}

function extraFromBody(body: Record<string, unknown>) {
  const stock = body?.stock === null || body?.stock === undefined || body?.stock === "" ? null : Math.floor(Number(body.stock));
  return {
    name: cleanString(body?.name, "", 120),
    description: cleanString(body?.description, "", 500),
    price: money(body?.price),
    priceMode: body?.priceMode === "day" ? ("day" as const) : ("hire" as const),
    stock: stock === null || !Number.isFinite(stock) ? null : Math.min(10_000, Math.max(0, stock)),
    active: body?.active !== false,
  };
}

export default async function handler(req: Request) {
  try {
    const actor = await requireCoachActor(req);
    const accountId = actor.accountId;
    const url = new URL(req.url);
    const [section = "", id = "", action = ""] = url.pathname.replace(/^\/api\/hire\/?/, "").split("/");
    const body = req.method === "GET" ? {} : ((await req.json().catch(() => ({}))) as Record<string, unknown>);

    if (req.method === "GET" && !section) {
      const business = await hireBusiness(accountId);
      const [items, extras, bookings] = await Promise.all([
        listHireItems(accountId),
        listHireExtras(accountId),
        listHireBookings(accountId, addHireDays(business.today, -30)),
      ]);
      return json({ items, extras, bookings, today: business.today, currency: business.currency, pageUrl: await hirePageUrl(accountId) });
    }

    if (section === "items") {
      if (req.method === "DELETE" && id) {
        const outcome = await deleteHireItem(accountId, id);
        if (outcome === "has_bookings") {
          return json({ error: "has_bookings", message: "This has been hired before, so it can't be deleted. Switch it off instead." }, 409);
        }
        return outcome === "deleted" ? json({ ok: true }) : json({ error: "not_found" }, 404);
      }
      if ((req.method === "POST" && !id) || (req.method === "PUT" && id)) {
        const input = itemFromBody(body);
        if (!input.name) return json({ error: "invalid", message: "Give it a name." }, 400);
        const item = await saveHireItem(accountId, id, input);
        return item ? json({ item }) : json({ error: "not_found" }, 404);
      }
    }

    if (section === "extras") {
      if (req.method === "DELETE" && id) {
        return (await deleteHireExtra(accountId, id)) ? json({ ok: true }) : json({ error: "not_found" }, 404);
      }
      if ((req.method === "POST" && !id) || (req.method === "PUT" && id)) {
        const input = extraFromBody(body);
        if (!input.name) return json({ error: "invalid", message: "Give it a name." }, 400);
        const extra = await saveHireExtra(accountId, id, input);
        return extra ? json({ extra }) : json({ error: "not_found" }, 404);
      }
    }

    if (section === "bookings" && req.method === "POST") {
      if (!id) return json(await bookHire(accountId, body, { source: "staff" }));
      if (action === "cancel") {
        const result = await cancelHire(accountId, id);
        return result ? json(result) : json({ error: "not_found" }, 404);
      }
      if (action === "bond-taken") {
        const result = await takeHireBond(accountId, id);
        return result ? json(result) : json({ error: "not_found", message: "There is no bond due on this hire." }, 404);
      }
      if (action === "bond-return") {
        const result = await returnHireBond(accountId, id, body);
        return result ? json(result) : json({ error: "not_found", message: "There is no bond held on this hire." }, 404);
      }
    }
    return json({ error: "not_found" }, 404);
  } catch (error) {
    const status = Number((error as { status?: number })?.status) || 500;
    if (status >= 500) console.error("hire:failed", error);
    return json(
      { error: "failed", message: status >= 500 ? "Something went wrong. Please try again." : (error as Error).message },
      status,
    );
  }
}

export const config: Config = { path: ["/api/hire", "/api/hire/*"] };
