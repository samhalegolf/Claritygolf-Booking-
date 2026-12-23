import type { Config } from "@netlify/functions";

import { acceptPublicQuote, publicQuotePdf, publicQuoteView } from "./billing-api.mts";
import { json } from "./_shared/http.mts";
import { cleanString } from "./_shared/values.mts";

/**
 * A customer's quote, opened from the link they were sent. Nobody signs in:
 * the token in the link is what lets them see it.
 *
 *   GET  /api/public-quote/:token          the quote
 *   GET  /api/public-quote/:token/pdf      the same, as a PDF
 *   POST /api/public-quote/:token/accept   accept it; answers with the deposit's pay link, if there is one
 */
export default async function handler(req: Request) {
  const url = new URL(req.url);
  const [rawToken, action = ""] = url.pathname.replace(/^\/api\/public-quote\/?/, "").split("/");
  const token = cleanString(rawToken, "", 80);
  const notFound = () => json({ error: "not_found", message: "This quote link is not valid." }, 404);
  try {
    if (req.method === "GET" && !action) {
      const view = await publicQuoteView(token);
      return view ? json(view) : notFound();
    }
    if (req.method === "GET" && action === "pdf") {
      const file = await publicQuotePdf(token);
      if (!file) return notFound();
      return new Response(Buffer.from(file.pdf), {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `inline; filename="${file.filename}"`,
          "Cache-Control": "no-store",
        },
      });
    }
    if (req.method === "POST" && action === "accept") {
      const result = await acceptPublicQuote(token, url.origin);
      return result ? json(result) : notFound();
    }
    return json({ error: "not_found" }, 404);
  } catch (error) {
    const status = Number((error as { status?: number })?.status) || 500;
    if (status >= 500) console.error("public_quote:failed", error);
    return json(
      { error: "failed", message: status >= 500 ? "Something went wrong. Please try again." : (error as Error).message },
      status,
    );
  }
}

export const config: Config = { path: ["/api/public-quote/*"] };
