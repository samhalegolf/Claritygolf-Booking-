import assert from "node:assert/strict";
import test from "node:test";

import { clarityPaySessionParams, shapeClarityPayOverview } from "./clarity-pay-overview.mts";

const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 1000;

test("the overview gives the balance in the account's own currency, in major units", () => {
  const overview = shapeClarityPayOverview({
    account: { default_currency: "nzd", settings: { payouts: { schedule: { interval: "daily" } } } },
    balance: {
      available: [{ amount: 12345, currency: "nzd" }, { amount: 999, currency: "aud" }],
      pending: [{ amount: 5000, currency: "nzd" }],
    },
    payouts: { data: [] },
    charges: { data: [] },
  });
  assert.equal(overview.currency, "NZD");
  assert.equal(overview.available, 123.45);
  assert.equal(overview.pending, 50);
  assert.equal(overview.payoutInterval, "daily");
  assert.equal(overview.nextPayout, null);
  assert.equal(overview.lastPayout, null);
});

test("the next payout is the earliest one still on its way; the last is the newest that arrived", () => {
  const overview = shapeClarityPayOverview({
    account: { default_currency: "nzd" },
    balance: {},
    payouts: {
      data: [
        { amount: 3000, currency: "nzd", status: "pending", arrival_date: day("2026-12-15") },
        { amount: 2000, currency: "nzd", status: "in_transit", arrival_date: day("2026-12-14") },
        { amount: 1000, currency: "nzd", status: "paid", arrival_date: day("2026-12-11") },
        { amount: 900, currency: "nzd", status: "paid", arrival_date: day("2026-12-10") },
      ],
    },
    charges: {},
  });
  assert.deepEqual(overview.nextPayout, { amount: 20, currency: "NZD", arrivalDate: "2026-12-14", status: "in_transit" });
  assert.equal(overview.lastPayout?.arrivalDate, "2026-12-11");
});

test("a card payment keeps what was bought, who paid, how, and whether it came back", () => {
  const charge = {
    id: "ch_1",
    amount: 8500,
    currency: "nzd",
    created: day("2026-12-11"),
    status: "succeeded",
    description: "60 minute lesson",
    billing_details: { name: "Sam Player" },
    payment_method_details: { type: "card", card: { brand: "visa", last4: "4242" } },
  };
  const { transactions } = shapeClarityPayOverview({
    account: {},
    balance: {},
    payouts: {},
    charges: {
      data: [
        charge,
        { ...charge, id: "ch_2", refunded: true, amount_refunded: 8500 },
        { ...charge, id: "ch_3", amount_refunded: 1000 },
        { ...charge, id: "ch_4", status: "failed" },
      ],
    },
  });
  assert.deepEqual(transactions[0], {
    id: "ch_1",
    amount: 85,
    currency: "NZD",
    created: "2026-12-11T00:00:00.000Z",
    status: "paid",
    description: "60 minute lesson",
    customer: "Sam Player",
    method: "Visa ···· 4242",
  });
  assert.deepEqual(transactions.map((entry) => entry.status), ["paid", "refunded", "part_refunded", "failed"]);
});

test("Stripe's embedded pages cannot refund: Clarity's own refund returns its fee too", () => {
  const params = clarityPaySessionParams("acct_123");
  assert.equal(params.get("account"), "acct_123");
  assert.equal(params.get("components[payments][enabled]"), "true");
  assert.equal(params.get("components[payments][features][refund_management]"), "false");
  assert.equal(params.get("components[payouts][enabled]"), "true");
});
