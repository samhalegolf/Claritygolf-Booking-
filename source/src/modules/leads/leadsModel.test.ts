import assert from "node:assert/strict";
import test from "node:test";

import { leadContactLinks, leadStageCounts, type Lead } from "./leadsModel";

const lead = (overrides: Partial<Lead> = {}): Lead => ({
  id: "lead-1",
  stage: "lead",
  source: "website",
  name: "Pat Lee",
  email: "pat@example.test",
  phone: "+64 21 555 010",
  address: "",
  message: "Need a heat pump circuit",
  notes: "",
  personId: "",
  archived: false,
  stageChangedAt: "",
  createdAt: "",
  updatedAt: "",
  ...overrides,
});

test("a lead hands off to the device's own mail, phone and messages apps", () => {
  const links = leadContactLinks(lead(), "Spark Electrical");
  assert.equal(links.call, "tel:+6421555010");
  assert.equal(links.text, "sms:+6421555010");
  assert.match(links.email, /^mailto:pat%40example\.test\?subject=/);
  assert.match(decodeURIComponent(links.email), /Spark Electrical/);
});

test("no link is offered for a contact method the lead did not give", () => {
  const noPhone = leadContactLinks(lead({ phone: "" }), "");
  assert.equal(noPhone.call, "");
  assert.equal(noPhone.text, "");
  assert.equal(leadContactLinks(lead({ email: "" }), "").email, "");
  assert.equal(leadContactLinks(lead({ phone: "call me" }), "").call, "");
});

test("stage counts leave archived leads out", () => {
  const counts = leadStageCounts([lead(), lead({ id: "2", stage: "quoted" }), lead({ id: "3", archived: true })]);
  assert.equal(counts.lead, 1);
  assert.equal(counts.quoted, 1);
  assert.equal(counts.booked, 0);
});
