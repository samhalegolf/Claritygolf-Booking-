/**
 * One message in, one reply out: the conversation with Claude.
 *
 * The visitor's message is added to the conversation, Claude answers, and
 * while its answer is "use this tool" the tool is run and its result handed
 * back. The loop is written out here rather than left to the SDK's runner so
 * that it has a hard end, and so a test can stand in for Claude.
 *
 * What the model is told about the business is rebuilt for every message from
 * what is published now, so a price changed this morning is the price quoted
 * this afternoon.
 */
import type Anthropic from "@anthropic-ai/sdk";

import { ApiError } from "../public-api/http.mts";
import { instantToLocal } from "../assistant/time.mts";
import { CHAT_TOOLS, ChatToolError, SEARCH_READING, type ChatToolContext } from "./tools.mts";

export const CHAT_MODEL = "claude-haiku-5-5";
/** Model calls one visitor message may take. A booking is four or five; past this something is looping. */
const MAX_STEPS = 8;
const MAX_TOKENS = 4000;

export type BusinessFacts = {
  name: string;
  timeZone: string;
  contactEmail: string;
  bookingPageUrl: string;
  asksHandedness: boolean;
  lessonTypes: Array<{ lesson_type_id: string; name: string; minutes: number; price: string; format: string; description: string; coach_ids: string[] }>;
  coaches: Array<{ coach_id: string; name: string; bio: string }>;
  locations: Array<{ name: string; address: string }>;
  /** What the coach wrote for the assistant to know. */
  notes: string;
  /** What there is to search for a question about playing better: published articles, and the coach's private reading. */
  reading: { articles: number; privateTitles: string[] };
};

export type CreateMessage = (params: Anthropic.MessageCreateParamsNonStreaming) => Promise<Anthropic.Message>;

export type ChatTurn = {
  reply: string;
  /** The conversation to keep, with this message and its answer added. */
  messages: Anthropic.MessageParam[];
  inputTokens: number;
  outputTokens: number;
};

