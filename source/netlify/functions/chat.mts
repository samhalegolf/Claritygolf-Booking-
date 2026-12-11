import type { Config, Context } from "@netlify/functions";

import { handleChatRequest } from "./_shared/chat/handler.mts";

// The assistant on a business's website: answers questions and takes
// bookings. Everything is in _shared/chat/; this file only claims the path.
// Docs: docs/website-chat.md.
export default async function handler(req: Request, context: Context) {
  return handleChatRequest(req, context);
}

export const config: Config = {
  path: "/api/chat",
};
