// The wording of every client-facing booking message, per thing that happened.
//
// Before this there was one client email template (clientEmailSubject /
// clientEmailIntro / clientEmailFooter) shared by every action, and the words a
// client actually read for a cancellation or a reminder were hardcoded in
// notification-engine.mts. A coach could not change them.
//
// One template per variant now, each with the parts a coach writes: subject,
// heading, body, the primary button's label, the sign-off, and the text message.
// Everything else on the message — the booking table, the links, the footer — is
// filled in per lesson and is not the coach's to edit.
//
// Isomorphic: imported by both the settings editor (src/App.tsx) and the send
// path (notification-engine.mts), so the preview a coach approves and the email
// a client receives come from the same defaults. It must not touch `process` or
// any Node API.


export type NotificationVariantId =
  | "booked"
  | "reschedule"
  | "reminder"
  | "cancelled"
  | "group"
  | "package"
  | "groupInvite"
  | "giftVoucher";

export type NotificationTemplateField =
  | "subject"
  | "heading"
  | "body"
  | "cta"
  | "signoff"
  | "smsText";

export type NotificationTemplate = Record<NotificationTemplateField, string>;

export type NotificationTemplates = Record<NotificationVariantId, NotificationTemplate>;

// The order the tabs appear in, and the one-line explanation of when each one
// goes out. The "when" text is the only place that promise is written down, so
// the editor and any future docs read the same sentence.
export const NOTIFICATION_VARIANTS: Array<{
  id: NotificationVariantId;
  label: string;
  when: string;
  /** Never sent as a text, so there is no text message to write. */
  emailOnly?: boolean;
}> = [
  { id: "booked", label: "New booking", when: "Sent the moment a lesson is booked" },
  { id: "reschedule", label: "Rescheduled", when: "Sent when a lesson moves" },
  { id: "reminder", label: "Reminder", when: "Sent before the lesson, at your reminder lead time" },
  { id: "cancelled", label: "Cancelled", when: "Sent immediately on cancellation" },
  { id: "group", label: "Group session", when: "Sent instead of New booking when the lesson type is a group" },
  { id: "package", label: "Package", when: "Sent instead of New booking when the lesson type is a package" },
  {
    id: "groupInvite",
    label: "Group invite",
    when: "Sent to each person the booker invites to a custom group lesson",
    emailOnly: true,
  },
  {
    id: "giftVoucher",
    label: "Gift voucher",
    when: "Sent to the buyer when a gift voucher is bought in your online shop, with the gift card attached",
    emailOnly: true,
  },
];

export const NOTIFICATION_TEMPLATE_FIELDS: NotificationTemplateField[] = [
  "subject",
  "heading",
  "body",
  "cta",
  "signoff",
  "smsText",
];

// Per-field caps. Generous enough that nobody hits them writing normally, tight
// enough that a paste accident cannot put a novel in a subject line.
const FIELD_LIMITS: Record<NotificationTemplateField, number> = {
  subject: 180,
  heading: 120,
  body: 1200,
  cta: 40,
  signoff: 160,
  smsText: 480,
};

// What the map link beside the venue is called. One label for every variant:
// it names the same link wherever it appears, so it is not per-template.
export const DEFAULT_MAP_LINK_LABEL = "Take me there";

/**
 * Clarity's own wording, used wherever the coach has not written their own.
 * This is the golf set; GENERAL_NOTIFICATION_TEMPLATES below replaces the
 * golf-worded fields for every other kind of business.
 *
 * The merge fields are the ones variablesFor() in notification-engine.mts
 * actually supplies. Writing a field that isn't there renders as empty, so this
 * list is the contract: client, firstName, coach, coachFirstName, business,
 * service, date, time, previousDate, previousTime, venue, location,
 * locationAddress, mapUrl, phone, email, rescheduleUrl, bookingUrl,
 * googleCalendarUrl, appleCalendarUrl, packageAllowance.
 *
 * A custom group lesson adds groupSize, totalPrice and sharePrice (the total
 * split evenly across everyone in the group), and the group invite adds
 * inviteeFirstName, the person the invite is addressed to.
 *
 * The gift voucher email is not about a lesson, so it has its own short list,
 * supplied by billing-api.mts: client, firstName, business, recipient (who the
 * voucher is for, or the buyer when nobody was named), receiptNumber and
 * total. It has no button: the codes and the gift card are the point of it.
 * Whether a card is attached depends on artwork having been uploaded, so the
 * default does not promise one; the send path adds that line itself.
 *
 * `cta` names the primary button, which links to the manage/reschedule page --
 * except on the group invite, where it confirms the invitee is coming.
 * The label is the coach's; where that link goes is not, so the default says
 * what the button actually does. Cancellation emails carry no button, so its
 * cta is blank.
 */
