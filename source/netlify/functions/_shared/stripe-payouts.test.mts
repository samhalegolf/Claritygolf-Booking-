import assert from "node:assert/strict";
import test from "node:test";
import { matchPayoutsToCredits, payoutParts } from "./stripe-payouts.mts";

test("a payout's parts: sales, Stripe's cut and refunds, without the payout's own line", () => {
  const parts = payoutParts([
    { type: "payout", amount: -18710, fee: 0 },
    { type: "charge", amount: 10000, fee: 320 },
    { type: "charge", amount: 12000, fee: 378 },
    { type: "refund", amount: -2500, fee: 0 },
    { type: "stripe_fee", amount: -92, fee: 0 },
  ]);
  assert.deepEqual(parts, { gross: 220, fees: 7.9, refunds: 25 });
  // What landed is what is left.
  assert.equal(Math.round((parts.gross - parts.fees - parts.refunds) * 100), 18710);
});

test("a payout is tied to the bank credit for the same amount near its arrival date", () => {
  const matches = matchPayoutsToCredits(
    [
      { id: "po_1", arrival_date: "2026-11-10", amount: 187.1, bank_txn_id: null },
      { id: "po_2", arrival_date: "2026-11-11", amount: 50, bank_txn_id: null },
      { id: "po_3", arrival_date: "2026-11-12", amount: 75, bank_txn_id: "trans_taken" },
    ],
    [
      { id: "trans_a", date: "2026-11-11", amount: 187.1, description: "STRIPE PAYOUT" },
      { id: "trans_b", date: "2026-11-25", amount: 50, description: "STRIPE PAYOUT" },
      { id: "trans_taken", date: "2026-11-12", amount: 75, description: "STRIPE" },
    ],
  );
  // po_2's only same-amount credit is two weeks late, so it stays untied.
  assert.deepEqual([...matches], [["po_1", "trans_a"]]);
});

test("a same-amount credit that does not name Stripe is never taken for a payout", () => {
  const matches = matchPayoutsToCredits(
    [
      { id: "po_1", arrival_date: "2026-11-10", amount: 100, bank_txn_id: null },
      { id: "po_2", arrival_date: "2026-11-10", amount: 100, bank_txn_id: null },
    ],
    [
      { id: "trans_other", date: "2026-11-10", amount: 100, description: "J SMITH LESSON" },
      { id: "trans_stripe", date: "2026-11-11", amount: 100, description: "Stripe" },
    ],
  );
  assert.deepEqual([...matches], [["po_1", "trans_stripe"]]);
});
