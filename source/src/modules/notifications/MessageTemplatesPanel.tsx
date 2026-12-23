// Settings > Notifications > Templates, and Billing > Vouchers > Templates for
// the gift voucher email and card. The coach writes what a client
// reads, on a preview of the message itself rather than in a column of labelled
// boxes — so the length of a subject line and the tone of a sign-off are judged
// where they will actually be seen.
//
// Presentational: it renders the templates it is given and reports edits back
// through onChange. It owns no fetching and no settings state - App.tsx does -
// matching the other panel components.
//
// The defaults and the variant list come from the same shared module the send
// path reads (netlify/functions/_shared/notification-templates.mts), so the
// wording previewed here is the wording that goes out.

import { useState } from "react";
import { Check, Pencil, RotateCcw, Smartphone, X } from "lucide-react";
import { ClarityEmail, ClarityMessages } from "../shared/ClarityIcons";
import {
  smsSegmentCount,
  emptyNotificationTemplate,
  isNotificationTemplateEdited,
  NOTIFICATION_VARIANTS,
} from "../../../netlify/functions/_shared/notification-templates.mts";
import { notificationTemplateText } from "../../../netlify/functions/_shared/notification-template-text.mts";
import type {
  BookingMessageStyle,
  NotificationTemplateField,
  NotificationTemplates,
  NotificationVariantId,
} from "../../../netlify/functions/_shared/notification-templates.mts";
import type { GiftCardDesign } from "../../../netlify/functions/_shared/gift-card.mts";
import { t, tn } from "../../lib/i18n";
import { GiftCardDesigner } from "./GiftCardDesigner";
import { activeTerminology, lowerTerminology } from "../../lib/activeMarket";

// The rows Clarity fills in per lesson. Not editable and deliberately shown:
// they are most of what a client actually reads, and a coach writing the body
// needs to see what the message already says without them.
function previewRows(): Record<NotificationVariantId, Array<[string, string]>> {
  const terms = activeTerminology();
  const lc = lowerTerminology(terms);
  return {
  booked: [
    [terms.serviceSingular, t("45 min private {serviceSingular}", lc)],
    [t("With"), t("[{staffSingular} name]", lc)],
    [t("When"), "Tue 8 Sep, 9:00am"],
  ],
  reschedule: [
    [terms.serviceSingular, t("45 min private {serviceSingular}", lc)],
    [t("With"), t("[{staffSingular} name]", lc)],
    [t("Previous"), "Tue 8 Sep, 9:00am"],
    [t("When"), "Thu 10 Sep, 2:30pm"],
  ],
  reminder: [
    [terms.serviceSingular, t("45 min private {serviceSingular}", lc)],
    [t("With"), t("[{staffSingular} name]", lc)],
    [t("When"), "Tomorrow, 9:00am"],
  ],
  cancelled: [
    [terms.serviceSingular, t("45 min private {serviceSingular}", lc)],
    [t("With"), t("[{staffSingular} name]", lc)],
    [t("Previous"), "Tue 8 Sep, 9:00am"],
  ],
  group: [
    [terms.serviceSingular, t("Group {serviceSingular}", lc)],
    [t("With"), t("[{staffSingular} name]", lc)],
    [t("When"), "Sat 12 Sep, 8:00am"],
  ],
  package: [
    [terms.serviceSingular, t("Six {serviceSingular} block", lc)],
    [t("With"), t("[{staffSingular} name]", lc)],
    [t("When"), t("Book as you go")],
  ],
  groupInvite: [
    [terms.serviceSingular, t("Custom group {serviceSingular}", lc)],
    [t("With"), t("[{staffSingular} name]", lc)],
    [t("When"), "Sat 12 Sep, 8:00am"],
    [t("Group"), t("[booker], [invitee], [invitee]")],
    [t("Price"), t("$240 for the group · $80 each")],
  ],
  giftVoucher: [
    [t("Code"), "CG-7KQ4-M2XP"],
    [t("Worth"), "$100"],
    [t("For"), t("[recipient name]")],
  ],
  };
}

