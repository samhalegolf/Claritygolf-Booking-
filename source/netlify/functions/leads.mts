import type { Config } from "@netlify/functions";

import { requireCoachActor } from "./_shared/coach-auth.mts";
import { json } from "./_shared/http.mts";
import { cleanLeadDetails, cleanLeadStage, createLead, deleteLead, leadIsReachable, listLeads, updateLead } from "./_shared/leads.mts";
import { cleanString } from "./_shared/values.mts";

/**
 * The leads inbox, for anyone signed in to the business.
 *
 *   GET    /api/leads        every lead, newest first
 *   POST   /api/leads        add one by hand
 *   PATCH  /api/leads/:id    change its details, stage, or archive it
 *   DELETE /api/leads/:id    remove it for good
 */
export default async function handler(req: Request) {
  try {
    const actor = await requireCoachActor(req);
    const id = cleanString(new URL(req.url).pathname.replace(/^\/api\/leads\/?/, "").replace(/\/$/, ""), "", 80);
    const body = req.method === "POST" || req.method === "PATCH" ? await req.json().catch(() => ({})) : {};

    if (!id && req.method === "GET") return json({ leads: await listLeads(actor.accountId) });

    if (!id && req.method === "POST") {
      const details = cleanLeadDetails(body?.lead);
      if (!leadIsReachable(details)) {
        return json({ error: "invalid", message: "A lead needs a name and a phone number or email." }, 400);
      }
      return json({ lead: await createLead(actor.accountId, details) }, 201);
    }

    if (id && req.method === "PATCH") {
      const stage = body?.stage === undefined ? undefined : cleanLeadStage(body.stage);
      if (stage === null) return json({ error: "invalid", message: "That is not a lead stage." }, 400);
      const lead = await updateLead(actor.accountId, id, {
        ...cleanLeadDetails(body?.lead),
        ...(stage ? { stage } : {}),
        ...(typeof body?.archived === "boolean" ? { archived: body.archived } : {}),
      });
      return lead ? json({ lead }) : json({ error: "not_found", message: "That lead could not be found." }, 404);
    }

    if (id && req.method === "DELETE") {
      return (await deleteLead(actor.accountId, id))
        ? json({ ok: true })
        : json({ error: "not_found", message: "That lead could not be found." }, 404);
    }

    return json({ error: "method_not_allowed" }, 405);
  } catch (error) {
    const status = Number((error as { status?: unknown })?.status);
    const httpStatus = Number.isInteger(status) && status >= 400 && status <= 599 ? status : 500;
    if (httpStatus >= 500) console.error("leads:failed", error);
    return json(
      {
        error: (error as { code?: string })?.code || "leads_error",
        message: httpStatus < 500 && error instanceof Error ? error.message : "Something went wrong. Please try again in a moment.",
      },
      httpStatus,
    );
  }
}

export const config: Config = {
  path: ["/api/leads", "/api/leads/*"],
};
