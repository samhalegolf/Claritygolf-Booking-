/**
 * What the website chat can do: its tools.
 *
 * The chat is a member of the public talking to a business's site, so every
 * tool follows the booking page's rules, never the coach's. Like the coach's
 * assistant connector (../assistant/), each one is carried out by the public
 * API's own routes: nothing here reads or writes the database, and a booking
 * made in the chat is the same booking the page would have made.
 *
 * Two things are never left to the model:
 *
 *   - Who the visitor is. The email a booking is made under is the one the
 *     visitor proved by typing back a code (or their signed-in player
 *     account). The model cannot supply it.
 *   - Whether they may book. book_lesson, my_bookings, move_booking and
 *     cancel_booking refuse until that has happened, whatever the
 *     conversation says.
 *   - Whose booking it is. A booking is only moved or cancelled after it has
 *     been found among the upcoming bookings under the confirmed email.
 */
import { ApiError } from "../public-api/http.mts";
import { instantToLocal, localToInstant } from "../assistant/time.mts";
import type { RouteCall } from "../assistant/tools.mts";
import type { ReadingHit } from "./reading.mts";

/**
 * What the chat has booked in this conversation, so the same request cannot
 * book twice. One cancelled here stays on the list, so it still counts towards
 * the ceiling, but no longer stands in the way of booking that time again.
 */
export type ChatBooking = { booking_id: string; lesson_type_id: string; start: string; cancelled?: boolean };

export type CodeSendResult = { sent: boolean; reason?: "invalid_email" | "too_many" | "not_sent" };

export type CodeCheckResult = { ok: boolean; email?: string; reason?: "no_code" | "expired" | "wrong" | "too_many" };

export type ChatToolContext = {
  /** The public API's routes, as the business's website: public rules only. */
  call: RouteCall;
  timeZone: string;
  /** A location's name, by its id. "" when it is not one of the business's. */
  locationName: (id: string) => string;
  /** The booking page asks which way the player swings; so must the chat. */
  asksHandedness: boolean;
  /** The email the visitor has proved is theirs, or "". */
  verifiedEmail: () => string;
  sendCode: (email: string) => Promise<CodeSendResult>;
  checkCode: (code: string) => Promise<CodeCheckResult>;
  bookings: () => ChatBooking[];
  saveBookings: (bookings: ChatBooking[]) => Promise<void>;
  /** The passages of the business's articles and private reading that best answer a question. */
  searchReading: (query: string) => Promise<ReadingHit[]>;
};

export type ChatTool = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  run: (args: Record<string, unknown>, ctx: ChatToolContext) => Promise<unknown>;
};

/** Something the model got wrong or has to ask the visitor about. Shown to it as the tool's answer. */
export class ChatToolError extends Error {}

/** Bookings one conversation may make. A person books a lesson or two; more is something else. */
export const MAX_BOOKINGS_PER_CHAT = 3;

const text = (value: unknown, max = 300) => (typeof value === "string" ? value.trim().slice(0, max) : "");

function required(args: Record<string, unknown>, key: string, max = 300) {
  const value = text(args[key], max);
  if (!value) throw new ChatToolError(`'${key}' is required.`);
  return value;
}

function toInstant(value: string, zone: string, key: string) {
  try {
    return localToInstant(value, zone);
  } catch (error) {
    throw new ChatToolError(`'${key}': ${(error as Error).message}`);
  }
}

const object = (properties: Record<string, unknown>, requiredKeys: string[] = []) => ({
  type: "object",
  properties,
  required: requiredKeys,
  additionalProperties: false,
});

const NOT_VERIFIED =
  "The visitor has not confirmed their email yet, so nothing was done. Ask for their email address, send a code with send_email_code, and check what they type back with check_email_code.";