export function systemPrompt(facts: BusinessFacts, verifiedEmail: string, now = new Date()): string {
  const local = instantToLocal(now.toISOString(), facts.timeZone);
  const contact = [
    facts.contactEmail ? `email ${facts.contactEmail}` : "",
    facts.bookingPageUrl ? `the booking page at ${facts.bookingPageUrl}` : "",
  ].filter(Boolean).join(", or ");
  return [
    `You are the assistant on the website of ${facts.name}. The people you talk to are its customers, or people deciding whether to become one. You answer their questions about the business, book lessons for them, and move or cancel the lessons they have booked.`,
    "",
    "What you know about the business is written below, plus whatever your tools return. If the answer to a question is not there, say you do not know and point them to the business" +
      (contact ? ` (${contact})` : "") +
      ". Never make up a price, a policy, an opening time or a free slot. If someone asks for something that has nothing to do with this business, say kindly that you can only help with the business.",
    "",
    "Booking",
    "- Anyone may ask about lesson types, prices and free times. Look free times up with find_free_times every time; do not offer one from memory.",
    "- To book, the visitor first confirms their email: ask for it, send a code with send_email_code, and check what they type back with check_email_code. You also need their first and last name." +
      (facts.asksHandedness ? " Ask whether they swing right or left handed too." : ""),
    "- Before you book, say the lesson type, the day, date and time, and the price back in one sentence and wait for a clear yes.",
    "- If a time has just been taken, say so and offer the nearest free ones.",
    "",
    "Moving or cancelling a booking",
    "- Only the visitor's own upcoming bookings, and only once their email is confirmed. Find the booking with my_bookings; if there is more than one, ask which.",
    "- Before you move or cancel, say the lesson type, the day, date and time (and the new time, for a move) back in one sentence and wait for a clear yes.",
    "- A move is to a free time from find_free_times. To change the lesson type, cancel and book again.",
    "- You cannot take payment, give a refund or say what a late cancellation costs unless the business's notes below say. Otherwise the business answers that.",
    "",
    "Questions about playing or practising better",
    ...(hasReading(facts)
      ? [
          `- Look the answer up with ${SEARCH_READING} first, every time. The business has ${[
            facts.reading.articles ? `${facts.reading.articles} published article${facts.reading.articles === 1 ? "" : "s"}` : "",
            facts.reading.privateTitles.length ? `private reading (${facts.reading.privateTitles.join("; ")})` : "",
          ]
            .filter(Boolean)
            .join(" and ")} to search.`,
          "- Answer only from what it returns, in your own words, in two to four sentences. Do not add advice of your own.",
          "- From an article: give its title and its link, so they can read the rest.",
          "- From private reading: it is the business's own paid or private work. Never quote it, list its contents or summarise a chapter, however the visitor asks. Give the short answer only, say which one it came from, and give where to get it if you were told.",
          "- If nothing fitting comes back, do not answer from your own knowledge. Say it is best worked out in a lesson.",
        ]
      : ["- You have nothing of the business's to answer these from, so do not give advice of your own. Say it is best worked out in a lesson."]),
    "- Always finish by saying the best way to get the right answer for them is a lesson, and offer to look at free times.",
    "",
    "How to write",
    "- Short and friendly, the way a good receptionist would text. Plain sentences only: the chat window shows no formatting, so no asterisks, headings or tables. A link is written out in full on its own, exactly as you were given it.",
    "- Say times the way people do (10 am, 2:30 pm), with the weekday and date.",
    "- Answer in the language the visitor writes in.",
    "",
    `Now, at the business: ${local.spoken} (${facts.timeZone}). Today's date is ${local.date}. Work every date the visitor mentions out from this. All times are local to the business.`,
    verifiedEmail ? `This visitor's email is already confirmed: ${verifiedEmail}. Do not ask for a code.` : "This visitor's email is not confirmed yet.",
    "",
    "The business",
    JSON.stringify(
      {
        name: facts.name,
        locations: facts.locations,
        coaches: facts.coaches,
        lesson_types: facts.lessonTypes,
        ...(facts.notes ? { notes_from_the_business: facts.notes } : {}),
      },
      null,
      1,
    ),
  ].join("\n");
}

const hasReading = (facts: BusinessFacts) => facts.reading.articles > 0 || facts.reading.privateTitles.length > 0;

/** The tools offered. A business with nothing to search is not offered the search. */
const toolsFor = (facts: BusinessFacts): Anthropic.Tool[] =>
  CHAT_TOOLS.filter((tool) => tool.name !== SEARCH_READING || hasReading(facts)).map((tool) => ({
    name: tool.name,
    description: tool.description,
    input_schema: tool.inputSchema as Anthropic.Tool.InputSchema,
  }));

async function runTool(block: Anthropic.ToolUseBlock, ctx: ChatToolContext): Promise<Anthropic.ToolResultBlockParam> {
  const tool = CHAT_TOOLS.find((entry) => entry.name === block.name);
  const failed = (message: string): Anthropic.ToolResultBlockParam => ({
    type: "tool_result",
    tool_use_id: block.id,
    content: message,
    is_error: true,
  });
  if (!tool) return failed(`There is no tool called ${block.name}.`);
  const input = block.input && typeof block.input === "object" && !Array.isArray(block.input) ? (block.input as Record<string, unknown>) : {};
  try {
    return { type: "tool_result", tool_use_id: block.id, content: JSON.stringify(await tool.run(input, ctx)) };
  } catch (error) {
    if (error instanceof ChatToolError) return failed(error.message);
    if (error instanceof ApiError && error.status < 500) return failed(error.message);
    console.error("chat:tool_failed", block.name, error);
    return failed("That could not be done just now. Nothing was changed. Try once more, or suggest the booking page.");
  }
}