// The tab names and "when it is sent" lines, on the coach's screen. The shared
// NOTIFICATION_VARIANTS list stays English (the send path and its tests read
// it); this is only what the coach reads, so it goes through t().
function variantScreenText(id: NotificationVariantId): { label: string; when: string } {
  switch (id) {
    case "booked":
      return { label: t("New booking"), when: t("Sent the moment a booking is made") };
    case "reschedule":
      return { label: t("Rescheduled"), when: t("Sent when a booking moves") };
    case "reminder":
      return { label: t("Reminder"), when: t("Sent before the {serviceSingular}, at your reminder lead time", lowerTerminology()) };
    case "cancelled":
      return { label: t("Cancelled"), when: t("Sent immediately on cancellation") };
    case "group":
      return { label: t("Group session"), when: t("Sent instead of New booking when the {serviceSingular} type is a group", lowerTerminology()) };
    case "package":
      return { label: t("Package"), when: t("Sent instead of New booking when the {serviceSingular} type is a package", lowerTerminology()) };
    case "groupInvite":
      return { label: t("Group invite"), when: t("Sent to each person the booker invites to a custom group {serviceSingular}", lowerTerminology()) };
    case "giftVoucher":
      return {
        label: t("Gift voucher"),
        when: t("Sent to the buyer when a gift voucher is bought in your online shop, with the gift card attached"),
      };
    default:
      return { label: String(id), when: "" };
  }
}

/** Length and SMS segment count of a text, on screen. */
function smsCountLabel(text: string): string {
  const length = text.length;
  const segments = smsSegmentCount(text);
  return t("{characters} · {segments}", {
    characters: tn(length, "{count} character", "{count} characters"),
    segments: tn(segments, "{count} segment", "{count} segments"),
  });
}

export type MessageTemplatesPanelProps = {
  templates: NotificationTemplates;
  mapLinkLabel: string;
  /** Read-only until the settings block is put into edit mode. */
  locked: boolean;
  businessName: string;
  /** The business's message language (account messageLanguage): what the client reads. */
  messageLanguage?: string;
  /** Which of Clarity's default wordings this kind of business sends. */
  messageStyle: BookingMessageStyle;
  logoUrl: string;
  /** The venue name shown on the "Where" row of the preview. */
  venueName: string;
  /** Renders {{merge}} fields against the example booking, for the preview only. */
  renderPreview: (template: string) => string;
  onChange: (templates: NotificationTemplates) => void;
  onMapLinkLabelChange: (label: string) => void;
  /** The messages shown, as tabs; the first opens first. One shows no tabs. */
  variants: NotificationVariantId[];
  /** The card the gift voucher email attaches. Edited on that tab. */
  giftCardDesign?: GiftCardDesign;
  onGiftCardDesignChange?: (design: GiftCardDesign) => void;
};

