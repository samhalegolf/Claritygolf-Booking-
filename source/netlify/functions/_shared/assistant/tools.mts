/**
 * What an assistant can do in Clarity: the tools of the connector.
 *
 * Each tool is a small, spoken-sized job -- find a client, find a free time,
 * book, move, cancel -- and every one of them is carried out by asking the
 * public API's own routes (callRoute). Nothing here reads or writes the
 * database itself, so a booking made by voice obeys exactly the rules of one
 * made any other way, and a connection can never do through a tool what its
 * permissions would not let it do through /api/v1.
 *
 * Three things are shaped for an assistant rather than a developer:
 *
 *   - Times go in as plain local time and come back with the weekday spelled
 *     out (see time.mts), because the date is where a spoken booking goes
 *     wrong.
 *   - Answers are short. A week of free times is a handful of lines, not four
 *     hundred slot objects, since all of it is read into the conversation.
 *   - Errors say what to do next, in a sentence the assistant can act on.
 */
import { ApiError } from "../public-api/http.mts";
import type { ApiScope } from "../public-api/keys.mts";
import { EXTERNAL_BOOKING_SERVICE_ID } from "../services.mts";
import { instantToLocal, localToInstant } from "./time.mts";

export type RouteCall = (
  method: "GET" | "POST" | "PATCH" | "DELETE",
  path: string,
  options?: { query?: Record<string, string>; body?: Record<string, unknown> },
) => Promise<any>;

export type ToolContext = { call: RouteCall };

type JsonSchema = Record<string, unknown>;

export type AssistantTool = {
  name: string;
  title: string;
  description: string;
  inputSchema: JsonSchema;
  /** Every permission the tool's routes need. A connection without them is not offered the tool. */
  scopes: ApiScope[];
  annotations: { readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint?: boolean };
  run: (args: Record<string, unknown>, ctx: ToolContext) => Promise<unknown>;
};

/** Something the assistant got wrong or needs to ask about. Shown to it as the tool's answer. */
export class ToolInputError extends Error {}

const text = (value: unknown, max = 300) => (typeof value === "string" ? value.trim().slice(0, max) : "");

function required(args: Record<string, unknown>, key: string, max = 300) {
  const value = text(args[key], max);
  if (!value) throw new ToolInputError(`'${key}' is required.`);
  return value;
}

function toInstant(value: string, zone: string, key: string) {
  try {
    return localToInstant(value, zone);
  } catch (error) {
    throw new ToolInputError(`'${key}': ${(error as Error).message}`);
  }
}

const object = (properties: Record<string, JsonSchema>, requiredKeys: string[] = []): JsonSchema => ({
  type: "object",
  properties,
  required: requiredKeys,
  additionalProperties: false,
});

const LOCAL_TIME = "Local time at the business, like 2026-12-17T10:00. No time zone needed.";

// ---------------------------------------------------------------------------
// Shapes: what a booking and a client look like to an assistant
// ---------------------------------------------------------------------------

function briefBooking(booking: any) {
  const zone = String(booking.timezone || "UTC");
  const start = instantToLocal(String(booking.start), zone);
  return {
    booking_id: booking.id,
    status: booking.status,
    when: start.spoken,
    start: `${start.date}T${start.time}`,
    minutes: booking.duration_minutes,
    client: booking.client?.name || "",
    client_id: booking.client?.id || null,
    client_phone: booking.client?.phone || "",
    lesson_type: booking.service?.name || "",
    lesson_type_id: booking.service?.id || null,
    coach: booking.coach?.name || "",
    location: booking.location?.name || "",
    ...(booking.notes ? { notes: String(booking.notes).slice(0, 400) } : {}),
  };
}

const briefClient = (client: any) => ({
  client_id: client.id,
  name: client.name,
  phone: client.phone || "",
  email: client.email || "",
});

async function businessZone(ctx: ToolContext): Promise<string> {
  const me = await ctx.call("GET", "/me");
  return String(me.timezone || "UTC");
}

