import { optixAdapter } from "./providers/optix.mts";
import type {
  ConnectionSpec,
  IntegrationAudience,
  IntegrationDescriptor,
  IntegrationId,
} from "./types.mts";

/**
 * Every integration Clarity has code for.
 *
 * Five of these six had no screen at all before this file. They were
 * environment variables, set by editing Netlify and redeploying, with nothing
 * anywhere saying whether they were configured, working, or subtly wrong. Optix
 * got a screen because it broke often enough to earn one; the other five break
 * quietly, which is worse.
 *
 * A descriptor here does NOT mean an adapter exists. Only Optix sends events
 * Clarity has to interpret; the rest are outbound, and an integration with
 * nothing to normalise is still a complete integration. That is the whole
 * reason this is a separate list from the adapter registry.
 */

/**
 * Stripe: a business's own Stripe account, for invoice payments.
 *
 * This is the "own Stripe" route: the business signs in (Connect) and the
 * money lands there. The till and the player portal need Clarity Pay instead,
 * which is set up from Billing settings, not here. Clarity's platform key and its one Connect webhook are set once in
 * Netlify, never per business -- see _shared/stripe.mts.
 */
const stripe: IntegrationDescriptor = {
  id: "stripe",
  label: "Stripe",
  audience: "integration",
  category: "payments",
  caveat: "A sandbox connects in Stripe's test mode, so it takes no real money.",
  summary: "Invoice payments into a Stripe account you already have, and your Stripe invoices and charges in Billing. For the till and player portal, use Clarity Pay in Billing settings.",
  connections: [
    {
      kind: "oauth2",
      title: "Stripe account",
      summary: "One sign-in. Invoice payments go straight to your own Stripe account.",
      connectPath: "/api/stripe-connect/connect",
      operations: [
        { id: "checkout.session", label: "Open a hosted checkout for an invoice" },
        { id: "payment_link", label: "Add a payment link to an invoice" },
        { id: "invoices.read", label: "Read your invoices and charges into Billing" },
      ],
      fields: [
        {
          key: "__connect",
          type: "oauth",
          label: "Connection",
          help: "Sign in to the Stripe account your clients' payments should go to.",
          required: false,
        },
      ],
    },
  ],
};

/** Akahu: the bank feed behind expense reconciliation. */
const akahu: IntegrationDescriptor = {
  id: "akahu",
  label: "Akahu",
  audience: "integration",
  category: "accounting",
  summary: "Reads your bank transactions so expenses and payments can be reconciled.",
  docsUrl: "https://developers.akahu.nz",
  connections: [
    {
      kind: "api-key-pair",
      title: "API tokens",
      summary: "Two tokens: one identifies the app, one the connected bank account.",
      transport: "rest",
      operations: [
        { id: "transactions", label: "List transactions" },
        { id: "accounts", label: "List accounts" },
      ],
      fields: [
        {
          key: "AKAHU_APP_TOKEN",
          type: "secret",
          label: "App token",
          help: "Akahu › My Apps › your app › App ID token. Identifies Clarity, not your bank account — starts app_token_.",
          required: true,
        },
        {
          key: "AKAHU_USER_TOKEN",
          type: "secret",
          label: "User token",
          help: "Issued when you connect a bank account. Identifies whose transactions are being read, so revoking it stops the feed without touching the app.",
          required: true,
        },
      ],
    },
  ],
};

/**
 * Stripe, read-only, for accounting.
 *
 * Nothing to do with taking payments. A business on Clarity Pay may still have
 * a Stripe account of its own that pays into the same bank. Each payout lands
 * as one lump with Stripe's fees already taken out, so the bank feed alone
 * cannot say what was sold or what it cost. This reads what each payout was
 * made of (see _shared/stripe-payouts.mts).
 *
 * A restricted key rather than a sign-in, on purpose: a key that can only read
 * cannot charge anyone, so this connection can never be mistaken for the one
 * payments go through (the `stripe` entry below, and Clarity Pay).
 */
const stripeAccounting: IntegrationDescriptor = {
  id: "stripe-accounting",
  label: "Stripe (accounting)",
  audience: "integration",
  category: "accounting",
  summary: "Reads your own Stripe account's payouts, so a report can show sales before fees. It never takes a payment.",
  docsUrl: "https://dashboard.stripe.com/apikeys",
  connections: [
    {
      kind: "api-token",
      title: "Read-only key",
      summary: "A restricted key that can read payouts and nothing else.",
      transport: "rest",
      operations: [
        { id: "payouts", label: "List payouts" },
        { id: "balance_transactions", label: "List what each payout was made of" },
      ],
      fields: [
        {
          key: "STRIPE_ACCOUNTING_KEY",
          type: "secret",
          label: "Restricted key",
          help: "Stripe › Developers › API keys › Create restricted key. Give it Read on Payouts and on Balance, and nothing else — starts rk_live_. Without it reports show Stripe payouts as the amount that landed, after fees.",
          required: true,
        },
      ],
    },
  ],
};

