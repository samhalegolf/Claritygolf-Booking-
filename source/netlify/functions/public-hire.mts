import type { Config, Context } from "@netlify/functions";

import { bookHire, hireBusiness } from "./billing-api.mts";
import { cleanReturnPath } from "./public-shop.mts";
import { resolvePublicAccount } from "./_shared/coach-auth.mts";
import { listHireBookings, listHireExtras, listHireItems } from "./_shared/hire.mts";
import { json, visitorKey } from "./_shared/http.mts";
import { checkRateLimit } from "./_shared/public-api/http.mts";
import { cleanString } from "./_shared/values.mts";

/**
 * The two calls behind hiring online, made by the hire page at
 * /<business>/hire and by a Hire block on a page of the business's website.
 * Nobody signs in, so the business is always named (?business=<slug>), as the
 * shop's is.
 *
 *   GET  /api/public-hire    what can be hired, and the days each is already out
 *   POST /api/public-hire    book it; answers with a card link when the business takes cards
 */

const HIRE_BOOKINGS_PER_MINUTE = 6;

export default async function handler(req: Request, context: Context) {
  const url = new URL(req.url);
  try {
    const slug = cleanString(url.searchParams.get("business"), "", 120);
    const account = slug ? await resolvePublicAccount(slug) : null;
    if (!account) return json({ error: "unknown_business", message: "This page was not found." }, 404);

    if (req.method === "GET") {
      const business = await hireBusiness(account.id);
      if (!business.enabled) return json({ open: false, businessName: business.businessName, items: [], extras: [], taken: [] });
      const [items, extras, bookings] = await Promise.all([
        listHireItems(account.id),
        listHireExtras(account.id),
        listHireBookings(account.id, business.today),
      ]);
      return json({
        open: true,
        businessName: business.businessName,
        today: business.today,
        currency: business.currency,
        taxName: business.taxName,
        taxRate: business.taxRate,
        taxInclusive: business.taxInclusive,
        cardPayments: business.cardPayments,
        items: items.filter((item) => item.active).map(({ id, name, description, dayPrice, bond, imageUrls }) => ({ id, name, description, dayPrice, bond, imageUrls })),
        extras: extras.filter((extra) => extra.active).map(({ id, name, description, price, priceMode, stock }) => ({ id, name, description, price, priceMode, stock, active: true })),
        // Only which days and extras are gone. Nothing about who has them.
        taken: bookings
          .filter((booking) => booking.status === "booked")
          .map(({ itemId, startDate, endDate, extras: lines }) => ({
            itemId,
            startDate,
            endDate,
            extras: lines.map(({ extraId, quantity }) => ({ extraId, quantity })),
          })),
      });
    }

    if (req.method === "POST") {
      const limit = await checkRateLimit(`public-hire:${visitorKey(req, context)}`, HIRE_BOOKINGS_PER_MINUTE);
      if (!limit.allowed) return json({ error: "rate_limited", message: "Too many tries. Please wait a minute." }, 429);
      const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
      const returnPath = cleanReturnPath(body?.returnPath);
      const result = await bookHire(account.id, body, {
        source: "online",
        returnUrl: returnPath ? `${url.origin}${returnPath}?paid=1${body?.embed === true ? "&embed=booking" : ""}` : "",
      });
      const { itemName, startDate, endDate, days, bond } = result.booking;
      return json({ booking: { itemName, startDate, endDate, days, bond }, amountDue: result.amountDue, payUrl: result.payUrl });
    }
    return json({ error: "not_found" }, 404);
  } catch (error) {
    const status = Number((error as { status?: number })?.status) || 500;
    if (status >= 500) console.error("public_hire:failed", error);
    return json(
      { error: "failed", message: status >= 500 ? "Something went wrong. Please try again." : (error as Error).message },
      status,
    );
  }
}

export const config: Config = { path: ["/api/public-hire"] };
