# The assistant connector

Lets a coach run their calendar by talking to an AI assistant: "book Alex Smith for an hour on Thursday at ten", "what have I got tomorrow", "move Jo to Friday at two". It was built for booking by voice while driving, through CarPlay.

- **Address:** `https://<your Clarity domain>/api/mcp` (shown in Settings › API & webhooks, as *AI assistant connector*)
- **Code:** `netlify/functions/_shared/assistant/` (the tools) and `netlify/functions/_shared/public-api/oauth.mts` (signing in)
- **Tests:** `netlify/functions/_shared/assistant/assistant.test.mts`

---

## What it is

Claude, ChatGPT and Gemini all connect to outside services the same way: the Model Context Protocol (MCP). You give the assistant one address, it asks that address what it can do, and from then on it can do those things when you ask.

So there is no Clarity app to build for each assistant, and nothing to install in the car. Clarity publishes one connector; any assistant that supports custom connectors can use it.

## Connecting it

**Claude** (any plan; the free plan allows one custom connector):

1. In Claude on the web or desktop, open **Customize › Connectors** and choose **Add custom connector**.
2. Paste the address. If it asks how to sign in, choose **Sign in now** and **Register automatically**.
3. Claude opens Clarity. Sign in if asked, check the screen names Claude and says you will go back to `claude.ai`, and press **Allow**.
4. Back in **Customize › Connectors**, open the connector and set its tools to **Always allow**. Otherwise Claude stops to ask permission on screen before each one, which is no use in a car. The assistant still says every booking back and waits for your yes.

The connector belongs to your Claude account, so it is there in the phone app as well. Claude's voice mode uses connected tools the same way a typed chat does.

**ChatGPT and Gemini** take the same address wherever they offer custom connectors. At the time of writing Gemini offers them only to personal accounts in the United States.

To disconnect: Settings › API & webhooks in Clarity. The connection is listed with the keys, marked *connected app*. **Revoke** ends it at once.

Only the business owner or an admin can connect an assistant, because a connection can read every client in the business.

## What the assistant can do

| Tool | |
|---|---|
| `business_info` | The business, its time zone, today's date, its coaches and locations |
| `list_lesson_types` | What can be booked, with lengths and prices |
| `find_clients` | By name or phone. Tries each part of a name, because spoken names are misheard |
| `find_free_times` | Free times for a lesson type, a few lines per day |
| `list_bookings` | What is on, or the booking to move or cancel |
| `book_lesson` | Book for a client on file, or a new one by name |
| `move_booking` | Move a booking to another time |
| `cancel_booking` | Cancel a booking |
| `save_client` | Add a client, or add a phone number or email to one |

It **cannot** see or touch invoices, payments, the till, passes or settings. A connection is given booking and client permissions and nothing else.

### How it books

A booking made by voice is the coach booking for a client, so it follows the coach's rules rather than the booking page's:

- **Any live lesson type**, including the ones not shown on the booking page.
- **A first name is enough.** No email is needed; add details later with `save_client`.
- **It must not clash.** Another lesson, a block, or a full bay still refuses it.
- **Outside the open hours it asks first.** The assistant is told the time is outside the hours on the booking page, and only books when the coach says to go ahead. This is also the safety net for "ten" being heard as 10 pm.
- **The client is emailed a confirmation** if they have an email on file, unless the coach says not to. Moving or cancelling tells the client the same way it does when done in Clarity.
- Everything else is the same as any booking: the client record is linked, a bay is held, Google Calendar is synced, and the lesson note says "Booked from Claude, for the coach."

### What keeps a spoken booking right

- **It says it back.** The assistant is instructed to repeat the client, lesson type, day, date and time and wait for a yes before it books, moves or cancels.
- **Dates come from Clarity, not the assistant.** It asks Clarity what today is, sends plain local times, and every answer comes back with the weekday spelled out ("Thursday 17 December 2026, 10:00 am"), so a wrong Thursday is heard before it is booked.
- **It never guesses a client.** If two clients could match, it asks which.

### What Apple does not allow

- **Reading the phone's recent calls.** No app or Shortcut can. Say the caller's name instead; `find_clients` also takes a phone number if you know it.
- **A Clarity screen in CarPlay.** Apple only allows certain kinds of app there. The connector is voice only, through the assistant.

---

## How signing in works

An assistant's connector does not take a pasted API key. It expects to send you to the service to sign in and say yes, the way "Sign in with Google" works. That is OAuth 2.1 with PKCE:

```
assistant                          Clarity
   │  POST /api/mcp (no token)        │
   │ ───────────────────────────────► │  401, "sign in over there"
   │  GET /.well-known/oauth-…        │
   │ ───────────────────────────────► │  where and how
   │  POST /oauth/register            │
   │ ───────────────────────────────► │  the app introduces itself
   │                                  │
   │  browser → /oauth/authorize      │  the coach signs in, reads the
   │                                  │  screen, presses Allow
   │  ◄─────────── code ───────────── │
   │  POST /oauth/token (code + PKCE) │
   │ ───────────────────────────────► │  access token + refresh token
   │  POST /api/mcp (Bearer token)    │
   │ ───────────────────────────────► │  tools
```

- Saying yes makes an ordinary `api_keys` row: the **connection**. Nobody is ever shown its key. The tokens hang off it (`oauth_tokens`), so a connected app is listed, rate limited, scoped and revoked exactly like a key.
- **Access tokens** last an hour. **Refresh tokens** last 180 days and change every time one is used. An old refresh token turning up again, more than two minutes after it was replaced, ends the connection: it means a copy exists.
- Only hashes of codes and tokens are stored.
- The **Allow screen** shows the app's name and, more importantly, the site you will be sent back to. An app can call itself anything; it cannot fake where the answer goes.
- An app may only be sent back to an `https://` address, or to the computer it is running on.
- A pasted **API key** works on `/api/mcp` too (`Authorization: Bearer ck_live_…`), for tools that take a header instead of signing in. It is offered only the tools its permissions cover. Booking as the coach needs `bookings:coach`.
- A connected app's token also works on `/api/v1`, with the same permissions.

### The sandbox

Connecting while you are in the sandbox makes a test connection that only ever touches the sandbox. It is the safe way to try this out: the Allow screen says *Sandbox*, and `business_info` answers `test_mode: true`.

## Under the hood

- The connector is **stateless JSON over HTTP POST** (MCP's "Streamable HTTP", without the stream). There are no sessions to keep, so a Netlify function can answer it.
- **Every tool is carried out by the public API's own routes** (`callRoute` in `public-api/handler.mts`). Nothing in `assistant/` touches the database. A booking by voice obeys the rules of a booking made any other way, and a connection can never do through a tool what it could not do through `/api/v1`.
- The coach's rules are one option on the existing booking function (`createPublicBooking(..., { coach })` in `booking-core.mts`), reached through `as_coach` on `POST /bookings`, `GET /availability` and `POST /bookings/{id}/reschedule`. See [PUBLIC_API.md](PUBLIC_API.md).
- **Tables:** `oauth_clients`, `oauth_codes`, `oauth_tokens` (migration `20261211000100_assistant_connector`). Server-only: RLS on, no anon/authenticated grants. Spent codes, dead tokens and apps that registered but never connected are pruned by the webhook worker.

## Not built yet

- **A Siri Shortcut** ("Hey Siri, Clarity booking") for booking without an assistant app. It would call the same routes with an API key.
- **Passes and payments by voice.** Deliberately left out of the first version.
- **Choosing permissions on the Allow screen** (a read-only connection, say).
- **Staff who are not admins** connecting an assistant limited to their own calendar.
