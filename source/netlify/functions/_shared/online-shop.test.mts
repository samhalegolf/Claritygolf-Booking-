/**
 * The public shop's shelf and order form.
 *
 * The shop takes money from strangers, so the two things worth pinning down
 * are what is on the shelf -- anything wrongly on it is something a stranger
 * can be charged for -- and what an order may say about itself. The paying
 * and settling is the till's, and is tested there.
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  LESSON_ITEM_PREFIX,
  cleanVariants,
  onlineBuyerPersonId,
  onlineShopItems,
  orderLineName,
  readOnlineOrder,
} from "./online-shop.mts";
import { createStripeCheckoutSession } from "./stripe.mts";
import { defaultGiftCardDesign } from "./gift-card.mts";

const lesson = { id: "svc-lesson", name: "1 Hour Lesson", price: 120, lessonFormat: "lesson" };
const fivePack = {
  id: "svc-five",
  name: "Five Lessons",
  price: 500,
  lessonFormat: "package",
  packageAllowance: 5,
  coversServiceIds: ["svc-lesson"],
  sellOnline: true,
};
const voucherRow = { id: "prod-voucher", name: "Lesson Gift Voucher", default_price: 160, active: true, is_voucher: true, sell_online: true };

test("the shelf is the packages and vouchers ticked to show on the website", () => {
  const items = onlineShopItems([lesson, fivePack], [voucherRow], "NZD");
  assert.deepEqual(
    items.map((item) => [item.id, item.kind, item.price, item.credits]),
    [
      [`${LESSON_ITEM_PREFIX}svc-five`, "package", 500, 5],
      ["prod-voucher", "voucher", 160, 0],
    ],
  );
});

test("a single lesson is never on the shelf: it is booked against a time, not bought as a credit", () => {
  const items = onlineShopItems([lesson], [], "NZD");
  assert.deepEqual(items, []);
});

test("an archived, inactive or free package is left off", () => {
  const items = onlineShopItems(
    [
      { ...fivePack, id: "archived", archived: true },
      { ...fivePack, id: "inactive", active: false },
      { ...fivePack, id: "free", price: 0 },
      fivePack,
    ],
    [],
    "NZD",
  );
  assert.deepEqual(items.map((item) => item.id), [`${LESSON_ITEM_PREFIX}svc-five`]);
});

test("a pass or voucher not ticked for the website stays off the shelf", () => {
  const items = onlineShopItems(
    [lesson, fivePack, { ...fivePack, id: "svc-ten", sellOnline: undefined }],
    [voucherRow, { ...voucherRow, id: "counter-only", sell_online: false }],
    "NZD",
  );
  assert.deepEqual(items.map((item) => item.id), [`${LESSON_ITEM_PREFIX}svc-five`, "prod-voucher"]);
});

test("a voucher's options share it: one card, priced from the cheapest, its own gift card to preview", () => {
  const [item] = onlineShopItems(
    [],
    [
      {
        ...voucherRow,
        variants: [
          { id: "fifty", name: "$50", price: 50, description: "Half an hour" },
          { id: "hundred", name: "$100", price: 100 },
        ],
        gift_card_design: { imageUrl: "https://cdn.example/card.png" },
      },
    ],
    "NZD",
  );
  assert.equal(item.price, 50);
  // The artwork is the gift card's to show, not a shop picture.
  assert.deepEqual(item.images, []);
  assert.equal(item.giftCard?.design.imageUrl, "https://cdn.example/card.png");
  assert.deepEqual(item.variants.map((variant) => [variant.id, variant.price, variant.description]), [
    ["fifty", 50, "Half an hour"],
    ["hundred", 100, ""],
  ]);
});

test("a voucher previews its own gift card, else the standard one, else none", () => {
  const standard = { ...defaultGiftCardDesign(), imageUrl: "https://cdn.example/standard.png" };
  const itemNames = new Map([[`${LESSON_ITEM_PREFIX}svc-lesson`, "1 Hour Lesson"]]);
  const [own, plain, forLesson, priceless] = onlineShopItems(
    [],
    [
      { ...voucherRow, id: "own", default_price: 10, gift_card_design: { imageUrl: "https://cdn.example/own.png" } },
      { ...voucherRow, id: "plain", default_price: 20 },
      { ...voucherRow, id: "lesson", default_price: 30, voucher_item_id: `${LESSON_ITEM_PREFIX}svc-lesson` },
      { ...voucherRow, id: "priceless", default_price: 40, voucher_item_id: `${LESSON_ITEM_PREFIX}svc-lesson`, voucher_shows_value: false },
    ],
    "NZD",
    { standard, itemNames },
  );
  assert.equal(own.giftCard?.design.imageUrl, "https://cdn.example/own.png");
  assert.deepEqual([plain.giftCard?.design.imageUrl, plain.giftCard?.item, plain.giftCard?.showsValue], ["https://cdn.example/standard.png", String(voucherRow.name), true]);
  assert.deepEqual([forLesson.giftCard?.item, forLesson.giftCard?.showsValue], ["1 Hour Lesson", true]);
  assert.equal(priceless.giftCard?.showsValue, false);

  // No artwork anywhere: nothing to preview.
  const [bare] = onlineShopItems([], [voucherRow], "NZD", { standard: defaultGiftCardDesign(), itemNames: new Map() });
  assert.equal(bare.giftCard, null);
});

test("only active, priced products ticked as vouchers are sold as vouchers", () => {
  const items = onlineShopItems(
    [],
    [
      voucherRow,
      { ...voucherRow, id: "glove", is_voucher: false, sell_online: false },
      { ...voucherRow, id: "retired", active: false },
      { ...voucherRow, id: "zero", default_price: 0 },
    ],
    "NZD",
  );
  assert.deepEqual(items.map((item) => item.id), ["prod-voucher"]);
});

const gloveRow = {
  id: "prod-glove",
  name: "Players glove",
  default_price: 40,
  active: true,
  is_voucher: false,
  sell_online: true,
  fulfilment: "ship",
  image_urls: ["https://cdn.example/glove.jpg", "https://cdn.example/glove-back.jpg", "http://not-secure.example/x.jpg", "https://cdn.example/glove.jpg"],
  listing_details: "Cabretta leather.\n\nFits true to size.",
  track_stock: true,
  stock_level: 3,
  variants: JSON.stringify([
    { id: "s", name: "Small", price: null },
    { id: "l", name: "Large", price: 45 },
  ]),
};
const bookRow = { id: "prod-book", name: "The book (PDF)", default_price: 15, active: true, sell_online: true, fulfilment: "download", track_stock: false, variants: "[]", account_id: "acct-1", download_files: [{ path: "acct-1/abc-The-book.pdf", name: "The book.pdf", bytes: 1200000 }] };

test("a product is on the shelf once ticked for the website, priced from its cheapest option, with its stock", () => {
  const items = onlineShopItems([], [gloveRow, bookRow, { ...gloveRow, id: "shelf-only", sell_online: false }, { ...gloveRow, id: "retired", active: false }], "NZD");
  assert.deepEqual(
    items.map((item) => [item.id, item.kind, item.price, item.fulfilment, item.stock, item.variants.length]),
    [
      ["prod-glove", "product", 40, "ship", 3, 2],
      ["prod-book", "product", 15, "download", null, 0],
    ],
  );
  // Photos in order, the cover first; only https ones, each once.
  assert.deepEqual(items[0].images, ["https://cdn.example/glove.jpg", "https://cdn.example/glove-back.jpg"]);
  assert.equal(items[0].details, "Cabretta leather.\n\nFits true to size.");
});

test("variants are a list of named choices; a bad entry is dropped and a price must be a number", () => {
  assert.deepEqual(cleanVariants('[{"name":"Small"},{"name":"Large","price":"45","description":"Fits most"},{"name":""},{"id":"x","name":"Odd","price":-1}]'), [
    { id: "v1", name: "Small", price: null, description: "" },
    { id: "v2", name: "Large", price: 45, description: "Fits most" },
    { id: "x", name: "Odd", price: null, description: "" },
  ]);
  assert.deepEqual(cleanVariants("not json"), []);
  assert.deepEqual(cleanVariants([{ id: "a", name: "One" }, { id: "a", name: "Twice" }]), [{ id: "a", name: "One", price: null, description: "" }]);
});

const shelf = onlineShopItems([lesson, fivePack], [voucherRow, gloveRow, bookRow], "NZD");
const buyer = { name: "Sam", email: "sam@example.com" };

test("an order must name things on the shelf, a name and a usable email", () => {
  const base = { ...buyer, lines: [{ itemId: "prod-voucher", quantity: 1 }] };
  assert.deepEqual(readOnlineOrder({ ...base, lines: [{ itemId: `${LESSON_ITEM_PREFIX}svc-lesson` }] }, shelf), { error: "Something in the order is no longer for sale." });
  assert.deepEqual(readOnlineOrder({ ...base, lines: [] }, shelf), { error: "Nothing is in the order." });
  assert.ok("error" in readOnlineOrder({ ...base, name: " " }, shelf));
  assert.ok("error" in readOnlineOrder({ ...base, email: "not-an-email" }, shelf));
  assert.ok(!("error" in readOnlineOrder(base, shelf)));
});

test("the browser names the item and its option, never a price", () => {
  const read = readOnlineOrder({ ...buyer, lines: [{ itemId: "prod-voucher", quantity: 1, unitPrice: 1 }, { itemId: "prod-glove", variantId: "l", quantity: 2, price: 1 }] }, shelf);
  assert.ok(!("error" in read));
  if ("error" in read) return;
  assert.deepEqual(read.order.lines.map((line) => [line.itemId, line.variant?.id ?? "", line.quantity, line.unitPrice]), [
    ["prod-voucher", "", 1, 160],
    ["prod-glove", "l", 2, 45],
  ]);
  assert.equal(read.order.itemsTotal, 250);
  assert.equal(orderLineName(read.order.lines[1]), "Players glove - Large");
});

test("a product with options needs one chosen, and the shelf caps what can be ordered", () => {
  assert.deepEqual(readOnlineOrder({ ...buyer, lines: [{ itemId: "prod-glove", quantity: 1 }] }, shelf), { error: "Choose an option for Players glove." });
  assert.deepEqual(readOnlineOrder({ ...buyer, lines: [{ itemId: "prod-glove", variantId: "s", quantity: 4 }] }, shelf), { error: "Only 3 of Players glove left." });
  assert.deepEqual(
    readOnlineOrder({ ...buyer, lines: [{ itemId: "prod-glove", variantId: "s", quantity: 2 }, { itemId: "prod-glove", variantId: "l", quantity: 2 }] }, shelf),
    { error: "Only 3 of Players glove left." },
    "two sizes of one product share its shelf",
  );
  const soldOut = onlineShopItems([], [{ ...gloveRow, stock_level: 0 }], "NZD");
  assert.equal(soldOut[0].stock, 0, "a sold-out product stays listed");
  assert.deepEqual(readOnlineOrder({ ...buyer, lines: [{ itemId: "prod-glove", variantId: "s", quantity: 1 }] }, soldOut), { error: "Players glove is sold out." });
  assert.ok("error" in readOnlineOrder({ ...buyer, lines: [{ itemId: "prod-book", quantity: 21 }] }, shelf));
  assert.ok(!("error" in readOnlineOrder({ ...buyer, lines: [{ itemId: "prod-book", quantity: 20 }] }, shelf)), "a book has no shelf to run out of");
});

test("shipping is charged once, only when something in the order is posted", () => {
  const posted = readOnlineOrder({ ...buyer, lines: [{ itemId: "prod-glove", variantId: "s", quantity: 2 }, { itemId: "prod-book", quantity: 1 }] }, shelf, 8.5);
  const emailed = readOnlineOrder({ ...buyer, lines: [{ itemId: "prod-book", quantity: 1 }, { itemId: "prod-voucher", quantity: 1 }] }, shelf, 8.5);
  assert.ok(!("error" in posted) && !("error" in emailed));
  if ("error" in posted || "error" in emailed) return;
  assert.deepEqual([posted.order.needsShipping, posted.order.shipping, posted.order.total], [true, 8.5, 103.5]);
  assert.deepEqual([emailed.order.needsShipping, emailed.order.shipping, emailed.order.total], [false, 0, 175]);
});

test("a gift's recipient and message ride on an order with a voucher and are dropped from one without", () => {
  const gift = { name: "Sam", email: "Sam@Example.com", recipientName: "Alex", message: "Happy birthday" };
  const voucher = readOnlineOrder({ ...gift, lines: [{ itemId: "prod-voucher" }] }, shelf);
  const pack = readOnlineOrder({ ...gift, lines: [{ itemId: `${LESSON_ITEM_PREFIX}svc-five` }] }, shelf);
  assert.ok(!("error" in voucher) && !("error" in pack));
  if ("error" in voucher || "error" in pack) return;
  assert.equal(voucher.order.email, "sam@example.com");
  assert.equal(voucher.order.recipientName, "Alex");
  assert.equal(voucher.order.message, "Happy birthday");
  assert.equal(pack.order.recipientName, "");
  assert.equal(pack.order.message, "");
});

test("the webhook and the return page file a new buyer under the same id", () => {
  assert.equal(onlineBuyerPersonId("abc"), onlineBuyerPersonId("abc"));
  assert.notEqual(onlineBuyerPersonId("abc"), onlineBuyerPersonId("abd"));
});

test("an online checkout closes after the time asked for, never sooner than Stripe allows", async () => {
  const realFetch = globalThis.fetch;
  const sent: URLSearchParams[] = [];
  globalThis.fetch = (async (_url: unknown, init?: { body?: unknown }) => {
    sent.push(new URLSearchParams(String(init?.body || "")));
    return new Response(JSON.stringify({ id: "cs_1", url: "https://checkout.stripe.test/cs_1" }), { status: 200 });
  }) as typeof fetch;
  const credential = { secret: "sk_test_x", account: "acct_x", livemode: false, route: "clarity_pay" as const };
  const base = { amount: 160, currency: "NZD", productName: "Voucher", successUrl: "https://x/ok", cancelUrl: "https://x/no" };
  try {
    const before = Math.floor(Date.now() / 1000);
    await createStripeCheckoutSession(credential, { ...base, expiresInMinutes: 60 });
    await createStripeCheckoutSession(credential, { ...base, expiresInMinutes: 5 });
    await createStripeCheckoutSession(credential, base);
    const [hour, tooSoon, unset] = sent.map((params) => params.get("expires_at"));
    assert.ok(Math.abs(Number(hour) - (before + 3600)) <= 5);
    assert.ok(Math.abs(Number(tooSoon) - (before + 1800)) <= 5);
    assert.equal(unset, null);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("a download is on the shelf once it has a file, and says what it comes as", () => {
  const ebook = {
    id: "prod-ebook",
    account_id: "acct-1",
    name: "The Clarity Method",
    default_price: 29,
    active: true,
    sell_online: true,
    fulfilment: "download",
    download_files: [
      { path: "acct-1/abc-Clarity-Method.pdf", name: "Clarity Method.pdf", bytes: 2000000 },
      { path: "acct-1/def-Clarity-Method.epub", name: "Clarity Method.epub", bytes: 900000 },
    ],
  };
  const [item] = onlineShopItems([], [ebook], "NZD");
  assert.deepEqual([item.id, item.fulfilment, item.formats], ["prod-ebook", "download", ["PDF", "EPUB"]]);
  // No file yet: it would take the money and hand over nothing.
  assert.deepEqual(onlineShopItems([], [{ ...ebook, download_files: [] }], "NZD"), []);
  // Another business's file is not this product's to hand over.
  assert.deepEqual(onlineShopItems([], [{ ...ebook, account_id: "acct-2" }], "NZD"), []);
});
