import assert from "node:assert/strict";
import test from "node:test";

import type Anthropic from "@anthropic-ai/sdk";

import { ApiError } from "../public-api/http.mts";
import type { Catalog } from "../public-api/serialize.mts";
import { answer, systemPrompt, type BusinessFacts, type CreateMessage } from "./engine.mts";
import { businessFacts } from "./handler.mts";
import { CHAT_TOOLS, ChatToolError, MAX_BOOKINGS_PER_CHAT, type ChatBooking, type ChatToolContext } from "./tools.mts";

const ZONE = "Pacific/Auckland";

type Call = { method: string; path: string; query?: Record<string, string>; body?: Record<string, any> };

/** A stand-in for the public API and the session, recording what the tools ask of them. */
function context(options: { verifiedEmail?: string; asksHandedness?: boolean; routes?: (call: Call) => unknown } = {}) {
  const calls: Call[] = [];
  const booked: ChatBooking[] = [];
  let verified = options.verifiedEmail || "";
  const ctx: ChatToolContext = {
    call: async (method, path, opts = {}) => {
      const call = { method, path, query: opts.query, body: opts.body as Record<string, any> };
      calls.push(call);
      return options.routes ? options.routes(call) : {};
    },
    timeZone: ZONE,
    asksHandedness: options.asksHandedness === true,
    verifiedEmail: () => verified,
    sendCode: async (email) => (email.includes("@") ? { sent: true } : { sent: false, reason: "invalid_email" }),
    checkCode: async (code) => {
      if (code !== "123456") return { ok: false, reason: "wrong" };
      verified = "sam@example.com";
      return { ok: true, email: verified };
    },
    bookings: () => booked,
    saveBookings: async (bookings) => {
      booked.splice(0, booked.length, ...bookings);
    },
  };
  return { ctx, calls, booked };
}

const tool = (name: string) => CHAT_TOOLS.find((entry) => entry.name === name)!;

const BOOKING = {
  id: "appt-1",
  start: "2030-01-09T21:00:00.000Z",
  timezone: ZONE,
  duration_minutes: 60,
  service: { name: "One hour lesson" },
  coach: { name: "Alex" },
  location: { name: "The Range" },
};

const ASK = { lesson_type_id: "svc-1", start: "2030-01-10T10:00", first_name: "Sam", last_name: "Hale" };

// ---------------------------------------------------------------------------
// Who the visitor is, is never the model's to say
// ---------------------------------------------------------------------------

test("nothing is booked, and nothing is asked of the API, until the email is confirmed", async () => {
  const { ctx, calls } = context();
  await assert.rejects(() => tool("book_lesson").run(ASK, ctx), ChatToolError);
  await assert.rejects(() => tool("my_bookings").run({}, ctx), ChatToolError);
  await assert.rejects(() => tool("move_booking").run({ booking_id: "appt-1", start: "2030-01-11T10:00" }, ctx), ChatToolError);
  await assert.rejects(() => tool("cancel_booking").run({ booking_id: "appt-1" }, ctx), ChatToolError);
  assert.equal(calls.length, 0);
});

test("a booking goes under the confirmed email, whatever the model sends", async () => {
  const { ctx, calls } = context({ verifiedEmail: "sam@example.com", routes: () => BOOKING });
  const result: any = await tool("book_lesson").run({ ...ASK, email: "someone-else@example.com", as_coach: true, allow_outside_hours: true }, ctx);
  assert.equal(result.booked, true);
  assert.equal(result.when, "Thursday 10 January 2030, 10:00 am");
  const [call] = calls;
  assert.equal(`${call.method} ${call.path}`, "POST /bookings");
  assert.equal(call.body!.client.email, "sam@example.com");
  assert.equal(call.body!.start, "2030-01-09T21:00:00.000Z");
  // The coach's rules are never asked for.
  assert.equal("as_coach" in call.body!, false);
  assert.equal("allow_outside_hours" in call.body!, false);
});

test("my_bookings only ever looks up the confirmed email", async () => {
  const { ctx, calls } = context({ verifiedEmail: "sam@example.com", routes: () => ({ data: [BOOKING] }) });
  const result: any = await tool("my_bookings").run({ email: "someone-else@example.com" }, ctx);
  assert.equal(calls[0].query!.client_email, "sam@example.com");
  assert.equal(result.bookings[0].lesson_type, "One hour lesson");
  // No client details come back into the conversation.
  assert.equal(JSON.stringify(result).includes("@"), false);
});

