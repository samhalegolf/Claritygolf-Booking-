import assert from "node:assert/strict";
import test from "node:test";

import {
  handlePublicBookingSlotsRequest,
  publicAppointmentContactQuery,
  publicAppointmentReadQuery,
  publicSlotCalendarItemsQuery,
  publicBookableServices,
  publicBookingSlots,
  playerEmailChangeContent,
  portalInviteEmailContent,
  readPublicSlotContext,
  readPublicSlotItemsForWeek,
} from "../booking-core.mts";
import { compatiblePersonMatch } from "./clients.mts";
import { normalizeServices } from "./services.mts";
import { coachAccountFromSettings } from "./coach-account.mts";

const accountId = "test-account";
const serviceId = "lesson-a";
const otherServiceId = "lesson-b";
const groupServiceId = "group-a";
const privateServiceId = "private-lesson";
const coachId = "coach-a";
const otherCoachId = "coach-b";
const locationId = "bay-a";
const otherLocationId = "bay-b";
const baseWeekStart = new Date(Date.UTC(2026, 5, 1));

function minutes(hour: number, minute: number) {
  return hour * 60 + minute;
}

function currentWeekOffsetForTest() {
  const today = new Date();
  const day = today.getDay();
  const mondayOffset = day === 0 ? -6 : 1 - day;
  const weekStart = new Date(today);
  weekStart.setHours(0, 0, 0, 0);
  weekStart.setDate(weekStart.getDate() + mondayOffset);
  const weekStartUtc = Date.UTC(
    weekStart.getFullYear(),
    weekStart.getMonth(),
    weekStart.getDate(),
  );
  const baseWeekStartUtc = Date.UTC(
    baseWeekStart.getFullYear(),
    baseWeekStart.getMonth(),
    baseWeekStart.getDate(),
  );
  return Math.round((weekStartUtc - baseWeekStartUtc) / (7 * 24 * 60 * 60 * 1000));
}

const testWeek = currentWeekOffsetForTest() + 1;
const day = 1;
const firstSlot = minutes(9, 0);
const secondSlot = minutes(9, 30);
const thirdSlot = minutes(10, 0);

function availability() {
  const days = Array.from({ length: 7 }, () => []);
  days[day].push({
    accountId,
    coachId,
    start: firstSlot,
    end: minutes(10, 30),
  });
  return days;
}

function service(overrides = {}) {
  return {
    id: serviceId,
    accountId,
    name: "Lesson A",
    duration: 30,
    price: 100,
    visibility: "public",
    active: true,
    archived: false,
    capacity: 1,
    minParticipants: 1,
    lessonFormat: "private",
    priceMode: "session",
    coachId,
    locationId,
    ...overrides,
  };
}

function calendarState(overrides = {}) {
  return {
    accountId,
    syncKey: "sync-test",
    updatedAt: "2026-07-12T00:00:00.000Z",
    account: {
      id: coachId,
      businessName: "Test Golf",
      coachName: "Coach A",
      calendarSlug: accountId,
      timezone: "Pacific/Auckland",
    },
    workspaceAccounts: [
      {
        id: accountId,
        name: "Test Golf",
        slug: accountId,
        planKey: "founder",
        subscriptionStatus: "comped",
        active: true,
      },
    ],
    coaches: [
      {
        id: coachId,
        accountId,
        name: "Coach A",
        displayName: "Coach A",
        active: true,
        archived: false,
        bookable: true,
        isDefault: true,
        sortOrder: 0,
      },
      {
        id: otherCoachId,
        accountId,
        name: "Coach B",
        displayName: "Coach B",
        active: true,
        archived: false,
        bookable: true,
        isDefault: false,
        sortOrder: 1,
      },
    ],
    locations: [
      {
        id: locationId,
        accountId,
        name: "Bay A",
        shortName: "Bay A",
        active: true,
        archived: false,
        isDefault: true,
        sortOrder: 0,
      },
      {
        id: otherLocationId,
        accountId,
        name: "Bay B",
        shortName: "Bay B",
        active: true,
        archived: false,
        isDefault: false,
        sortOrder: 1,
      },
    ],
    services: [
      service(),
      service({
        id: otherServiceId,
        name: "Lesson B",
        coachId: otherCoachId,
        locationId: otherLocationId,
      }),
      service({
        id: privateServiceId,
        name: "Private Lesson",
        visibility: "private",
      }),
      service({
        id: groupServiceId,
        name: "Group A",
        duration: 60,
        capacity: 2,
        minParticipants: 1,
        lessonFormat: "group",
        groupSchedule: {
          active: true,
          dayOfWeek: 2,
          startMinutes: minutes(10, 0),
          occurrenceCount: 12,
        },
      }),
    ],
    availability: availability(),
    items: [],
    brand: {},
    ...overrides,
  };
}

function settingsSnapshotFromState(state = calendarState()) {
  return {
    syncKey: state.syncKey,
    updatedAt: state.updatedAt,
    settings: {
      syncKey: state.syncKey,
      updatedAt: state.updatedAt,
      accountId: state.account.id,
      accountCoachName: state.account.coachName,
      accountBusinessName: state.account.businessName,
      accountVenueName: "Test Range",
      accountVenueShortName: "Range",
      accountTimezone: state.account.timezone,
      accountContactEmail: "coach@example.test",
      accountBookingUrl: "",
      accountCalendarSlug: accountId,
      workspaceAccountsJson: JSON.stringify(state.workspaceAccounts),
      coachProfilesJson: JSON.stringify(state.coaches),
      locationsJson: JSON.stringify(state.locations),
      servicesJson: JSON.stringify(state.services),
      availabilityJson: JSON.stringify(state.availability),
    },
  };
}

