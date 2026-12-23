# Help index: questions, keywords and the setup guide

**Status:** list for review, nothing built
**Date:** 23 Dec 2026
**Scope:** the coach app (`source/src`). The player portal is not covered.

This is the content the help search will be built from: what people are likely
to type, which help topic each question should land on, and the words that get
it there. It also sets out the guided setup for a new business.

Everything here was read from the code, not tried in the running app. The words
Lesson, Coach, Player and Bay are the golf defaults; the built version uses
whatever the business calls them (Treatment, Stylist, Client, Room).

---

## 1. How a question finds its topic

1. The question is lower-cased and the filler is dropped ("how do I", "can I",
   "where is", "my", "a", "the").
2. What is left is compared with each topic's **keywords** and title. Close
   spellings count ("vouchar", "avalability"), and so do word endings
   ("refunding", "refunds").
3. Topics are ranked by how many words hit. The best few are shown, so a
   question never has to match exactly: it lands on the nearest topics.
4. Topics the business cannot use (feature off, plan too small, not an admin)
   are left out of the results.
5. If nothing scores, the search says so and offers the setup guide and the
   list of areas, rather than guessing.

The "People ask" column below becomes a test: each of those phrasings must rank
its topic first. Adding a phrasing that fails is how the keywords get better.

Some words mean different things to different people. These are sent to more
than one topic on purpose:

| Word typed | Shown |
|---|---|
| terminal, card reader, eftpos machine | Tap to Pay, Eftpos as a payment method, and (last) Clarity Terminal, which is the bay camera link and not a card machine |
| coupon | Gift vouchers, and Discount codes (invoices only) |
| client / player / customer / member | Clients and Player Profiles are two screens; both are indexed under all four words |
| profile | Coach profile, client profile, Player Profiles, business details |
| notifications | Messages clients get, and alerts the coach gets |
| integrations / connect / link | Email, Google Calendar, Clarity Pay, bank feed, Integrations list |
| block | Block out time on the calendar, and Practice blocks |
| pass / package / credits / prepaid | Passes, Bundles, Memberships |

---

## 2. The setup guide lives on the Business Hub

The Business Hub is where the tutorial prompts live. It is already the app's
map of setup jobs, and it is the first thing in the sidebar, so a new owner
lands next to the things they have not done yet. The help search points at the
same steps; it does not keep a second copy.

What the research says a setup guide should be: short, aimed at the first real
win, skippable, and able to be left and picked up again. Square, Acuity and
Shore all run the same order: who you are, what you sell and when, a test
booking, share the link, then payments. Extras are held back until after the
first win.

For Clarity the first win is **a customer can book a lesson**.

### How the welcome cards behave

- A **Welcome** band sits at the top of the Hub, above the existing cards,
  with a line of progress ("3 of 6 done: you are nearly bookable").
- Each prompt is a card: a friendly title, one line on why it matters, and one
  button that opens the real screen. "Welcome. Add yourself as a coach so
  people have someone to book." "Take cards at the counter: set up Clarity
  Pay." "Add your first product."
- A card ticks itself off when the app can see the job is done. Nobody marks
  their own homework.
- A card that depends on something else says so and offers that step instead:
  "Needs a coach first" (see section 3).
- Only cards that apply are shown: nothing about Sell on a plan without it,
  nothing admin-only for a coach who is not an admin.
- Every card has **Not now**. Skipped cards fold into a "Later" row rather
  than vanishing, and the band goes away once Track A is done and the rest are
  done or skipped. It can be reopened from Help.
- Existing Hub cards keep their job (showing "Not set" and linking to the
  setting). The welcome cards are the same links, put in order.
- A coach who is not an admin sees a short version on their profile: photo and
  bio, their hours, Google Calendar.

### Track A: Get bookable (everyone, in this order)

