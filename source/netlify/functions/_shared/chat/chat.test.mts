import assert from "node:assert/strict";
import test from "node:test";

import type Anthropic from "@anthropic-ai/sdk";

import { ApiError } from "../public-api/http.mts";
import type { Catalog } from "../public-api/serialize.mts";
import { answer, systemPrompt, type BusinessFacts, type CreateMessage } from "./engine.mts";
import { articleSources, sitePages, businessFacts } from "./handler.mts";
import { passagesOf, searchReading, type ReadingSource } from "./reading.mts";
import { CHAT_ASSISTANT_SETTING, chatAssistantFrom } from "./settings.mts";
import { CHAT_TOOLS, ChatToolError, MAX_BOOKINGS_PER_CHAT, type ChatBooking, type ChatToolContext } from "./tools.mts";

const ZONE = "Pacific/Auckland";

type Call = { method: string; path: string; query?: Record<string, string>; body?: Record<string, any> };

/** A stand-in for the public API and the session, recording what the tools ask of them. */
function context(options: { verifiedEmail?: string; asksHandedness?: boolean; routes?: (call: Call) => unknown; reading?: ReadingSource[] } = {}) {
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
    locationName: (id: string) => (id === "loc-1" ? "The Range" : ""),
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
    searchReading: async (query) => searchReading(options.reading || [], query),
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
        { start: "2030-01-09T21:00:00.000Z", timezone: ZONE, location_id: "loc-1" },
        { start: "2030-01-09T22:00:00.000Z", timezone: ZONE, location_id: "loc-1" },
        { start: "2030-01-10T21:00:00.000Z", timezone: ZONE },
      ],
    }),
  });
  const result: any = await tool("find_free_times").run({ lesson_type_id: "svc-1", from: "2030-01-10", days: 2 }, ctx);
  assert.deepEqual(result.free, [
    { date: "2030-01-10", weekday: "Thursday", location: "The Range", times: ["10:00", "11:00"] },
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

test("the assistant speaks as the business, briefly, and knows the site's pages", () => {
  const pages = sitePages(
    [
      { slug: "home", kind: "page", title: "Home" },
      { slug: "golf-hq", kind: "page", title: "Golf HQ booking", inNav: false },
      { slug: "articles/slice", kind: "article", title: "Fixing a slice" },
    ] as any,
    { origin: "https://clarity.test", slug: "clarity-golf", host: "" },
  );
  assert.deepEqual(pages, [
    { title: "Home", link: "https://clarity.test/clarity-golf/site" },
    { title: "Golf HQ booking", link: "https://clarity.test/clarity-golf/site/golf-hq" },
  ]);
  const prompt = systemPrompt(businessFacts(CATALOG, { businessName: "Clarity Golf" }, "clarity-golf", "", undefined, pages), "");
  assert.match(prompt, /Say "we", "our" and "us"/);
  assert.match(prompt, /one or two short sentences/);
  assert.match(prompt, /Golf HQ booking: https:\/\/clarity\.test\/clarity-golf\/site\/golf-hq/);
  // With no pages there is nothing to point to, and no section saying so.
  assert.doesNotMatch(systemPrompt(FACTS, ""), /Pages of this website/);
});

// ---------------------------------------------------------------------------
// Articles and private reading
// ---------------------------------------------------------------------------

const READING: ReadingSource[] = [
  {
    kind: "article",
    title: "Fixing a slice",
    link: "https://example.com/articles/slice",
    text: "A slice comes from an open club face at impact.\n\nStrengthen your grip and feel the face close through the ball.",
  },
  {
    kind: "private",
    title: "The Clarity Method",
    link: "https://example.com/shop",
    text: "Chapter 3. Putting is decided by start line and speed.\n\nPractise three-foot putts through a gate before anything else.",
  },
];

test("a question finds the passage that shares its rarer words", () => {
  const [putting] = searchReading(READING, "how do I get better at my putts?");
  assert.equal(putting.title, "The Clarity Method");
  assert.match(putting.passage, /three-foot putts/);
  const [slice] = searchReading(READING, "slicing the driver");
  assert.equal(slice.link, "https://example.com/articles/slice");
  assert.deepEqual(searchReading(READING, "chipping from bunkers"), []);
  assert.deepEqual(searchReading(READING, "?"), []);
});

test("a long text is cut into passages a paragraph or so long", () => {
  const passages = passagesOf(Array.from({ length: 40 }, (_, index) => `Paragraph ${index} is one sentence of ordinary length about the swing.`).join("\n\n"));
  assert.ok(passages.length > 2);
  assert.ok(passages.every((passage) => passage.length <= 900));
  // One endless paragraph is still cut.
  assert.ok(passagesOf("word ".repeat(1000)).every((passage) => passage.length <= 900));
});

test("the search says where each passage came from, and what to do with nothing", async () => {
  const { ctx } = context({ reading: READING });
  const found: any = await tool("search_reading").run({ query: "putting practice" }, ctx);
  assert.deepEqual(
    { from: found.found[0].from, title: found.found[0].title, where: found.found[0].where_to_get_it },
    { from: "private reading", title: "The Clarity Method", where: "https://example.com/shop" },
  );
  assert.match(found.note, /Never copy/);
  const nothing: any = await tool("search_reading").run({ query: "bunkers" }, ctx);
  assert.deepEqual(nothing.found, []);
  assert.match(nothing.note, /best worked out with us directly/);
});

test("published articles are searched at the address a visitor reads them", () => {
  const pages: any[] = [
    { slug: "home", title: "Home", kind: "page", content: { summary: "", blocks: [{ type: "text", heading: "Welcome", body: "Hello" }] } },
    {
      slug: "articles/slice",
      title: "Fixing a slice",
      kind: "article",
      content: { summary: "Why the ball curves.", blocks: [{ type: "text", heading: "", body: "Open face.", image: { url: "https://cdn.example/x.jpg", alt: "" } }] },
    },
  ];
  const onClarity = articleSources(pages, { origin: "https://claritygolf.app", slug: "sam-hale", host: "" });
  assert.deepEqual(onClarity, [
    { kind: "article", title: "Fixing a slice", link: "https://claritygolf.app/sam-hale/site/articles/slice", text: "Why the ball curves.\n\nOpen face." },
  ]);
  assert.equal(articleSources(pages, { origin: "https://claritygolf.app", slug: "sam-hale", host: "samhale.golf" })[0].link, "https://samhale.golf/articles/slice");
});

test("the search is only offered, and only described, when there is something to search", async () => {
  const { ctx } = context();
  const offered: string[][] = [];
  const create: CreateMessage = async (params) => {
    offered.push((params.tools || []).map((entry) => entry.name));
    return reply([{ type: "text", text: "Hi." }], "end_turn");
  };
  await answer({ history: [], message: "Hi", facts: FACTS, tools: ctx, create });
  const withReading = { ...FACTS, reading: { articles: 2, privateTitles: ["The Clarity Method"] } };
  await answer({ history: [], message: "Hi", facts: withReading, tools: ctx, create });
  assert.equal(offered[0].includes("search_reading"), false);
  assert.equal(offered[1].includes("search_reading"), true);
  assert.match(systemPrompt(FACTS, ""), /do not give advice of your own/);
  const prompt = systemPrompt(withReading, "");
  assert.match(prompt, /2 published articles and private reading \(The Clarity Method\)/);
  assert.match(prompt, /Never quote it/);
  assert.match(prompt, /you can look at free times/);
});

// ---------------------------------------------------------------------------
// Its settings
// ---------------------------------------------------------------------------

test("the assistant is off until a business turns it on, and what it is told is kept to size", () => {
  assert.deepEqual(chatAssistantFrom({}), { enabled: false, greeting: "", notes: "" });
  assert.deepEqual(chatAssistantFrom({ [CHAT_ASSISTANT_SETTING]: "not json" }), { enabled: false, greeting: "", notes: "" });
  const saved = chatAssistantFrom({ [CHAT_ASSISTANT_SETTING]: JSON.stringify({ enabled: "yes", greeting: "  Hello  ", notes: "x".repeat(5000), extra: 1 }) });
  // Only a real true turns it on.
  assert.deepEqual({ enabled: saved.enabled, greeting: saved.greeting, notes: saved.notes.length }, { enabled: false, greeting: "Hello", notes: 4000 });
  assert.equal(chatAssistantFrom({ [CHAT_ASSISTANT_SETTING]: '{"enabled":true}' }).enabled, true);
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

test("a business that is not a golf coach is spoken for in its own words, and gives no advice", () => {
  const account = { businessName: "Spark Electrical", market: { profileId: "trades-hire", capabilityOverrides: {} } };
  const prompt = systemPrompt(businessFacts(CATALOG, account, "spark", ""), "");
  assert.match(prompt, /book jobs for them/);
  assert.match(prompt, /what we book is a "job", and the person who does it is our "electrician"/);
  assert.match(prompt, /say the job type, the day, date and time/);
  assert.match(prompt, /how to do something themselves/);
  assert.doesNotMatch(prompt, /playing or practising|in a lesson|is a lesson/);
  // A golf business reads as it always did.
  assert.match(systemPrompt(FACTS, ""), /book lessons for them/);
  assert.match(systemPrompt(FACTS, ""), /best worked out in a lesson/);
});