/** A clash, in words that say what to do about it. */
function slotProblem(error: unknown): never {
  if (error instanceof ApiError && error.type === "conflict_error") {
    if (error.code === "outside_availability") {
      throw new ToolInputError(
        "That time is outside the open hours, so nothing was booked. Ask the coach whether to book it anyway; if yes, call again with allow_outside_hours set to true.",
      );
    }
    if (error.code === "resource_full") {
      throw new ToolInputError("No bay or room is free at that time, so nothing was booked. Offer another time (find_free_times).");
    }
    if (error.code === "booking_not_active") throw new ToolInputError(error.message);
    throw new ToolInputError("That time is already taken, so nothing was booked. Offer another time (find_free_times).");
  }
  throw error;
}

// ---------------------------------------------------------------------------
// The tools
// ---------------------------------------------------------------------------

const businessInfo: AssistantTool = {
  name: "business_info",
  title: "Business and today's date",
  description:
    "The business's name, time zone, today's date and the time now, plus its coaches and locations. Call this first in a conversation: every date the coach says ('tomorrow', 'next Thursday') must be worked out from the 'now' this returns, not from your own clock.",
  inputSchema: object({}),
  scopes: ["catalog:read"],
  annotations: { readOnlyHint: true },
  async run(_args, ctx) {
    const [me, coaches, locations] = await Promise.all([
      ctx.call("GET", "/me"),
      ctx.call("GET", "/coaches"),
      ctx.call("GET", "/locations"),
    ]);
    const zone = String(me.timezone || "UTC");
    const now = instantToLocal(new Date().toISOString(), zone);
    return {
      business: me.name,
      time_zone: zone,
      now: now.spoken,
      today: now.date,
      test_mode: me.livemode === false,
      coaches: (coaches.data || []).filter((coach: any) => coach.active).map((coach: any) => ({ coach_id: coach.id, name: coach.name })),
      locations: (locations.data || [])
        .filter((location: any) => location.active)
        .map((location: any) => ({ location_id: location.id, name: location.name })),
    };
  },
};

const listLessonTypes: AssistantTool = {
  name: "list_lesson_types",
  title: "Lesson types",
  description:
    "Every lesson type that can be booked, with its length and price. Use it to turn what the coach says ('an hour lesson', 'a playing lesson') into a lesson_type_id. If more than one fits, ask which; never guess.",
  inputSchema: object({}),
  scopes: ["catalog:read"],
  annotations: { readOnlyHint: true },
  async run(_args, ctx) {
    const services = await ctx.call("GET", "/services");
    return {
      lesson_types: (services.data || [])
        // Passes are sold, not booked; the external bucket is where imported bookings are filed.
        .filter((service: any) => service.active && service.format !== "package" && service.id !== EXTERNAL_BOOKING_SERVICE_ID)
        .map((service: any) => ({
          lesson_type_id: service.id,
          name: service.name,
          minutes: service.duration_minutes,
          ...(service.price ? { price: (service.price.amount / 100).toFixed(2) } : {}),
          ...(service.format && service.format !== "private" ? { format: service.format } : {}),
          on_booking_page: service.bookable_online,
        })),
    };
  },
};

const findClients: AssistantTool = {
  name: "find_clients",
  title: "Find a client",
  description:
    "Look up clients by name or by phone number. Always do this before booking, and book with the client_id it returns. A spoken name is often misheard, so if nothing matches the full name this also tries each part of it: read the candidates back and ask which one. If nobody matches, ask the coach whether this is a new client.",
  inputSchema: object({
    name: { type: "string", description: "All or part of the client's name, as heard." },
    phone: { type: "string", description: "All or the last digits of a phone number." },
  }),
  scopes: ["clients:read"],
  annotations: { readOnlyHint: true },
  async run(args, ctx) {
    const name = text(args.name, 80);
    const phone = text(args.phone, 40).replace(/\D/g, "");
    if (!name && !phone) throw new ToolInputError("Give a 'name' or a 'phone'.");
    const search = async (query: Record<string, string>) =>
      ((await ctx.call("GET", "/clients", { query: { ...query, limit: "10" } })).data || []) as any[];

    if (phone) {
      const byPhone = await search({ phone });
      if (byPhone.length || !name) return { match: "phone", clients: byPhone.map(briefClient) };
    }
    const exact = await search({ q: name });
    if (exact.length) return { match: "name", clients: exact.map(briefClient) };

    // "Alec Smyth" for Alex Smith: try each part of the name on its own.
    const seen = new Map<string, any>();
    for (const word of name.split(/\s+/).filter((part) => part.length >= 3).slice(0, 3)) {
      for (const client of await search({ q: word })) seen.set(client.id, client);
    }
    const partial = [...seen.values()].slice(0, 10);
    return partial.length
      ? { match: "partial", note: "Nobody matches the full name. These share part of it: read them back and ask which, if any.", clients: partial.map(briefClient) }
      : { match: "none", note: "Nobody on file matches. Ask the coach whether this is a new client.", clients: [] };
  },
};

