/**
 * Leads: people who have asked about work but not booked it yet.
 *
 * A lead is its own record, not a client. It moves through the stages below
 * as the business replies, quotes, and books the job. Website contact-form
 * messages become leads as they arrive (see site.mts); the rest are added by
 * hand. Every read and write is scoped to one business.
 */
import { randomBytes } from "node:crypto";

import { db } from "./settings-store.mts";
import { cleanEmail, cleanString } from "./values.mts";

export const LEAD_STAGES = ["lead", "contacted", "quoted", "accepted", "booked", "review_requested"] as const;
export type LeadStage = (typeof LEAD_STAGES)[number];

export type Lead = {
  id: string;
  stage: LeadStage;
  /** Where it came from: "website" or "manual" today. */
  source: string;
  name: string;
  email: string;
  phone: string;
  address: string;
  /** What they asked for, in their words. */
  message: string;
  /** The business's own notes. */
  notes: string;
  personId: string;
  archived: boolean;
  stageChangedAt: string;
  createdAt: string;
  updatedAt: string;
};

type LeadDetails = Pick<Lead, "name" | "email" | "phone" | "address" | "message" | "notes">;

export function cleanLeadStage(value: unknown): LeadStage | null {
  return LEAD_STAGES.includes(value as LeadStage) ? (value as LeadStage) : null;
}

/** The fields a person can type, trimmed and capped. A field not sent is left out. */
export function cleanLeadDetails(raw: Record<string, unknown> | null | undefined): Partial<LeadDetails> {
  const out: Partial<LeadDetails> = {};
  if (!raw || typeof raw !== "object") return out;
  if (raw.name !== undefined) out.name = cleanString(raw.name, "", 120);
  if (raw.email !== undefined) out.email = cleanEmail(raw.email, "");
  if (raw.phone !== undefined) out.phone = cleanString(raw.phone, "", 40);
  if (raw.address !== undefined) out.address = cleanString(raw.address, "", 240);
  if (raw.message !== undefined) out.message = cleanString(raw.message, "", 4000);
  if (raw.notes !== undefined) out.notes = cleanString(raw.notes, "", 4000);
  return out;
}

/** A lead nobody could be reached on is not a lead. */
export function leadIsReachable(details: Partial<LeadDetails>): boolean {
  return Boolean(details.name && (details.email || details.phone));
}

function iso(value: unknown): string {
  return value instanceof Date ? value.toISOString() : String(value ?? "");
}

function rowToLead(row: Record<string, unknown>): Lead {
  return {
    id: String(row.id),
    stage: cleanLeadStage(row.stage) ?? "lead",
    source: String(row.source ?? "manual"),
    name: String(row.name ?? ""),
    email: String(row.email ?? ""),
    phone: String(row.phone ?? ""),
    address: String(row.address ?? ""),
    message: String(row.message ?? ""),
    notes: String(row.notes ?? ""),
    personId: String(row.person_id ?? ""),
    archived: Boolean(row.archived_at),
    stageChangedAt: iso(row.stage_changed_at),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

function requireAccount(accountId: string, action: string) {
  if (!accountId) throw new Error(`${action}: accountId is required`);
}

export async function listLeads(accountId: string): Promise<Lead[]> {
  requireAccount(accountId, "listLeads");
  const rows = await db().sql`
    SELECT * FROM leads WHERE account_id = ${accountId} ORDER BY created_at DESC LIMIT 500
  `;
  return rows.map(rowToLead);
}

/**
 * Add a lead. `sourceRef` names what it came from; a second lead for the same
 * thing is not created, and the first is returned as null here.
 */
export async function createLead(
  accountId: string,
  details: Partial<LeadDetails>,
  source: "manual" | "website" = "manual",
  sourceRef = "",
): Promise<Lead | null> {
  requireAccount(accountId, "createLead");
  const id = `lead-${randomBytes(9).toString("hex")}`;
  const rows = await db().sql`
    INSERT INTO leads (id, account_id, source, source_ref, name, email, phone, address, message, notes)
    VALUES (
      ${id}, ${accountId}, ${source}, ${sourceRef || null},
      ${details.name ?? ""}, ${details.email ?? ""}, ${details.phone ?? ""},
      ${details.address ?? ""}, ${details.message ?? ""}, ${details.notes ?? ""}
    )
    ON CONFLICT DO NOTHING
    RETURNING *
  `;
  return rows[0] ? rowToLead(rows[0]) : null;
}

/** Change a lead's details, stage, or whether it is archived. Null when it is not this business's. */
export async function updateLead(
  accountId: string,
  id: string,
  changes: Partial<LeadDetails> & { stage?: LeadStage; archived?: boolean },
): Promise<Lead | null> {
  requireAccount(accountId, "updateLead");
  const has = (key: keyof LeadDetails) => changes[key] !== undefined;
  const rows = await db().sql`
    UPDATE leads SET
      name = CASE WHEN ${has("name")} THEN ${changes.name ?? ""} ELSE name END,
      email = CASE WHEN ${has("email")} THEN ${changes.email ?? ""} ELSE email END,
      phone = CASE WHEN ${has("phone")} THEN ${changes.phone ?? ""} ELSE phone END,
      address = CASE WHEN ${has("address")} THEN ${changes.address ?? ""} ELSE address END,
      message = CASE WHEN ${has("message")} THEN ${changes.message ?? ""} ELSE message END,
      notes = CASE WHEN ${has("notes")} THEN ${changes.notes ?? ""} ELSE notes END,
      stage_changed_at = CASE WHEN ${changes.stage ?? null}::text IS NOT NULL AND stage <> ${changes.stage ?? null}::text THEN NOW() ELSE stage_changed_at END,
      stage = COALESCE(${changes.stage ?? null}::text, stage),
      archived_at = CASE
        WHEN ${changes.archived ?? null}::boolean IS NULL THEN archived_at
        WHEN ${changes.archived ?? null}::boolean THEN COALESCE(archived_at, NOW())
        ELSE NULL
      END,
      updated_at = NOW()
    WHERE account_id = ${accountId} AND id = ${id}
    RETURNING *
  `;
  return rows[0] ? rowToLead(rows[0]) : null;
}

export async function deleteLead(accountId: string, id: string): Promise<boolean> {
  requireAccount(accountId, "deleteLead");
  const rows = await db().sql`DELETE FROM leads WHERE account_id = ${accountId} AND id = ${id} RETURNING id`;
  return rows.length > 0;
}