| # | Welcome card | Goes to | Needs first | Done when |
|---|---|---|---|---|
| A1 | Add yourself as a coach | Settings › Business › Coaches | nothing | At least one active coach |
| A2 | Name your location (or mark it online / at the customer's) | Settings › Business › Locations | nothing | The location has a name |
| A3 | Set your weekly hours | Settings › Booking › Availability | A1 | Any open hours for a coach |
| A4 | Add your first lesson type, with a price | Settings › Lesson types | A1 | One active, public lesson type |
| A5 | Make a test booking | Calendar, click an empty time | A3, A4 | One booking exists |
| A6 | Share your booking page | Settings › Booking › Booking page | A3, A4 | Link copied or page opened |

### Track B: Make it yours (recommended, any order)

| # | Welcome card | Goes to | Needs first | Done when |
|---|---|---|---|---|
| B1 | Check country, currency and tax | Settings › Account › Country & region | nothing | Viewed and saved once |
| B2 | Add your business name, logo and colours | Settings › Business › Business branding | nothing | Logo or business name set |
| B3 | Fill out your profile (photo, bio, phone) | Business Hub › your profile | A1 | Photo or bio set |
| B4 | Set who emails come from and where replies go | Settings › Email / SMS › Sender & delivery | nothing | Sender name and reply-to set |
| B5 | Send yourself a test email | Same place, Send Test Email | B4 | Test sent |
| B6 | Turn on lesson reminders | Settings › Email / SMS › What sends | nothing | Reminder on |
| B7 | Read through the message wording | Settings › Notifications › Templates | nothing | Opened once |
| B8 | Get booking alerts on this device | Settings › Notifications › Browser notifications | iPhone: add Clarity to the home screen | On for this device |
| B9 | Connect your calendar (Google) | Settings › Booking › Google Calendar | A1 | Connected |
| B10 | Bring in your client list | Clients › Import | nothing | Any client exists |

### Track C: Take money (only when the plan includes Sell and Billing)

| # | Welcome card | Goes to | Needs first | Done when |
|---|---|---|---|---|
| C1 | Set invoice numbering, tax number and payment instructions | Billing › Settings › Defaults for new invoices | B1 | Saved once |
| C2 | Set up Clarity Pay to take cards | Billing › Settings › Card payments | nothing | Clarity Pay is on |
| C3 | Add your first product | Billing › Products › New Product | nothing | One product exists |
| C4 | Tour the Sell screen and ring up a first sale | Sell | A4 or C3 | One sale recorded |
| C5 | Take payment for a lesson from the calendar | Calendar › a lesson › Checkout | A5 | One lesson paid |
| C6 | Set up Tap to Pay on your phone | Billing › Settings › Tap to Pay | C2, and the staff app | Phone set up |
| C7 | Create a pass | Billing › Passes › Create or Edit Passes | A4 | One pass type exists |
| C8 | Create a gift voucher | Billing › Vouchers › Create or Edit Vouchers | nothing | One voucher product exists |

Lesson types appear on the Sell screen by themselves, so C4 works straight
after Track A. Cash and Eftpos sales work from day one; only card, QR and tap
need C2.

### Track D: Later, when you want it

Website, chat assistant, online shop, memberships, rewards, bundles, bank feed,
player portal access, video storage. These show in the "Later" row as one-line
cards, so a new user knows they exist without being walked through them.

---

## 3. "You need this before that"

Every place the app needs one thing before another. Today most of these end in
a line of text, an empty screen or a button that is not there. Each one should
instead send the user to the thing that is missing.

Three treatments, used the same way everywhere:

- **Button in the message.** Where the app already says "X first", the message
  gets a button that opens X.
- **Banner on the screen.** While a screen cannot do its job, a banner at the
  top says why and links to the fix. It goes away by itself.
- **Hub card and help topic.** The welcome card shows "Needs X first", and the
  help topic lists the same thing above its steps.

All three read **one shared list of checks** (has a coach, has hours, Clarity
Pay is on, bank feed connected and so on), so a banner, a card and a help topic
can never disagree about what is missing.

### 3.1 Getting bookable

| To do this | You need first | Today | Should do |
|---|---|---|---|
| Save a lesson type | A coach | Error: "Choose at least one coach for this lesson type." | Button: Add a coach. Banner on Lesson types while there are no coaches |
| Save a lesson type | A location to offer it at | Error: "Choose at least one location…" | Button: Locations |
| Make a lesson type public | It is on a booking screen | Error text | Leave as is: fixed on the same form |
| Make a booking on the calendar | A lesson type | "Add a lesson type first." | Button: Add a lesson type |
| Customers see times to book | Hours set for a coach (all closed to begin with) | Booking page shows no times, no reason given | Banner on Booking page and on Availability: "Nobody can book yet: no hours set" |
| Customers see times to book | A public lesson type, with a coach who works at that location | "No active coaches are assigned to this location yet." | Banner on Booking page naming which piece is missing, with a link |
| Share the booking link | All of Track A | Link can be copied while the page is empty | Banner beside the link: "This page has nothing to book yet" |
| Add a second coach or location | A plan that allows it | Not confirmed how the limit shows | Say the limit and who to contact |
| See a coach's or a location's own calendar | Admin, and for locations a plan that includes it | Tabs are not shown | Help topic says so |
| Remove a group session | Attendees moved or cancelled | Message says so | Leave as is |
| Archive a location | Another active location | "Keep at least one active location." | Leave as is |
| Put a bay on a booking | Bays switched on, and usually a connected bay system | Panel is missing | Help topic links to Settings › Booking › Bay & room system |

### 3.2 Calendar connections

| To do this | You need first | Today | Should do |
|---|---|---|---|
| Connect Google Calendar from the Hub | Your own coach profile | The card may not show for an owner with no profile | Welcome card B9 depends on A1 |
| Choose which Google calendars to use | Google connected | "Connect Google Calendar to choose calendars." | Button: Connect Google |
| See Google events on the Clarity calendar | Connected, plus an import rule | "No import rules yet, so nothing from Google appears…" | Banner on the calendar panel straight after connecting. This is the step people will miss |
| Connect Google at all | Clarity's own Google setup | "Needs OAuth credentials" | Say "Contact Clarity": the user cannot fix it |

### 3.3 Clients, portal and video

| To do this | You need first | Today | Should do |
|---|---|---|---|
| Give or sell someone a pass | They are a saved client, not only a name on a booking | "Save this booking contact as a client" | Button does the save, then carries on |
| Create a pass | A lesson type for it to cover | "No services to cover yet." | Button: Add a lesson type |
| Give portal access | The client has an email | Not confirmed how it shows | Button: Add their email |
| Portal invite arrives by email | Email working (B4, B5) | Link is copied for you instead | Say why, link to Sender & delivery |
| Send a swing review to a player | Portal access | "Give this player portal access first…" | Button: Give portal access |
| Send a video to a player | Portal access, and Clarity Cloud | Same message | Buttons for each missing piece |
| Save a video | Somewhere to keep it: a library folder or Clarity Cloud | "Clarity Cloud isn't connected. Choose a folder…" | Button: Video storage |
| See videos from other devices | Clarity Cloud | "Connect Clarity Cloud to see transfers…" | Button: Video storage |
| Write a note on a booking | The booking has a name or email | Message says so | Leave as is |
| Sync a player's bag | A Clarity Caddy account | "No Clarity Caddy account yet." | Help topic explains; the button there does nothing today (section 6) |
| Rewards counting lessons | Lessons marked Completed | Nothing says so | Note on the Rewards screen and in the topic |

### 3.4 Money

| To do this | You need first | Today | Should do |
|---|---|---|---|
| See Sell and Billing at all | A plan and business type that include them | Menu items are not there | Help topic: "Not on your plan", contact Clarity |
| Use the Sell screen | A lesson type or a product (Custom works with neither) | "Nothing here… add items under Billing > Products > New Product" | Make that a button, and add one for Lesson types |
| Take a card, QR or Afterpay at the till | Clarity Pay | "Clarity Pay isn't set up" | Button: Set up Clarity Pay. Welcome card C2 |
| Tap to Pay | Clarity Pay approved, the staff app, a supported phone, and on iPhone Apple's terms | The card is empty in a browser | Say which of the four is missing, one at a time |
| Take orders in the online shop | Clarity Pay | "Card payments are not set up yet: connect Clarity Pay…" | Button |
| Have anything in the online shop | Items ticked "Show on your website store"; a digital product needs its file | Empty shop | Banner on Online shop: "Nothing is ticked to sell online" |
| Let players buy in the portal, or join a membership online | Clarity Pay | Message says so | Button |
| Bill members' cards automatically | Clarity Pay | "Automatic card billing needs Clarity Pay (Billing › Settings)…" | Make the path a button |
| Take till or portal payments with your own Stripe | Clarity Pay as well: own Stripe covers invoices only | Message says so | Leave, add a button |
| Sell a package or invoice a sale at the till | A customer on the sale | "Add the customer first…" | Put the cursor in the customer box |
| Pay for a lesson with a pass | Start from the lesson's Checkout, and the client holds a pass that covers it | Pass is not offered on Sell | Help topic and a note on Sell: "Paying with a pass? Open the lesson" |
| Invoice a sale that has a voucher on it | Take the voucher off | "Remove the coupon first…" | Leave as is |
| Invoice lessons | The lesson is marked Completed | "No completed bookings yet. Mark a lesson completed…" | Button: Open the calendar |
| Put a pay-by-card link on an invoice | Card payments connected | Box is not ticked | Note under the box with a link |
| Show bank details on an invoice | A screen that does not exist yet | Hub says "Bank account: Not set" with nowhere to set it | Fix first (section 6). Until then: Payment instructions |
| Match bank money, auto approve, Check records | A bank feed | Lists are empty | Banner: "Connect your bank" (or use CSV import for expenses) |
| See payout detail in reports | Stripe (accounting) connected | Message says so | Button: Integrations |
| Find vouchers sold through Stripe or Squarespace | A Stripe connection | Empty | Banner with a link |
| Send a quote from a lead | Billing | Not confirmed how it shows without Billing | Hide the button or say why |
| Invoice a hire booking | Billing | Same | Same |
| Cancel a paid hire | Refund it in Billing first | Message says so | Button: Transaction History |
| Get passes back after a refund | Void them on the client's Passes tab: a refund leaves them | Nothing says so | Say it in the refund confirmation, with a link to the client |
| Choose dashboard charts | Something switched on to chart | "Switch something on first…" | Leave as is |

### 3.5 Website and alerts

| To do this | You need first | Today | Should do |
|---|---|---|---|
| Show the chat assistant | A published website | Not confirmed | Banner on Chat assistant: "Your site is not public yet" |
| Get enquiries in Leads from the web | A published website with a contact form | "No leads yet. Messages from your website's contact form arrive here…" | Add a button: Website |
| Use your own domain | The site published, and DNS changed at your domain company | Steps on screen | Help topic walks through it |
| Alerts on an iPhone or iPad | Clarity added to the home screen | "On iPhone and iPad, add Clarity to the home screen first…" | Show the two taps to do it |
| Alerts on any device | Turned on once per device, by an admin | Easy to miss | Welcome card B8 is per device |
| Clients get a reminder | Reminders switched on: they start off | Nothing says so | Welcome card B6 |

---

## 4. Topics and the questions that lead to them

"Goes to" is where **Take me there** lands. "Admin" means only an owner sees
the topic. "Billing" means the plan and business type must include Sell and
Billing.

### 4.1 Getting started

| Topic | Goes to | Keywords | People ask |
|---|---|---|---|
| Setup guide | Business Hub › Welcome | start, setup, set up, begin, new, first, tutorial, guide, onboarding, checklist | "where do I start" · "how do I set this up" · "what do I do first" |
| Why can't customers book yet | Business Hub › Welcome, Track A | can't book, no times, nothing showing, empty, not working, booking page blank | "my booking page shows no times" · "why can't anyone book" |
| Find your way around | Business Hub | where, find, menu, navigate, hub, overview | "where is everything" · "what is the business hub" |
| Change business type and wording | Settings › Business › Business type and terminology (admin) | business type, industry, wording, terminology, rename, lesson, treatment, coach, stylist | "it says lessons but I do treatments" · "change coach to trainer" |
| Language | Settings › Account › Language (admin) | language, translate, english, español, deutsch | "change the language" |
| Country, currency and tax | Settings › Account › Country & region (admin) | country, region, currency, dollars, time zone, tax, GST, VAT, tax rate, inclusive | "change currency" · "set my GST rate" · "wrong time zone" |
| Change my password | Settings › Account › Account (admin) | password, login, sign in, security | "change my password" · "forgot password" |
| My plan and limits | Settings › Account › Account (admin) | plan, subscription, upgrade, limit, trial, usage | "what plan am I on" · "why can't I add another coach" |
| Try things safely | Settings › Sandbox (admin) | sandbox, test, demo, practice copy, try | "can I test without breaking anything" |

### 4.2 Coaches, locations and hours

| Topic | Goes to | Keywords | People ask |
|---|---|---|---|
| Add a coach | Settings › Business › Coaches (admin) | add coach, staff, team, employee, instructor, new coach | "add a staff member" · "add another coach" |
| Edit, archive or remove a coach | Settings › Business › Coaches (admin) | remove coach, archive, delete staff, left, inactive | "a coach has left" · "remove staff" |
| Fill out my coach profile | Business Hub › your profile | profile, photo, bio, about me, picture, public name | "add my photo" · "edit my bio" · "fill out my profile" |
| Add or edit a location | Settings › Business › Locations (admin) | location, address, venue, studio, online, mobile, map, arrival notes | "add a second location" · "I work at the customer's house" · "change my address" |
| Bays and rooms | Settings › Business › Locations (admin) | bay, room, resource, simulator, court, chair | "add a bay" · "how many rooms" |
| Set my working hours | Settings › Booking › Availability | hours, availability, open, closed, schedule, working days, roster | "change my hours" · "I don't work Mondays" · "set opening times" |
| Copy hours from another coach | Settings › Booking › Availability | copy hours, same hours | "give a new coach the same hours" |
| Connect a bay booking system | Settings › Booking › Bay & room system (admin) | optix, bay system, room system, external booking, webhook | "link my bay booking software" |

### 4.3 Lesson types (services)

| Topic | Goes to | Keywords | People ask |
|---|---|---|---|
| Add a lesson type | Settings › Lesson types | add service, lesson type, new lesson, price, duration, length, offer | "add a service" · "create a 30 minute lesson" · "input my services" |
| Change a price or length | Settings › Lesson types | price, cost, rate, fee, duration, edit lesson | "put my prices up" · "change lesson length" |
| Hide a lesson type from the public | Settings › Lesson types | hide, private, admin only, public, not bookable | "stop people booking this online" |
| Choose which coaches and locations offer it | Settings › Lesson types | assign coach, which coach, location, who teaches | "this coach doesn't teach juniors" |
| Group lessons and classes | Settings › Lesson types | group, class, clinic, capacity, spaces, recurring schedule, weekly class | "set up a weekly group class" · "max 6 people" |
| Video review as a service | Settings › Lesson types | video review, online lesson, swing review service | "sell an online swing review" |
| Colour on the calendar | Settings › Lesson types | colour, color | "change the colour of a lesson" |

### 4.4 Calendar and bookings

| Topic | Goes to | Keywords | People ask |
|---|---|---|---|
| Make a booking | Calendar | book, booking, appointment, add lesson, new booking, schedule | "book a lesson" · "add an appointment" · "book someone in" |
| Book a new or an existing client | Calendar | new client booking, existing client, find client | "book someone who isn't in the system" |
| Move or reschedule | Calendar | move, reschedule, change time, drag, different day | "move a booking" · "change the time" |
| Change length or lesson type | Calendar | longer, shorter, extend, change type | "make it an hour instead" |
| Cancel a booking | Calendar | cancel, delete booking, remove, no longer coming | "cancel a lesson" · "delete an appointment" |
| Mark completed or no-show | Calendar | complete, completed, done, no show, didn't turn up, status | "mark a lesson done" · "client didn't show" |
| Block out time | Calendar | block, time off, holiday, lunch, break, unavailable, personal time, day off | "block out an afternoon" · "I'm on holiday next week" · "add a lunch break" |
| Book inside blocked time | Calendar | override, book over block | "squeeze someone into my lunch" |
| Book the next lesson | Calendar | book next, rebook, follow up, next appointment | "rebook the same client" |
| Run a group session | Calendar | group, class, attendees, add person, cancel session | "add someone to a class" · "cancel this week's clinic" |
| Day and week view, other calendars | Calendar | view, week, day, coach calendar, location calendar, all | "see one coach's diary" · "switch to day view" |
| Resend a confirmation | Calendar | resend, confirmation, didn't get email | "client didn't get their confirmation" |
| Lesson note on a booking | Calendar | note, lesson note, dictate | "write notes after a lesson" |
| Today on a phone | Today | today, phone, mobile, my day | "what's on today" |

### 4.5 Booking page and online booking

| Topic | Goes to | Keywords | People ask |
|---|---|---|---|
| Get my booking link | Settings › Booking › Booking page | link, URL, share, booking page, online booking, send to clients | "where's my booking link" · "how do clients book online" |
| Put booking on my own website | Settings › Booking › Booking page | embed, iframe, widget, squarespace, wix, wordpress, my website | "add booking to my website" · "embed code" |
| Minimum notice | Settings › Booking › Booking page | notice, last minute, same day, lead time, hours before | "stop same-day bookings" |
| Separate booking screens | Settings › Booking › Booking page | booking screen, group lessons page, private lessons page | "a page with only group lessons" |
| Preview what customers see | Settings › Booking › Booking page | preview, test booking, customer view | "what does my booking page look like" |

### 4.6 Clients and player profiles

| Topic | Goes to | Keywords | People ask |
|---|---|---|---|
| Add a client | Clients | add client, new client, customer, player, contact | "add a customer" · "new player" |
| Import clients from a spreadsheet | Clients | import, CSV, spreadsheet, excel, upload, bulk, migrate, bring over | "import my client list" · "move from my old system" |
| Merge duplicate clients | Clients | merge, duplicate, same person twice, combine | "I have the same client twice" |
| A client's history | Clients | history, bookings, past lessons, emails sent, transactions | "see what a client has paid" · "what emails did they get" |
| Delete a client | Clients (admin) | delete client, remove, erase | "delete a customer" |
| People from a connected system | Clients | external bookings, optix, move to clients | "why is this person in a separate list" |
| What Player Profiles is for | Player Profiles | player profile, coaching record, difference, clients vs players | "what's the difference between clients and player profiles" |
| Lesson notes | Player Profiles | notes, lesson notes, coaching notes, dictate | "where do I write lesson notes" |
| Practice plans | Player Profiles | practice, drill, homework, assign, exercises, block | "give a player homework" |
| Practice block types | Settings › Practice | practice blocks, block types, favourites | "set up my standard drills" |
| The bag | Player Profiles | bag, clubs, distances, carry, caddy | "record a player's club distances" |
| Give portal access | Player Profiles | portal, invite, player login, access, app, password | "invite a client to the portal" · "player can't log in" |

### 4.7 Messages and alerts

| Topic | Goes to | Keywords | People ask |
|---|---|---|---|
| Set who emails come from | Settings › Email / SMS › Sender & delivery (admin) | email, link email, connect email, sender, from name, reply-to, gmail, outlook | "link my email" · "emails come from the wrong name" · "where do replies go" |
| Send a test email | Settings › Email / SMS › Sender & delivery (admin) | test email, check email, emails not arriving | "are my emails working" |
| Choose which emails send | Settings › Email / SMS › What sends (admin) | which emails, stop emails, turn off, confirmation, coach email | "stop emailing me every booking" |
| Reminders | Settings › Email / SMS › What sends (admin) | reminder, remind, day before, hours before | "send a reminder the day before" |
| Change the wording of messages | Settings › Notifications › Templates (admin) | wording, template, message text, subject, confirmation email, customise | "change what the confirmation says" |
| Booking alerts on this device | Settings › Notifications (admin) | alert, push, notify me, browser notification, phone notification, ping | "tell me when someone books" |
| Google review link | Settings › Email / SMS › Sender & delivery (admin) | review, google review, feedback | "ask clients for a review" |

### 4.8 Google Calendar and other connections

| Topic | Goes to | Keywords | People ask |
|---|---|---|---|
| Connect Google Calendar | Settings › Booking › Google Calendar | google calendar, gcal, sync, connect calendar, link calendar | "sync with my google calendar" · "lessons on my phone calendar" |
| Choose what goes to Google | Settings › Booking › Google Calendar | export, show lessons in google, client details | "hide client names in google" |
| Bring Google events in | Settings › Booking › Google Calendar | import, google events, block from google, personal events | "my google events don't show" |
| See what is connected | Settings › Integrations (admin) | integrations, connected, apps, stripe, akahu, optix | "what have I linked" |
| API keys and webhooks | Settings › API & webhooks (admin) | API, key, webhook, zapier, developer, AI assistant | "connect other software" |

### 4.9 Sell screen (Billing plans)

| Topic | Goes to | Keywords | People ask |
|---|---|---|---|
| Tour of the Sell screen | Sell | sell, till, counter, POS, point of sale, register, checkout | "how does the sell screen work" · "ring up a sale" |
| Sell a product | Sell | sell product, item, scan, barcode, retail | "sell a glove" · "scan a barcode" |
| Take payment for a lesson | Calendar › a lesson › Checkout | pay for lesson, checkout, charge, take payment, paid | "client wants to pay for their lesson" · "mark a lesson paid" |
| Charge for several lessons at once | Sell | unpaid lessons, add all, owes, catch up | "client owes for three lessons" |
| Custom amount | Sell | custom, one-off, other amount | "charge an amount that isn't a product" |
| Discount at the till | Sell | discount, cheaper, price override, mates rates | "give a discount on a sale" |
| Cash and change | Sell | cash, change | "take cash" |
| Put it on account | Sell | on account, pay later, tab, invoice sale | "they'll pay later" |
| Pay with a voucher | Sell | voucher, gift card, redeem, coupon, code | "customer has a gift voucher" |
| Park a sale | Sell | park, hold, come back | "serve someone else mid-sale" |
| Email a receipt | Sell | receipt, email receipt | "send a receipt" |

### 4.10 Card payments (Billing plans)

| Topic | Goes to | Keywords | People ask |
|---|---|---|---|
| Set up card payments | Billing › Settings (admin) | card, clarity pay, stripe, accept cards, online payment, get paid | "take card payments" · "set up payments" |
| Finish Clarity Pay setup | Billing › Settings (admin) | almost there, paused, finish setup, verification | "clarity pay says almost there" |
| Tap to Pay on my phone | Billing › Settings | tap to pay, contactless, tap, phone payment, card reader, terminal, eftpos machine | "take card on my phone" · "do I need a card reader" |
| See my payouts and balance | Billing › Dashboard | payout, balance, when do I get paid, deposit | "where's my money" |
| Payment methods | Billing › Settings | payment method, eftpos, bank transfer, add method | "add bank transfer as a way to pay" |
| Online shop | Billing › Settings | shop, store, sell online, buy online | "sell vouchers on my website" |

### 4.11 Invoices (Billing plans)

| Topic | Goes to | Keywords | People ask |
|---|---|---|---|
| Create an invoice | Billing › New Invoice | invoice, bill, new invoice, charge | "send an invoice" · "bill a client" |
| Invoice completed lessons | Billing › New Invoice | completed lessons, ready to pull, invoice lessons, month end | "invoice the range for this month's lessons" |
| Find, resend or download an invoice | Billing › Invoices | find invoice, resend, PDF, download, copy | "resend an invoice" |
| Mark an invoice paid | Billing › Invoices | mark paid, paid, received | "they paid by bank transfer" |
| Void or delete an invoice | Billing › Invoices | void, delete, cancel invoice, mistake | "I sent the wrong invoice" |
| Invoice numbering, terms and tax number | Billing › Settings | invoice number, prefix, terms, due date, GST number, payment instructions | "change my invoice number" · "add my GST number" |
| Discounts and discount codes | Billing › Settings | discount, percent off, coupon code, promo | "set up a 10% discount" |
| Overdue invoices | Billing › Dashboard | overdue, late, unpaid, chase | "who hasn't paid" |

### 4.12 Products and stock (Billing plans)

| Topic | Goes to | Keywords | People ask |
|---|---|---|---|
| Add a product | Billing › Products › New Product | product, add product, item, stock, inventory, retail | "add a product" · "input my products" |
| Edit or retire a product | Billing › Products › Catalog | edit product, price, retire, remove product | "change a product price" |
| Stock levels | Billing › Products › Catalog | stock, count, low stock, adjust, inventory | "update my stock" |
| Product pictures and options | Billing › Products › New Product | picture, photo, size, option, variant | "add sizes to a glove" |

### 4.13 Passes, vouchers, bundles, memberships, rewards (Billing plans)

| Topic | Goes to | Keywords | People ask |
|---|---|---|---|
| Create a pass | Billing › Passes › Create or Edit Passes | pass, package, lesson pack, credits, prepaid, 5 lessons, concession | "sell a 5 lesson package" · "set up a lesson pack" |
| Give or sell a pass to a client | Billing › Passes › Issue or Redeem Passes | issue pass, give pass, sell package | "add a package to a client" |
| Use a pass to pay for a lesson | Calendar › a lesson › Checkout | use pass, redeem, credit, pay with pass | "take a lesson off their package" |
| Fix a pass balance | Clients › a client › Passes | adjust, return credit, wrong balance, void pass | "I used a credit by mistake" |
| Who holds which pass | Billing › Passes › Pass Records | pass records, credits left, expiry, outstanding | "how many lessons has she got left" |
| Create a gift voucher to sell | Billing › Vouchers › Create or Edit Vouchers | voucher, gift card, gift certificate, present | "sell gift vouchers" |
| Issue a voucher by hand | Billing › Vouchers › Issue Voucher | issue voucher, free voucher, prize, raffle | "give someone a voucher" |
| Find or cancel a voucher | Billing › Vouchers › Voucher Records | find voucher, code, lost voucher, cancel voucher, balance | "customer lost their voucher code" |
| Gift card design and email | Billing › Vouchers › Templates | gift card design, voucher email, template | "change how the gift card looks" |
| Bundles | Billing › Bundles | bundle, combo, deal, package with product | "lessons plus a glove for one price" |
| Memberships | Billing › Memberships | membership, monthly, subscription, recurring payment, direct debit | "set up a monthly membership" |
| Rewards | Billing › Rewards | reward, loyalty, free lesson, every 10th | "10th lesson free" |

### 4.14 Money in, money out and reports (Billing plans)

| Topic | Goes to | Keywords | People ask |
|---|---|---|---|
| Refund a sale | Billing › Transaction History | refund, money back, reverse, return | "refund a customer" · "give money back" |
| Find a past sale or receipt | Billing › Transaction History | transaction, history, receipt, past sale, reprint | "find yesterday's sales" |
| Log an expense | Billing › Expenses › Log An Expense | expense, cost, spend, receipt, bill | "record an expense" |
| Import expenses from a bank file | Billing › Expenses › Integrations | CSV, bank export, import expenses, statement | "upload my bank statement" |
| Connect my bank | Settings › Integrations (admin) | bank feed, akahu, connect bank, bank account | "link my bank" |
| Match bank money to invoices | Billing › Income › Money In | money in, match, reconcile, bank payment | "match a bank payment to an invoice" |
| Auto approve | Billing › Expenses › Auto Approve | auto approve, rule, keyword, automatic | "always file this as fuel" |
| Categories | Billing › Expenses › Expense Categories | category, categories | "add an expense category" |
| Reports and exports | Billing › Reports | report, profit, P&L, tax, GST return, export, accountant, end of year | "what did I earn this month" · "something for my accountant" |
| Dashboard charts | Billing › Dashboard | dashboard, charts, graphs, overview | "change my dashboard" |
| A second business name | Billing › Settings | second business, business names, separate books | "I run two businesses" |

### 4.15 Website, chat, leads and hire

| Topic | Goes to | Keywords | People ask |
|---|---|---|---|
| Build my website | Settings › Website (admin) | website, site, web page, template, publish | "make a website" · "publish my site" |
| Use my own domain | Settings › Website (admin) | domain, DNS, .com, web address | "use my own web address" |
| Chat assistant | Settings › Chat assistant (admin) | chat, chatbot, assistant, AI | "turn on the website chat" |
| Leads and enquiries | Leads | lead, enquiry, inquiry, contact form, prospect | "where do website enquiries go" |
| Send a quote | Leads | quote, estimate, deposit, proposal | "send a quote" |
| Turn a lead into a booking | Leads | convert, book them in | "book an enquiry in" |
| Hire: add something to rent out | Hire | hire, rent, rental, fleet, equipment | "rent out equipment" |
| Hire: take a hire booking | Hire | hire booking, planner, extras | "book a van out for three days" |
| Hire: share the hire page | Hire | hire page, hire link | "let people book hire online" |

### 4.16 Video and Putting Lab

| Topic | Goes to | Keywords | People ask |
|---|---|---|---|
| Record or add a video | Player Profiles | video, record, film, upload, camera, swing | "record a swing" · "add a video" |
| Analyse a video | Video | draw, lines, angle, compare, slow motion, side by side | "draw on a video" · "compare two swings" |
| Send a video or swing review to a player | Player Profiles | send video, share, swing review, link | "send a video to a client" |
| Where videos are stored | Settings › Integrations › Video storage (admin) | storage, cloud, library, save video, space | "where are my videos saved" |
| Pair a bay camera computer | Settings › Booking › Clarity Terminal | clarity terminal, bay camera, pair, code | "connect the bay computer" |
| Putting Lab | Putting Lab | putting, putter, calibration, template | "set up the putting lab" |

### 4.17 Look and feel

| Topic | Goes to | Keywords | People ask |
|---|---|---|---|
| Logo, name and colours | Settings › Business › Business branding (admin) | logo, brand, colours, business name | "add my logo" · "change my business name" |
| Light or dark | Settings › Business › Theme (admin) | dark mode, light mode, theme | "turn on dark mode" |
| Install as an app | No screen: steps only | app, install, home screen, download, iphone, android | "is there an app" · "add to home screen" |

---

## 5. Questions the app cannot answer yet

People will type these on day one. Each needs an honest topic that says so and
points at the nearest thing, rather than no result.

| People ask | What is true today | Help should say |
|---|---|---|
| "Link my Gmail / Outlook" · "send from my own address" | Emails go out from Clarity's address. A business sets its sender name and a reply-to address. | You can't send from your own address. Set your name and reply-to so replies reach you. |
| "Send text reminders" | The SMS settings save, but no code sends a text. | Not available yet. |
| "Add my bank account to invoices" | The screen that edits bank account, address, header and footer is never shown. | Put bank details in Payment instructions for now. |
| "Book the same client every week" | Only group sessions repeat. | Use Book Next after each lesson. |
| "Message a client" | No messaging. Email, Call and Text buttons exist only on Leads. | Not available; "Emails sent" is a log. |
| "Connect a card reader / eftpos machine" | No physical readers. | Use Tap to Pay, or record it as Eftpos. |
| "Refund part of a sale" | Refunds are all or nothing. | Refund in full and ring up the difference. |
| "Refund a paid invoice" | No refund button on invoices. | Open it in Stripe, or void it. |
| "Give a staff member a login" · "make someone an admin" | A coach added in Settings is bookable but has no login. No role editing. | Contact Clarity. |
| "Upgrade my plan" | No upgrade control. | Contact Clarity. |
| "Turn Sell / Hire / Video on" | A live business only changes its business type. | Change business type, or contact Clarity. |
| "Take payment for someone in a group class" | Not found on the group panel. | Needs checking before a topic is written. |

---

## 6. Things worth fixing that this turned up

Not part of the help index, but each one would otherwise be a help topic that
apologises for the app.

1. **Invoice bank details have no screen.** `InvoiceTemplatePanel` is imported
   in `src/App.tsx:671` and never rendered. The Business Hub still shows
   "Bank account: Not set".
2. **"Add Clarity Caddy" does nothing.** The button in
   `src/modules/clients/ClientProfileView.tsx:611` has no click handler.
3. **SMS settings lead nowhere.** Settings and templates exist; nothing sends.
4. **Player Profiles › Passes says "Passes are not built yet"** while passes
   work on the Clients screen.
5. **Products › Orders and Products › Integrations are empty placeholders.**
6. **A new owner may not get a coach profile.** A coach added in Settings gets
   a new id, so the Business Hub may keep showing the plain owner card with no
   profile or Google Calendar card. Read from code, not confirmed.
7. **Some Business Hub cards may vanish for non-golf businesses.** They are
   filed under the business's own word for "Player portal" but the hub only
   draws the section called "Player portal". Read from code, not confirmed.
8. **Settings › Language is in an admin-only tab,** so a non-admin coach cannot
   change their own language.

---

## 7. What the build needs that the app does not have yet

- Links to Leads, Hire, Today, Putting Lab, the Business Hub and Settings
  itself. The existing jump only knows Calendar, Clients, Player Profiles,
  Sell, Billing and Video.
- Links to a fold-out inside Billing › Settings (Card payments, Tap to Pay).
  Today a link can only open Billing › Settings as a whole.
- A link for Settings sections with no group key: the Integrations list and
  Browser notifications.
- The Welcome band on the Business Hub, and one shared list of "is this
  set up yet" checks that the cards, the banners and the help topics all read.
- A role check before linking. A link to a section the user cannot see opens
  an empty panel today.

## Sources for the setup-guide order

- [How to Set Up Square Appointments in 7 Easy Steps](https://fitsmallbusiness.com/how-to-set-up-square-appointments/)
- [Acuity Scheduling Quick Start Guide](https://www.acuityscheduling.com/learn/quick-start-guide-business-services)
- [Shore step-by-step start guide](https://help.shore.com/en/deine-schritt-für-schritt-anleitung-für-einen-erfolgreichen-start)
- [Square: appointment website tips](https://squareup.com/gb/en/the-bottom-line/reaching-customers/appointment-website-tips)
- [ProductLed: 5 best practices for better SaaS user onboarding](https://productled.com/blog/5-best-practices-for-better-saas-user-onboarding)
- [Twine: SaaS customer onboarding process](https://www.twine.net/blog/saas-customer-onboarding-process/)
- [Jotform: SaaS onboarding checklist](https://jotform.com/blog/saas-onboarding-checklist)