const findFreeTimes: AssistantTool = {
  name: "find_free_times",
  title: "Free times",
  description:
    "The free start times for one lesson type, day by day, inside the open hours. Times are 24-hour local time. Use it when the coach asks what is free, or after a time turned out to be taken.",
  inputSchema: object(
    {
      lesson_type_id: { type: "string", description: "From list_lesson_types." },
      from: { type: "string", description: "First day to look at, like 2026-12-17. Defaults to today." },
      days: { type: "integer", minimum: 1, maximum: 14, description: "How many days to look at. Defaults to 7." },
      coach_id: { type: "string", description: "Only this coach's times. From business_info." },
    },
    ["lesson_type_id"],
  ),
  scopes: ["catalog:read", "bookings:coach"],
  annotations: { readOnlyHint: true },
  async run(args, ctx) {
    const serviceId = required(args, "lesson_type_id", 140);
    const zone = await businessZone(ctx);
    const days = Math.min(14, Math.max(1, Number.isInteger(args.days) ? Number(args.days) : 7));
    const today = instantToLocal(new Date().toISOString(), zone).date;
    const fromDay = text(args.from, 40).slice(0, 10) || today;
    // Never before now: a time that has gone is not a free time.
    const start = new Date(Math.max(Date.parse(toInstant(fromDay, zone, "from")), Date.now())).toISOString();
    const end = new Date(Date.parse(toInstant(fromDay, zone, "from")) + days * 86_400_000).toISOString();
    if (Date.parse(end) <= Date.parse(start)) throw new ToolInputError("'from' is in the past. Give today or a later day.");
    const slots = await ctx.call("GET", "/availability", {
      query: { service_id: serviceId, start, end, coach_id: text(args.coach_id, 140), as_coach: "true" },
    });
    const byDay = new Map<string, { date: string; weekday: string; times: string[] }>();
    for (const slot of slots.data || []) {
      const local = instantToLocal(String(slot.start), String(slot.timezone || zone));
      const day = byDay.get(local.date) || { date: local.date, weekday: local.weekday, times: [] };
      if (!day.times.includes(local.time)) day.times.push(local.time);
      byDay.set(local.date, day);
    }
    const free = [...byDay.values()];
    return free.length
      ? { time_zone: zone, free }
      : { time_zone: zone, free: [], note: "Nothing is free in those days inside the open hours." };
  },
};

const listBookings: AssistantTool = {
  name: "list_bookings",
  title: "Bookings",
  description:
    "Bookings in a date range, soonest first: for 'what have I got tomorrow', and for finding the booking the coach wants moved or cancelled. Defaults to the next 7 days of live bookings.",
  inputSchema: object({
    from: { type: "string", description: `Start of the range. ${LOCAL_TIME} Defaults to now.` },
    to: { type: "string", description: `End of the range. ${LOCAL_TIME} Defaults to 7 days after 'from'.` },
    client_id: { type: "string", description: "Only this client's bookings. From find_clients." },
    status: { type: "string", enum: ["booked", "completed", "cancelled", "no_show"], description: "Defaults to booked." },
  }),
  scopes: ["bookings:read"],
  annotations: { readOnlyHint: true },
  async run(args, ctx) {
    const zone = await businessZone(ctx);
    const from = text(args.from, 40) ? toInstant(text(args.from, 40), zone, "from") : new Date().toISOString();
    const to = text(args.to, 40)
      ? toInstant(text(args.to, 40), zone, "to")
      : new Date(Date.parse(from) + 7 * 86_400_000).toISOString();
    const list = await ctx.call("GET", "/bookings", {
      query: {
        start_after: from,
        start_before: to,
        client_id: text(args.client_id, 140),
        status: text(args.status, 20) || "booked",
        limit: "50",
      },
    });
    return {
      bookings: (list.data || []).map(briefBooking),
      ...(list.has_more ? { note: "There are more than 50. Narrow the dates to see the rest." } : {}),
    };
  },
};

