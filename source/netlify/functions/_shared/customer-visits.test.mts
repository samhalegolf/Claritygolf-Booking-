import assert from "node:assert/strict";
import test from "node:test";

import { bookingLocationWithAddress, findCollision } from "./bookings.mts";
import { personFromAppointment, personRowUnchanged } from "./clients.mts";
import { clarityResourcesApply, cleanLocationKind, locationTravelMinutes } from "./resources.mts";
import { normalizeServices } from "./services.mts";
import { normalizeLocations } from "./workspace.mts";

// Jobs done at the customer's own address: the booking carries the address,
// and the same person's other bookings leave time to travel.

const accountId = "sparky";
const account = { id: accountId, timezone: "Pacific/Auckland" };
const onSite = { id: "on-site", accountId, name: "At your place", kind: "customer", travelMinutes: 30, timezone: "Pacific/Auckland" };
const workshop = { id: "workshop", accountId, name: "Workshop", address: "1 Depot Rd", kind: "physical", timezone: "Pacific/Auckland" };
const locations = [onSite, workshop];
const coaches = [{ id: "sam", accountId, name: "Sam" }];
const services = normalizeServices(
  [
    { id: "callout", name: "Call-out", duration: 60, price: 120, coachIds: ["sam"], locationIds: ["on-site"] },
    { id: "bench", name: "Bench repair", duration: 60, price: 80, coachIds: ["sam"], locationIds: ["workshop"] },
  ],
  accountId,
);
const callout = services.find((service) => service.id === "callout");
const bench = services.find((service) => service.id === "bench");
const state = { services, coaches, locations, account };

const at = (hour: number, minute = 0) => hour * 60 + minute;
const booking = (overrides = {}) => ({
  id: "job-1",
  accountId,
  kind: "appointment",
  serviceId: "callout",
  coachId: "sam",
  locationId: "on-site",
  week: 0,
  day: 1,
  start: at(9),
  duration: 60,
  ...overrides,
});
const slot = (start: number, locationId = "on-site") => ({ week: 0, day: 1, start, duration: 60, coachId: "sam", locationId });

test("a location at the customer's address is its own kind, with a travel gap and no resources", () => {
  assert.equal(cleanLocationKind("customer"), "customer");
  assert.equal(locationTravelMinutes(onSite), 30);
  assert.equal(locationTravelMinutes({ ...workshop, travelMinutes: 30 }), 0);
  assert.equal(locationTravelMinutes({ ...onSite, travelMinutes: 9999 }), 240);
  const [cleaned] = normalizeLocations([{ ...onSite, address: "should not stick" }], account);
  assert.equal(cleaned.kind, "customer");
  assert.equal(cleaned.address, "");
  assert.equal(cleaned.travelMinutes, 30);
  assert.equal(
    clarityResourcesApply({ ...onSite, resources: [{ id: "van", name: "Van", handedness: "any", active: true }] }, { resourceMode: "required" }),
    false,
  );
});

test("the next call-out must leave the travel gap after the last one", () => {
  const items = [booking()];
  assert.equal(findCollision(items, slot(at(10)), callout, state)?.reason, "blocking_item");
  assert.equal(findCollision(items, slot(at(10, 15)), callout, state)?.reason, "blocking_item");
  assert.equal(findCollision(items, slot(at(10, 30)), callout, state), null);
  // And before it: a job ending at 8:45 is too close to the 9:00 one.
  assert.equal(findCollision(items, slot(at(7, 45)), callout, state)?.reason, "blocking_item");
  assert.equal(findCollision(items, slot(at(7, 30)), callout, state), null);
});

test("travel is needed to and from a call-out even when the other booking is at the workshop", () => {
  assert.equal(findCollision([booking()], slot(at(10), "workshop"), bench, state)?.reason, "blocking_item");
  assert.equal(findCollision([booking()], slot(at(10, 30), "workshop"), bench, state), null);
});

test("two workshop bookings can still sit back to back", () => {
  const items = [booking({ serviceId: "bench", locationId: "workshop" })];
  assert.equal(findCollision(items, slot(at(10), "workshop"), bench, state), null);
});

test("a break, a cancelled job and someone else's job need no travel gap", () => {
  const lunch = { id: "lunch", accountId, kind: "block", coachId: "sam", week: 0, day: 1, start: at(10), duration: 60 };
  assert.equal(findCollision([lunch], slot(at(9)), callout, state), null);
  assert.equal(findCollision([booking({ status: "cancelled" })], slot(at(10)), callout, state), null);
  assert.equal(findCollision([booking({ coachId: "alex" })], slot(at(10)), callout, state), null);
});

test("a booking at the customer's address keeps their address, not a venue's", () => {
  const visit = bookingLocationWithAddress({ ...onSite, mapUrl: "https://maps.example/depot" }, "  12 Kowhai St, Nelson ");
  assert.equal(visit.kind, "customer");
  assert.equal(visit.name, "At your place");
  assert.equal(visit.address, "12 Kowhai St, Nelson");
  assert.equal(visit.mapUrl, undefined);
  const venue = bookingLocationWithAddress(workshop, "12 Kowhai St");
  assert.equal(venue.address, "1 Depot Rd");
  assert.equal(venue.kind, undefined);
});

test("the client record takes the address from a job at their place, and only fills a blank", () => {
  const location = bookingLocationWithAddress(onSite, "12 Kowhai St");
  const person = personFromAppointment({ ...booking(), client: "Pat Lee", email: "pat@example.test", location }, accountId);
  assert.equal(person.address, "12 Kowhai St");
  // A booking at the workshop says nothing about where the client lives.
  const atWorkshop = personFromAppointment(
    { ...booking(), client: "Pat Lee", email: "pat@example.test", location: bookingLocationWithAddress(workshop) },
    accountId,
  );
  assert.equal(atWorkshop.address, "");
  const stored = { ...person, id: "p1", source: "appointment" };
  // An older job's address does not rewrite the one already on file.
  assert.equal(personRowUnchanged(person, { ...stored, address: "5 New Rd" }, accountId, "appointment"), true);
  assert.equal(personRowUnchanged(person, { ...stored, address: "" }, accountId, "appointment"), false);
});

test("a service can run for a full working day", () => {
  const [rewire] = normalizeServices([{ id: "rewire", name: "Rewire", duration: 480, price: 900 }], accountId);
  assert.equal(rewire.duration, 480);
  const [tooLong] = normalizeServices([{ id: "x", name: "X", duration: 2000, price: 1 }], accountId);
  assert.equal(tooLong.duration, 720);
});
