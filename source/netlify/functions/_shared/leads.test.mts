import assert from "node:assert/strict";
import test from "node:test";

import { LEAD_STAGES, cleanLeadDetails, cleanLeadStage, leadIsReachable } from "./leads.mts";

test("a lead moves through the six stages and nothing else is a stage", () => {
  assert.deepEqual([...LEAD_STAGES], ["lead", "contacted", "quoted", "accepted", "booked", "review_requested"]);
  assert.equal(cleanLeadStage("quoted"), "quoted");
  assert.equal(cleanLeadStage("won"), null);
  assert.equal(cleanLeadStage(undefined), null);
});

test("lead details are trimmed and capped, and a field not sent is left alone", () => {
  const details = cleanLeadDetails({ name: "  Pat Lee ", email: "PAT@Example.test", message: "x".repeat(5000) });
  assert.equal(details.name, "Pat Lee");
  assert.equal(details.email, "pat@example.test");
  assert.equal(details.message?.length, 4000);
  // Not sent, so an update would not blank them.
  assert.equal("phone" in details, false);
  assert.equal("notes" in details, false);
  assert.deepEqual(cleanLeadDetails(null), {});
});

test("a lead needs a name and some way to reach them", () => {
  assert.equal(leadIsReachable(cleanLeadDetails({ name: "Pat", phone: "021 555 010" })), true);
  assert.equal(leadIsReachable(cleanLeadDetails({ name: "Pat", email: "pat@example.test" })), true);
  assert.equal(leadIsReachable(cleanLeadDetails({ name: "Pat" })), false);
  assert.equal(leadIsReachable(cleanLeadDetails({ phone: "021 555 010" })), false);
  assert.equal(leadIsReachable(cleanLeadDetails({ name: "Pat", email: "not-an-email" })), false);
});
