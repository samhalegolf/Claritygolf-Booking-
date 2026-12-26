// A product's listing, edited from the website editor's shop.
//
// The same product the catalogue edits (Billing › Products), and the same
// listing fields (billing/ProductListingFields): its name, price, photos,
// write-up, delivery and options. The rest of a product (stock, tax, SKU,
// supplier, a voucher's gift card) stays in the catalogue, one press away.
// Saving tells the shop drawn on the page to read itself again.

import { createContext, useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ExternalLink, X } from "lucide-react";

import { apiFetch } from "../auth/apiFetch";
import { t } from "../../lib/i18n";
import { ProductListingFields, type ListingDraft } from "../billing/ProductListingFields";
import { productValuesFrom, sendProductSave, variantDrafts, variantsFromDrafts, type ProductFormValues } from "../billing/productForm";
import type { BillingCatalogItem } from "../billing/types";
import { Loading } from "../shared/Loading";
import { SHOP_CHANGED_EVENT } from "./siteApi";

/**
 * The way from the website editor to the product catalogue: one product open
 * for editing there, the catalogue itself, or a new product. Null where there
 * is no catalogue to go to.
 */
export const ProductCatalogDoor = createContext<((productId: string, view: "catalog" | "new") => void) | null>(null);

type Draft = ListingDraft & { name: string; price: string; description: string; sellOnline: boolean };

async function failure(response: Response, fallback: string) {
  const data = (await response.json().catch(() => ({}))) as { message?: string; error?: string };
  return data.message || data.error || fallback;
}

export function ShopListingEditor({ productId, currency, onClose, onError }: { productId: string; currency: string; onClose: () => void; onError: (message: string) => void }) {
  const openCatalog = useContext(ProductCatalogDoor);
  const [product, setProduct] = useState<ProductFormValues | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  // Read once per product: a parent that redraws must not start the load again.
  const leave = useRef({ onClose, onError });
  leave.current = { onClose, onError };

  useEffect(() => {
    let cancelled = false;
    apiFetch("/api/billing/products")
      .then(async (response) => {
        if (!response.ok) throw new Error(await failure(response, t("Could not load products and services.")));
        return (await response.json()) as { products?: BillingCatalogItem[] };
      })
      .then((data) => {
        if (cancelled) return;
        const found = (data.products || []).find((candidate) => candidate.id === productId && !candidate.readOnly);
        if (!found) throw new Error(t("That product is no longer in your catalogue."));
        const values = productValuesFrom(found);
        setProduct(values);
        setDraft({
          name: values.name,
          price: String(values.price),
          description: values.description,
          sellOnline: values.sellOnline,
          imageUrls: values.imageUrls,
          listingDetails: values.listingDetails,
          fulfilment: values.fulfilment,
          downloadFiles: values.downloadFiles,
          variants: variantDrafts(values.variants),
        });
      })
      .catch((cause: Error) => {
        if (cancelled) return;
        leave.current.onError(cause.message);
        leave.current.onClose();
      });
    return () => {
      cancelled = true;
    };
  }, [productId]);

  const set = (patch: Partial<Draft>) => setDraft((current) => (current ? { ...current, ...patch } : current));

  async function save() {
    if (!product || !draft || !draft.name.trim()) return;
    setSaving(true);
    try {
      const price = Number(draft.price);
      const response = await sendProductSave({
        ...product,
        ...draft,
        price: Number.isFinite(price) ? price : product.price,
        variants: variantsFromDrafts(draft.variants),
      });
      if (!response.ok) throw new Error(await failure(response, t("Could not save the item.")));
      window.dispatchEvent(new Event(SHOP_CHANGED_EVENT));
      onClose();
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : t("Could not save the item."));
    } finally {
      setSaving(false);
    }
  }

  return createPortal(
    <div className="site-listing-backdrop" onClick={onClose}>
      <div className="site-listing-dialog" role="dialog" aria-modal="true" aria-label={t("Edit listing")} onClick={(event) => event.stopPropagation()}>
        <header className="site-listing-head">
          <h3>{draft?.name || t("Edit listing")}</h3>
          <button type="button" className="icon-button small" aria-label={t("Close")} onClick={onClose}>
            <X size={18} />
          </button>
        </header>
        {!draft || !product ? (
          <Loading what={t("products")} />
        ) : (
          <>
            <div className="site-listing-body product-editor">
              <label className="settings-field pos-settles-toggle">
                <input checked={draft.sellOnline} onChange={(event) => set({ sellOnline: event.target.checked })} type="checkbox" />
                <span>{t("Show on your website store")}</span>
              </label>
              <label className="settings-field">
                <span>{t("Name")}</span>
                <input value={draft.name} maxLength={140} onChange={(event) => set({ name: event.target.value })} />
              </label>
              <label className="settings-field">
                <span>{t("Sell price ({currency})", { currency })}</span>
                <input type="number" inputMode="decimal" min="0" step="0.01" value={draft.price} onChange={(event) => set({ price: event.target.value })} />
              </label>
              <label className="settings-field product-notes-field">
                <span>{t("Short description")}</span>
                <textarea value={draft.description} rows={2} maxLength={600} onChange={(event) => set({ description: event.target.value })} />
              </label>
              <ProductListingFields value={draft} onChange={set} onWebsite isVoucher={product.isVoucher} currency={currency} price={draft.price} />
            </div>
            <footer className="site-listing-foot">
              {openCatalog ? (
                <button type="button" className="text-link-button" onClick={() => openCatalog(productId, "catalog")}>
                  <ExternalLink size={13} /> {t("Stock, tax and the rest: open in the product catalogue")}
                </button>
              ) : null}
              <button type="button" className="outline-button" onClick={onClose}>
                {t("Cancel")}
              </button>
              <button type="button" className="primary-button" disabled={saving || !draft.name.trim()} onClick={() => void save()}>
                {saving ? t("Saving...") : t("Save")}
              </button>
            </footer>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
