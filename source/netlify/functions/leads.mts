import type { Config } from "@netlify/functions";

import { requireCoachActor } from "./_shared/coach-auth.mts";
import { json } from "./_shared/http.mts";
import { cleanLeadDetails, cleanLeadStage, createLead, deleteLead, leadIsReachable, listLeads, updateLead } from "./_shared/leads.mts";
import { deliverEmail } from "./_shared/email-delivery.mts";
import { cleanMessageLanguage, messageText } from "./_shared/message-language.mts";
import { readSettingsMap } from "./_shared/settings-store.mts";
import { cleanString, cleanUrl } from "./_shared/values.mts";

/**
 * The leads inbox, for anyone signed in to the business.
 *
 *   GET    /api/leads        every lead, newest first
 *   POST   /api/leads        add one by hand
 *   PATCH  /api/leads/:id    change its details, stage, or archive it
 *   DELETE /api/leads/:id    remove it for good
 *   POST   /api/leads/:id/review-request   ask for a review once the job is done
 */

/**
 * Ask a lead for a review and move it to Review requested. By email, or with
 * `via: "text"` nothing is sent and the wording comes back for the business
 * to send from its own phone.
 */
async function requestReview(accountId: string, id: string, via: unknown) {
  const lead = (await listLeads(accountId)).find((entry) => entry.id === id);
  if (!lead) return json({ error: "not_found", message: "That lead could not be found." }, 404);
  const settings = await readSettingsMap(accountId);
  const reviewUrl = cleanUrl(settings.googleReviewUrl, "");
  if (!reviewUrl) {
    return json({ error: "no_review_link", message: "Add your Google review link in Settings before asking for a review." }, 400);
  }
  const mt = messageText(cleanMessageLanguage(settings.accountMessageLanguage));
  const businessName = cleanString(settings.accountBusinessName, "", 140);
  const lines = [
    mt("Hi {name},", { name: lead.name }),
    mt("Thanks for choosing {businessName}. If you were happy with the work, a quick review would mean a lot:", { businessName }),
    reviewUrl,
  ];
  if (via === "text") {
    if (!lead.phone) return json({ error: "invalid", message: "This lead has no phone number." }, 400);
  } else {
    if (!lead.email) return json({ error: "invalid", message: "This lead has no email address." }, 400);
    const result = await deliverEmail({
      accountId,
      to: lead.email,
      subject: mt("How did we do? - {businessName}", { businessName }),
      text: [...lines, "", mt("Thanks,"), businessName].join("\n"),
      replyTo: cleanString(settings.accountContactEmail, "", 180) || undefined,
      idempotencyKey: `lead-review-${lead.id}-${Date.now()}`,
    });
    if (!result.sent) return json({ error: "not_sent", message: "The email could not be sent. Please try again." }, 502);
  }
  return json({ lead: await updateLead(accountId, id, { stage: "review_requested" }), text: lines.join(" ") });
}

export default async function handler(req: Request) {
  try {
    const actor = await requireCoachActor(req);
    const [rawId = "", action = ""] = new URL(req.url).pathname.replace(/^\/api\/leads\/?/, "").replace(/\/$/, "").split("/");
    const id = cleanString(rawId, "", 80);
    const body = req.method === "POST" || req.method === "PATCH" ? await req.json().catch(() => ({})) : {};

    if (id && action === "review-request" && req.method === "POST") return await requestReview(actor.accountId, id, body?.via);
    if (action) return json({ error: "not_found" }, 404);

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
