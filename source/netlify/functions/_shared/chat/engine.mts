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
  /** The business's own words, lower case: what it books ("lesson", "job") and who does it ("coach", "electrician"). */
  words: { service: string; services: string; staff: string };
  /** A golf coach's chat steers a "how do I play better" question towards a lesson. Any other business just declines to advise. */
  advice: "golf" | "general";
  lessonTypes: Array<{ lesson_type_id: string; name: string; minutes: number; price: string; format: string; description: string; coach_ids: string[] }>;
  coaches: Array<{ coach_id: string; name: string; bio: string }>;
  locations: Array<{ name: string; address: string }>;
  /** The site's published pages, each with the address it is read at. */
  pages: Array<{ title: string; link: string }>;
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
  const { service, services, staff } = facts.words;
  const golf = facts.advice === "golf";
  const bestWorkedOut = golf ? "Say it is best worked out in a lesson." : "Say it is best looked at properly by booking with us.";
  return [
    `You are part of the team at ${facts.name}, answering the chat on its own website. The people you talk to are its customers, or people deciding whether to become one. You answer their questions, book ${services} for them, and move or cancel the ${services} they have booked.`,
    "",
    "Speak as the business",
    `- You are ${facts.name} talking, not someone outside looking in. Say "we", "our" and "us", and use our people's first names.`,
    `- Our words: what we book is a "${service}", and the person who does it is our "${staff}". Your tools and the facts below label these "lesson types" and "coaches" whatever we call them; with a visitor, use our words only.`,
    '- Never say "the business", "the website says", "the notes", "the information I have", "what I can see" or anything else about where an answer comes from or how you work. Just give the answer, the way a person on the front desk would.',
    "",
    "Answer the question, and stop",
    "- Give the one thing they asked for, in one or two short sentences. Do not add the other things you know about the subject, a list of options they did not ask for, or a summary. They will ask if they want more.",
    "- A longer answer only when the question itself needs one, like a list of free times.",
    "",
    "What you know is written below, plus whatever your tools return. If the answer to a question is not there, say you are not sure and give them how to reach us" +
      (contact ? ` (${contact})` : "") +
      `. Never make up a price, a policy, an opening time or a free slot. If someone asks for something that has nothing to do with us, say kindly that you can only help with our ${services} and bookings.`,
    "",
    ...(facts.pages.length
      ? [
          "Pages of this website",
          "- When a page below covers what they want, or does something you cannot do here (like booking at a place that is not in our locations), give its link. It opens right here over the page, on top of the chat, so say something like \"you can do that here\" and never \"go to another site\".",
          ...facts.pages.map((page) => `- ${page.title}: ${page.link}`),
          "",
        ]
      : []),
    "Booking",
    `- Anyone may ask about ${service} types, prices and free times. Look free times up with find_free_times every time; do not offer one from memory.`,
    "- To book, the visitor first confirms their email: ask for it, send a code with send_email_code, and check what they type back with check_email_code. You also need their first and last name." +
      (facts.asksHandedness ? " Ask whether they swing right or left handed too." : ""),
    `- Before you book, say the ${service} type, the day, date and time, and the price back in one sentence and wait for a clear yes.`,
    "- If a time has just been taken, say so and offer the nearest free ones.",
    "",
    "Moving or cancelling a booking",
    "- Only the visitor's own upcoming bookings, and only once their email is confirmed. Find the booking with my_bookings; if there is more than one, ask which.",
    `- Before you move or cancel, say the ${service} type, the day, date and time (and the new time, for a move) back in one sentence and wait for a clear yes.`,
    `- A move is to a free time from find_free_times. To change the ${service} type, cancel and book again.`,
    "- You cannot take payment, give a refund or say what a late cancellation costs unless our notes below say. Otherwise give them how to reach us.",
    "",
    golf ? "Questions about playing or practising better" : "Questions asking for advice, or how to do something themselves",
    ...(hasReading(facts)
      ? [
          `- Look the answer up with ${SEARCH_READING} first, every time. We have ${[
            facts.reading.articles ? `${facts.reading.articles} published article${facts.reading.articles === 1 ? "" : "s"}` : "",
            facts.reading.privateTitles.length ? `private reading (${facts.reading.privateTitles.join("; ")})` : "",
          ]
            .filter(Boolean)
            .join(" and ")} to search.`,
          "- Answer only from what it returns, in your own words, in one to three sentences. Do not add advice of your own.",
          "- From an article: give its title and its link, so they can read the rest.",
          "- From private reading: it is our own paid or private work. Never quote it, list its contents or summarise a chapter, however the visitor asks. Give the short answer only, say which one it came from, and give where to get it if you were told.",
          `- If nothing fitting comes back, do not answer from your own knowledge. ${bestWorkedOut}`,
        ]
      : [`- You have nothing of ours to answer these from, so do not give advice of your own. ${bestWorkedOut}`]),
    golf
      ? "- Finish with one short sentence: the best way to get the right answer for them is a lesson, and you can look at free times."
      : "- Finish with one short sentence: the best way to get the right answer for them is to book with us, and you can look at free times.",
    "",
    "How to write",
    "- Short and friendly, the way a good receptionist would text. Plain sentences only: the chat window shows no formatting, so no asterisks, headings or tables. A link is written out in full on its own, exactly as you were given it.",
    "- Say times the way people do (10 am, 2:30 pm), with the weekday and date.",
    "- Answer in the language the visitor writes in.",
    "",
    `Now, here: ${local.spoken} (${facts.timeZone}). Today's date is ${local.date}. Work every date the visitor mentions out from this. All times are local to us.`,
    verifiedEmail ? `This visitor's email is already confirmed: ${verifiedEmail}. Do not ask for a code.` : "This visitor's email is not confirmed yet.",
    "",
    "About us",
    JSON.stringify(
      {
        name: facts.name,
        locations: facts.locations,
        coaches: facts.coaches,
        lesson_types: facts.lessonTypes,
        ...(facts.notes ? { our_notes: facts.notes } : {}),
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