test("the right code confirms the email; a wrong one says so", async () => {
  const { ctx } = context();
  await assert.rejects(() => tool("check_email_code").run({ code: "000000" }, ctx), /not right/);
  assert.equal(ctx.verifiedEmail(), "");
  assert.deepEqual(await tool("check_email_code").run({ code: "123 456" }, ctx), { confirmed: true, email: "sam@example.com" });
  assert.equal(ctx.verifiedEmail(), "sam@example.com");
});

// ---------------------------------------------------------------------------
// Booking once
// ---------------------------------------------------------------------------

test("asking for the same lesson twice books it once", async () => {
  const { ctx, calls } = context({ verifiedEmail: "sam@example.com", routes: () => BOOKING });
  await tool("book_lesson").run(ASK, ctx);
  const again: any = await tool("book_lesson").run(ASK, ctx);
  assert.equal(again.booking_id, "appt-1");
  assert.equal(calls.length, 1);
});

test("one chat can only make so many bookings", async () => {
  const { ctx, calls } = context({ verifiedEmail: "sam@example.com", routes: () => BOOKING });
  for (let hour = 0; hour < MAX_BOOKINGS_PER_CHAT; hour += 1) {
    await tool("book_lesson").run({ ...ASK, start: `2030-01-10T1${hour}:00` }, ctx);
  }
  await assert.rejects(() => tool("book_lesson").run({ ...ASK, start: "2030-01-11T10:00" }, ctx), /as many bookings/);
  assert.equal(calls.length, MAX_BOOKINGS_PER_CHAT);
});

test("a time that has just gone is said plainly, with nothing recorded", async () => {
  const { ctx, booked } = context({
    verifiedEmail: "sam@example.com",
    routes: () => {
      throw new ApiError("conflict_error", "slot_unavailable", "That time is no longer available.");
    },
  });
  await assert.rejects(() => tool("book_lesson").run(ASK, ctx), /no longer free/);
  assert.equal(booked.length, 0);
});

test("a golf business is asked which way the player swings before booking", async () => {
  const { ctx, calls } = context({ verifiedEmail: "sam@example.com", asksHandedness: true, routes: () => BOOKING });
  await assert.rejects(() => tool("book_lesson").run(ASK, ctx), /right or left/);
  assert.equal(calls.length, 0);
  await tool("book_lesson").run({ ...ASK, handedness: "left" }, ctx);
  assert.equal(calls[0].body!.handedness, "left");
});

// ---------------------------------------------------------------------------
// Moving and cancelling
// ---------------------------------------------------------------------------

/** The API with one upcoming booking under the confirmed email. */
const withOneBooking = (call: Call) => (call.method === "GET" ? { data: [BOOKING] } : BOOKING);