export const DEFAULT_NOTIFICATION_TEMPLATES: NotificationTemplates = {
  booked: {
    subject: "Your {{service}} is booked — {{date}}",
    heading: "You're booked in",
    body:
      "Thanks {{firstName}}, your lesson is confirmed. Arrive five minutes early and bring your own clubs if you have them — there are range clubs if you don't.",
    cta: "Manage / Reschedule",
    signoff: "See you on the range, {{coachFirstName}}",
    smsText: "{{business}}: you're booked for {{service}} on {{date}} at {{time}}, {{location}}. Map: {{mapUrl}}",
  },
  reschedule: {
    subject: "Your {{service}} has moved to {{date}}",
    heading: "New time confirmed",
    body: "Your lesson has been moved. The details below are the new ones — nothing else has changed.",
    cta: "Manage / Reschedule",
    signoff: "See you then, {{coachFirstName}}",
    smsText: "{{business}}: your lesson has moved to {{date}} at {{time}}. Details: {{rescheduleUrl}}",
  },
  reminder: {
    subject: "Coming up: your {{service}} at {{time}}",
    heading: "Your lesson is coming up",
    body:
      "A quick reminder. If anything has come up, let me know as early as you can and I'll find you another slot.",
    cta: "Manage / Reschedule",
    signoff: "See you soon, {{coachFirstName}}",
    smsText: "Reminder: your lesson is at {{time}} on {{date}}, {{location}}. Map: {{mapUrl}}",
  },
  cancelled: {
    subject: "Your {{service}} on {{date}} is cancelled",
    heading: "That lesson is cancelled",
    body:
      "This lesson has been cancelled and nothing has been charged. Book again whenever suits — reply to this email and I'll find you a time.",
    cta: "",
    signoff: "Hope to see you soon, {{coachFirstName}}",
    smsText: "{{business}}: your lesson on {{date}} is cancelled and nothing has been charged.",
  },
  group: {
    subject: "You're in: {{service}} on {{date}}",
    heading: "You're in the group",
    body:
      "You're booked into this group session. Numbers are capped, so tell me early if you can't make it and I'll offer the place on.",
    cta: "Manage / Reschedule",
    signoff: "See you there, {{coachFirstName}}",
    smsText: "You're in: {{service}} on {{date}} at {{time}}, {{location}}. Map: {{mapUrl}}",
  },
  package: {
    subject: "Your package is ready: {{service}}",
    heading: "Your package is ready",
    body: "Your package is set up. Book each lesson as you go, and the balance updates as you use it.",
    cta: "Manage / Reschedule",
    signoff: "Let's get to work, {{coachFirstName}}",
    smsText: "{{business}}: your package is ready — book your lessons any time. {{bookingUrl}}",
  },
  groupInvite: {
    subject: "{{client}} invited you to {{service}} on {{date}}",
    heading: "You're invited, {{inviteeFirstName}}",
    body:
      "{{client}} has booked {{service}} with {{coach}} and saved you a place. The lesson is {{totalPrice}} for the group of {{groupSize}}, so your share is {{sharePrice}}. Let us know you're coming with the button below.",
    cta: "I'm coming",
    signoff: "See you there, {{coachFirstName}}",
    // Invites go by email only.
    smsText: "",
  },
  giftVoucher: {
    subject: "Your gift voucher from {{business}}",
    heading: "Here's your gift voucher",
    body:
      "Thanks {{firstName}}. Here is your gift voucher for {{recipient}}. Show the code when you pay and its value comes off the bill.",
    cta: "",
    signoff: "Thanks, {{business}}",
    // Sent by email only, with the card attached.
    smsText: "",
  },
};

