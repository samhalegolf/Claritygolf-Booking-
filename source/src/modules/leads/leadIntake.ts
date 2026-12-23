// Turning something shared or pasted into a lead: a contact card (vCard), or
// the text of an email or message. It pulls out who it is and how to reach
// them, and keeps the rest of the words as what they asked for.
//
// This is a best guess, not a reading of the email: the result always fills
// the New lead form for a person to check, and is never saved on its own.

export type LeadIntake = { name: string; email: string; phone: string; address: string; message: string };

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
// A run of digits, spaces, dashes, dots and brackets, optionally led by +.
const PHONE = /(?:\+|\(0|\b0|\b\d)[\d\s().-]{6,18}\d/g;
const HEADER = /^(from|to|cc|bcc|subject|date|sent|reply-to|received|message-id|mime-version|content-[a-z-]+|x-[a-z-]+|return-path|delivered-to):/i;
const SIGN_OFF = /^(kind regards|best regards|warm regards|regards|many thanks|thanks|thank you|cheers|sincerely|yours sincerely|ng[aā] mihi|best)[,!. ]*$/i;

function clean(value: string, max: number) {
  return value.replace(/\s+/g, " ").trim().slice(0, max);
}

/** The first thing in the text that reads as a phone number: 7 to 15 digits. */
function findPhone(text: string): string {
  for (const match of text.match(PHONE) ?? []) {
    const digits = match.replace(/\D/g, "");
    if (digits.length >= 7 && digits.length <= 15) return clean(match, 40);
  }
  return "";
}

/** vCard text escapes, and the folded lines a long value is split over. */
function unfoldVCard(text: string) {
  return text.replace(/\r\n?/g, "\n").replace(/\n[ \t]/g, "");
}

function vCardValue(value: string) {
  return value.replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1").trim();
}

function parseVCard(text: string): LeadIntake {
  const intake: LeadIntake = { name: "", email: "", phone: "", address: "", message: "" };
  let structuredName = "";
  let organisation = "";
  for (const line of unfoldVCard(text).split("\n")) {
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    // "item1.TEL;type=CELL" -> "TEL"
    const key = line.slice(0, colon).split(";")[0].split(".").pop()!.toUpperCase();
    const value = line.slice(colon + 1);
    if (key === "FN" && !intake.name) intake.name = clean(vCardValue(value), 120);
    else if (key === "N" && !structuredName) {
      const [family = "", given = ""] = value.split(";").map(vCardValue);
      structuredName = clean(`${given} ${family}`, 120);
    } else if (key === "ORG" && !organisation) organisation = clean(vCardValue(value.split(";")[0]), 120);
    else if (key === "EMAIL" && !intake.email) intake.email = clean(vCardValue(value), 180).toLowerCase();
    else if (key === "TEL" && !intake.phone) intake.phone = clean(vCardValue(value), 40);
    else if (key === "ADR" && !intake.address) intake.address = clean(value.split(";").map(vCardValue).filter(Boolean).join(", "), 240);
    else if (key === "NOTE" && !intake.message) intake.message = vCardValue(value).slice(0, 4000);
  }
  intake.name ||= structuredName || organisation;
  return intake;
}

/** "Pat Lee <pat@x.nz>" or "pat@x.nz (Pat Lee)" -> the name part. */
function nameFromAddressLine(value: string): string {
  const angled = /^\s*"?([^"<]*?)"?\s*<[^>]+>/.exec(value);
  if (angled?.[1].trim()) return clean(angled[1], 120);
  const bracketed = /\(([^)]+)\)\s*$/.exec(value);
  return bracketed ? clean(bracketed[1], 120) : "";
}

/** A short line of a few capitalised words: what a signed name looks like. */
function looksLikeName(line: string) {
  const words = line.trim().split(/\s+/);
  return words.length >= 1 && words.length <= 4 && line.length <= 60 && words.every((word) => /^[\p{Lu}][\p{L}'’.-]*$/u.test(word));
}

/** A mail file's body with its markup and transfer encoding taken off, roughly. */
function plainBody(text: string) {
  return text
    .replace(/=\r?\n/g, "")
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>|<\/p>|<\/div>/gi, "\n")
    // Markup goes; "<pat@example.test>" is an address, not markup, and stays.
    .replace(/<[^>@]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">");
}

function parseEmailText(raw: string, ownEmails: string[]): LeadIntake {
  const own = new Set(ownEmails.map((email) => email.trim().toLowerCase()).filter(Boolean));
  const lines = plainBody(raw).replace(/\r\n?/g, "\n").split("\n");
  let from = "";
  let subject = "";
  const body: string[] = [];
  for (const line of lines) {
    const header = HEADER.exec(line.trim());
    if (header) {
      const value = line.trim().slice(header[0].length).trim();
      if (header[1].toLowerCase() === "from" && !from) from = value;
      if (header[1].toLowerCase() === "subject" && !subject) subject = value;
      continue;
    }
    body.push(line.replace(/[ \t]+/g, " ").trimEnd());
  }
  const bodyText = body.join("\n").replace(/\n{3,}/g, "\n\n").trim();

  // Their address: the sender's, else the first one in the text that is not
  // the business's own (a forwarded email is full of those).
  const candidates = [from, bodyText].flatMap((part) => part.match(new RegExp(EMAIL.source, "gi")) ?? []);
  const email = (candidates.find((candidate) => !own.has(candidate.toLowerCase())) ?? "").toLowerCase();

  let name = own.has((EMAIL.exec(from)?.[0] ?? "").toLowerCase()) ? "" : nameFromAddressLine(from);
  if (!name) {
    const said = /\b(?:my name is|this is|i am|i'm)\s+([\p{Lu}][\p{L}'’-]+(?:\s+[\p{Lu}][\p{L}'’-]+){0,2})/u.exec(bodyText);
    if (said) name = clean(said[1], 120);
  }
  if (!name) {
    // The line under "Regards," or the like.
    const signed = body.map((line) => line.trim()).filter(Boolean);
    const at = signed.findIndex((line) => SIGN_OFF.test(line));
    if (at >= 0 && signed[at + 1] && looksLikeName(signed[at + 1])) name = clean(signed[at + 1], 120);
  }

  return {
    name,
    email,
    phone: findPhone(bodyText),
    address: "",
    message: [subject, bodyText].filter(Boolean).join("\n\n").slice(0, 4000),
  };
}

/**
 * Read a shared or pasted contact card, email or message. `ownEmails` are the
 * business's own addresses, so a forwarded email is not filed under itself.
 */
export function readLeadIntake(text: string, ownEmails: string[] = []): LeadIntake {
  return /BEGIN:VCARD/i.test(text) ? parseVCard(text) : parseEmailText(text, ownEmails);
}

/**
 * What another app shared to Clarity, taken from the address it opened:
 * ?share-title=&share-text=&share-url=. Null when nothing was shared.
 */
export function sharedLeadText(search: string): string | null {
  const params = new URLSearchParams(search);
  const parts = ["share-title", "share-text", "share-url"].map((key) => params.get(key)?.trim() ?? "").filter(Boolean);
  return parts.length ? parts.join("\n\n") : null;
}
