/**
 * A lesson or invoice paid online must not rest on Stripe's webhook alone: the
 * booking page asks Stripe about its own checkout, and a sweep asks Stripe
 * what was paid. Both settle through the webhook's code, once.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { checkBookingLinks, confirmBookerCheckout, settleLessonCheckout, sweepPaidCheckouts } from "../billing-api.mts";

type Call = { url: string; method: string; body: string };

/** Answers Supabase tables and Stripe paths from `routes` (first match); anything else fails the test. */
function stubFetch(routes: Array<[string, string, (call: Call) => unknown]>) {
  const calls: Call[] = [];
  const original = globalThis.fetch;
  process.env.SUPABASE_URL = "https://stub.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "stub-key";
  process.env.STRIPE_PLATFORM_SECRET_KEY = "sk_live_stub";
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call = { url: decodeURIComponent(String(input)), method: (init?.method || "GET").toUpperCase(), body: String(init?.body || "") };
    calls.push(call);
    const route = routes.find(([target, method]) => call.method === method && (
      target.startsWith("stripe:")
        ? call.url.startsWith(`https://api.stripe.com/v1/${target.slice(7)}`)
        : call.url.includes(`/rest/v1/${target}?`) || call.url.endsWith(`/rest/v1/${target}`)
    ));
    if (!route) throw new Error(`unstubbed ${call.method} ${call.url}`);
    const answer = route[2](call);
    if (answer instanceof Response) return answer;
    return answer === null ? new Response(null, { status: 204 }) : new Response(JSON.stringify(answer), { status: 200 });
  }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = original; } };
}

const connection = JSON.stringify({ account: "acct_1Stub", livemode: true, route: "clarity_pay" });

const lessonSession = (overrides: Record<string, unknown> = {}) => ({
  id: "cs_live_lesson0001",
  payment_status: "paid",
  payment_intent: "pi_1",
  amount_total: 16000,
  metadata: {
    account_id: "acct-1", lesson_payment: "booking", booking_id: "appt-1",
    amount: "160", name: "Sam Hale", email: "sam@example.test", description: "1 Hour Golf Lesson", week: "0", day: "0",
  },
  ...overrides,
});

test("the booking page's own checkout is settled by asking Stripe, without the webhook", async () => {
  const posted: string[] = [];
  const patches: string[] = [];
  const stub = stubFetch([
    ["settings", "GET", (call) => (call.url.includes("accountStripeConnection") ? [{ value: connection }] : [])],
    ["stripe:checkout/sessions/cs_live_lesson0001", "GET", () => lessonSession()],
    ["billing_booking_invoice_links", "GET", () => []],
    ["billing_booking_invoice_links", "POST", () => null],
    ["calendar_items", "GET", () => [{ person_id: "person-1" }]],
    ["billing_invoices", "GET", (call) => {
      if (call.url.includes("reference=eq.")) return [];
      if (call.url.includes("invoice_number")) return [];
      return [{ id: JSON.parse(posted[0] || "[{}]")[0].id, invoice_number: "SHG-0500", status: "sent", total: 160, customer_name: "Sam Hale" }];
    }],
    ["billing_invoices", "POST", (call) => { posted.push(call.body); return null; }],
    ["billing_invoices", "PATCH", (call) => { patches.push(call.body); return [{ id: "x" }]; }],
    ["billing_invoice_items", "GET", () => []],
    ["billing_invoice_items", "POST", () => null],
    ["people", "GET", () => []],
  ]);
  try {
    await confirmBookerCheckout("acct-1", "cs_live_lesson0001", "appt-1");
    const invoice = JSON.parse(posted[0])[0];
    assert.equal(invoice.reference, "pi_1");
    // Filed under the booking's own client, not guessed from the email.
    assert.equal(invoice.customer_id, "person-1");
    assert.ok(patches.map((body) => JSON.parse(body)).some((body) => body.status === "paid" && body.amount_paid === 160));
  } finally {
    stub.restore();
  }
});

test("a checkout for some other booking, or an id that is not one, settles nothing", async () => {
  const stub = stubFetch([
    ["settings", "GET", () => [{ value: connection }]],
    ["stripe:checkout/sessions/cs_live_lesson0001", "GET", () => lessonSession()],
  ]);
  try {
    await confirmBookerCheckout("acct-1", "cs_live_lesson0001", "appt-2");
    await confirmBookerCheckout("acct-1", "../payment_intents", "appt-1");
    assert.equal(stub.calls.filter((call) => call.url.includes("/rest/v1/billing_")).length, 0);
    assert.equal(stub.calls.filter((call) => call.url.includes("api.stripe.com")).length, 1);
  } finally {
    stub.restore();
  }
});