/**
 * The default wording for a business that is not a golf coach: the same
 * messages with "booking" where the golf ones say "lesson", and without the
 * clubs and the range. Only the fields that differ; the rest are shared.
 *
 * It says "booking" rather than the business's own word for a service, because
 * these are translated whole and a word the business typed would land in the
 * middle of another language's sentence. What was booked is named by
 * {{service}} in the subject and the details table.
 */
const GENERAL_NOTIFICATION_TEMPLATES: Partial<Record<NotificationVariantId, Partial<NotificationTemplate>>> = {
  booked: {
    body: "Thanks {{firstName}}, your booking is confirmed. The details are below.",
    signoff: "See you then, {{coachFirstName}}",
  },
  reschedule: {
    body: "Your booking has been moved. The details below are the new ones — nothing else has changed.",
    smsText: "{{business}}: your booking has moved to {{date}} at {{time}}. Details: {{rescheduleUrl}}",
  },
  reminder: {
    heading: "Your booking is coming up",
    smsText: "Reminder: your booking is at {{time}} on {{date}}, {{location}}. Map: {{mapUrl}}",
  },
  cancelled: {
    heading: "That booking is cancelled",
    body:
      "This booking has been cancelled and nothing has been charged. Book again whenever suits — reply to this email and I'll find you a time.",
    smsText: "{{business}}: your booking on {{date}} is cancelled and nothing has been charged.",
  },
  package: {
    body: "Your package is set up. Book each visit as you go, and the balance updates as you use it.",
    smsText: "{{business}}: your package is ready — book any time. {{bookingUrl}}",
  },
  groupInvite: {
    body:
      "{{client}} has booked {{service}} with {{coach}} and saved you a place. The total is {{totalPrice}} for the group of {{groupSize}}, so your share is {{sharePrice}}. Let us know you're coming with the button below.",
  },
};

/** Which set of defaults a business's customers get. Set by its business type (market-profile.mts). */
export type BookingMessageStyle = "golf" | "general";

/** One field of Clarity's default wording, in English, for a business of this style. */
export function defaultNotificationText(
  variant: NotificationVariantId,
  field: NotificationTemplateField,
  style: BookingMessageStyle,
): string {
  const general = style === "general" ? GENERAL_NOTIFICATION_TEMPLATES[variant]?.[field] : undefined;
  return general ?? DEFAULT_NOTIFICATION_TEMPLATES[variant][field];
}

/**
 * The merge fields the gift voucher email supplies (billing-api.mts builds them
 * from the order). The booking emails' list is variablesFor() in
 * notification-engine.mts; this one is short because the email is about an
 * order, not a lesson.
 */
export const GIFT_VOUCHER_MERGE_FIELDS = ["client", "firstName", "business", "recipient", "receiptNumber", "total"] as const;
export type GiftVoucherMergeField = (typeof GIFT_VOUCHER_MERGE_FIELDS)[number];

/**
 * An untouched template: every field blank, meaning "use Clarity's wording".
 * Blank is the resting state rather than a copy of the defaults, so improving a
 * default reaches every coach who never overrode it — and so the editor's Reset
 * has something to reset *to*.
 */
export function emptyNotificationTemplate(): NotificationTemplate {
  return { subject: "", heading: "", body: "", cta: "", signoff: "", smsText: "" };
}

export function emptyNotificationTemplates(): NotificationTemplates {
  return {
    booked: emptyNotificationTemplate(),
    reschedule: emptyNotificationTemplate(),
    reminder: emptyNotificationTemplate(),
    cancelled: emptyNotificationTemplate(),
    group: emptyNotificationTemplate(),
    package: emptyNotificationTemplate(),
    groupInvite: emptyNotificationTemplate(),
    giftVoucher: emptyNotificationTemplate(),
  };
}

