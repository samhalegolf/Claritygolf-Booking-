// A product as its form holds it, and how it is saved.
//
// The product catalogue (ProductsPanel) and the website editor's listing
// editor (site-builder/ShopListingEditor) both edit a product, and a save
// replaces every field on the row. So there is one list of those fields, here:
// what the form holds, how a catalogue item becomes it, and the body the save
// sends. A field added to a product is added in this file once.

import type { GiftCardDesign, GiftEmailWording } from "../../../netlify/functions/_shared/gift-card.mts";
import type { ProductFile } from "./productFiles";
import type { BillingCatalogItem } from "./types";

export type ProductVariant = { id: string; name: string; price: number | null; description: string };

export type ProductFormValues = {
  id: string;
  // Carried, not chosen: editing a retired product must not restore it. Retire
  // and Restore are the buttons in the list.
  active: boolean;
  name: string;
  supplier: string;
  sku: string;
  /** The short line: on the shelf card and the invoice. */
  description: string;
  price: number;
  costPrice: number;
  taxRate: number;
  trackStock: boolean;
  lowStockThreshold: number;
  // Selling this issues a gift voucher rather than just taking money.
  isVoucher: boolean;
  // What its vouchers are for: "" for an amount, else a lesson type or
  // product's catalog id. Whether the gift card prints the value, and how
  // many months a voucher lasts (0: never expires).
  voucherItemId: string;
  /** The service that comes with it (its installation), or "" for none. */
  includesItemId: string;
  voucherShowsValue: boolean;
  voucherExpiryMonths: number;
  // Its listing on the website store: on the shelf or not, its photos (the
  // first is the cover), the longer write-up on its own page, how it reaches
  // the buyer, the files a download hands over, and its options (a size, a
  // pack, a $50 voucher) each with its own price and description or not.
  sellOnline: boolean;
  imageUrls: string[];
  listingDetails: string;
  fulfilment: "collect" | "ship" | "download";
  downloadFiles: ProductFile[];
  variants: ProductVariant[];
  // A voucher's own gift card and email. Null: the standard ones.
  giftCardDesign: GiftCardDesign | null;
  giftEmail: GiftEmailWording | null;
  // Only sent when creating - stock on an existing product moves through an
  // adjustment so a save can't undo a sale made while the form was open.
  openingStock: number;
};

/** A catalogue item as the form's values, every field as it is saved now. */
export function productValuesFrom(product: BillingCatalogItem, fallbackTaxRate = 0): ProductFormValues {
  return {
    id: product.id,
    active: product.active !== false,
    name: product.name,
    supplier: product.supplier || "",
    sku: product.sku || "",
    description: product.description || "",
    price: Number(product.price) || 0,
    costPrice: Number(product.costPrice) || 0,
    taxRate: Number(product.taxRate ?? fallbackTaxRate) || 0,
    trackStock: product.trackStock !== false,
    lowStockThreshold: Number(product.lowStockThreshold) || 0,
    isVoucher: product.isVoucher === true,
    voucherItemId: product.voucherItemId || "",
    includesItemId: product.includesItemId || "",
    voucherShowsValue: product.voucherShowsValue !== false,
    voucherExpiryMonths: Number(product.voucherExpiryMonths) || 0,
    sellOnline: product.sellOnline === true,
    imageUrls: product.imageUrls || [],
    listingDetails: product.listingDetails || "",
    fulfilment: product.fulfilment || "collect",
    downloadFiles: product.downloadFiles || [],
    variants: product.variants || [],
    giftCardDesign: product.giftCardDesign || null,
    giftEmail: product.giftEmail || null,
    openingStock: 0,
  };
}

/** What a save sends. The whole product, always: the server replaces every field. */
export function productSaveBody(values: ProductFormValues) {
  return {
    name: values.name.trim(),
    description: values.description.trim(),
    price: Math.max(0, Number(values.price) || 0),
    costPrice: Math.max(0, Number(values.costPrice) || 0),
    taxRate: Math.min(100, Math.max(0, Number(values.taxRate) || 0)),
    supplier: values.supplier.trim(),
    sku: values.sku.trim(),
    trackStock: values.trackStock,
    isVoucher: values.isVoucher,
    voucherItemId: values.isVoucher ? values.voucherItemId : "",
    includesItemId: values.isVoucher ? "" : values.includesItemId,
    voucherShowsValue: values.voucherShowsValue,
    voucherExpiryMonths: values.isVoucher ? values.voucherExpiryMonths : 0,
    sellOnline: values.sellOnline,
    imageUrls: values.imageUrls,
    listingDetails: values.listingDetails.trim(),
    fulfilment: values.fulfilment,
    downloadFiles: values.downloadFiles,
    variants: values.variants,
    giftCardDesign: values.isVoucher ? values.giftCardDesign : null,
    giftEmail: values.isVoucher ? values.giftEmail : null,
    lowStockThreshold: Math.max(0, Number(values.lowStockThreshold) || 0),
    // Ignored by the backend on an update - stock only moves through an
    // adjustment or a sale.
    stockLevel: values.id ? undefined : Math.round(Number(values.openingStock) || 0),
    // Carried through from the row being edited, so fixing a typo on a retired
    // product does not quietly put it back on the till.
    active: values.active,
  };
}

/** Send a save: a new product, or the whole of an existing one. The response, for the caller to read. */
export function sendProductSave(values: ProductFormValues): Promise<Response> {
  return fetch(values.id ? `/api/billing/products/${encodeURIComponent(values.id)}` : "/api/billing/products", {
    method: values.id ? "PUT" : "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    cache: "no-store",
    body: JSON.stringify(productSaveBody(values)),
  });
}

/** An option as typed: the price stays a string until save, like the form's other numbers. */
export type VariantDraft = { id: string; name: string; price: string; description: string };

export function variantDrafts(variants: ProductVariant[] | undefined): VariantDraft[] {
  return (variants || []).map((variant) => ({
    id: variant.id,
    name: variant.name,
    price: variant.price === null ? "" : String(variant.price),
    description: variant.description || "",
  }));
}

/** The options to save: named ones only, a blank price meaning the item's own. */
export function variantsFromDrafts(drafts: VariantDraft[]): ProductVariant[] {
  return drafts
    .map((draft) => {
      const price = draft.price.trim() === "" ? null : Number(draft.price);
      return {
        id: draft.id,
        name: draft.name.trim().slice(0, 80),
        price: price !== null && Number.isFinite(price) && price >= 0 ? price : null,
        description: draft.description.trim().slice(0, 300),
      };
    })
    .filter((variant) => variant.name)
    .slice(0, 20);
}

export const newVariantId = () => `v${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