const bookLesson: AssistantTool = {
  name: "book_lesson",
  title: "Book a lesson",
  description:
    "Book a lesson for a client, as the coach. Before calling, say back the client, the lesson type, and the day, date and time, and wait for the coach to say yes. Give client_id for someone on file (find_clients first), or client_name for a new client; a phone number or email can be added later with save_client. The client is emailed a confirmation if they have an email on file, unless notify_client is false. After booking, tell the coach the 'when' this returns.",
  inputSchema: object(
    {
      lesson_type_id: { type: "string", description: "From list_lesson_types." },
      start: { type: "string", description: LOCAL_TIME },
      client_id: { type: "string", description: "An existing client. From find_clients." },
      client_name: { type: "string", description: "A new client's name, when there is no client_id." },
      client_phone: { type: "string", description: "A new client's phone number, if the coach gave one." },
      client_email: { type: "string", description: "A new client's email, if the coach gave one." },
      coach_id: { type: "string", description: "Which coach, when the business has more than one. From business_info." },
      notes: { type: "string", description: "Anything the coach wants noted on the lesson." },
      handedness: { type: "string", enum: ["left", "right"], description: "Which way the client swings, only if the coach said. Used to pick a bay." },
      notify_client: { type: "boolean", description: "Email the client a confirmation. Defaults to true." },
      allow_outside_hours: {
        type: "boolean",
        description: "Book even though the time is outside the open hours. Only after the coach has said yes to that.",
      },
    },
    ["lesson_type_id", "start"],
  ),
  scopes: ["bookings:write", "bookings:coach"],
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  async run(args, ctx) {
    const serviceId = required(args, "lesson_type_id", 140);
    const zone = await businessZone(ctx);
    const start = toInstant(required(args, "start", 40), zone, "start");
    if (Date.parse(start) <= Date.now()) {
      throw new ToolInputError(`'start' (${instantToLocal(start, zone).spoken}) is in the past. Check the date with the coach.`);
    }
    const clientId = text(args.client_id, 140);
    const name = text(args.client_name, 160);
    if (!clientId && !name) throw new ToolInputError("Give a 'client_id' (from find_clients) or a 'client_name' for a new client.");
    const [firstName, ...rest] = name.split(/\s+/);
    const notes = text(args.notes, 800);
    try {
      const booking = await ctx.call("POST", "/bookings", {
        body: {
          as_coach: true,
          service_id: serviceId,
          start,
          ...(text(args.coach_id, 140) ? { coach_id: text(args.coach_id, 140) } : {}),
          ...(clientId
            ? { client_id: clientId }
            : {
                client: {
                  first_name: firstName,
                  last_name: rest.join(" "),
                  phone: text(args.client_phone, 80),
                  email: text(args.client_email, 180),
                },
              }),
          ...(notes ? { notes } : {}),
          ...(args.handedness === "left" || args.handedness === "right" ? { handedness: args.handedness } : {}),
          notify_client: args.notify_client !== false,
          allow_outside_hours: args.allow_outside_hours === true,
        },
      });
      return { booked: true, ...briefBooking(booking) };
    } catch (error) {
      slotProblem(error);
    }
  },
};

const moveBooking: AssistantTool = {
  name: "move_booking",
  title: "Move a booking",
  description:
    "Move a booking to another time; the lesson keeps its client, type and length. Find it with list_bookings first. Before calling, say back who it is and the old and new day, date and time, and wait for a yes. The client is told about the change.",
  inputSchema: object(
    {
      booking_id: { type: "string", description: "From list_bookings." },
      start: { type: "string", description: `The new start. ${LOCAL_TIME}` },
      allow_outside_hours: {
        type: "boolean",
        description: "Move it even though the new time is outside the open hours. Only after the coach has said yes to that.",
      },
    },
    ["booking_id", "start"],
  ),
  scopes: ["bookings:write", "bookings:coach"],
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  async run(args, ctx) {
    const bookingId = required(args, "booking_id", 160);
    const zone = await businessZone(ctx);
    const start = toInstant(required(args, "start", 40), zone, "start");
    if (Date.parse(start) <= Date.now()) {
      throw new ToolInputError(`'start' (${instantToLocal(start, zone).spoken}) is in the past. Check the date with the coach.`);
    }
    try {
      const booking = await ctx.call("POST", `/bookings/${encodeURIComponent(bookingId)}/reschedule`, {
        body: { start, as_coach: true, allow_outside_hours: args.allow_outside_hours === true },
      });
      return { moved: true, ...briefBooking(booking) };
    } catch (error) {
      slotProblem(error);
    }
  },
};