/** Resend: every email Clarity sends. */
const resend: IntegrationDescriptor = {
  id: "resend",
  label: "Resend",
  audience: "admin",
  category: "email",
  summary: "Sends booking confirmations, reminders and invoices.",
  docsUrl: "https://resend.com/api-keys",
  connections: [
    {
      kind: "api-token",
      title: "API",
      summary: "What we send Resend.",
      transport: "rest",
      operations: [{ id: "emails.send", label: "Send an email" }],
      fields: [
        {
          key: "RESEND_API_KEY",
          type: "secret",
          label: "API key",
          help: "Resend › API Keys. Without it every notification silently does not send — the booking still works, the email just never arrives.",
          required: true,
        },
        {
          key: "CLARITY_EMAIL_FROM",
          type: "text",
          label: "From address",
          help: "Must be on a domain verified in Resend. Unset falls back to onboarding@resend.dev, which sends but looks like it came from nobody.",
          required: false,
        },
        {
          key: "NOTIFICATION_REPLY_TO",
          type: "text",
          label: "Reply-to address",
          help: "Where a client's reply goes. Usually your own inbox rather than the sending domain. Falls back to RESEND_FROM_EMAIL.",
          required: false,
        },
      ],
    },
  ],
};

/**
 * Clarity Caddy: the sibling app.
 *
 * The one member of `service-link`, and on probation for exactly that reason —
 * if nothing else ever links to a peer service this should collapse into
 * api-token, which is nearly what it is. Kept separate for now because the
 * secret is shared rather than issued: both ends hold the same string, which
 * is a different failure mode from a revocable token.
 */
const caddy: IntegrationDescriptor = {
  id: "caddy",
  label: "Clarity Caddy",
  audience: "admin",
  category: "clarity-apps",
  summary: "Links a coach's player profiles to the Caddy app.",
  connections: [
    {
      kind: "service-link",
      title: "Service link",
      summary: "A shared secret between two apps we both own.",
      transport: "rest",
      operations: [{ id: "profile.link", label: "Link a player profile" }],
      fields: [
        {
          key: "CLARITY_CADDY_URL",
          type: "url",
          label: "Caddy URL",
          help: "The default is correct unless Caddy has moved.",
          required: false,
          defaultValue: "https://caddy.claritygolf.app",
        },
        {
          key: "CLARITY_SERVICE_SECRET",
          type: "secret",
          label: "Shared secret",
          help: "The same string must be set on both ends. Shared rather than issued, so rotating it means changing two places at once or the link drops.",
          required: true,
        },
        {
          key: "CLARITY_CADDY_COACH_ACCOUNT_ID",
          type: "text",
          label: "Coach account ID",
          help: "Which Caddy account this workspace's profiles belong to. Optional — caddyConfigured() checks only the secret and the URL.",
          required: false,
        },
        {
          key: "CLARITY_CADDY_COACH_EMAIL",
          type: "text",
          label: "Coach email",
          help: "The identity Caddy recognises on the far side.",
          required: false,
        },
      ],
    },
  ],
};

/**
 * Google, as two separate sign-ins.
 *
 * The calendar is a coach's own diary, connected by that coach (or the owner
 * on their behalf) from their coach profile, because they want their lessons
 * in it — an integration, one per coach. Drive is where Clarity keeps lesson
 * video, which is the business's storage decision — admin, one per business.
 *
 * They used to be one grant listed twice. That meant one scope list, and a
 * narrower re-consent for one product silently narrowed the other: the
 * calendar sync failed for exactly that reason while every screen said the
 * scope was present. It also could not work once each coach has a calendar.
 */
const googleCalendarConnection: ConnectionSpec = {
  kind: "oauth2",
  title: "Google account",
  summary: "Each coach signs in with their own Google account, from their coach profile.",
  connectPath: "/api/google-calendar/connect",
  // Signing in is the whole setup. The OAuth client ID and secret are
  // Clarity's own app, set once in Netlify for every business (see
  // clarity-cloud-google-config.mts) — nothing a coach has or should paste.
  fields: [
    {
      key: "__connect",
      type: "oauth",
      label: "Connection",
      help: "Sign in with the Google account whose calendar your lessons should go in.",
      required: false,
    },
  ],
};

const googleDriveConnection: ConnectionSpec = {
  kind: "oauth2",
  title: "Google account",
  summary: "One sign-in for the business, with permission to keep files Clarity creates.",
  connectPath: "/api/google-drive/connect",
  fields: [
    {
      key: "__connect",
      type: "oauth",
      label: "Connection",
      help: "Sign in with the Google account whose Drive should hold lesson video.",
      required: false,
    },
  ],
};

const googleCalendar: IntegrationDescriptor = {
  id: "google-calendar",
  label: "Google Calendar",
  audience: "integration",
  category: "calendar",
  summary: "Puts your lessons in your own diary, and keeps them in step.",
  connections: [googleCalendarConnection],
};

const googleDrive: IntegrationDescriptor = {
  id: "google-drive",
  label: "Google Drive",
  audience: "admin",
  category: "storage",
  summary: "Where lesson video is kept once it leaves the browser.",
  connections: [googleDriveConnection],
};

const CATALOGUE: IntegrationDescriptor[] = [
  optixAdapter.descriptor,
  googleCalendar,
  akahu,
  stripeAccounting,
  googleDrive,
  stripe,
  resend,
  caddy,
];

export function integrationsFor(audience: IntegrationAudience): IntegrationDescriptor[] {
  return CATALOGUE.filter((entry) => entry.audience === audience);
}

export function allIntegrations(): IntegrationDescriptor[] {
  return CATALOGUE;
}

export function integrationById(id: unknown): IntegrationDescriptor | null {
  return CATALOGUE.find((entry) => entry.id === id) ?? null;
}

export function isIntegrationId(value: unknown): value is IntegrationId {
  return CATALOGUE.some((entry) => entry.id === value);
}
