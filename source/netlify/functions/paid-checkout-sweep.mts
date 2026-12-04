import type { Config } from "@netlify/functions";

import { sweepPaidCheckouts } from "./billing-api.mts";

// The safety net under lessons and invoices paid online.
//
// Every ten minutes: ask Stripe which checkouts were paid and record any lesson
// payment or invoice pay link Clarity has not. The webhook and the booking
// page's own poll normally get there first; this catches what both missed (a
// webhook that was failing, a booker who closed the tab). Four times a day it
// looks back two months instead of three days. All of it is in
// sweepPaidCheckouts, and settling is safe to repeat.

export default async function handler() {
  try {
    const now = new Date();
    const deep = now.getUTCHours() % 6 === 0 && now.getUTCMinutes() < 10;
    const result = await sweepPaidCheckouts({ budgetMs: 20_000, deep });
    if (result.settled.length || result.failed.length) console.log("paid_checkout_sweep:done", result);
    return new Response("ok");
  } catch (error) {
    console.error("paid_checkout_sweep:failed", error instanceof Error ? error.message : error);
    return new Response("error", { status: 500 });
  }
}

export const config: Config = {
  schedule: "*/10 * * * *",
};