test("two callers settling the same payment at once leave one invoice", async () => {
  let lookups = 0;
  const stub = stubFetch([
    ["settings", "GET", () => []],
    ["billing_booking_invoice_links", "GET", () => []],
    ["calendar_items", "GET", () => []],
    ["people", "GET", () => []],
    ["billing_invoices", "GET", (call) => {
      // Not there when this caller looked; there once the other has written it.
      if (call.url.includes("reference=eq.")) return (lookups += 1) === 1 ? [] : [{ id: "inv-winner" }];
      return [];
    }],
    ["billing_invoices", "POST", () => new Response("duplicate key value violates unique constraint", { status: 409 })],
  ]);
  try {
    assert.deepEqual(await settleLessonCheckout("acct-1", lessonSession()), { invoice: "inv-winner", alreadySettled: "paid" });
    assert.equal(stub.calls.filter((call) => call.method === "PATCH").length, 0);
  } finally {
    stub.restore();
  }
});

test("the sweep marks an invoice paid that Stripe says was paid through its link", async () => {
  const patches: string[] = [];
  const stub = stubFetch([
    ["settings", "GET", () => [{ account_id: "acct-1", value: connection }, { account_id: "acct-2", value: "" }]],
    ["stripe:checkout/sessions", "GET", () => ({
      has_more: false,
      data: [
        { id: "cs_1", payment_status: "paid", amount_total: 18000, metadata: { invoice_id: "inv-1", account_id: "acct-1" } },
        // Somebody else's, and a till sale: neither is the sweep's to settle.
        { id: "cs_2", payment_status: "paid", amount_total: 500, metadata: { invoice_id: "inv-9", account_id: "acct-other" } },
        { id: "cs_3", payment_status: "paid", amount_total: 500, metadata: { pos_transaction_id: "sale-1", account_id: "acct-1" } },
      ],
    })],
    ["billing_invoices", "GET", () => [{ id: "inv-1", status: "sent", total: 180, amount_paid: 0, customer_name: "Jo" }]],
    ["billing_invoices", "PATCH", (call) => { patches.push(call.body); return [{ id: "inv-1", total: 180 }]; }],
    ["billing_invoice_items", "GET", () => []],
  ]);
  try {
    const result = await sweepPaidCheckouts({ budgetMs: 10_000, deep: false });
    assert.equal(result.businesses, 1);
    assert.equal(result.checked, 1);
    assert.deepEqual(result.settled, ["acct-1:inv-1"]);
    assert.equal(JSON.parse(patches[0]).status, "paid");
    const list = stub.calls.find((call) => call.url.includes("api.stripe.com"));
    assert.match(list?.url || "", /status=complete/);
  } finally {
    stub.restore();
  }
});

test("a lesson's invoice link says whether that invoice is paid, and how", async () => {
  const stub = stubFetch([
    ["billing_booking_invoice_links", "GET", () => [
      { booking_id: "appt-1", invoice_id: "inv-online" },
      { booking_id: "appt-2", invoice_id: "inv-sent" },
      { booking_id: "appt-3", invoice_id: "inv-hand" },
    ]],
    ["billing_invoices", "GET", () => [
      // Paid at booking: the payment's id is the invoice's reference.
      { id: "inv-online", invoice_number: "SHG-0001", status: "paid", reference: "pi_3Abc", paid_at: "2026-12-10T02:00:00Z" },
      { id: "inv-sent", invoice_number: "SHG-0002", status: "sent" },
      { id: "inv-hand", invoice_number: "SHG-0003", status: "paid", paid_at: "2026-12-11T02:00:00Z" },
    ]],
    ["billing_invoice_items", "GET", () => []],
  ]);
  try {
    const { links } = await checkBookingLinks("acct-1", ["appt-1", "appt-2", "appt-3"]);
    assert.deepEqual(links, {
      "appt-1": { invoiceId: "inv-online", invoiceNumber: "SHG-0001", paid: true, paidVia: "stripe", paidAt: "2026-12-10T02:00:00Z" },
      "appt-2": { invoiceId: "inv-sent", invoiceNumber: "SHG-0002", paid: false },
      "appt-3": { invoiceId: "inv-hand", invoiceNumber: "SHG-0003", paid: true, paidVia: "manual", paidAt: "2026-12-11T02:00:00Z" },
    });
  } finally {
    stub.restore();
  }
});