const cancelBooking: AssistantTool = {
  name: "cancel_booking",
  title: "Cancel a booking",
  description:
    "Cancel a booking. Find it with list_bookings first. Before calling, say back who it is and the day, date and time, and wait for a yes. The client is told, as they would be if the coach cancelled it in Clarity.",
  inputSchema: object(
    {
      booking_id: { type: "string", description: "From list_bookings." },
      reason: { type: "string", description: "Why, if the coach said. Kept on the lesson's note." },
    },
    ["booking_id"],
  ),
  scopes: ["bookings:write"],
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
  async run(args, ctx) {
    const bookingId = required(args, "booking_id", 160);
    const reason = text(args.reason, 300);
    const booking = await ctx.call("POST", `/bookings/${encodeURIComponent(bookingId)}/cancel`, {
      body: reason ? { reason } : {},
    });
    return { cancelled: true, ...briefBooking(booking) };
  },
};

const saveClient: AssistantTool = {
  name: "save_client",
  title: "Add or update a client",
  description:
    "Add a new client, or add a phone number, email or note to one on file (give client_id). Only what you send changes. Say back a phone number or email digit by digit before saving it.",
  inputSchema: object({
    client_id: { type: "string", description: "The client to update. Leave out to add a new client." },
    name: { type: "string" },
    phone: { type: "string" },
    email: { type: "string" },
    notes: { type: "string" },
  }),
  scopes: ["clients:write"],
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  async run(args, ctx) {
    const clientId = text(args.client_id, 140);
    const body: Record<string, unknown> = {};
    for (const key of ["name", "phone", "email", "notes"]) {
      if (typeof args[key] === "string") body[key] = text(args[key], key === "notes" ? 1200 : 180);
    }
    if (!Object.keys(body).length) throw new ToolInputError("Give at least one of name, phone, email or notes.");
    if (!clientId && !body.name) throw new ToolInputError("A new client needs a 'name'.");
    const client = clientId
      ? await ctx.call("PATCH", `/clients/${encodeURIComponent(clientId)}`, { body })
      : await ctx.call("POST", "/clients", { body });
    return { saved: true, ...briefClient(client) };
  },
};

export const ASSISTANT_TOOLS: AssistantTool[] = [
  businessInfo,
  listLessonTypes,
  findClients,
  findFreeTimes,
  listBookings,
  bookLesson,
  moveBooking,
  cancelBooking,
  saveClient,
];

/** The tools a connection may use: those whose every permission it holds. */
export function toolsFor(scopes: Set<ApiScope>) {
  return ASSISTANT_TOOLS.filter((tool) => tool.scopes.every((scope) => scopes.has(scope)));
}

/**
 * Read by the assistant when it connects. It is talking to a coach who is
 * probably driving, so: short, say it back, never guess.
 */
export const ASSISTANT_INSTRUCTIONS = [
  "This is Clarity Booking: a golf coach's lesson calendar. The person you are talking to is the coach or someone on their staff, and they are often driving, so keep what you say short and never ask them to look at a screen.",
  "Start with business_info to learn today's date and the time zone; work out every date from that. All times are local to the business.",
  "Before you book, move or cancel anything, say back the client, the lesson type, and the day, date and time in one sentence, and wait for a clear yes. After it is done, confirm with the 'when' the tool returned.",
  "Find the client with find_clients and book with their client_id. Names are often misheard: if more than one client could match, say the names and ask which. If nobody matches, ask whether this is a new client before making one.",
  "Never guess a lesson type or a time. If the coach did not say which lesson type, or more than one fits, ask.",
  "If a time is taken, offer the nearest free times from find_free_times. If it is outside the open hours, ask before booking it anyway.",
].join("\n");
