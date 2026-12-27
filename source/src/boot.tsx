// Tokens first: every stylesheet reads --c-*. The app stylesheet itself comes
// in with the shell that draws with it (see appStyles.ts), so the public site
// and the first paint of every page never download it.
import "./tokens.css";
import "./base.css";
import { StrictMode, Suspense, lazy, useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { PublicPage } from "./modules/public-site/PublicSite";
import { Loading } from "./modules/shared/Loading";
import { fetchSession, guestSession, type Session } from "./modules/auth/session";
import { isBookingEmbedMode, isPlayerBookingMode, isReviewShareMode, isVideoShareMode } from "./modules/shared/bookingHandoff";
import { isTerminalPath } from "./modules/clarity-terminal/terminalApi";
import { customDomainPageSlug, publicHireBusiness, publicShopBusiness, publicSiteRoute } from "./modules/public-booking/bookingScreen";
import { BOOKING_HOUSE_SITE, isClarityHost } from "../netlify/functions/_shared/site/document.mts";
import { lastVisitorWasCoach } from "./modules/shared/workspaceStorage";
import { prefetchCalendarState } from "./modules/workspace/calendarStatePrefetch";
import { installOptixOriginFeedback } from "./optix-origin-feedback";
import { installBoxAudit } from "./lib/boxAudit";
import { AppErrorBoundary } from "./modules/shared/AppErrorBoundary";
import { installStaleDeployReload } from "./modules/shared/staleDeploy";

// The nesting law is a property of the rendered page, not the stylesheet, so
// it is checked in the browser rather than by uiRules.test.ts. Dev only.
installBoxAudit();

// Before anything lazy is imported: a tab open across a deploy reloads once
// rather than going white on its first panel.
installStaleDeployReload();

// Both shells are lazy so a player never downloads the coach workspace, and a
// visitor at the login screen downloads neither. This is why the login form
// lives in its own module rather than inside App. The login screen is lazy
// too: it is the one pre-auth screen that draws with the app stylesheet, and
// a public page or a share link must not wait for that.
// The public site too: it draws at four paths and nowhere else, so the coach
// app and the player portal should not carry it in their entry chunk.
const PublicSite = lazy(() => import("./modules/public-site/PublicSite"));
const loadApp = () => import("./App");
const App = lazy(loadApp);
const loadLoginScreen = () => import("./modules/auth/LoginScreen");
const LoginScreen = lazy(loadLoginScreen);
const PublicBookingApp = lazy(() => import("./modules/public-booking/PublicBookingApp"));
const PublicBookingManage = lazy(() => import("./modules/public-booking/PublicBookingManage"));
const PublicShop = lazy(() => import("./modules/public-booking/PublicShop"));
const PublicHire = lazy(() => import("./modules/hire/PublicHire"));
const PlayerPortal = lazy(() => import("./modules/player-portal/PlayerPortal"));
const VideoSharePage = lazy(() => import("./modules/video-share/VideoSharePage"));
const SwingReviewSharePage = lazy(() => import("./modules/review-share/SwingReviewSharePage"));
const ClarityTerminalPage = lazy(() => import("./modules/clarity-terminal/ClarityTerminalPage"));
const ConfirmEmailScreen = lazy(() => import("./modules/auth/ConfirmEmailScreen"));
// "Allow this app to use Clarity?", when an AI assistant sends a coach here to connect.
const ConnectAppScreen = lazy(() => import("./modules/connect-app/ConnectAppScreen"));
const PaymentReturnPage = lazy(() => import("./modules/public-site/PaymentReturnPage"));
const PublicQuotePage = lazy(() => import("./modules/leads/PublicQuotePage"));
// A business's own public page (Settings › Website). Drawn at
// /<business>/site on Clarity's hosts, and at every path of a domain a
// business has pointed here. It never loads the app stylesheet.
const PublicSitePage = lazy(() => import("./modules/site-builder/PublicSitePage"));
// The website builder, opened inside Clarity Studio for Clarity's own sites.
const StudioSitesPage = lazy(() => import("./modules/site-builder/StudioSitesPage"));
// Not lazy: it is small, and a testing workspace that renders its warning a
// beat after the workspace it warns about is a workspace someone acts in first.
import SandboxBar from "./modules/sandbox/SandboxBar";
// Sandbox only, and inert until switched on in Settings › Sandbox.
const IndustryLeakDetector = lazy(() => import("./modules/sandbox/IndustryLeakDetector"));
import { t } from "./lib/i18n";

// A hostname that is not Clarity's is a business's own domain, verified and
// attached in Settings › Website, and the only thing it serves is that
// business's page. Decided before everything else: on such a domain there is
// no login, no booking widget and no Clarity home page to fall through to.
const customDomainHost = isClarityHost(window.location.hostname) ? "" : window.location.hostname;
// The same site on Clarity's own hosts, at /<business>/site[/<page>].
const siteRoute = customDomainHost ? { business: "", site: "", slug: customDomainPageSlug() } : publicSiteRoute();
const publicSite = Boolean(customDomainHost || siteRoute);

// The booking embed is public by design -- it is the widget clients book
// through. It wins over everything below, including any session.
//
// Player booking is the same widget entered from the Player Terminal. It is
// the one booking entry that waits for the session, because the whole point is
// that the player is already signed in and is not asked again.
const bookingEmbed = isBookingEmbedMode();
const playerBooking = isPlayerBookingMode();
const publicBookingOnly = bookingEmbed && !playerBooking;
const publicReschedule = publicBookingOnly && new URLSearchParams(window.location.search).get("mode") === "reschedule";
// The shop beside a business's booking page: /<business>/shop.
const publicShop = publicBookingOnly && Boolean(publicShopBusiness());
// And the hire page: /<business>/hire.
const publicHire = publicBookingOnly && Boolean(publicHireBusiness());
// The coach's emailed link to a video a guest sent them. Like the booking
// embed it wins over everything below, including any session -- the token is
// the credential, and asking a coach to log in to watch one video is exactly
// the friction the link exists to remove.
const videoShare = isVideoShareMode();
// The player's emailed link to a finished swing review. Same reasoning as the
// line above: the token is the credential, and a player who has never signed in
// must not be stopped at a login screen on the way to their own review.
const reviewShare = isReviewShareMode();
// The camera computer in the bay, at /terminal. Nobody signs in on it: it is
// paired once with a short code, and the coach drives it from their laptop.
const clarityTerminal = isTerminalPath();

// Public verification/legal pages deliberately bypass authentication. Google,
// a player, or anyone deciding whether to use Clarity must be able to read
// these without possessing a Clarity session.
const publicPath = window.location.pathname.replace(/\/+$/, "") || "/";
// A player confirming a new sign-in email. Answered whoever is signed in, or nobody.
const emailChangeToken = new URLSearchParams(window.location.search).get("confirmEmail") || "";
const authLinkAtRoot =
  publicPath === "/" &&
  (new URLSearchParams(window.location.search).has("portalInvite") ||
    new URLSearchParams(window.location.search).has("reset") ||
    Boolean(emailChangeToken));
// An AI assistant connecting to Clarity sends the coach's browser to
// /oauth/authorize with its request in the query string. The coach signs in
// if they have to, then is asked to allow it. The request is read here, once:
// signing in is free to tidy the address bar, and must not lose it.
// Never inside another site's frame (netlify.toml sends the header that says
// so; this is the same rule for a browser that did not honour it).
const connectAppRequest =
  !customDomainHost && publicPath === "/oauth/authorize" && window.top === window.self ? window.location.search : null;
// The Clarity Booking staff app (booking-app/) loads this page at / and injects
// window.Capacitor. Nobody installs it to read the landing page: it opens on
// sign-in, first launch and after every sign-out alike.
function inStaffApp() {
  return Boolean((globalThis as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.());
}
// A coach who never signed out goes straight to their workspace from the home
// page (and the installed app, which opens at /), rather than being shown the
// landing page and a Sign in button that then lets them straight in. Everyone
// else -- Google's reviewers included -- still gets the public home page. If
// the hint is stale and the session has gone, they get the login screen.
const homeSkipsToWorkspace = publicPath === "/" && !authLinkAtRoot && (lastVisitorWasCoach() || inStaffApp());
// Where a customer's phone lands after paying a counter QR. Public: the
// customer is a stranger, and a login screen there reads as "it failed".
// Clarity Studio frames this to edit Clarity's own websites with the same
// builder coaches use. It signs in with a Studio pass, never a session.
const studioSites = !customDomainHost && publicPath === "/studio-sites";
// A customer's quote, opened from the link they were sent. The token is the
// credential, so like the share pages it never asks who is looking.
const quoteToken = !customDomainHost && publicPath.startsWith("/quote/") ? publicPath.slice("/quote/".length) : "";
const paymentReturn: "paid" | "cancelled" | null =
  publicPath === "/pos-paid" ? "paid" : publicPath === "/pos-cancelled" ? "cancelled" : null;
const publicPage: PublicPage | null =
  publicPath === "/privacy"
    ? "privacy"
    : publicPath === "/terms"
      ? "terms"
      : publicPath === "/support"
        ? "support"
        : publicPath === "/" && !authLinkAtRoot && !homeSkipsToWorkspace
          ? "home"
          : null;

// A coach who was here last time and did not sign out is a coach again, so
// their workspace starts downloading now, alongside the session check, rather
// than after it. The lazy import above reuses the same promise. A player or a
// stranger never trips this: the hint is removed on logout.
const willCheckSession =
  !publicSite && !publicPage && !studioSites && !paymentReturn && !quoteToken && !publicBookingOnly && !videoShare && !reviewShare && !clarityTerminal && !emailChangeToken;
if (willCheckSession && lastVisitorWasCoach() && connectAppRequest === null) {
  void loadApp();
  // The client list too. It is the first thing Clients and Player Profiles
  // need, it is served by its own function, and nothing about the request
  // depends on the session answer beyond the cookie this page already has.
  // If the session turns out to be gone the read fails quietly.
  void import("./modules/clients/clientsStore")
    .then((store) => store.prefetchClients())
    .catch(() => undefined);
  // And the lesson notes: Player Profiles cannot list anyone until both have
  // answered, so both start now.
  void import("./modules/player-profiles/lessonNotesStore")
    .then((store) => store.prefetchLessonNotes())
    .catch(() => undefined);
  // And the calendar itself, the page's largest paint. Sent directly rather
  // than behind a dynamic import: that import would be one more round trip
  // before the request even leaves.
  prefetchCalendarState();
} else if (willCheckSession) {
  // Most likely a sign-in: the form and its stylesheet download alongside the
  // session check rather than after it says "guest".
  void loadLoginScreen();
}

let adminHooksInstalled = false;


/**
 * Who is signed in decides which app runs.
 *
 * This used to be decided by hostname: players.claritygolf.app got the portal,
 * everything else got the admin app, and each had its own login. Now the server
 * answers /api/auth/session with a role and this routes on it, so one login
 * screen leads to two apps. The portal hostname still works -- it just is not
 * the mechanism any more.
 */
function Root() {
  const [session, setSession] = useState<Session | null>(null);

  useEffect(() => {
    // The share page never asks who is looking -- that is the whole point of
    // it -- so it must not make a session call either.
    if (publicSite || publicPage || studioSites || paymentReturn || quoteToken || publicBookingOnly || videoShare || reviewShare || clarityTerminal || emailChangeToken) return;
    let cancelled = false;
    void fetchSession().then((next) => {
      if (!cancelled) setSession(next);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Admin-only document hooks, installed once the coach shell is actually the
  // thing being rendered. They hook the document rather than React, so they
  // cannot live inside App -- but a player must never get them.
  //
  // Two of these are gone: installOptixBookingFeedback, whose panel is now the
  // React BookingResourcesPanel inside the booking modal, and
  // installOptixBookingMutationSync, whose whole body was a comment saying it
  // did nothing.
  useEffect(() => {
    if (bookingEmbed || session?.role !== "coach" || adminHooksInstalled) return;
    // (bookingEmbed covers player booking too: the widget never wants them.)
    adminHooksInstalled = true;
    installOptixOriginFeedback();
  }, [session?.role]);

  // App calls this when the server rejects it mid-session (an expired or
  // revoked cookie), which drops straight back to the login screen instead of
  // leaving a workspace on screen that can no longer save anything.
  const handleSessionLost = useCallback(() => setSession(guestSession), []);

  if (publicSite) {
    return (
      <Suspense fallback={<Loading size="screen" label="" />}>
        <PublicSitePage business={siteRoute?.business || undefined} siteSlug={siteRoute?.site || ""} host={customDomainHost || undefined} slug={siteRoute?.slug ?? "home"} />
      </Suspense>
    );
  }

  if (studioSites) {
    return (
      <Suspense fallback={<Loading size="screen" label="Clarity Studio" />}>
        <StudioSitesPage />
      </Suspense>
    );
  }

  if (quoteToken) {
    return (
      <Suspense fallback={<Loading size="screen" label="" />}>
        <PublicQuotePage token={quoteToken} />
      </Suspense>
    );
  }

  if (paymentReturn) {
    return (
      <Suspense fallback={<Loading size="screen" label="" />}>
        <PaymentReturnPage outcome={paymentReturn} />
      </Suspense>
    );
  }

  // Home, Privacy, Terms and Support are Clarity Booking's own site, built
  // in Clarity Studio with the website builder. Until that site is first
  // published, or whenever it cannot be read, the hand-drawn pages stand in.
  if (publicPage) {
    return (
      <Suspense fallback={<Loading size="screen" label="Clarity Golf" />}>
        <PublicSitePage business={BOOKING_HOUSE_SITE} slug={publicPage} bookingHouse fallback={<PublicSite page={publicPage} />} />
      </Suspense>
    );
  }

  if (clarityTerminal) {
    return (
      <Suspense fallback={<Loading size="screen" label="Clarity Terminal" />}>
        <ClarityTerminalPage />
      </Suspense>
    );
  }

  if (videoShare) {
    return (
      <Suspense fallback={<Loading size="screen" what={t("video")} />}>
        <VideoSharePage />
      </Suspense>
    );
  }

  if (reviewShare) {
    return (
      <Suspense fallback={<Loading size="screen" what={t("your review")} />}>
        <SwingReviewSharePage />
      </Suspense>
    );
  }

  if (emailChangeToken) {
    return (
      <Suspense fallback={<Loading size="screen" label={t("Checking session…")} />}>
        <ConfirmEmailScreen token={emailChangeToken} />
      </Suspense>
    );
  }

  if (publicBookingOnly) {
    return (
      <Suspense fallback={<Loading size="screen" what={t("booking")} />}>
        {publicReschedule ? <PublicBookingManage /> : publicShop ? <PublicShop /> : publicHire ? <PublicHire /> : <PublicBookingApp />}
      </Suspense>
    );
  }

  if (!session) return <Loading size="screen" label={t("Checking session…")} />;

  // Connecting an app is answered by whoever is signed in; the server says no
  // to anyone who may not. A visitor with no session signs in first and lands
  // back here, not in their workspace.
  if (connectAppRequest !== null) {
    return (
      <Suspense fallback={<Loading size="screen" label={t("Checking session…")} />}>
        {session.role === "guest" ? <LoginScreen onSignedIn={setSession} /> : <ConnectAppScreen search={connectAppRequest} />}
      </Suspense>
    );
  }

  // A player always gets the terminal, booking included. The portal renders
  // booking inside its own shell rather than handing the page over, so the
  // navigation bar survives the trip.
  if (session.role === "player") {
    return (
      <>
        {/* A coach part-way through a sandbox handoff. The portal below is the
            real one -- this is the only thing on screen that knows the player
            looking at it is not the player. */}
        {session.accountKind === "sandbox" && session.viewingAs ? (
          <>
            <SandboxBar viewingAs={session.viewingAs} />
            <Suspense fallback={null}>
              <IndustryLeakDetector />
            </Suspense>
          </>
        ) : null}
        <Suspense fallback={<Loading size="screen" what={t("your profile")} />}>
          <PlayerPortal session={session} onSignedOut={handleSessionLost} />
        </Suspense>
      </>
    );
  }

  // Everyone else who lands on the player-booking URL -- a shared link, an
  // expired cookie, a coach -- gets the ordinary public widget rather than a
  // login wall. The parameter asked; the session decided.
  if (bookingEmbed) {
    return (
      <Suspense fallback={<Loading size="screen" what={t("booking")} />}>
        <PublicBookingApp />
      </Suspense>
    );
  }

  if (session.role === "coach") {
    return (
      <>
        {/* Above the shell rather than inside it, so the coach workspace and the
            player terminal both get the same bar without either layout having to
            make room for it. */}
        {session.accountKind === "sandbox" ? (
          <>
            <SandboxBar liveAccountId={session.liveAccountId || ""} />
            <Suspense fallback={null}>
              <IndustryLeakDetector />
            </Suspense>
          </>
        ) : null}
        <Suspense fallback={<Loading size="screen" what={t("your workspace")} />}>
          <App onSessionLost={handleSessionLost} session={session} />
        </Suspense>
      </>
    );
  }

  return (
    <Suspense fallback={<Loading size="screen" label={t("Checking session…")} />}>
      <LoginScreen onSignedIn={setSession} />
    </Suspense>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppErrorBoundary>
      <Root />
    </AppErrorBoundary>
  </StrictMode>,
);
