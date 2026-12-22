// The leads inbox: people who have asked about work but not booked it yet.
// The server (netlify/functions/_shared/leads.mts) owns the record; this is
// the shape the screen reads, the stage names, and the links that hand a lead
// off to the device's own mail, phone and messages apps.

import { t } from "../../lib/i18n";

export const LEAD_STAGES = ["lead", "contacted", "quoted", "accepted", "booked", "review_requested"] as const;
export type LeadStage = (typeof LEAD_STAGES)[number];

export type Lead = {
  id: string;
  stage: LeadStage;
  source: string;
  name: string;
  email: string;
  phone: string;
  address: string;
  message: string;
  notes: string;
  personId: string;
  archived: boolean;
  stageChangedAt: string;
  createdAt: string;
  updatedAt: string;
};

export function leadStageLabel(stage: LeadStage): string {
  switch (stage) {
    case "lead":
      return t("New");
    case "contacted":
      return t("Contacted");
    case "quoted":
      return t("Quoted");
    case "accepted":
      return t("Accepted");
    case "booked":
      return t("Booked");
    case "review_requested":
      return t("Review requested");
  }
}

export function leadSourceLabel(source: string): string {
  return source === "website" ? t("Website message") : t("Added by hand");
}

/** A phone number as a link can carry it: digits and a leading plus. */
function dialable(phone: string): string {
  const trimmed = phone.trim();
  const digits = trimmed.replace(/[^\d]/g, "");
  return digits ? `${trimmed.startsWith("+") ? "+" : ""}${digits}` : "";
}

/**
 * Links that open the device's own apps: a reply in its mail app, a call, and
 * a text in its messages app (Apple Messages on an iPhone or Mac). Empty when
 * the lead has no email or no number.
 */
export function leadContactLinks(lead: Pick<Lead, "name" | "email" | "phone">, businessName: string) {
  const number = dialable(lead.phone);
  const subject = businessName ? t("Your enquiry to {business}", { business: businessName }) : t("Your enquiry");
  return {
    email: lead.email ? `mailto:${encodeURIComponent(lead.email)}?subject=${encodeURIComponent(subject)}` : "",
    call: number ? `tel:${number}` : "",
    text: number ? `sms:${number}` : "",
  };
}

/** How many live leads sit at each stage. Archived ones are not counted. */
export function leadStageCounts(leads: Lead[]): Record<LeadStage, number> {
  const counts = Object.fromEntries(LEAD_STAGES.map((stage) => [stage, 0])) as Record<LeadStage, number>;
  for (const lead of leads) if (!lead.archived) counts[lead.stage] += 1;
  return counts;
}
