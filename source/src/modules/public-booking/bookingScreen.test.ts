import assert from "node:assert/strict";
import test from "node:test";

import {
  appearsOnCurrentPublicBookingScreen,
  currentPublicBookingScreenId,
  publicBookingPath,
  publicBookingRoute,
  customDomainPageSlug,
  publicSiteRoute,
} from "./bookingScreen";

test("a public booking path names its business, then its screen", () => {
  assert.deepEqual(publicBookingRoute("/"), { business: "", screenId: "main" });
  assert.deepEqual(publicBookingRoute("/sam-hale-golf"), { business: "sam-hale-golf", screenId: "main" });
  assert.deepEqual(publicBookingRoute("//sam-hale-golf//"), { business: "sam-hale-golf", screenId: "main" });
  assert.deepEqual(publicBookingRoute("/acme-golf/group-lessons"), { business: "acme-golf", screenId: "group-lessons" });
  assert.deepEqual(publicBookingRoute("/acme-golf/nonsense"), { business: "acme-golf", screenId: "main" });
});

test("legacy bare screen links name no business", () => {
  assert.deepEqual(publicBookingRoute("/group-lessons"), { business: "", screenId: "group-lessons" });
  assert.deepEqual(publicBookingRoute("/private-lessons"), { business: "", screenId: "private-lessons" });
  assert.equal(currentPublicBookingScreenId("/group-lessons"), "group-lessons");
});

test("a business's screen paths round-trip", () => {
  for (const screenId of ["main", "group-lessons", "private-lessons"]) {
    const path = publicBookingPath("acme-golf-sandbox", screenId);
    assert.deepEqual(publicBookingRoute(path), { business: "acme-golf-sandbox", screenId });
  }
  assert.equal(publicBookingPath("acme-golf", "main"), "/acme-golf");
});

test("public booking service fallback keeps legacy main services and excludes explicit empties", () => {
  assert.equal(appearsOnCurrentPublicBookingScreen({}, "/sam-hale-golf"), true);
  assert.equal(appearsOnCurrentPublicBookingScreen({ bookingScreenIds: [] }, "/sam-hale-golf"), false);
  assert.equal(appearsOnCurrentPublicBookingScreen({ bookingScreenIds: ["main"] }, "/sam-hale-golf"), true);
});

test("a business's website is /<business>/site and its pages sit under it", () => {
  assert.deepEqual(publicSiteRoute("/riverside/site"), { business: "riverside", site: "", slug: "home" });
  assert.deepEqual(publicSiteRoute("/Riverside/Site/"), { business: "riverside", site: "", slug: "home" });
  assert.deepEqual(publicSiteRoute("/riverside/site/about"), { business: "riverside", site: "", slug: "about" });
  assert.equal(publicSiteRoute("/riverside"), null);
  assert.equal(publicSiteRoute("/riverside/shop"), null);
  assert.deepEqual(publicSiteRoute("/riverside/site/articles/how-to-practice"), { business: "riverside", site: "", slug: "articles/how-to-practice" }, "a nested address is one page");
  assert.deepEqual(publicSiteRoute("/riverside/site/videos/v/flow"), { business: "riverside", site: "", slug: "videos/v/flow" });
  assert.equal(publicSiteRoute("/riverside/site/a/b/c/d"), null, "four parts deep is no page");
  assert.equal(publicSiteRoute("/group-lessons/site"), null, "a booking screen is not a business");
  assert.equal(publicSiteRoute("/"), null);
});

test("another of a business's websites is /<business>/sites/<name>", () => {
  assert.deepEqual(publicSiteRoute("/riverside/sites/juniors"), { business: "riverside", site: "juniors", slug: "home" });
  assert.deepEqual(publicSiteRoute("/riverside/sites/juniors/about"), { business: "riverside", site: "juniors", slug: "about" });
  assert.deepEqual(publicSiteRoute("/riverside/sites/juniors/articles/how-to-practice"), { business: "riverside", site: "juniors", slug: "articles/how-to-practice" });
  assert.equal(publicSiteRoute("/riverside/sites"), null, "no name, no site");
  assert.equal(publicSiteRoute("/riverside/sites/juniors/a/b/c/d"), null);
});

test("on a business's own domain the root is home and a path of up to three parts is a page", () => {
  assert.equal(customDomainPageSlug("/"), "home");
  assert.equal(customDomainPageSlug("/about"), "about");
  assert.equal(customDomainPageSlug("/About/"), "about");
  assert.equal(customDomainPageSlug("/articles/how-to-practice"), "articles/how-to-practice");
  assert.equal(customDomainPageSlug("/instructional-videos/v/flow"), "instructional-videos/v/flow");
  assert.equal(customDomainPageSlug("/a/b/c/d"), "");
});

test("a screen also answers at an address that does not say lessons", () => {
  assert.deepEqual(publicBookingRoute("/sparky/group"), { business: "sparky", screenId: "group-lessons" });
  assert.deepEqual(publicBookingRoute("/sparky/private"), { business: "sparky", screenId: "private-lessons" });
  // Bare, it is a business's name, as any other first segment is.
  assert.deepEqual(publicBookingRoute("/group"), { business: "group", screenId: "main" });
});
