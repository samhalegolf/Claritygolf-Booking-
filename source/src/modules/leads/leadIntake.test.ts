import assert from "node:assert/strict";
import test from "node:test";

import { readLeadIntake, sharedLeadText } from "./leadIntake";

test("a shared contact card becomes a lead's name, number, email and address", () => {
  const card = [
    "BEGIN:VCARD",
    "VERSION:3.0",
    "N:Lee;Pat;;;",
    "FN:Pat Lee",
    "item1.TEL;type=CELL;type=pref:+64 21 555 010",
    "EMAIL;type=INTERNET:Pat@Example.test",
    "ADR;type=HOME:;;12 Kowhai St;Nelson;;7010;New Zealand",
    "NOTE:Wants a quote\\, heat pump",
    "END:VCARD",
  ].join("\r\n");
  assert.deepEqual(readLeadIntake(card), {
    name: "Pat Lee",
    email: "pat@example.test",
    phone: "+64 21 555 010",
    address: "12 Kowhai St, Nelson, 7010, New Zealand",
    message: "Wants a quote, heat pump",
  });
});

test("a contact card with no display name falls back to its name parts, then the company", () => {
  assert.equal(readLeadIntake("BEGIN:VCARD\nN:Lee;Pat\nEND:VCARD").name, "Pat Lee");
  assert.equal(readLeadIntake("BEGIN:VCARD\nORG:Kowhai Cafe;\nTEL:035550100\nEND:VCARD").name, "Kowhai Cafe");
});

test("a pasted email gives up the sender, their number, and the rest as what they asked", () => {
  const email = [
    "From: Pat Lee <pat@example.test>",
    "To: hello@spark.test",
    "Subject: Heat pump circuit",
    "Date: Tue, 22 Dec 2026 10:00:00 +1300",
    "",
    "Hi there,",
    "Could you quote for a new circuit for a heat pump? Call me on 021 555 010.",
    "",
    "Thanks,",
    "Pat",
  ].join("\n");
  const lead = readLeadIntake(email, ["hello@spark.test"]);
  assert.equal(lead.name, "Pat Lee");
  assert.equal(lead.email, "pat@example.test");
  assert.equal(lead.phone, "021 555 010");
  assert.match(lead.message, /^Heat pump circuit\n\nHi there,/);
  assert.match(lead.message, /Thanks,\nPat$/);
  assert.doesNotMatch(lead.message, /hello@spark\.test|Date:/);
});

test("a forwarded email is not filed under the business's own address", () => {
  const forwarded = "From: Spark Electrical <hello@spark.test>\n\nFwd: got this enquiry\nfrom jo@example.test\n\nKind regards,\nJo Smith";
  const lead = readLeadIntake(forwarded, ["hello@spark.test"]);
  assert.equal(lead.email, "jo@example.test");
  assert.equal(lead.name, "Jo Smith");
});

test("plain message text with no headers still finds what it can", () => {
  const lead = readLeadIntake("Hi, my name is Sam Tane. Fuse box keeps tripping, can you come out? 03 555 0100");
  assert.equal(lead.name, "Sam Tane");
  assert.equal(lead.phone, "03 555 0100");
  assert.equal(lead.email, "");
  assert.match(lead.message, /Fuse box keeps tripping/);
  // A year or a house number is not a phone number.
  assert.equal(readLeadIntake("We are at 12 Kowhai St since 2019").phone, "");
});

test("what another app shared arrives in the address", () => {
  assert.equal(sharedLeadText("?view=leads"), null);
  assert.equal(sharedLeadText("?view=leads&share-title=Enquiry&share-text=Call%20Pat"), "Enquiry\n\nCall Pat");
});