function item(overrides = {}) {
  return {
    id: "item-1",
    accountId,
    kind: "appointment",
    serviceId,
    week: testWeek,
    day,
    start: firstSlot,
    duration: 30,
    coachId,
    locationId,
    ...overrides,
  };
}

function slotStarts(payload: any) {
  return payload.slots.map((slot: any) => slot.start).sort((left: number, right: number) => left - right);
}

function slotsFor(items = [], options = {}) {
  return publicBookingSlots(calendarState({ items }), {
    serviceId,
    week: testWeek,
    ...options,
  });
}

test("public booking slots endpoint returns all public services without serviceId", async () => {
  const originalInfo = console.info;
  console.info = () => undefined;
  try {
    const response = await handlePublicBookingSlotsRequest(
      new Request(`https://example.test/api/public-booking-slots?week=${testWeek}`),
      {
        resolveAccountId: async () => accountId,
        readPublicSlotContext: async (params: any) => {
          assert.deepEqual(params, { accountId, serviceId: "", week: testWeek });
          return calendarState();
        },
      },
    );
    const body = await response.json() as any;

    assert.equal(response.status, 200);
    assert.equal(body.week, testWeek);
    assert.deepEqual(Object.keys(body.services).sort(), [groupServiceId, otherServiceId, serviceId].sort());
  } finally {
    console.info = originalInfo;
  }
});

function lookBusyState(items = [], lookBusy = true) {
  const days = Array.from({ length: 7 }, () => []);
  days[day].push({ accountId, coachId, start: minutes(9, 0), end: minutes(17, 0) });
  return calendarState({ items, availability: days, lookBusy });
}

test("look busy offers only the ends of an empty day", () => {
  const payload = publicBookingSlots(lookBusyState(), { serviceId, week: testWeek });
  assert.deepEqual(slotStarts(payload), [minutes(9, 0), minutes(16, 30)]);
});

test("look busy offers the times either side of a booking, off the half-hour grid too", () => {
  const payload = publicBookingSlots(
    lookBusyState([item({ start: minutes(12, 15), duration: 60 })]),
    { serviceId, week: testWeek },
  );
  assert.deepEqual(slotStarts(payload), [minutes(9, 0), minutes(11, 45), minutes(13, 15), minutes(16, 30)]);
});

test("look busy ignores another coach's bookings", () => {
  const payload = publicBookingSlots(
    lookBusyState([item({ coachId: otherCoachId, locationId: otherLocationId, start: minutes(12, 0) })]),
    { serviceId, week: testWeek },
  );
  assert.deepEqual(slotStarts(payload), [minutes(9, 0), minutes(16, 30)]);
});

test("look busy off keeps every half hour", () => {
  const payload = publicBookingSlots(lookBusyState([], false), { serviceId, week: testWeek });
  assert.equal(payload.slots.length, 16);
});

test("invalid or non-public public booking serviceId keeps the request error path", () => {
  for (const candidateServiceId of ["missing-service", privateServiceId]) {
    assert.throws(
      () => publicBookingSlots(calendarState(), { serviceId: candidateServiceId, week: testWeek }),
      (error: any) => error?.status === 404 && /isn.t available to book online/i.test(error.message),
    );
  }
});

test("public slot calendar item query scopes by account and requested week", () => {
  const query = publicSlotCalendarItemsQuery({ accountId, week: testWeek });

  assert.match(query, /select=\*/);
  assert.match(query, new RegExp(`(?:^|&)account_id=eq\\.${accountId}(?:&|$)`));
  assert.match(query, new RegExp(`(?:^|&)week=eq\\.${testWeek}(?:&|$)`));
  assert.doesNotMatch(query, /order=week\.asc/);
});

test("public appointment read query scopes by account and appointment only", () => {
  const query = publicAppointmentReadQuery({ appointmentId: "booking-123", accountId });

  assert.match(query, /select=\*/);
  assert.match(query, /(?:^|&)id=eq\.booking-123(?:&|$)/);
  assert.match(query, new RegExp(`(?:^|&)account_id=eq\\.${accountId}(?:&|$)`));
  assert.match(query, /(?:^|&)limit=1(?:&|$)/);
  assert.doesNotMatch(query, /week=eq\./);
  assert.doesNotMatch(query, /order=/);
});

test("an appointment read with no account cannot be built at all", () => {
  // There is no unscoped variant any more. Knowing a booking id must not be
  // enough to read it out of another business.
  assert.throws(
    () => publicAppointmentReadQuery({ appointmentId: "booking-123", accountId: "" }),
    (error: any) => error?.code === "account_scope_unavailable",
  );
});

test("public appointment contact query scopes by account and customer email", () => {
  const query = publicAppointmentContactQuery({ accountId, email: "SAM@Example.test" });

  assert.match(query, /select=\*/);
  assert.match(query, /(?:^|&)kind=eq\.appointment(?:&|$)/);
  assert.match(query, /(?:^|&)email=ilike\.sam%40example\.test(?:&|$)/);
  assert.match(query, new RegExp(`(?:^|&)account_id=eq\\.${accountId}(?:&|$)`));
  assert.match(query, /(?:^|&)limit=50(?:&|$)/);
  assert.doesNotMatch(query, /week=eq\./);
});

test("a reschedule lookup with no account cannot be built at all", () => {
  // The same address can belong to a client of two different businesses. An
  // unscoped email lookup would return both.
  assert.throws(
    () => publicAppointmentContactQuery({ accountId: "", email: "sam@example.test" }),
    (error: any) => error?.code === "account_scope_unavailable",
  );
});

test("a public slot query with no account cannot be built at all", () => {
  assert.throws(
    () => publicSlotCalendarItemsQuery({ accountId: "", week: testWeek }),
    (error: any) => error?.code === "account_scope_unavailable",
  );
});