const findFreeTimes: ChatTool = {
  name: "find_free_times",
  description:
    "The free start times for one lesson type, day by day, with the location they are at. Times are 24-hour local time at the business. Call it whenever the visitor asks what is available, and again before offering a time you have not just seen: never offer a time from memory.",
  inputSchema: object(
    {
      lesson_type_id: { type: "string", description: "From the lesson types you were given." },
      from: { type: "string", description: "First day to look at, like 2026-12-17. Defaults to today." },
      days: { type: "integer", minimum: 1, maximum: 14, description: "How many days to look at. Defaults to 7." },
      coach_id: { type: "string", description: "Only this coach's times." },
    },
    ["lesson_type_id"],
  ),
  async run(args, ctx) {
    const serviceId = required(args, "lesson_type_id", 140);
    const days = Math.min(14, Math.max(1, Number.isInteger(args.days) ? Number(args.days) : 7));
    const today = instantToLocal(new Date().toISOString(), ctx.timeZone).date;
    const fromDay = text(args.from, 40).slice(0, 10) || today;
    const dayStart = Date.parse(toInstant(fromDay, ctx.timeZone, "from"));
    // Never before now: a time that has gone is not a free time.
    const start = new Date(Math.max(dayStart, Date.now())).toISOString();
    const end = new Date(dayStart + days * 86_400_000).toISOString();
    if (Date.parse(end) <= Date.parse(start)) throw new ChatToolError("'from' is in the past. Give today or a later day.");
    let slots: any;
    try {
      slots = await ctx.call("GET", "/availability", {
        query: { service_id: serviceId, start, end, coach_id: text(args.coach_id, 140) },
      });
    } catch (error) {
      if (error instanceof ApiError && error.code === "service_not_bookable") {
        throw new ChatToolError("That lesson type cannot be booked online. Use a lesson_type_id from the list you were given.");
      }
      throw error;
    }
    // One line for each day at each location, so "where is that?" has an answer.
    const byDay = new Map<string, { date: string; weekday: string; location?: string; times: string[] }>();
    for (const slot of slots.data || []) {
      const local = instantToLocal(String(slot.start), String(slot.timezone || ctx.timeZone));
      const location = ctx.locationName(String(slot.location_id || ""));
      const key = `${local.date} ${location}`;
      const day = byDay.get(key) || { date: local.date, weekday: local.weekday, ...(location ? { location } : {}), times: [] };
      if (!day.times.includes(local.time)) day.times.push(local.time);
      byDay.set(key, day);
    }
    const free = [...byDay.values()];
    return free.length ? { free } : { free: [], note: "Nothing is free in those days. Offer to look at later dates." };
  },
};

const sendEmailCode: ChatTool = {
  name: "send_email_code",
  description:
    "Email the visitor a six-digit code, to confirm the address is theirs before booking. Ask for their email address first. After this, ask them to type the code from the email into the chat.",
  inputSchema: object({ email: { type: "string", description: "The visitor's email address, exactly as they typed it." } }, ["email"]),
  async run(args, ctx) {
    const result = await ctx.sendCode(required(args, "email", 180));
    if (result.sent) return { sent: true, note: "Ask the visitor to type the six-digit code from the email. It lasts ten minutes." };
    if (result.reason === "invalid_email") throw new ChatToolError("That is not a valid email address. Ask the visitor to check it.");
    if (result.reason === "too_many") {
      throw new ChatToolError("Too many codes have been sent, so no more can be sent for now. Suggest the booking page instead.");
    }
    throw new ChatToolError("The email could not be sent just now. Suggest the booking page instead.");
  },
};

const checkEmailCode: ChatTool = {
  name: "check_email_code",
  description: "Check the six-digit code the visitor typed. Once it is right, their email is confirmed for the rest of this chat and you can book.",
  inputSchema: object({ code: { type: "string", description: "The six digits the visitor typed." } }, ["code"]),
  async run(args, ctx) {
    const result = await ctx.checkCode(required(args, "code", 20).replace(/\D/g, ""));
    if (result.ok) return { confirmed: true, email: result.email };
    if (result.reason === "wrong") throw new ChatToolError("That code is not right. Ask the visitor to check the email and try again.");
    if (result.reason === "expired") throw new ChatToolError("That code has run out. Offer to send a new one.");
    if (result.reason === "too_many") throw new ChatToolError("Too many wrong tries, so that code no longer works. Offer to send a new one.");
    throw new ChatToolError("No code has been sent yet. Ask for the visitor's email and call send_email_code.");
  },
};

function briefBooking(booking: any) {
  const start = instantToLocal(String(booking.start), String(booking.timezone || "UTC"));
  return {
    booking_id: booking.id,
    when: start.spoken,
    minutes: booking.duration_minutes,
    lesson_type: booking.service?.name || "",
    coach: booking.coach?.name || "",
    location: booking.location?.name || "",
  };
}

