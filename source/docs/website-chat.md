# The website chat

A chat bubble on a business's public website. It answers customers' questions about the business, shows free times, and books, moves and cancels lessons.

- **Address:** `POST /api/chat`
- **Code:** `netlify/functions/_shared/chat/` (server), `src/modules/site-builder/ChatWidget.tsx` (the bubble) and `ChatAssistantPanel.tsx` (the coach's settings and try-out)
- **Tests:** `netlify/functions/_shared/chat/chat.test.mts`
- **Tables:** `chat_sessions`, `chat_usage` (migration `20261211000300_website_chat`), `chat_documents` (migration `20261215000100_chat_documents`)

It is the customer's counterpart to the coach's [assistant connector](assistant-connector.md), and is built the same way: every tool is carried out by the public API's own routes, so a booking made in the chat is the booking the page would have made.

---

## Turning it on

1. Set `ANTHROPIC_API_KEY` in Netlify's environment variables. Without it the chat answers "not available". One key pays for every business's chat.
2. In Clarity: **Settings › Chat assistant**. Tick **Show the chat assistant on the site**, and save.

The same tab holds the greeting and **What it should know**: free text for anything a customer might ask that Clarity does not already hold (parking, what to bring, the cancellation policy).

These are the business's own setting (`chatAssistantJson`, read by `settings.mts`), not part of the site's document: nothing here is drafted or published, and Save is when it takes effect. The public page is told only whether to show the bubble and how it says hello.

It is off for every business until its coach turns it on. Clarity's own sites never show it.

## Trying it

The right-hand side of the tab is the assistant itself. It is the same `POST /api/chat` with `preview: true`, which answers a signed-in admin of the business:

- whether or not the bubble is switched on;
- from the notes as they are on screen (sent as `notes`), saved or not.

Everything else is the real thing: the same tools, ceilings and usage count. A lesson booked, moved or cancelled in the try-out is a real one.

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
| `search_reading` | no | Searches the business's articles and private reading. Only offered when there is something to search |

The business's name, locations, coaches, public lesson types and prices, and the coach's notes are given to it with every message, so it needs no tool to answer "how much is a lesson".

It speaks as the business ("we", "our"), never about "the business" or where an answer came from, and it answers the question asked in a sentence or two rather than everything it knows. Free times come back with the location they are at.

### Pages of the site

The titles and addresses of the site's published pages (in the menu or not) are given to it too, so it can point to one: for something the chat cannot do itself, like booking at a venue that is not one of Clarity's locations and is booked through a widget embedded on a page. In the chat a link to a page of the site reads as the page's title and opens that page in a pop-up over the one being read, without its header and footer, so the conversation stays open. Any other link opens in a new tab.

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

## Questions about playing better

The assistant does not give advice of its own. It answers from what the business has written, and always ends by saying a lesson is the best way to get the right answer, with an offer to look at free times. With nothing to answer from, that is the whole answer.

What it can search (`reading.mts`):

- **Published articles.** Every published page of kind *article*, read from the site as it is published now. Nothing to set up. An answer gives the article's title and its link.
- **Private reading.** A book or handout the coach uploads under **Chat assistant › Private reading** (Word, EPUB or plain text; up to 5 documents of 1,500,000 characters each). The file is read in the coach's browser and only its words are stored (`chat_documents`); they are never sent to a browser again. It is not part of the site's draft: it is the assistant's to read as soon as it is added. Each document can carry a link to where it is sold.

The search is a plain word match, not a language model: each source is cut into passages of about 900 characters, and the three that share the question's rarer words come back. It costs nothing and works in any language.

The assistant is told never to quote private reading, list its contents or summarise a chapter, and to answer in two to four sentences. That makes pulling a book out of it slow and unrewarding; with the message ceilings below it cannot be made impossible.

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