/**
 * Normalises whatever came out of storage (or off the wire) into a complete set
 * of templates, one per variant. Unknown variants and unknown fields are dropped; missing
 * ones become blank, so a template saved before a field existed still loads.
 *
 * Values are not trimmed. A body is prose - trailing spaces and blank lines are
 * the coach's, and trimming here would also fight the settings editor, which
 * feeds this straight back into a controlled input.
 */
export function cleanNotificationTemplates(raw?: unknown): NotificationTemplates {
  const source = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const templates = emptyNotificationTemplates();
  for (const variant of NOTIFICATION_VARIANTS) {
    const entry = source[variant.id];
    if (!entry || typeof entry !== "object") continue;
    const fields = entry as Record<string, unknown>;
    for (const field of NOTIFICATION_TEMPLATE_FIELDS) {
      const value = fields[field];
      if (typeof value === "string") templates[variant.id][field] = value.slice(0, FIELD_LIMITS[field]);
    }
  }
  return templates;
}

/** Parses the JSON blob the settings table holds. A corrupt value reads as untouched. */
export function parseNotificationTemplates(raw?: unknown): NotificationTemplates {
  if (typeof raw !== "string" || !raw.trim()) return emptyNotificationTemplates();
  try {
    return cleanNotificationTemplates(JSON.parse(raw));
  } catch {
    return emptyNotificationTemplates();
  }
}

/** True when this variant's field is the coach's wording rather than Clarity's. */
export function isNotificationTemplateEdited(
  templates: NotificationTemplates | undefined,
  variant: NotificationVariantId,
): boolean {
  const entry = templates?.[variant];
  if (!entry) return false;
  return NOTIFICATION_TEMPLATE_FIELDS.some((field) => typeof entry[field] === "string" && entry[field].trim() !== "");
}

/**
 * Which template a message uses. The four booking actions map straight across;
 * a new booking splits three ways on what was booked, because "you're in the
 * group" and "your package is ready" are not the same message as a private
 * lesson confirmation. A custom group is the booker's own lesson, not a place in
 * the coach's session, so its booker gets the ordinary confirmation. (The
 * people they invite get groupInvite, which the engine picks itself.)
 *
 * "updated" and "test" have no wording of their own and read as a new booking -
 * an update is a confirmation of the current details, and a test should show
 * the coach the email they send most.
 */
export function notificationVariantFor(
  action: string,
  lessonFormat?: string,
  customGroup = false,
): NotificationVariantId {
  if (action === "rescheduled") return "reschedule";
  if (action === "cancelled") return "cancelled";
  if (action === "reminder") return "reminder";
  if (lessonFormat === "group" && !customGroup) return "group";
  if (lessonFormat === "package") return "package";
  return "booked";
}

/**
 * Fills {{merge}} fields. A field the message does not supply renders as empty,
 * the same rule the booking emails follow.
 */
export function fillMergeFields(template: string, variables: Record<string, string>): string {
  return String(template || "").replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, key) => variables[key] ?? "");
}

/**
 * How many texts a message is billed as. Shown
 * while editing, because the length is part of writing one - a stray sentence
 * quietly doubles what the send costs.
 */
export function smsSegmentCount(text: string): number {
  // Carriers send plain Latin text in the GSM alphabet: 160 characters to a
  // text, 153 once it is split. One character outside it -- Japanese, or a
  // Polish ł -- sends the whole message as Unicode: 70, then 67. The GSM
  // extension characters (€ [ ] { } and friends) take two places each.
  const chars = [...text];
  if (chars.every((char) => GSM_BASIC.includes(char) || GSM_EXTENDED.includes(char))) {
    const length = chars.reduce((total, char) => total + (GSM_EXTENDED.includes(char) ? 2 : 1), 0);
    return length <= 160 ? 1 : Math.ceil(length / 153);
  }
  return chars.length <= 70 ? 1 : Math.ceil(chars.length / 67);
}

const GSM_BASIC =
  "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà";
const GSM_EXTENDED = "^{}\\[~]|€\f";