const bookLesson: ChatTool = {
  name: "book_lesson",
  description:
    "Book a lesson for the visitor. Only after their email is confirmed, and only after you have said the lesson type, day, date and time back to them and they have said yes. The booking is made under their confirmed email, and a confirmation is emailed to them.",
  inputSchema: object(
    {
      lesson_type_id: { type: "string", description: "From the lesson types you were given." },
      start: { type: "string", description: "A free time from find_free_times, as local time like 2026-12-17T10:00." },
      first_name: { type: "string" },
      last_name: { type: "string" },
      phone: { type: "string", description: "The visitor's phone number, if they gave one." },
      coach_id: { type: "string", description: "Only if the visitor asked for a particular coach." },
      handedness: { type: "string", enum: ["right", "left"], description: "Which way the player swings." },
      notes: { type: "string", description: "Anything the visitor wants the coach to know, in their own words." },
    },
    ["lesson_type_id", "start", "first_name", "last_name"],
  ),
  async run(args, ctx) {
    const email = ctx.verifiedEmail();
    if (!email) throw new ChatToolError(NOT_VERIFIED);
    const serviceId = required(args, "lesson_type_id", 140);
    const firstName = required(args, "first_name", 80);
    const lastName = required(args, "last_name", 80);
    const handedness = text(args.handedness, 10);
    if (ctx.asksHandedness && !handedness) {
      throw new ChatToolError("Ask the visitor whether they swing right or left handed, then call again with 'handedness'.");
    }
    const start = toInstant(required(args, "start", 60), ctx.timeZone, "start");

    const already = ctx.bookings().find((entry) => !entry.cancelled && entry.lesson_type_id === serviceId && entry.start === start);
    if (already) {
      return { booked: true, note: "This was already booked earlier in this chat. Nothing new was booked.", booking_id: already.booking_id };
    }
    if (ctx.bookings().length >= MAX_BOOKINGS_PER_CHAT) {
      throw new ChatToolError("This chat has made as many bookings as it can. For more, send the visitor to the booking page.");
    }

    let booking: any;
    try {
      booking = await ctx.call("POST", "/bookings", {
        body: {
          service_id: serviceId,
          start,
          coach_id: text(args.coach_id, 140),
          client: { first_name: firstName, last_name: lastName, email, phone: text(args.phone, 80) },
          handedness,
          notes: text(args.notes, 800),
        },
      });
    } catch (error) {
      if (error instanceof ApiError && error.type === "conflict_error") {
        if (error.code === "resource_full") {
          throw new ChatToolError("No bay or room is free at that time, so nothing was booked. Offer another time from find_free_times.");
        }
        throw new ChatToolError("That time is no longer free, so nothing was booked. Offer another time from find_free_times.");
      }
      if (error instanceof ApiError && error.code === "service_not_bookable") {
        throw new ChatToolError("That lesson type cannot be booked online, so nothing was booked.");
      }
      if (error instanceof ApiError && error.status < 500) throw new ChatToolError(`${error.message} Nothing was booked.`);
      throw error;
    }
    await ctx.saveBookings([...ctx.bookings(), { booking_id: String(booking.id), lesson_type_id: serviceId, start }]);
    return {
      booked: true,
      ...briefBooking(booking),
      note: "A confirmation email is on its way to the visitor. Tell them the 'when' exactly as written.",
    };
  },
};

/** The visitor's upcoming bookings: the only ones the chat may show, move or cancel. */
async function upcomingBookings(ctx: ChatToolContext, email: string, limit: number): Promise<any[]> {
  const list = await ctx.call("GET", "/bookings", {
    query: { client_email: email, start_after: new Date().toISOString(), status: "booked", limit: String(limit) },
  });
  return list.data || [];
}

/** The booking to change, once it is known to be the visitor's own. */
async function ownBooking(args: Record<string, unknown>, ctx: ChatToolContext) {
  const email = ctx.verifiedEmail();
  if (!email) throw new ChatToolError(NOT_VERIFIED);
  const bookingId = required(args, "booking_id", 160);
  const booking = (await upcomingBookings(ctx, email, 100)).find((entry) => String(entry.id) === bookingId);
  if (!booking) {
    throw new ChatToolError("That is not one of this visitor's upcoming bookings, so nothing was changed. Look them up with my_bookings.");
  }
  return booking;
}

const myBookings: ChatTool = {
  name: "my_bookings",
  description: "The visitor's own upcoming bookings, under their confirmed email. Only after their email is confirmed.",
  inputSchema: object({}),
  async run(_args, ctx) {
    const email = ctx.verifiedEmail();
    if (!email) throw new ChatToolError(NOT_VERIFIED);
    const bookings = (await upcomingBookings(ctx, email, 10)).map(briefBooking);
    return bookings.length ? { bookings } : { bookings: [], note: "Nothing upcoming is booked under this email." };
  },
};