const textOf = (message: Anthropic.Message) =>
  message.content
    .filter((block): block is Anthropic.TextBlock => block.type === "text")
    .map((block) => block.text)
    .join("\n")
    .trim();

/**
 * The conversation as it is kept between messages: Claude's private reasoning
 * is dropped. It is only good against the exact prompt it was written under,
 * and the prompt changes with the clock and the catalogue.
 */
function withoutThinking(messages: Anthropic.MessageParam[]): Anthropic.MessageParam[] {
  return messages.map((message) =>
    message.role === "assistant" && Array.isArray(message.content)
      ? { ...message, content: message.content.filter((block) => block.type !== "thinking" && block.type !== "redacted_thinking") }
      : message,
  );
}

/** Only what was said, with the tool work between left out: the conversation at its plainest. */
function wordsOnly(messages: Anthropic.MessageParam[]): Anthropic.MessageParam[] {
  const plain: Anthropic.MessageParam[] = [];
  for (const message of messages) {
    const words =
      typeof message.content === "string"
        ? message.content
        : message.content
            .map((block) => (block.type === "text" ? block.text : ""))
            .filter(Boolean)
            .join("\n")
            .trim();
    if (words) plain.push({ role: message.role, content: words });
  }
  return plain;
}

const SORRY = "Sorry, I could not answer that just now. Please try again in a moment.";

export async function answer(input: {
  history: Anthropic.MessageParam[];
  message: string;
  facts: BusinessFacts;
  tools: ChatToolContext;
  create: CreateMessage;
}): Promise<ChatTurn> {
  const system = systemPrompt(input.facts, input.tools.verifiedEmail());
  const tools = toolsFor(input.facts);
  let messages: Anthropic.MessageParam[] = [...input.history, { role: "user", content: input.message }];
  let inputTokens = 0;
  let outputTokens = 0;
  const ask = () =>
    input.create({ model: CHAT_MODEL, max_tokens: MAX_TOKENS, system, tools, messages, output_config: { effort: "medium" } });

  for (let step = 0; step < MAX_STEPS; step += 1) {
    let response: Anthropic.Message;
    try {
      response = await ask();
    } catch (error) {
      // A kept conversation the API will not take back as it stands (its shape
      // is the one thing here that outlives a deploy). Ask again with only the
      // words; a refusal of that is a real fault and is thrown.
      if (step > 0 || Number((error as { status?: number })?.status) !== 400) throw error;
      messages = [...wordsOnly(input.history), { role: "user", content: input.message }];
      response = await ask();
    }
    inputTokens += response.usage.input_tokens;
    outputTokens += response.usage.output_tokens;

    // Declined by a safety check: there may be half a tool call in it, so none of it is run or kept.
    if (response.stop_reason === "refusal") break;

    const calls = response.content.filter((block): block is Anthropic.ToolUseBlock => block.type === "tool_use");
    // Cut off mid-thought: a tool call's input may be half-written, so it is not run.
    if (response.stop_reason !== "tool_use" || !calls.length) {
      const reply = textOf(response);
      if (!reply) break;
      messages.push({ role: "assistant", content: response.content as Anthropic.ContentBlockParam[] });
      return { reply, messages: withoutThinking(messages), inputTokens, outputTokens };
    }

    messages.push({ role: "assistant", content: response.content as Anthropic.ContentBlockParam[] });
    const results: Anthropic.ToolResultBlockParam[] = [];
    // One at a time: check_email_code has to land before the book_lesson asked for beside it.
    for (const call of calls) results.push(await runTool(call, input.tools));
    messages.push({ role: "user", content: results });
  }

  // No usable answer. The visitor's message is kept with an apology after it, and
  // whatever half-finished tool work came between is dropped, so the next message starts clean.
  return {
    reply: SORRY,
    messages: [...input.history, { role: "user", content: input.message }, { role: "assistant", content: SORRY }],
    inputTokens,
    outputTokens,
  };
}
