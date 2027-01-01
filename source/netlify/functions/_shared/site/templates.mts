/**
 * The sites a business can start from.
 *
 * A template is a whole site -- settings and a first set of pages -- with the
 * business's own name, coach and booking address already in it, in the words
 * of its kind of business (SiteWords: golf copy for golf, plain for the rest).
 * The names are written as markers (BUSINESS_NAME, STAFF_NAME), so a renamed
 * business has its site follow. The coach
 * then changes anything, adds and removes pages and blocks, and the template
 * is forgotten: it is a starting point, not a mode the site stays in.
 *
 * Every template's pages go through cleanSitePageContent and its settings
 * through cleanSiteSettings, so a template can never contain something the
 * cleaner would refuse. Most of the pages come from the page presets
 * (document.mts), the same ones Add page offers.
 */

import {
  BUSINESS_NAME,
  HOME_PAGE_SLUG,
  STAFF_NAME,
  bookLabel,
  cleanSitePageContent,
  cleanSiteSettings,
  pageHref,
  siteId,
  sitePagePreset,
  themeFromPreset,
  type SiteBlockInput,
  type SitePage,
  type SitePagePresetInput,
  type SiteSettings,
} from "./document.mts";
import { HOUSE_SITE_TEMPLATES } from "./house-templates.mts";

export type SiteTemplateInput = SitePagePresetInput & {
  /** What the header says beside the logo: the website's name, or the business-name marker for a main website nobody has named. */
  siteName: string;
};

export type SiteTemplateSite = {
  settings: SiteSettings;
  /** In menu order. The first is always the home page. */
  pages: Array<Omit<SitePage, "id" | "sortOrder">>;
};

export type SiteTemplate = {
  id: string;
  label: string;
  /** One line on the chooser card. */
  summary: string;
  /** The card's words for a business that is not a golf one, where they differ. */
  general?: { label?: string; summary?: string };
  /** The theme preset the chooser card is coloured with. */
  preset: string;
  build: (input: SiteTemplateInput) => SiteTemplateSite;
};

const book = (label: string, href: string, style: "primary" | "secondary" = "primary") => ({ label, href, style });
const cap = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

function settings(input: SiteTemplateInput, preset: string, options: { sticky?: boolean; transparent?: boolean; buttonHref?: string; shopPage?: string } = {}): SiteSettings {
  return cleanSiteSettings({
    theme: themeFromPreset(preset),
    header: {
      showLogo: true,
      name: input.siteName,
      links: [],
      button: book("Book now", options.buttonHref ?? pageHref("book")),
      sticky: options.sticky ?? true,
      transparent: options.transparent ?? false,
      social: [],
      shopPage: options.shopPage ?? "",
    },
    footer: { text: `© ${BUSINESS_NAME}`, links: [], social: [], showCredit: true },
  });
}

function page(slug: string, title: string, blocks: Array<SiteBlockInput & { style?: unknown }>, description = ""): Omit<SitePage, "id" | "sortOrder"> {
  return { slug, title, kind: "page", inNav: true, content: cleanSitePageContent({ description, blocks }) };
}

/** The pages every template adds after the home page: the booking page, About and Find us. */
function standardPages(input: SiteTemplateInput) {
  return ["book", "about", "location"].map((id) => sitePagePreset(id)!.build(input));
}