const moveBooking: ChatTool = {
  name: "move_booking",
  description:
    "Move one of the visitor's own upcoming bookings to another free time; the lesson keeps its type and length. Find it with my_bookings and the new time with find_free_times first. Only after you have said the old and the new day, date and time back to them and they have said yes. They are emailed the change.",
  inputSchema: object(
    {
      booking_id: { type: "string", description: "From my_bookings." },
      start: { type: "string", description: "The new start: a free time from find_free_times, as local time like 2026-12-17T10:00." },
    },
    ["booking_id", "start"],
  ),
  async run(args, ctx) {
    const current = await ownBooking(args, ctx);
    const start = toInstant(required(args, "start", 60), ctx.timeZone, "start");
    if (Date.parse(start) <= Date.now()) throw new ChatToolError("'start' is in the past, so nothing was moved. Check the date with the visitor.");
    let booking: any;
    try {
      booking = await ctx.call("POST", `/bookings/${encodeURIComponent(String(current.id))}/reschedule`, { body: { start } });
    } catch (error) {
      if (error instanceof ApiError && error.type === "conflict_error") {
        if (error.code === "resource_full") {
          throw new ChatToolError("No bay or room is free at that time, so nothing was moved. Offer another time from find_free_times.");
        }
        throw new ChatToolError("That time is not free, so nothing was moved. Offer another time from find_free_times.");
      }
      if (error instanceof ApiError && error.status < 500) throw new ChatToolError(`${error.message} Nothing was moved.`);
      throw error;
    }
    await ctx.saveBookings(ctx.bookings().map((entry) => (entry.booking_id === String(current.id) ? { ...entry, start } : entry)));
    return {
      moved: true,
      ...briefBooking(booking),
      note: "An email with the new time is on its way to the visitor. Tell them the 'when' exactly as written.",
    };
  },
};

const cancelBooking: ChatTool = {
  name: "cancel_booking",
  description:
    "Cancel one of the visitor's own upcoming bookings. Find it with my_bookings first. Only after you have said the lesson type, day, date and time back to them and they have said yes to cancelling. They are emailed that it is cancelled. Refunds and credits are the business's to decide, not yours.",
  inputSchema: object(
    {
      booking_id: { type: "string", description: "From my_bookings." },
      reason: { type: "string", description: "Why, if the visitor said, in their own words." },
    },
    ["booking_id"],
  ),
  async run(args, ctx) {
    const current = await ownBooking(args, ctx);
    const reason = text(args.reason, 200);
    let booking: any;
    try {
      booking = await ctx.call("POST", `/bookings/${encodeURIComponent(String(current.id))}/cancel`, {
        body: { reason: ["the customer cancelled in the website chat", reason].filter(Boolean).join(": ") },
      });
    } catch (error) {
      if (error instanceof ApiError && error.status < 500) throw new ChatToolError(`${error.message} Nothing was cancelled.`);
      throw error;
    }
    await ctx.saveBookings(ctx.bookings().map((entry) => (entry.booking_id === String(current.id) ? { ...entry, cancelled: true } : entry)));
    return { cancelled: true, ...briefBooking(booking), note: "An email saying it is cancelled is on its way to the visitor." };
  },
};

export const SEARCH_READING = "search_reading";

const NOTHING_READ =
  "Nothing on this was found. Do not answer from your own knowledge. Say this is best worked out with us directly, and offer to look at free times.";

const searchReading: ChatTool = {
  name: SEARCH_READING,
  description:
    "Search what the business has written (its articles, and any private reading such as its book) for a question about playing or practising better. Give the subject in a few plain words, like 'slice driver' or 'practice routine putting'. Returns the passages that fit best. Not for prices, bookings or anything about the business itself: that is already in front of you.",
  inputSchema: object({ query: { type: "string", description: "The subject of the question, in a few words." } }, ["query"]),
  async run(args, ctx) {
    const hits = await ctx.searchReading(required(args, "query", 200));
    if (!hits.length) return { found: [], note: NOTHING_READ };
    return {
      found: hits.map((hit) =>
        hit.kind === "article"
          ? { from: "article", title: hit.title, link: hit.link, passage: hit.passage }
          : { from: "private reading", title: hit.title, ...(hit.link ? { where_to_get_it: hit.link } : {}), passage: hit.passage },
      ),
      note: "If none of these answers the question, treat it as nothing found. Never copy a passage from private reading: answer in your own words.",
    };
  },
};

export const CHAT_TOOLS: ChatTool[] = [findFreeTimes, sendEmailCode, checkEmailCode, bookLesson, myBookings, moveBooking, cancelBooking, searchReading];