export function MessageTemplatesPanel({
  templates,
  mapLinkLabel,
  locked,
  businessName,
  messageLanguage = "en",
  messageStyle,
  logoUrl,
  venueName,
  renderPreview,
  onChange,
  onMapLinkLabelChange,
  variants,
  giftCardDesign,
  onGiftCardDesignChange,
}: MessageTemplatesPanelProps) {
  const shown = NOTIFICATION_VARIANTS.filter((entry) => variants.includes(entry.id));
  const [variant, setVariant] = useState<NotificationVariantId>(shown[0]?.id ?? "booked");
  const [channel, setChannel] = useState<"email" | "text">("email");
  const [narrow, setNarrow] = useState(false);
  // Which field is open, and the uncommitted text in it. One at a time: the
  // preview has to stay readable as a message while one line of it is edited.
  const [editing, setEditing] = useState<NotificationTemplateField | "mapLink" | "">("");
  const [draft, setDraft] = useState("");

  const active = shown.find((entry) => entry.id === variant) ?? shown[0] ?? NOTIFICATION_VARIANTS[0];
  const activeScreen = variantScreenText(active.id);
  // An email-only message has no text to write, whichever channel was last open.
  const isText = channel === "text" && !active.emailOnly;
  const phoneFrame = isText || narrow;

  /** The effective wording: what the coach wrote, or Clarity's default in the language the client gets. */
  function text(field: NotificationTemplateField) {
    return notificationTemplateText(templates, variant, field, messageLanguage, messageStyle);
  }

  function beginEdit(field: NotificationTemplateField | "mapLink") {
    if (locked) return;
    setEditing(field);
    setDraft(field === "mapLink" ? mapLinkLabel : text(field));
  }

  function cancelEdit() {
    setEditing("");
    setDraft("");
  }

  function commit() {
    if (!editing) return;
    if (editing === "mapLink") {
      onMapLinkLabelChange(draft);
    } else {
      onChange({
        ...templates,
        [variant]: { ...(templates[variant] ?? emptyNotificationTemplate()), [editing]: draft },
      });
    }
    cancelEdit();
  }

  /** Clears this variant back to blank, which is how "use Clarity's wording" is stored. */
  function resetVariant() {
    onChange({ ...templates, [variant]: emptyNotificationTemplate() });
    cancelEdit();
  }

  // One editable line of the message. Resting it is a dashed button that reads
  // as the text it holds; open it is an input with commit/cancel beside it.
  function field(
    name: NotificationTemplateField | "mapLink",
    options: { className: string; multiline?: boolean; rows?: number; label: string; value: string },
  ) {
    const open = editing === name;
    if (open) {
      return (
        <span className={`mt-editing ${options.className}`}>
          {options.multiline ? (
            <textarea
              value={draft}
              rows={options.rows ?? 4}
              onChange={(event) => setDraft(event.target.value)}
              aria-label={options.label}
              autoFocus
            />
          ) : (
            <input
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              aria-label={options.label}
              autoFocus
            />
          )}
          <button className="mt-commit" onClick={commit} type="button" aria-label={t("Save {label}", { label: options.label })}>
            <Check size={15} />
          </button>
          <button className="mt-cancel" onClick={cancelEdit} type="button" aria-label={t("Cancel {label}", { label: options.label })}>
            <X size={15} />
          </button>
        </span>
      );
    }
    return (
      <button
        className={`mt-slot ${options.className}`}
        onClick={() => beginEdit(name)}
        disabled={locked}
        title={locked ? undefined : t("Edit the {label}", { label: options.label.toLowerCase() })}
        type="button"
      >
        <span className="mt-slot-value">{options.value}</span>
        {!locked && (
          <span className="mt-slot-pencil">
            <Pencil size={14} />
          </span>
        )}
      </button>
    );
  }

  const smsBody = text("smsText");
  const ctaLabel = text("cta");
  // About an order, not a lesson: no venue, and no button to manage anything.
  const giftVoucher = variant === "giftVoucher";

  return (
    <div className="message-templates">
      <div className="mt-toolbar">
        <div className="mt-channel" role="group" aria-label={t("Message channel")}>
          <button
            className={isText ? "" : "is-active"}
            onClick={() => {
              setChannel("email");
              cancelEdit();
            }}
            aria-pressed={!isText}
            type="button"
          >
            <ClarityEmail size={15} />{t("Email")}</button>
          <button
            className={isText ? "is-active" : ""}
            disabled={active.emailOnly}
            onClick={() => {
              setChannel("text");
              cancelEdit();
            }}
            aria-pressed={isText}
            title={active.emailOnly ? t("This message is only sent by email") : undefined}
            type="button"
          >
            <ClarityMessages size={15} />{t("Text")}</button>
        </div>
        {!isText && (
          <button
            className={`mt-width${narrow ? " is-active" : ""}`}
            onClick={() => setNarrow((current) => !current)}
            aria-pressed={narrow}
            title={t("Preview at phone width")}
            type="button"
          >
            <Smartphone size={16} />
          </button>
        )}
        <span className="mt-dashed-key">
          <span className="mt-dashed-swatch" />{t("Dashed is yours to write")}</span>
        {/* Rule 10: reverting wording is text, not a filled button sitting
            beside the thing it would undo. */}
        <button
          className="text-button"
          onClick={resetVariant}
          disabled={locked || !isNotificationTemplateEdited(templates, variant)}
          type="button"
        >
          <RotateCcw size={14} />{t("Reset {label}", { label: activeScreen.label.toLowerCase() })}</button>
      </div>

      {shown.length > 1 && (
      <div className="mt-tabs" role="tablist" aria-label={t("What happened")}>
        {shown.map((entry) => (
          <button
            key={entry.id}
            className={entry.id === variant ? "is-active" : ""}
            onClick={() => {
              setVariant(entry.id);
              cancelEdit();
            }}
            role="tab"
            aria-selected={entry.id === variant}
            type="button"
          >
            {variantScreenText(entry.id).label}
            {isNotificationTemplateEdited(templates, entry.id) && <em className="mt-tab-dot" aria-label={t("Edited")} />}
          </button>
        ))}
      </div>
      )}

      <div className="mt-stage">
        <p className="mt-when">{activeScreen.when}</p>

        <div className={`mt-mat${phoneFrame ? " is-phone" : ""}`}>
          <div className={`mt-sheet${narrow && !isText ? " is-narrow" : ""}`}>
            {isText ? (
              <>
                <div className="mt-sms-head">
                  <span className="mt-sms-avatar">
                    {logoUrl ? <img src={logoUrl} alt="" /> : <ClarityMessages size={16} />}
                  </span>
                  <div>
                    <strong>{businessName || t("Your business name")}</strong>
                    <em>{t("Text message")}</em>
                  </div>
                </div>
                <div className="mt-sms-body">
                  {field("smsText", {
                    className: "mt-sms-bubble",
                    multiline: true,
                    rows: 5,
                    label: t("Text message"),
                    value: renderPreview(smsBody),
                  })}
                  <span className="mt-sms-count">{smsCountLabel(smsBody)}</span>
                </div>
              </>
            ) : (
              <>
                <div className="mt-email-head">
                  {logoUrl && (
                    <span className="mt-logo">
                      <img src={logoUrl} alt={`${businessName} logo`} />
                    </span>
                  )}
                  <div>
                    <strong>{businessName || t("Your business name")}</strong>
                    <em>{businessName ? t("Logo and name, from Settings › Business") : t("Set your business name in Settings › Business")}</em>
                  </div>
                </div>

                <div className="mt-subject">
                  <span className="mt-label">{t("Subject")}</span>
                  {field("subject", { className: "mt-subject-slot", label: t("Subject line"), value: renderPreview(text("subject")) })}
                </div>

                <div className="mt-email-body">
                  {field("heading", { className: "mt-heading", label: t("Headline"), value: renderPreview(text("heading")) })}
                  {field("body", {
                    className: "mt-body",
                    multiline: true,
                    rows: 4,
                    label: t("Message"),
                    value: renderPreview(text("body")),
                  })}

                  <div className="mt-rows">
                    <div className="mt-rows-head">
                      {giftVoucher ? t("The voucher · filled in by Clarity") : t("The booking · filled in by Clarity")}
                    </div>
                    {previewRows()[variant].map(([key, value]) => (
                      <div className="mt-row" key={key}>
                        <span>{key}</span>
                        <span>{value}</span>
                      </div>
                    ))}
                    {!giftVoucher && (
                      <div className="mt-row mt-row-where">
                        <span>{t("Where")}</span>
                        <span className="mt-where-value">
                          <em>{venueName || t("Your venue")}</em>
                          {field("mapLink", { className: "mt-maplink", label: t("Map link name"), value: mapLinkLabel })}
                        </span>
                      </div>
                    )}
                  </div>

                  {!giftVoucher && (
                    <div className="mt-actions">
                      {field("cta", {
                        className: "mt-cta",
                        label: t("Button"),
                        value: ctaLabel || t("No button on this message"),
                      })}
                      <span className="mt-cta-note">
                        {variant === "groupInvite"
                          ? t("Lets the invited person confirm they are coming. Clear it to drop the button.")
                          : t("Links to the manage / reschedule page. Clear it to drop the button.")}
                      </span>
                    </div>
                  )}

                  {field("signoff", { className: "mt-signoff", label: t("Sign-off"), value: renderPreview(text("signoff")) })}

                  <p className="mt-footer">{t("Sent by Clarity on your behalf. Your business name, venue and reply-to address are added here.")}</p>
                </div>
              </>
            )}
          </div>
        </div>

        {giftVoucher && giftCardDesign && onGiftCardDesignChange && (
          <GiftCardDesigner design={giftCardDesign} locked={locked} onChange={onGiftCardDesignChange} />
        )}

        <p className="mt-note">
          {giftVoucher
            ? t("This is your standard gift card and email. A voucher can have its own instead, set where it is edited under Billing › Vouchers › Create or Edit Vouchers. The codes and the gift card are filled in per order. The buyer's receipt goes in a separate email.")
            : isText
            ? t("Links and merge fields are filled in per booking. What you write is saved against {label} only.", { label: activeScreen.label })
            : t("The booking table, the button's link and the footer are filled in per booking and cannot be edited here. What you write is saved against {label} only.", { label: activeScreen.label })}
        </p>
      </div>
    </div>
  );
}