test("a missing account_id column fails the public slot read instead of falling back", async () => {
  // This used to retry with a week-only query and return every business's
  // bookings for that week. A schema fault is now a failure, not a wider read.
  const originalFetch = globalThis.fetch;
  const originalUrl = process.env.SUPABASE_URL;
  const originalKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const originalWarn = console.warn;
  const requests: string[] = [];
  process.env.SUPABASE_URL = "https://supabase.example";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-key";
  console.warn = () => undefined;
  globalThis.fetch = async (input) => {
    const url = String(input);
    requests.push(url);
    assert.match(url, /account_id=eq\./);
    return Response.json(
      {
        code: "PGRST204",
        message: "Could not find the 'account_id' column of 'calendar_items' in the schema cache",
      },
      { status: 400 },
    );
  };

  try {
    await assert.rejects(() => readPublicSlotItemsForWeek({ accountId, week: testWeek }));
    // One attempt, not two: there is no second, unscoped request.
    assert.equal(requests.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
    console.warn = originalWarn;
    if (originalUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = originalUrl;
    if (originalKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = originalKey;
  }
});

test("public slot context keeps requested-week relevant resource records only", async () => {
  const metrics: any = {};
  let readArgs: any = null;
  const rows = [
    item({ id: "same-coach" }),
    item({
      id: "unrelated",
      serviceId: otherServiceId,
      coachId: otherCoachId,
      locationId: otherLocationId,
    }),
    item({
      id: "selected-location-block",
      kind: "block",
      serviceId: "",
      start: secondSlot,
      coachId: "",
      locationId,
    }),
    item({
      id: "selected-coach-block",
      kind: "block",
      serviceId: "",
      start: thirdSlot,
      coachId,
      locationId: "",
    }),
    item({
      id: "ambiguous-legacy-row",
      kind: "block",
      serviceId: "",
      coachId: "",
      locationId: "",
    }),
    item({
      id: "other-week",
      week: testWeek + 1,
    }),
    item({
      id: "cancelled",
      status: "cancelled",
    }),
    item({
      id: "no-show",
      status: "no_show",
      start: secondSlot,
    }),
  ];

  const context = await readPublicSlotContext(
    { accountId, serviceId, week: testWeek },
    {
      settingsSnapshot: settingsSnapshotFromState(),
      metrics,
      readItemsForWeek: async (args: any) => {
        readArgs = args;
        return {
          items: rows,
          rowsFetched: rows.length,
          query: "mock-week-query",
          queryMode: "mock_week",
        };
      },
    },
  );

  assert.equal(readArgs.accountId, accountId);
  assert.equal(readArgs.serviceId, serviceId);
  assert.equal(readArgs.week, testWeek);
  assert.deepEqual(
    context.items.map((candidate: any) => candidate.id).sort(),
    ["ambiguous-legacy-row", "same-coach", "selected-coach-block", "selected-location-block"],
  );
  assert.equal(metrics.rowsFetched, rows.length);
  assert.equal(metrics.requestedWeekItemCount, 5);
  assert.equal(metrics.relevantResourceItemCount, 4);
  assert.equal(metrics.queryMode, "mock_week");
});

test("public slot context retains same-service group bookings for capacity", async () => {
  const context = await readPublicSlotContext(
    { accountId, serviceId: groupServiceId, week: testWeek },
    {
      settingsSnapshot: settingsSnapshotFromState(),
      readItemsForWeek: async () => ({
        items: [
          item({
            id: "group-booking-1",
            serviceId: groupServiceId,
            day: 2,
            start: minutes(10, 0),
            duration: 60,
          }),
          item({
            id: "unrelated",
            serviceId: otherServiceId,
            coachId: otherCoachId,
            locationId: otherLocationId,
          }),
        ],
        rowsFetched: 2,
        query: "mock-week-query",
        queryMode: "mock_week",
      }),
    },
  );
  const payload = publicBookingSlots(context, {
    serviceId: groupServiceId,
    week: testWeek,
  });

  assert.deepEqual(context.items.map((candidate: any) => candidate.id), ["group-booking-1"]);
  assert.equal(payload.slots.length, 1);
  assert.equal(payload.slots[0].remainingSpots, 1);
});

test("public booking slots endpoint uses the narrow slot context reader", async () => {
  const originalInfo = console.info;
  let calls = 0;
  console.info = () => undefined;
  try {
    const response = await handlePublicBookingSlotsRequest(
      new Request(`https://example.test/api/public-booking-slots?serviceId=${serviceId}&week=${testWeek}`),
      {
        resolveAccountId: async () => accountId,
        readPublicSlotContext: async (params: any) => {
          calls += 1;
          assert.deepEqual(params, { accountId, serviceId, week: testWeek });
          return calendarState();
        },
      },
    );
    const body = await response.json() as any;

    assert.equal(response.status, 200);
    assert.equal(calls, 1);
    assert.equal(body.week, testWeek);
    assert.equal(body.serviceId, serviceId);
    assert.ok(Array.isArray(body.slots));
    assert.deepEqual(body.services[serviceId].slots, body.slots);
  } finally {
    console.info = originalInfo;
  }
});

test("public slot context preserves invalid serviceId error behaviour", async () => {
  await assert.rejects(
    () =>
      readPublicSlotContext(
        { accountId, serviceId: "missing-service", week: testWeek },
        {
          settingsSnapshot: settingsSnapshotFromState(),
          readItemsForWeek: async () => {
            throw new Error("calendar items should not be read for an invalid service");
          },
        },
      ),
    (error: any) => error?.status === 404 && /isn.t available to book online/i.test(error.message),
  );
});

// Regression: the public booking page showed no times at all. Availability
// read back from settings lost its accountId in normalisation, and the strict
// account filter then dropped every window before slots were calculated.
test("availability read from settings keeps its account and still yields public slots", async () => {
  const snapshot = settingsSnapshotFromState();
  const context = await readPublicSlotContext(
    { accountId, serviceId, week: testWeek },
    { settingsSnapshot: snapshot, readItemsForWeek: async () => ({ items: [], rowsFetched: 0 }) },
  );
  assert.ok(context.availability.flat().length > 0, "availability survives the account filter");
  assert.ok(context.availability.flat().every((window: any) => window.accountId === accountId));
  assert.deepEqual(slotStarts(publicBookingSlots(context, { serviceId, week: testWeek })), [firstSlot, secondSlot, thirdSlot]);
});

test("availability saved before account stamping is filed under the account it was read from", async () => {
  const snapshot = settingsSnapshotFromState();
  snapshot.settings.availabilityJson = JSON.stringify(
    availability().map((day) => day.map(({ accountId: _drop, ...window }) => window)),
  );
  const context = await readPublicSlotContext(
    { accountId, serviceId, week: testWeek },
    { settingsSnapshot: snapshot, readItemsForWeek: async () => ({ items: [], rowsFetched: 0 }) },
  );
  assert.ok(context.availability.flat().every((window: any) => window.accountId === accountId));
  assert.deepEqual(slotStarts(publicBookingSlots(context, { serviceId, week: testWeek })), [firstSlot, secondSlot, thirdSlot]);
});

test("items from another week do not affect requested-week public slots", () => {
  const payload = slotsFor([
    item({
      id: "other-week",
      week: testWeek + 1,
    }),
  ]);

  assert.deepEqual(slotStarts(payload), [firstSlot, secondSlot, thirdSlot]);
});

test("a same-week booking for the relevant coach blocks the public slot", () => {
  const payload = slotsFor([
    item({
      id: "same-coach",
    }),
  ]);

  assert.deepEqual(slotStarts(payload), [secondSlot, thirdSlot]);
});

test("a same-week coach-only block blocks the relevant coach slot", () => {
  const payload = slotsFor([
    item({
      id: "coach-block",
      kind: "block",
      serviceId: "",
      start: secondSlot,
      coachId,
      locationId: "",
    }),
  ]);

  assert.deepEqual(slotStarts(payload), [firstSlot, thirdSlot]);
});

test("a same-week location-only block only blocks the matching public location", () => {
  const unrelatedLocation = slotsFor([
    item({
      id: "other-location-block",
      kind: "block",
      serviceId: "",
      start: thirdSlot,
      coachId: "",
      locationId: otherLocationId,
    }),
  ]);
  const selectedLocation = slotsFor([
    item({
      id: "selected-location-block",
      kind: "block",
      serviceId: "",
      start: thirdSlot,
      coachId: "",
      locationId,
    }),
  ]);

  assert.deepEqual(slotStarts(unrelatedLocation), [firstSlot, secondSlot, thirdSlot]);
  assert.deepEqual(slotStarts(selectedLocation), [firstSlot, secondSlot]);
});

test("an unrelated coach and location item does not block the selected public service", () => {
  const payload = slotsFor([
    item({
      id: "unrelated",
      serviceId: otherServiceId,
      coachId: otherCoachId,
      locationId: otherLocationId,
    }),
  ]);

  assert.deepEqual(slotStarts(payload), [firstSlot, secondSlot, thirdSlot]);
});

test("cancelled and no-show items do not block public availability", () => {
  const payload = slotsFor([
    item({
      id: "cancelled",
      status: "cancelled",
      start: firstSlot,
    }),
    item({
      id: "no-show",
      status: "no_show",
      start: secondSlot,
    }),
  ]);

  assert.deepEqual(slotStarts(payload), [firstSlot, secondSlot, thirdSlot]);
});

test("scheduled group capacity still controls public slots", () => {
  const oneBooked = publicBookingSlots(calendarState({
    items: [
      item({
        id: "group-booking-1",
        serviceId: groupServiceId,
        day: 2,
        start: minutes(10, 0),
        duration: 60,
      }),
    ],
  }), {
    serviceId: groupServiceId,
    week: testWeek,
  });
  const full = publicBookingSlots(calendarState({
    items: [
      item({
        id: "group-booking-1",
        serviceId: groupServiceId,
        day: 2,
        start: minutes(10, 0),
        duration: 60,
      }),
      item({
        id: "group-booking-2",
        serviceId: groupServiceId,
        day: 2,
        start: minutes(10, 0),
        duration: 60,
      }),
    ],
  }), {
    serviceId: groupServiceId,
    week: testWeek,
  });

  assert.equal(oneBooked.slots.length, 1);
  assert.equal(oneBooked.slots[0].remainingSpots, 1);
  assert.deepEqual(full.slots, []);
});

test("ignoreId preserves the rescheduling slot for the ignored booking", () => {
  const booking = item({ id: "reschedule-me" });
  const blocked = slotsFor([booking]);
  const ignored = slotsFor([booking], { ignoreId: booking.id });

  assert.deepEqual(slotStarts(blocked), [secondSlot, thirdSlot]);
  assert.deepEqual(slotStarts(ignored), [firstSlot, secondSlot, thirdSlot]);
});

test("successful public booking slots response shape stays frontend compatible", () => {
  const payload = slotsFor();

  assert.equal(payload.week, testWeek);
  assert.equal(payload.serviceId, serviceId);
  assert.equal(payload.ignoreId, "");
  assert.ok(Array.isArray(payload.slots));
  assert.ok(payload.services[serviceId]);
  assert.deepEqual(payload.services[serviceId].slots, payload.slots);
  assert.deepEqual(Object.keys(payload.services), [serviceId]);
});

const groupDay = 2;
const groupStart = minutes(10, 0);

function availabilityOverGroupSession() {
  const days = availability();
  days[groupDay].push({
    accountId,
    coachId,
    start: minutes(9, 30),
    end: minutes(11, 30),
  });
  return days;
}

function privateSlotsOverGroupSession(items = []) {
  return publicBookingSlots(
    calendarState({ availability: availabilityOverGroupSession(), items }),
    { serviceId, week: testWeek },
  );
}

function groupDaySlotStarts(payload: any) {
  return payload.slots
    .filter((slot: any) => slot.day === groupDay)
    .map((slot: any) => slot.start)
    .sort((left: number, right: number) => left - right);
}

test("an unbooked scheduled group session blocks overlapping private slots", () => {
  // Regression: group sessions have no calendar row until someone books one, so an empty
  // session used to be invisible to conflict checks and a private lesson could be booked over it.
  assert.deepEqual(groupDaySlotStarts(privateSlotsOverGroupSession()), [minutes(9, 30), minutes(11, 0)]);
});

test("a booked scheduled group session still blocks overlapping private slots", () => {
  const payload = privateSlotsOverGroupSession([
    item({
      id: "group-booking-1",
      serviceId: groupServiceId,
      day: groupDay,
      start: groupStart,
      duration: 60,
    }),
  ]);

  assert.deepEqual(groupDaySlotStarts(payload), [minutes(9, 30), minutes(11, 0)]);
});

test("a cancelled scheduled group session frees the slot for private bookings", () => {
  const payload = privateSlotsOverGroupSession([
    item({
      id: "group-cancellation",
      kind: "block",
      serviceId: groupServiceId,
      day: groupDay,
      start: groupStart,
      duration: 60,
      status: "cancelled",
      title: "Cancelled group session",
      note: "__cancelled_group_session__",
    }),
  ]);

  assert.deepEqual(groupDaySlotStarts(payload), [
    minutes(9, 30),
    minutes(10, 0),
    minutes(10, 30),
    minutes(11, 0),
  ]);
});

test("the group service can still be booked into its own session slot", () => {
  const payload = publicBookingSlots(
    calendarState({ availability: availabilityOverGroupSession() }),
    { serviceId: groupServiceId, week: testWeek },
  );

  assert.equal(payload.slots.length, 1);
  assert.equal(payload.slots[0].start, groupStart);
  assert.equal(payload.slots[0].remainingSpots, 2);
});

// "now" in the account's timezone, expressed as the {week, day, minutes} the
// slot grid uses. baseWeekStart is Mon 2026-06-01 UTC; day index 0 = Monday.
function accountNowSlotCoords(timeZone = "Pacific/Auckland") {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date());
  const value = (type: string) => Number(parts.find((part) => part.type === type)?.value || 0);
  const year = value("year");
  const month = value("month");
  const dayOfMonth = value("day");
  const nowMinutes = value("hour") * 60 + value("minute");
  const todayUtc = Date.UTC(year, month - 1, dayOfMonth);
  const baseUtc = Date.UTC(2026, 5, 1);
  const dayIndex = (new Date(todayUtc).getUTCDay() + 6) % 7; // 0 = Monday
  const offsetDays = Math.round((todayUtc - baseUtc) / (24 * 60 * 60 * 1000));
  const week = (offsetDays - dayIndex) / 7;
  return { week, dayIndex, nowMinutes };
}

// The clock is fixed rather than read, so the answer is the same whenever the
// suite runs. It used to read the real time: it skipped itself late and early
// in the Auckland day, and on Wednesday mornings failed outright, because the
// window it opened around "now" ran into the fixture's Wednesday 10:00 group
// session -- which the booking page rightly refuses to double-book. The moment
// below is a Wednesday morning, the time it used to fail.
test("public booking never offers times earlier than now today", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-09-29T20:41:00Z") }); // Wed 30 Sep, 09:41 in Auckland
  const timeZone = "Pacific/Auckland";
  const { week, dayIndex, nowMinutes } = accountNowSlotCoords(timeZone);
  assert.equal(dayIndex, 2);
  assert.equal(nowMinutes, 9 * 60 + 41);
  const windowStart = nowMinutes - 90;
  const windowEnd = nowMinutes + 90;

  const availabilityDays = Array.from({ length: 7 }, () => [] as any[]);
  availabilityDays[dayIndex].push({ accountId, coachId, start: windowStart, end: windowEnd });

  // Only the lesson under test: nothing else in the diary for it to collide with.
  const payload = publicBookingSlots(
    calendarState({ availability: availabilityDays, services: [service()] }),
    { serviceId, week },
  );
  const starts = payload.slots.map((slot: any) => slot.start);

  // Every returned slot is strictly in the future.
  for (const start of starts) {
    assert.ok(start > nowMinutes, `slot at ${start} should be after now (${nowMinutes})`);
  }
  // The earlier half of the window is gone; the later half is still offered.
  assert.deepEqual(starts, [windowStart + 120, windowStart + 150]);
});

// --- compatiblePersonMatch: contactless clients ------------------------------
// A walk-in booked with a name and no email or phone used to match nothing, so
// every booking minted another person row for the same customer.

const contactlessRows = [
  { id: "p-tony", accountId, name: "Tony Shaw", email: "", phone: "" },
  { id: "p-shaun", accountId, name: "Shaun Kao", email: "shaun@example.com", phone: "0210531240" },
];

test("compatiblePersonMatch reuses a contactless person with the same name", () => {
  const match = compatiblePersonMatch(
    { accountId, name: "tony  shaw", email: "", phone: "" },
    contactlessRows,
  );
  assert.equal(match?.id, "p-tony");
});

test("compatiblePersonMatch will not absorb a person who has contact details", () => {
  const match = compatiblePersonMatch(
    { accountId, name: "Shaun Kao", email: "", phone: "" },
    contactlessRows,
  );
  assert.equal(match, null);
});

test("compatiblePersonMatch stays out of it when two contactless namesakes exist", () => {
  const match = compatiblePersonMatch({ accountId, name: "Tony Shaw", email: "", phone: "" }, [
    ...contactlessRows,
    { id: "p-tony-2", accountId, name: "Tony Shaw", email: "", phone: "" },
  ]);
  assert.equal(match, null);
});

test("compatiblePersonMatch keeps a contactless booking out of another account", () => {
  const match = compatiblePersonMatch(
    { accountId: "other-account", name: "Tony Shaw", email: "", phone: "" },
    contactlessRows,
  );
  assert.equal(match, null);
});

// The settings editor round-trips the whole account through this cleaner when it
// saves, so a key it does not carry is a key the coach loses on save.
test("saving an account keeps the coach's invoice line tags", () => {
  const account = coachAccountFromSettings(
    {
      accountId,
      accountInvoiceSettingsJson: JSON.stringify({
        lineTags: [
          { id: "tag-jordan", label: "Coach · Jordan Blake" },
          { id: "tag-blank", label: "" },
          { id: "tag-jordan", label: "Duplicate id" },
        ],
      }),
    },
    accountId,
  );
  assert.deepEqual(account.invoiceSettings.lineTags, [
    { id: "tag-jordan", label: "Coach · Jordan Blake" },
    { id: "tag-blank", label: "" },
  ]);
});

test("a business reads its saved terminology without changing internal account fields", () => {
  const account = coachAccountFromSettings(
    {
      accountId: "wellness-room",
      accountBusinessName: "Wellness Room",
      accountTerminologyJson: JSON.stringify({
        staffSingular: "Therapist",
        staffPlural: "Therapists",
        customerSingular: "Client",
        customerPlural: "Clients",
        serviceSingular: "Treatment",
        servicePlural: "Treatments",
      }),
    },
    "wellness-room",
  );

  assert.equal(account.id, "wellness-room");
  assert.equal(account.terminology.staffSingular, "Therapist");
  assert.equal(account.terminology.servicePlural, "Treatments");
});

test("saving an account keeps the coach's unpaid-invoice loudness", () => {
  const settingsJson = (unpaidLoudness: unknown) => ({
    accountId,
    accountInvoiceSettingsJson: JSON.stringify({ unpaidLoudness }),
  });
  assert.equal(
    coachAccountFromSettings(settingsJson(3), accountId).invoiceSettings.unpaidLoudness,
    3,
  );
  assert.equal(
    coachAccountFromSettings(settingsJson(1), accountId).invoiceSettings.unpaidLoudness,
    1,
  );
  // Anything outside the three levels falls back rather than reaching the UI.
  assert.equal(
    coachAccountFromSettings(settingsJson("loud"), accountId).invoiceSettings.unpaidLoudness,
    2,
  );
});

test("saving an account keeps a year-based invoice number", () => {
  const nextNumber = (value: unknown) =>
    coachAccountFromSettings(
      { accountId, accountInvoiceSettingsJson: JSON.stringify({ nextNumber: value }) },
      accountId,
    ).invoiceSettings.nextNumber;
  assert.equal(nextNumber(20260001), 20260001);
  // Cleared while typing, and beyond anything a sequence can reach.
  assert.equal(nextNumber(0), 0);
  assert.equal(nextNumber(1e12), 999999999);
  assert.equal(nextNumber("not a number"), 1001);
});

test("saving an account leaves the coach's custom fields as they were typed", () => {
  const account = coachAccountFromSettings(
    {
      accountId,
      accountInvoiceSettingsJson: JSON.stringify({
        customFields: [
          { id: "field-bank", label: "Bank Name ", value: "Sam Hale Golf", placement: "footer" },
          { id: "field-new", label: "", value: "", placement: "footer" },
          { id: "field-odd", label: "Ref", value: "A1", placement: "sideways" },
        ],
      }),
    },
    accountId,
  );
  assert.deepEqual(account.invoiceSettings.customFields, [
    // The trailing space is the coach mid-word, not something to clean up here.
    { id: "field-bank", label: "Bank Name ", value: "Sam Hale Golf", placement: "footer" },
    { id: "field-new", label: "", value: "", placement: "footer" },
    { id: "field-odd", label: "Ref", value: "A1", placement: "header" },
  ]);
});


const reviewServiceId = "swing-review";

function reviewService(overrides = {}) {
  return service({
    id: reviewServiceId,
    name: "Swing Review",
    duration: 30,
    lessonFormat: "video-review",
    reviewTurnaroundDays: 3,
    ...overrides,
  });
}

test("a video review is bookable but is offered no times", () => {
  const state = calendarState({
    services: [service(), reviewService()],
  });
  const payload = publicBookingSlots(state, { week: testWeek });

  // It has to stay in the catalogue -- a player books it like anything else.
  assert.ok(
    publicBookableServices(state.services).some((entry) => entry.id === reviewServiceId),
    "a review must still be publicly bookable",
  );
  assert.ok(payload.services[reviewServiceId], "a review must appear in the slots payload");
  assert.deepEqual(
    payload.services[reviewServiceId].slots,
    [],
    "a review has no times to choose: its deadline is derived at booking",
  );
  // And the ordinary lesson beside it is unaffected.
  assert.ok(
    payload.services[serviceId].slots.length > 0,
    "excluding reviews must not silence a normal lesson's availability",
  );
});

test("the review format survives normalisation and carries a clamped turnaround", () => {
  const [normalised] = normalizeServices([reviewService({ reviewTurnaroundDays: 5 })], accountId);
  assert.equal(normalised.lessonFormat, "video-review", "the format must not fall back to private");
  assert.equal(normalised.reviewTurnaroundDays, 5);
  assert.equal(normalised.capacity, 1, "a review is one swing, looked at once");
  assert.equal(normalised.priceMode, "session");
  assert.equal(normalised.visibility, "public", "unlike a package, a review is something a player books");

  const [tooLong] = normalizeServices([reviewService({ reviewTurnaroundDays: 999 })], accountId);
  assert.equal(tooLong.reviewTurnaroundDays, 30, "turnaround is capped");
  // A number out of range is clamped, not replaced: the coach typed something,
  // and the nearest legal answer is closer to what they meant than a default.
  const [tooShort] = normalizeServices([reviewService({ reviewTurnaroundDays: 0 })], accountId);
  assert.equal(tooShort.reviewTurnaroundDays, 1, "a zero-day turnaround clamps to one day");
  // A missing or unparseable one has nothing to clamp, so it takes the default.
  const [missing] = normalizeServices([reviewService({ reviewTurnaroundDays: undefined })], accountId);
  assert.equal(missing.reviewTurnaroundDays, 3, "an unset turnaround takes the default");
});

test("turnaround never leaks onto a lesson type that has no turnaround", () => {
  const [normalPrivate] = normalizeServices(
    [service({ reviewTurnaroundDays: 7 } as Record<string, unknown>)],
    accountId,
  );
  assert.equal(
    normalPrivate.reviewTurnaroundDays,
    undefined,
    "a private lesson must not carry a review deadline nothing reads",
  );
});

// --- Portal password reset -------------------------------------------------
//
// "Forgot password" for a player reuses the invite token, so the only thing
// keeping the two apart is this template. A reset that reads like an invite
// tells a player of a year that their coach has just signed them up, and --
// worse -- can promise a Clarity Caddy pass nobody issued.

const portalEmailBase = {
  businessName: "Sam Hale Golf",
  coachName: "Sam Hale",
  name: "Jordan Fisher",
  linkUrl: "https://book.example.com/?portalInvite=tok&portalReset=1",
  caddyUrl: "https://caddy.example.com",
};

test("a portal reset email never reads like a new invitation", () => {
  const reset = portalInviteEmailContent({ ...portalEmailBase, variant: "reset" });

  assert.match(reset.subject, /reset/i);
  assert.doesNotMatch(
    reset.subject,
    /welcome/i,
    "the subject line is the half a player reads in the notification",
  );
  for (const body of [reset.html, reset.text]) {
    assert.doesNotMatch(
      body,
      /has set up a player portal account/,
      "a reset is not the coach creating an account",
    );
    assert.match(body, /Someone asked to reset the password/);
    assert.match(
      body,
      /did not ask for this/,
      "an unrequested reset has to tell the reader it is safe to ignore",
    );
  }
  // The same URL, spelled for each medium: escaped in the markup so the query
  // string's & does not truncate the href, raw in the plain-text part where an
  // entity would be pasted into the address bar literally.
  assert.ok(
    reset.html.includes(portalEmailBase.linkUrl.replace(/&/g, "&amp;")),
    "the html link must be entity-escaped",
  );
  assert.ok(reset.text.includes(portalEmailBase.linkUrl), "the text link must be raw");
});

test("an invite email is unchanged by the reset variant existing", () => {
  const invite = portalInviteEmailContent({ ...portalEmailBase, variant: "invite" });

  assert.match(invite.subject, /player portal/i);
  assert.match(invite.html, /Welcome to the Clarity Player Portal/);
  assert.match(invite.html, /Sam Hale<\/p>|Sam Hale has set up/);
  assert.doesNotMatch(
    invite.text,
    /did not ask for this/,
    "nobody asked for an invite either, but ignoring it is already the remedy",
  );
});

test("the two variants carry their own expiry, not each other's", () => {
  const invite = portalInviteEmailContent({ ...portalEmailBase, variant: "invite" });
  const reset = portalInviteEmailContent({ ...portalEmailBase, variant: "reset" });

  assert.match(invite.text, /expires in 14 days/);
  assert.match(reset.text, /expires in 60 minutes/);
  assert.doesNotMatch(reset.text, /days/, "an hour-long link must not advertise a fortnight");
});

test("a reset never offers a Caddy pass, even when asked to", () => {
  // withCaddyPass is only ever true on a fresh grant that actually issued one.
  // Passing it here is the mistake the template has to absorb rather than
  // forward to the player as a pass they do not have.
  const reset = portalInviteEmailContent({
    ...portalEmailBase,
    variant: "reset",
    withCaddyPass: true,
  });

  assert.doesNotMatch(reset.subject, /Caddy/);
  assert.doesNotMatch(reset.html, /Caddy/);
  assert.doesNotMatch(reset.text, /Caddy/);

  const invite = portalInviteEmailContent({
    ...portalEmailBase,
    variant: "invite",
    withCaddyPass: true,
  });
  assert.match(invite.subject, /Clarity Caddy pass/);
  assert.ok(invite.html.includes(portalEmailBase.caddyUrl));
});

test("a coach or business name cannot carry markup into the email", () => {
  const nasty = portalInviteEmailContent({
    ...portalEmailBase,
    businessName: "<script>alert(1)</script>",
    coachName: "<img src=x onerror=alert(1)>",
    name: "<b>Jordan</b>",
    variant: "invite",
  });

  assert.doesNotMatch(nasty.html, /<script>/);
  assert.doesNotMatch(nasty.html, /<img /);
  assert.doesNotMatch(nasty.html, /<b>Jordan/);
});

test("a lesson type with several coaches offers a time when any of them is free, taking them in order", () => {
  const shared = service({ coachIds: [coachId, otherCoachId], coachId: undefined });
  const days = availability();
  days[day].push({ accountId, coachId: otherCoachId, start: firstSlot, end: minutes(10, 30) });
  const state = (items: any[]) =>
    calendarState({
      services: [shared],
      availability: days,
      items,
    });
  const free = publicBookingSlots(state([]), { serviceId, week: testWeek });
  assert.deepEqual(slotStarts(free), [firstSlot, secondSlot, thirdSlot]);
  assert.ok(free.slots.every((slot: any) => slot.coachId === coachId));

  const coachABusy = publicBookingSlots(state([item({ id: "a-busy", serviceId: otherServiceId })]), { serviceId, week: testWeek });
  assert.deepEqual(slotStarts(coachABusy), [firstSlot, secondSlot, thirdSlot]);
  assert.equal(coachABusy.slots.find((slot: any) => slot.start === firstSlot).coachId, otherCoachId);

  const bothBusy = publicBookingSlots(
    state([
      item({ id: "a-busy", serviceId: otherServiceId }),
      item({ id: "b-busy", serviceId: otherServiceId, coachId: otherCoachId, locationId: otherLocationId }),
    ]),
    { serviceId, week: testWeek },
  );
  assert.deepEqual(slotStarts(bothBusy), [secondSlot, thirdSlot]);
});

test("a coach the player picks is the only one whose times are offered", () => {
  const shared = service({ coachIds: [coachId, otherCoachId], coachId: undefined });
  const days = availability();
  days[day].push({ accountId, coachId: otherCoachId, start: firstSlot, end: minutes(10, 30) });
  const state = calendarState({
    services: [shared],
    availability: days,
    // The first coach is busy at the first time; the second is free.
    items: [item({ id: "a-busy", serviceId: otherServiceId })],
  });

  const second = publicBookingSlots(state, { serviceId, week: testWeek, coachId: otherCoachId });
  assert.ok(second.slots.length > 0);
  assert.ok(second.slots.every((slot: any) => slot.coachId === otherCoachId));
  assert.ok(slotStarts(second).includes(firstSlot));

  // Picking the busy coach does not quietly hand the time to the other one.
  const first = publicBookingSlots(state, { serviceId, week: testWeek, coachId });
  assert.ok(first.slots.every((slot: any) => slot.coachId === coachId));
  assert.ok(!slotStarts(first).includes(firstSlot));

  // A coach who does not teach this lesson type has no times for it.
  const stranger = publicBookingSlots(state, { serviceId, week: testWeek, coachId: "someone-else" });
  assert.deepEqual(stranger.slots, []);
});

test("a lesson type that only uses a resource is still offered when every one is held", () => {
  const withBay = (overrides = {}) =>
    calendarState({
      locations: [
        {
          id: locationId,
          accountId,
          name: "Bay A",
          shortName: "Bay A",
          active: true,
          archived: false,
          isDefault: true,
          kind: "physical",
          resourceSource: "clarity",
          resources: [{ id: "bay-1", name: "Bay 1", type: "Hitting bay", handedness: "any", active: true }],
        },
      ],
      services: [
        service({ resourceMode: "required", resourceTypes: ["Hitting bay"] }),
        service({ id: otherServiceId, coachId: otherCoachId, resourceMode: "required" }),
      ],
      items: [item({ id: "bay-holder", serviceId: otherServiceId, coachId: otherCoachId, resourceId: "bay-1" })],
      ...overrides,
    });
  const required = publicBookingSlots(withBay(), { serviceId, week: testWeek });
  assert.deepEqual(slotStarts(required), [secondSlot, thirdSlot]);

  const usableState = withBay();
  usableState.services[0] = service({ resourceMode: "usable", resourceTypes: ["Hitting bay"] });
  const usable = publicBookingSlots(usableState, { serviceId, week: testWeek });
  assert.deepEqual(slotStarts(usable), [firstSlot, secondSlot, thirdSlot]);
});

test("stored lesson types are read with coach and location lists and a resource mode", () => {
  const [clean] = normalizeServices(
    [service({ needsResource: true, resourceIds: ["bay-2"] })],
    accountId,
  );
  assert.deepEqual(clean.coachIds, [coachId]);
  assert.deepEqual(clean.locationIds, [locationId]);
  assert.equal(clean.resourceMode, "required");
  assert.deepEqual(clean.resourceIds, [`${locationId}/bay-2`]);
  assert.equal("coachId" in clean, false);
  assert.equal("locationId" in clean, false);
  assert.equal("needsResource" in clean, false);
});

// --- Player email change ---------------------------------------------------
//
// The email is the shared Booking + Caddy login. The confirmation goes to the
// new address and carries the only link; the notice to the old address must
// never carry one, or a hijacker's change would hand the victim a button that
// looks like "undo" and does nothing of the kind.

test("an email-change confirmation carries the link and says it is safe to ignore", () => {
  const linkUrl = "https://book.example.com/?confirmEmail=tok&x=1";
  const confirm = playerEmailChangeContent({
    businessName: "Sam Hale Golf",
    name: "Jordan Fisher",
    newEmail: "new@example.com",
    linkUrl,
    variant: "confirm",
  });
  assert.match(confirm.subject, /Confirm your new Sam Hale Golf sign-in email/);
  assert.ok(confirm.html.includes(linkUrl.replace(/&/g, "&amp;")), "the html link must be entity-escaped");
  assert.ok(confirm.text.includes(linkUrl), "the text link must be raw");
  assert.match(confirm.text, /ignore this email and nothing will change/);
  assert.match(confirm.text, /Clarity Caddy/);
});

test("the changed-email notice to the old address names the new one and has no link", () => {
  const notice = playerEmailChangeContent({
    businessName: "Sam Hale Golf",
    name: "Jordan Fisher",
    newEmail: "new@example.com",
    variant: "notice",
  });
  assert.match(notice.text, /was changed to new@example\.com/);
  assert.match(notice.text, /did not make this change/);
  assert.doesNotMatch(notice.html, /<a /, "the notice must not offer a button");
});
