# The website chat

A chat bubble on a business's public website. It answers customers' questions about the business, shows free times, and books, moves and cancels lessons.

- **Address:** `POST /api/chat`
- **Code:** `netlify/functions/_shared/chat/` (server) and `src/modules/site-builder/ChatWidget.tsx` (the bubble)
- **Tests:** `netlify/functions/_shared/chat/chat.test.mts`
- **Tables:** `chat_sessions`, `chat_usage` (migration `20261211000300_website_chat`)

It is the customer's counterpart to the coach's [assistant connector](assistant-connector.md), and is built the same way: every tool is carried out by the public API's own routes, so a booking made in the chat is the booking the page would have made.

---

## Turning it on

1. Set `ANTHROPIC_API_KEY` in Netlify's environment variables. Without it the chat answers "not available". One key pays for every business's chat.
2. In Clarity: **Settings › Website › Edit site › Chat assistant**. Tick **Show the chat assistant on the site**, and save (or publish, for a site that is not public yet).

The same panel holds the greeting and **What it should know**: free text for anything a customer might ask that Clarity does not already hold (parking, what to bring, the cancellation policy).

It is off for every business until its coach turns it on. Clarity's own sites never show it.

## What it can do

| Tool | Needs a confirmed email | |
|---|---|---|
| `find_free_times` | no | Free times for a lesson type, a few lines per day |
| `send_email_code` | no | Emails the visitor a six-digit code |
| `check_email_code` | no | Checks the code they type back |
| `book_lesson` | **yes** | Books a lesson under the confirmed email |
| `my_bookings` | **yes** | The visitor's own upcoming bookings |
| `move_booking` | **yes** | Moves one of those bookings to another free time |
| `cancel_booking` | **yes** | Cancels one of those bookings |

The business's name, locations, coaches, public lesson types and prices, and the coach's notes are given to it with every message, so it needs no tool to answer "how much is a lesson".

It **cannot** take payment, give a refund, or see or change anyone else's bookings. It only ever sees what the booking page already shows.

## How a visitor proves who they are

Anyone can ask questions. To book, the visitor gives their email, is sent a six-digit code, and types it into the chat. From then on that address is theirs for the conversation.

- The email a booking is made under comes from the server's record of that proof. The model cannot supply or change it.
- A player already signed in to their portal on the same address is recognised without a code.
- A code lasts 10 minutes and allows 5 tries.
- There is no password and no account: the client record is matched or made the way the booking page does it.

## How it books

It follows the booking page's rules, never the coach's: public lesson types only, inside the open hours, first name, last name and email required. A golf business is asked which way the player swings.

The assistant is told to say the lesson, day, date, time and price back and wait for a yes. After booking, the usual confirmation email goes out, the coach is notified and a bay is held, exactly as for a booking from the page. The lesson note says "Booked from the website chat."

Asking for the same lesson twice in one conversation books it once.

## How it moves and cancels

The same as the link in the visitor's confirmation email: their own upcoming bookings, at any time before the lesson. Clarity has no notice period, so the chat has none either. What a late cancellation costs is the business's to say, in **What it should know**.

- The booking is looked up among the upcoming bookings under the confirmed email before anything is changed, so the model cannot name someone else's.
- A move is to a free time inside the open hours; the lesson keeps its type and length.
- The assistant says the lesson and time back and waits for a yes, as it does for a booking.
- The usual emails go out, the coach is notified and the bay is moved or released, as for any other move or cancellation. A cancelled lesson's note says the customer cancelled in the website chat.
- A lesson booked and then cancelled in one conversation still counts towards its three bookings.

## What stops it being abused

| Ceiling | |
|---|---|
| 12 messages a minute | per visitor |
| 120 messages a minute | per business |
| 500 messages a day | per business (`CHAT_DAILY_MESSAGES` overrides) |
| 40 messages | per conversation |
| 1,000 characters | per message |
| 3 bookings | per conversation |
| 3 codes | per conversation, and per email address an hour |

`chat_usage` records messages and tokens per business per day.

## Under the hood

- **Model:** Claude Haiku 5.5 (`CHAT_MODEL` in `engine.mts`), through the Anthropic SDK. One request in, one reply out; no streaming.
- **The conversation is kept on the server** (`chat_sessions.messages`). The browser holds a random token; only its hash is stored. A conversation ends after 12 idle hours and is deleted after 7 days.
- **What the model is told is rebuilt for every message** from what is published now, with the date and time at the business, so "Saturday" is worked out from Clarity's clock rather than the model's.
- **The chat calls the public API as the business's website**, with catalogue and booking permissions but not `bookings:coach`, so no tool can lift the booking page's rules.

## Not built yet

- Paying in the chat. The booking is confirmed first and paid the usual way.
- The bubble on the booking page itself or in the player portal: it is on coach websites only.
- A per-plan limit, or billing a business for its own usage.