export const SITE_TEMPLATES: readonly SiteTemplate[] = [
  {
    id: "academy",
    label: "Academy",
    summary: "A full home page: hero, what you get, lessons and prices, reviews and questions. Plus Book, About and Find us.",
    general: { summary: "A full home page: hero, how it works, prices, reviews and questions. Plus Book, About and Find us." },
    preset: "fairway",
    build: (input) => {
      const { words } = input;
      const { golf } = words;
      // The anchor the hero's second button jumps to.
      const offerId = golf ? "lessons" : "services";
      return {
        settings: settings(input, "fairway"),
        pages: [
          page(
            HOME_PAGE_SLUG,
            "Home",
            [
              {
                id: "hero",
                type: "hero",
                eyebrow: input.venueName || (golf ? "Golf coaching" : ""),
                heading: golf ? "Play the golf you know you have in you" : "Booked in a minute. Done properly.",
                text: golf
                  ? `Lessons with ${STAFF_NAME}: a clear plan, video of every swing, and a coach who follows up between sessions.`
                  : `${cap(words.services)} with ${STAFF_NAME}: clear prices, online booking, and a reminder before the day.`,
                image: null,
                shape: "square",
                layout: "centre",
                height: "tall",
                buttons: [book(bookLabel(words), pageHref("book")), book(`See ${words.services}`, `#${offerId}`, "secondary")],
              },
              {
                id: "why",
                type: "features",
                heading: golf ? "What a lesson looks like" : "How it works",
                intro: "",
                columns: 3,
                items: [
                  ...(golf
                    ? [
                        { id: siteId("item"), icon: "target" as const, title: "One clear change", text: "We find the one thing that will move your scores most and work on that, not five things at once." },
                        { id: siteId("item"), icon: "video" as const, title: "See it on video", text: "Every lesson is filmed and you keep the clips, with the coach's drawings and notes." },
                      ]
                    : [
                        { id: siteId("item"), icon: "target" as const, title: "Clear from the start", text: "You know what is happening, how long it takes and what it costs before you book." },
                        { id: siteId("item"), icon: "star" as const, title: "Looked after", text: "A reminder before the day, and a follow-up afterwards." },
                      ]),
                  { id: siteId("item"), icon: "calendar", title: "Book in a minute", text: "Pick a time online, pay how you like, and get a reminder before you come." },
                ],
              },
              {
                id: offerId,
                type: "pricing",
                heading: cap(words.services),
                intro: "Prices are shown on the booking page.",
                items: golf
                  ? [
                      { id: siteId("item"), name: "Private lesson", price: "", detail: "One-to-one", features: "Video analysis\nA practice plan to take away\nFollow-up notes", button: book("Book", pageHref("book")), highlighted: false },
                      { id: siteId("item"), name: "Lesson package", price: "", detail: "Best value", features: "A series of lessons\nPriority booking\nProgress tracked between sessions", button: book("Book", pageHref("book")), highlighted: true },
                      { id: siteId("item"), name: "Group session", price: "", detail: "Small groups", features: "Learn with friends\nShort-game and course sessions", button: book("Book", pageHref("book")), highlighted: false },
                    ]
                  : [
                      { id: siteId("item"), name: "Standard", price: "", detail: "Most popular", features: "What is included\nHow long it takes", button: book("Book", pageHref("book")), highlighted: false },
                      { id: siteId("item"), name: "Package", price: "", detail: "Best value", features: `A set of ${words.services}\nPriority booking`, button: book("Book", pageHref("book")), highlighted: true },
                    ],
              },
              {
                id: "reviews",
                type: "testimonials",
                heading: `What ${words.customers} say`,
                intro: "",
                items: [
                  { id: siteId("item"), quote: `Add a quote from a ${words.customer} here.`, name: `A ${words.customer}`, role: "", image: null },
                  { id: siteId("item"), quote: "And another one here.", name: `Another ${words.customer}`, role: "", image: null },
                ],
                button: null,
              },
              {
                id: "faq",
                type: "faq",
                heading: "Questions",
                intro: "",
                items: golf
                  ? [
                      { id: siteId("item"), question: "Do I need my own clubs?", answer: "Bring them if you have them. If not, say so when you book and we will sort something out." },
                      { id: siteId("item"), question: "What if I am a complete beginner?", answer: "Perfect. The first lesson is about where you are now and what you want from the game." },
                      { id: siteId("item"), question: "Can I cancel or move a lesson?", answer: "Yes. The confirmation email has a link to move or cancel your booking." },
                    ]
                  : [
                      { id: siteId("item"), question: "What do I need to have ready?", answer: "Nothing special. If there is anything to prepare, we will tell you when you book." },
                      { id: siteId("item"), question: "What does it cost?", answer: "Prices are on the booking page, before you confirm anything." },
                      { id: siteId("item"), question: "Can I cancel or move my booking?", answer: "Yes. The confirmation email has a link to move or cancel your booking." },
                    ],
              },
              { id: "cta", type: "cta", heading: golf ? "Ready to play better golf?" : "Ready when you are", text: "Pick a time that suits you. It takes a minute.", button: book(bookLabel(words), pageHref("book")), tone: "primary" },
            ],
            golf ? `Golf coaching with ${STAFF_NAME}. Book a lesson online.` : `${BUSINESS_NAME}. Book online.`,
          ),
          ...standardPages(input),
        ],
      };
    },
  },
  {
    id: "studio",
    label: "Studio",
    summary: "Clean and modern: a split hero, a short story, a video, and a bold call to book.",
    preset: "slate",
    build: (input) => {
      const { words } = input;
      const { golf } = words;
      return {
        settings: settings(input, "slate"),
        pages: [
          page(
            HOME_PAGE_SLUG,
            "Home",
            [
              {
                id: "hero",
                type: "hero",
                eyebrow: "",
                heading: BUSINESS_NAME,
                text: golf
                  ? "Coaching built around how you actually play. Book a lesson and we will start with your game, not a textbook swing."
                  : "Book online in a minute. Pick a time that suits you and we will take care of the rest.",
                image: null,
                shape: "square",
                layout: "split",
                height: "regular",
                buttons: [book(bookLabel(words), pageHref("book"))],
              },
              {
                id: "about",
                type: "text",
                heading: `About ${STAFF_NAME}`,
                body: `Write a few paragraphs here about who you are, how you ${golf ? "coach" : "work"} and who you work with.\n\nBlank lines start new paragraphs.`,
                align: "left",
                columns: 1,
              },
              { id: "video", type: "video", heading: golf ? "See a lesson" : "See how we work", youtubeId: "", caption: "" },
              { id: "cta", type: "cta", heading: "Ready when you are", text: "Pick a time that suits you. It takes a minute.", button: book("Book now", pageHref("book")), tone: "primary" },
            ],
            golf ? `${BUSINESS_NAME}: modern golf coaching, booked online.` : `${BUSINESS_NAME}: booked online in a minute.`,
          ),
          ...standardPages(input),
        ],
      };
    },
  },
  {
    id: "performance",
    label: "Performance",
    summary: "Dark and direct, for coaches who work with serious players.",
    general: { summary: "Dark and direct, for a business that lets the work speak." },
    preset: "midnight",
    build: (input) => {
      const { words } = input;
      const { golf } = words;
      return {
        settings: settings(input, "midnight"),
        pages: [
          page(
            HOME_PAGE_SLUG,
            "Home",
            [
              {
                id: "hero",
                type: "hero",
                eyebrow: golf ? "Performance coaching" : "",
                heading: golf ? "Lower scores. Measured." : "Done right. First time.",
                text: golf
                  ? `${STAFF_NAME} works with players who want their practice to show up on the course.`
                  : `${STAFF_NAME} works with ${words.customers} who want it done properly.`,
                image: null,
                shape: "square",
                layout: "left",
                height: "tall",
                buttons: [book("Start here", pageHref("book")), book(golf ? "Programmes" : "How we work", "#programmes", "secondary")],
              },
              {
                id: "programmes",
                type: "features",
                heading: "How we work",
                intro: "",
                columns: 3,
                items: golf
                  ? [
                      { id: siteId("item"), icon: "line-chart", title: "Assess", text: "Numbers first: where strokes are actually going." },
                      { id: siteId("item"), icon: "target", title: "Train", text: "Practice that is built to transfer to the course." },
                      { id: siteId("item"), icon: "trophy", title: "Compete", text: "Review every round and adjust the plan." },
                    ]
                  : [
                      { id: siteId("item"), icon: "target", title: "Listen", text: "First we find out exactly what you need." },
                      { id: siteId("item"), icon: "calendar", title: "Plan", text: "A clear plan and a clear price before anything starts." },
                      { id: siteId("item"), icon: "shield", title: "Deliver", text: "The work done properly, and a follow-up afterwards." },
                    ],
              },
              {
                id: "results",
                type: "testimonials",
                heading: "Results",
                intro: "",
                items: [{ id: siteId("item"), quote: `Add a ${words.customer}'s result or quote here.`, name: `A ${words.customer}`, role: golf ? "Handicap 12 to 6" : "", image: null }],
                button: null,
              },
              golf
                ? { id: "cta", type: "cta", heading: "Book an assessment", text: "The first session is an assessment: an hour on the range and the putting green with your numbers.", button: book("Book now", pageHref("book")), tone: "primary" }
                : { id: "cta", type: "cta", heading: "Book a first visit", text: "The first booking is where we find out what you need and agree the plan.", button: book("Book now", pageHref("book")), tone: "primary" },
            ],
            golf ? `${BUSINESS_NAME}: performance coaching for golfers who want to score lower.` : `${BUSINESS_NAME}. Book online.`,
          ),
          ...standardPages(input),
        ],
      };
    },
  },
  {
    id: "pro",
    label: "Pro",
    summary: "Modelled on a working coaching site: profile hero, what you offer as cards, reviews on a dark band, certifications, venues with maps and booking, group coaching, articles, a shop and a contact form.",
    general: { summary: "A full site: profile hero, what you offer as cards, reviews on a dark band, certifications, locations with maps and booking, articles, a shop and a contact form." },
    preset: "ember",
    build: (input) => {
      const { words } = input;
      const { golf } = words;
      return {
        settings: settings(input, "ember", { sticky: true, transparent: true, buttonHref: pageHref("book"), shopPage: "shop-page" }),
        pages: [
          page(
            HOME_PAGE_SLUG,
            "Home",
            [
              {
                id: "hero",
                type: "hero",
                eyebrow: golf ? "Certified PGA Professional" : "",
                heading: STAFF_NAME,
                text: golf
                  ? `${STAFF_NAME} coaches at ${input.venueName || "the range"}.\n\n` +
                    "Golf is at its most enjoyable when you have clarity in your process for improvement. This starts with personalised coaching that targets your unique goals, learning style and physical capabilities.\n\n" +
                    "The aim is to simplify your golfing experience by focusing your time and effort on the right areas, with coaching built on research, innovation and the latest technology."
                  : "Write a short introduction here: who you are, what you do and who you do it for.\n\n" +
                    `A second paragraph on how you work and what ${words.customers} can expect.`,
                image: null,
                shape: "square",
                layout: "split",
                height: "regular",
                buttons: golf
                  ? [book("Book a lesson", pageHref("book")), book("Group classes", pageHref("group-coaching"), "secondary")]
                  : [book("Book now", pageHref("book")), book("Get in touch", pageHref("contact"), "secondary")],
                style: { theme: "default", background: null, video: "", overlay: 15, height: "small", width: "inherit", divider: "none" },
              },
              {
                id: "offer",
                type: "cards",
                heading: "",
                intro: "",
                columns: golf ? 4 : 3,
                items: golf
                  ? [
                      { id: siteId("item"), image: null, title: "Private Lessons", text: "Private lessons provide an ideal environment to improve your game with a truly customised approach.", button: book("Book Now", pageHref("book")) },
                      { id: siteId("item"), image: null, title: "Group Classes", text: "Invite some friends to learn golf with you; suitable for all skill levels.", button: book("Click Here", pageHref("group-coaching")) },
                      { id: siteId("item"), image: null, title: "Buy a Gift Voucher", text: "A lesson makes a great gift.", button: book("Check it out", pageHref("shop-page")) },
                      { id: siteId("item"), image: null, title: "Club Fitting", text: "Book yourself a club fitting.", button: book("Click Here", "") },
                    ]
                  : [
                      { id: siteId("item"), image: null, title: cap(words.services), text: "A line on what you offer and who it is for.", button: book("Book Now", pageHref("book")) },
                      { id: siteId("item"), image: null, title: "Buy a Gift Voucher", text: "A voucher makes a great gift.", button: book("Check it out", pageHref("shop-page")) },
                      { id: siteId("item"), image: null, title: "Get in Touch", text: "A question first? Send a message.", button: book("Contact", pageHref("contact")) },
                    ],
                style: { theme: "light", background: null, video: "", overlay: 30, height: "auto", width: "inherit", divider: "none" },
              },
              {
                id: "reviews",
                type: "testimonials",
                heading: "Customer Feedback",
                intro: "",
                items: [
                  { id: siteId("item"), quote: "Add a review here, or upload a screenshot of one.", name: `A ${words.customer}`, role: "", image: null },
                  { id: siteId("item"), quote: "Add another review here.", name: `Another ${words.customer}`, role: "", image: null },
                  { id: siteId("item"), quote: "And a third.", name: `A third ${words.customer}`, role: "", image: null },
                ],
                button: book("Leave a Review", ""),
                style: { theme: "dark", background: null, video: "", overlay: 40, height: "medium", width: "inherit", divider: "none" },
              },
              {
                id: "certifications",
                type: "logos",
                heading: "Certifications",
                intro: "",
                size: "regular",
                items: golf
                  ? [
                      { id: siteId("item"), image: null, caption: "Certified PGA Professional", href: "" },
                      { id: siteId("item"), image: null, caption: "TPI Certified Level 1 & 2", href: "" },
                      { id: siteId("item"), image: null, caption: "Certified Personal Trainer", href: "" },
                    ]
                  : [
                      { id: siteId("item"), image: null, caption: "A certification", href: "" },
                      { id: siteId("item"), image: null, caption: "A membership", href: "" },
                    ],
                style: { theme: "white", background: null, video: "", overlay: 30, height: "auto", width: "inherit", divider: "none" },
              },
              { id: "instagram", type: "instagram", heading: "Follow On Instagram", handle: "", items: [], columns: 4 },
            ],
            golf ? `Golf coaching with ${STAFF_NAME}. Private lessons, group classes and gift vouchers. Book online.` : `${BUSINESS_NAME}. Book online.`,
          ),
          // The venues page is this site's booking page, under the shared "book" address.
          { ...sitePagePreset("venues")!.build(input), slug: "book" },
          // Group coaching is a golf page; no other business starts with it.
          ...(golf
            ? [
                page(
                  "group-coaching",
                  "Group Coaching",
                  [
                    {
                      id: "hero",
                      type: "hero",
                      eyebrow: "",
                      heading: "Group Coaching",
                      text:
                        `Group golf coaching at ${input.venueName || "the range"}, suitable for golfers of all levels.\n\n` +
                        "The mission is to bring high-quality individualised coaching in a comfortable group environment.\n\n" +
                        "Just round up some friends or family and add them to the invite list. You can send them an email invite, or your details and the number attending is enough to book.",
                      image: null,
                      shape: "square",
                      layout: "left",
                      height: "regular",
                      buttons: [],
                      style: { theme: "dark", background: null, video: "", overlay: 30, height: "auto", width: "inherit", divider: "none" },
                    },
                    { id: "book", type: "booking", heading: "", text: "", screen: "group-lessons", mode: "embed", buttonLabel: "Book now", height: 900 },
                  ],
                  "Group golf coaching, suitable for all levels. Book online.",
                ),
              ]
            : []),
          sitePagePreset("articles")!.build(input),
          sitePagePreset("videos")!.build(input),
          sitePagePreset("shop")!.build(input),
          page(
            "contact",
            "Contact",
            [
              {
                id: "contact",
                type: "contact",
                heading: "Contact us.",
                text: "",
                email: input.email,
                phone: input.phone,
                address: "",
                hours: "",
                showMap: false,
              },
              { id: "message", type: "form", heading: "Send a message", text: "", askPhone: true, buttonLabel: "Send", thanks: "Thanks, your message is on its way. We will be in touch soon." },
              { id: "book", type: "booking", heading: "Or book straight away", text: "", screen: "main", mode: "embed", buttonLabel: "Book now", height: 760 },
            ],
            `Get in touch with ${BUSINESS_NAME}.`,
          ),
        ],
      };
    },
  },
  {
    id: "simple",
    label: "Simple",
    summary: "One screen: who you are, a photo, and a button. Plus the booking page.",
    preset: "ivory",
    build: (input) => {
      const { words } = input;
      const { golf } = words;
      return {
        settings: settings(input, "ivory", { sticky: false }),
        pages: [
          page(
            HOME_PAGE_SLUG,
            "Home",
            [
              {
                id: "hero",
                type: "hero",
                eyebrow: input.venueName,
                heading: STAFF_NAME,
                text: golf ? "Golf lessons for every level. Book online." : "Book online in a minute.",
                image: null,
                shape: "square",
                layout: "centre",
                height: "regular",
                buttons: [book(bookLabel(words), pageHref("book"))],
              },
              { id: "divider", type: "divider", line: "line", size: "regular" },
              {
                id: "contact",
                type: "contact",
                heading: "Find us",
                text: input.venueName ? `${golf ? "Lessons are" : "We are"} at ${input.venueName}.` : "",
                email: input.email,
                phone: input.phone,
                address: "",
                hours: "",
                showMap: false,
              },
            ],
            golf ? `${BUSINESS_NAME}. Book a golf lesson online.` : `${BUSINESS_NAME}. Book online.`,
          ),
          sitePagePreset("book")!.build(input),
        ],
      };
    },
  },
];

export function siteTemplate(id: string): SiteTemplate | null {
  return SITE_TEMPLATES.find((template) => template.id === id) || null;
}

/** One of Clarity's own sites' starting templates (house-templates.mts), by id, or null. */
export function houseSiteTemplate(id: string): SiteTemplate | null {
  return HOUSE_SITE_TEMPLATES.find((template) => template.id === id) || null;
}

/** Any template by id: a coach's, or one of Clarity's own. The editor builds whichever the chooser offered. */
export function findSiteTemplate(id: string): SiteTemplate | null {
  return SITE_TEMPLATES.find((template) => template.id === id) || houseSiteTemplate(id);
}