test("only the visitor's own upcoming booking can be moved or cancelled", async () => {
  const { ctx, calls } = context({ verifiedEmail: "sam@example.com", routes: withOneBooking });
  await assert.rejects(() => tool("cancel_booking").run({ booking_id: "someone-elses" }, ctx), /not one of this visitor's/);
  await assert.rejects(() => tool("move_booking").run({ booking_id: "someone-elses", start: "2030-01-11T10:00" }, ctx), /not one of this visitor's/);
  // Looked for under the confirmed email both times, and nothing else asked.
  assert.deepEqual(calls.map((call) => `${call.method} ${call.path}`), ["GET /bookings", "GET /bookings"]);
  assert.equal(calls[0].query!.client_email, "sam@example.com");
});

test("a booking is moved under the public's rules", async () => {
  const { ctx, calls } = context({ verifiedEmail: "sam@example.com", routes: withOneBooking });
  const result: any = await tool("move_booking").run({ booking_id: "appt-1", start: "2030-01-11T10:00", as_coach: true, allow_outside_hours: true }, ctx);
  assert.equal(result.moved, true);
  const call = calls[1];
  assert.equal(`${call.method} ${call.path}`, "POST /bookings/appt-1/reschedule");
  assert.deepEqual(call.body, { start: "2030-01-10T21:00:00.000Z" });
});

test("a time that is taken moves nothing", async () => {
  const { ctx } = context({
    verifiedEmail: "sam@example.com",
    routes: (call) => {
      if (call.method === "GET") return { data: [BOOKING] };
      throw new ApiError("conflict_error", "slot_unavailable", "That time is no longer available.");
    },
  });
  await assert.rejects(() => tool("move_booking").run({ booking_id: "appt-1", start: "2030-01-11T10:00" }, ctx), /nothing was moved/);
});

test("a lesson cancelled in the chat can be booked again, and still counts", async () => {
  const { ctx, calls, booked } = context({ verifiedEmail: "sam@example.com", routes: withOneBooking });
  await tool("book_lesson").run(ASK, ctx);
  const result: any = await tool("cancel_booking").run({ booking_id: "appt-1", reason: "Away that week" }, ctx);
  assert.equal(result.cancelled, true);
  const cancel = calls.find((call) => call.path === "/bookings/appt-1/cancel")!;
  assert.match(cancel.body!.reason, /website chat: Away that week/);
  assert.equal(booked[0].cancelled, true);
  // The same time again is a new booking, not "already booked".
  await tool("book_lesson").run(ASK, ctx);
  assert.equal(calls.filter((call) => `${call.method} ${call.path}` === "POST /bookings").length, 2);
  assert.equal(booked.length, 2);
});

// ---------------------------------------------------------------------------
// Free times
// ---------------------------------------------------------------------------

test("free times come back a few lines a day, under the public's rules", async () => {
  const { ctx, calls } = context({
    routes: () => ({
      data: [
        { start: "2030-01-09T21:00:00.000Z", timezone: ZONE },
        { start: "2030-01-09T22:00:00.000Z", timezone: ZONE },
        { start: "2030-01-10T21:00:00.000Z", timezone: ZONE },
      ],
    }),
  });
  const result: any = await tool("find_free_times").run({ lesson_type_id: "svc-1", from: "2030-01-10", days: 2 }, ctx);
  assert.deepEqual(result.free, [
    { date: "2030-01-10", weekday: "Thursday", times: ["10:00", "11:00"] },
    { date: "2030-01-11", weekday: "Friday", times: ["10:00"] },
  ]);
  assert.equal("as_coach" in calls[0].query!, false);
});

// ---------------------------------------------------------------------------
// What the assistant is told
// ---------------------------------------------------------------------------

const CATALOG: Catalog = {
  accountId: "acct-1",
  name: "Clarity Golf",
  timezone: ZONE,
  currency: "nzd",
  country: "NZ",
  livemode: true,
  services: [
    { id: "svc-1", name: "One hour lesson", duration: 60, price: 120, active: true, visibility: "public", coachIds: ["coach-1"] },
    { id: "svc-2", name: "Staff only", duration: 60, price: 0, active: true, visibility: "private" },
    { id: "svc-3", name: "Five pack", duration: 60, price: 500, active: true, visibility: "public", lessonFormat: "package" },
  ],
  coaches: [{ id: "coach-1", name: "Alex", email: "alex@example.com", bio: "PGA professional." }],
  locations: [{ id: "loc-1", name: "The Range", address: "1 Fairway Road" }],
} as any;

test("the assistant is told only what the booking page shows", () => {
  const facts = businessFacts(CATALOG, { businessName: "Clarity Golf", contactEmail: "hello@example.com" }, "clarity-golf", "Park out the back.");
  assert.deepEqual(facts.lessonTypes.map((entry) => entry.lesson_type_id), ["svc-1"]);
  assert.equal(facts.lessonTypes[0].price, "120.00 NZD");
  assert.equal(facts.bookingPageUrl, "https://book.claritygolf.app/clarity-golf");
  // A coach's own email address is not the public's to have.
  assert.equal(JSON.stringify(facts).includes("alex@example.com"), false);
  const prompt = systemPrompt(facts, "", new Date("2030-01-09T21:00:00.000Z"));
  assert.match(prompt, /Thursday 10 January 2030, 10:00 am/);
  assert.match(prompt, /Park out the back\./);
  assert.match(prompt, /not confirmed yet/);
  assert.match(systemPrompt(facts, "sam@example.com"), /already confirmed: sam@example\.com/);
});

// ---------------------------------------------------------------------------
// The conversation
// ---------------------------------------------------------------------------

const FACTS: BusinessFacts = businessFacts(CATALOG, { businessName: "Clarity Golf" }, "clarity-golf", "");

function reply(content: any[], stop_reason: string): Anthropic.Message {
  return { content, stop_reason, usage: { input_tokens: 10, output_tokens: 5 } } as any;
}

test("a tool is run and its answer handed back, and private reasoning is not kept", async () => {
  const { ctx } = context({ routes: () => ({ data: [{ start: "2030-01-09T21:00:00.000Z", timezone: ZONE }] }) });
  const asked: Anthropic.MessageCreateParamsNonStreaming[] = [];
  const answers = [
    reply(
      [
        { type: "thinking", thinking: "", signature: "sig" },
        { type: "tool_use", id: "tu_1", name: "find_free_times", input: { lesson_type_id: "svc-1", from: "2030-01-10", days: 1 } },
      ],
      "tool_use",
    ),
    reply([{ type: "text", text: "Thursday at 10 am is free." }], "end_turn"),
  ];
  const create: CreateMessage = async (params) => {
    asked.push(structuredClone(params));
    return answers.shift()!;
  };
  const turn = await answer({ history: [], message: "Anything Thursday?", facts: FACTS, tools: ctx, create });
  assert.equal(turn.reply, "Thursday at 10 am is free.");
  assert.equal(asked[0].model, "claude-haiku-5-5");
  // Within the message, the reasoning goes back exactly as it came.
  assert.equal((asked[1].messages[1].content as any[])[0].type, "thinking");
  const result = (asked[1].messages[2].content as any[])[0];
  assert.equal(result.type, "tool_result");
  assert.match(result.content, /Thursday/);
  assert.equal(JSON.stringify(turn.messages).includes("thinking"), false);
  assert.equal(turn.messages.length, 4);
  assert.deepEqual([turn.inputTokens, turn.outputTokens], [20, 10]);
});

test("a declined or runaway answer leaves a clean conversation behind", async () => {
  const { ctx } = context();
  const history: Anthropic.MessageParam[] = [
    { role: "user", content: "Hi" },
    { role: "assistant", content: "Hello!" },
  ];
  const declined = await answer({ history, message: "?", facts: FACTS, tools: ctx, create: async () => reply([], "refusal") });
  assert.match(declined.reply, /Sorry/);
  assert.deepEqual(declined.messages.slice(0, 2), history);
  assert.equal(declined.messages.length, 4);

  let calls = 0;
  const looping = await answer({
    history,
    message: "?",
    facts: FACTS,
    tools: ctx,
    create: async () => {
      calls += 1;
      return reply([{ type: "tool_use", id: `tu_${calls}`, name: "nope", input: {} }], "tool_use");
    },
  });
  assert.equal(calls, 8);
  assert.match(looping.reply, /Sorry/);
  assert.equal(JSON.stringify(looping.messages).includes("tool_use"), false);
});

test("a kept conversation the API refuses is asked again in plain words", async () => {
  const { ctx } = context();
  const history: Anthropic.MessageParam[] = [
    { role: "user", content: "Anything Thursday?" },
    { role: "assistant", content: [{ type: "tool_use", id: "tu_1", name: "find_free_times", input: {} }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "tu_1", content: "{}" }] },
    { role: "assistant", content: [{ type: "text", text: "Thursday at 10 am is free." }] },
  ];
  const asked: Anthropic.MessageParam[][] = [];
  const create: CreateMessage = async (params) => {
    asked.push(structuredClone(params.messages));
    if (asked.length === 1) throw Object.assign(new Error("bad request"), { status: 400 });
    return reply([{ type: "text", text: "Booked in." }], "end_turn");
  };
  const turn = await answer({ history, message: "Book it", facts: FACTS, tools: ctx, create });
  assert.equal(turn.reply, "Booked in.");
  assert.deepEqual(asked[1], [
    { role: "user", content: "Anything Thursday?" },
    { role: "assistant", content: "Thursday at 10 am is free." },
    { role: "user", content: "Book it" },
  ]);
});
