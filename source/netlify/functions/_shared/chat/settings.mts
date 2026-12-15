/**
 * A business's settings for its website chat: whether the site shows it, how
 * it says hello, and what the coach wants it to know.
 *
 * Its own setting rather than part of the site's document. The chat is not
 * something a coach designs and publishes with a page: it is switched on,
 * told things, and tried, and each of those takes effect when it is saved
 * (Settings › Chat assistant).
 *
 * Nothing is imported here, so the browser can share the type.
 */

export const CHAT_ASSISTANT_SETTING = "chatAssistantJson";

export const MAX_GREETING_LENGTH = 300;
export const MAX_NOTES_LENGTH = 4000;

export type ChatAssistant = {
  /** Off until the coach turns it on. */
  enabled: boolean;
  /** The first thing the assistant says. Empty for the stock greeting. */
  greeting: string;
  /** What the coach wants it to know: parking, what to bring, the cancellation policy. */
  notes: string;
};

const text = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");

export function cleanChatAssistant(value: unknown): ChatAssistant {
  const input = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  return {
    enabled: input.enabled === true,
    greeting: text(input.greeting, MAX_GREETING_LENGTH),
    notes: text(input.notes, MAX_NOTES_LENGTH),
  };
}

/** The assistant's settings out of a business's settings, as readSettingsMap returns them. */
export function chatAssistantFrom(settings: Record<string, string>): ChatAssistant {
  try {
    return cleanChatAssistant(JSON.parse(settings[CHAT_ASSISTANT_SETTING] || "{}"));
  } catch {
    return cleanChatAssistant(null);
  }
}
