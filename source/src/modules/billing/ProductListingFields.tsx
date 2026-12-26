// A product's listing on the website store: its photos, the write-up on its
// own page, how it reaches the buyer and its options.
//
// One set of fields, drawn in two places: the product catalogue's form
// (ProductsPanel) and the website editor's listing editor
// (site-builder/ShopListingEditor). A voucher that is not on the website still
// has options, so the catalogue shows this for a voucher too, with `onWebsite`
// off: the options and nothing else.

import { useRef, useState } from "react";
import { Plus, Star, X } from "lucide-react";

import { MAX_PRODUCT_PHOTOS } from "../../../netlify/functions/_shared/online-shop.mts";
import { t } from "../../lib/i18n";
import { prepareImage } from "../site-builder/imagePrep";
import { uploadSiteImage } from "../site-builder/siteApi";
import { PRODUCT_FILE_ACCEPT, fileFormat, fileSizeLabel, uploadProductFile, type ProductFile } from "./productFiles";
import { newVariantId, type ProductFormValues, type VariantDraft } from "./productForm";

export type ListingDraft = {
  imageUrls: string[];
  listingDetails: string;
  fulfilment: ProductFormValues["fulfilment"];
  downloadFiles: ProductFile[];
  variants: VariantDraft[];
};

export function ProductListingFields({
  value,
  onChange,
  onWebsite,
  isVoucher,
  currency,
  price,
}: {
  value: ListingDraft;
  onChange: (patch: Partial<ListingDraft>) => void;
  /** On the website store: photos, write-up and delivery show. Off: the options alone. */
  onWebsite: boolean;
  isVoucher: boolean;
  currency: string;
  /** The product's own price as typed, shown where an option's price is left blank. */
  price: string;
}) {
  // Uploads finish one after another while the form may have moved on, so each
  // one adds to what is there now, not to what was there when it started.
  const latest = useRef(value);
  latest.current = value;
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [uploadingFile, setUploadingFile] = useState(false);
  const [fileError, setFileError] = useState("");

  // Photos go where the website's pictures go: shrunk in the browser, into
  // the public site-media bucket, so the shop can show them to strangers.
  async function uploadPhotos(files: FileList | null) {
    const chosen = Array.from(files || []).slice(0, MAX_PRODUCT_PHOTOS - latest.current.imageUrls.length);
    if (!chosen.length) return;
    setUploading(true);
    setUploadError("");
    try {
      for (const file of chosen) {
        const prepared = await prepareImage(file);
        const url = await uploadSiteImage(prepared.type, prepared.dataBase64);
        onChange({ imageUrls: [...latest.current.imageUrls, url] });
        latest.current = { ...latest.current, imageUrls: [...latest.current.imageUrls, url] };
      }
    } catch (error) {
      setUploadError(error instanceof Error && error.message !== "unreadable" && error.message !== "not-an-image" ? error.message : t("Could not read that picture. Try a JPG or PNG."));
    } finally {
      setUploading(false);
    }
  }

  // A download's file goes straight to private storage (see productFiles.ts).
  // One file per format: a new PDF replaces the PDF, so uploading a corrected
  // edition is the same button as uploading the first one.
  async function uploadDownload(file: File | undefined) {
    if (!file) return;
    setUploadingFile(true);
    setFileError("");
    try {
      const uploaded = await uploadProductFile(file);
      onChange({ downloadFiles: [...latest.current.downloadFiles.filter((entry) => fileFormat(entry.name) !== fileFormat(uploaded.name)), uploaded] });
    } catch (error) {
      setFileError(error instanceof Error ? error.message : t("Could not upload that file. Check your connection and try again."));
    } finally {
      setUploadingFile(false);
    }
  }

  const photos = value.imageUrls;

  return (
    <>
      {onWebsite && (
        <div className="settings-field product-notes-field">
          <span>{t("Photos")}</span>
          {photos.length ? (
            <ul className="product-photos">
              {photos.map((url, index) => (
                <li key={url} className={index === 0 ? "is-cover" : undefined}>
                  <img src={url} alt="" />
                  {index === 0 ? (
                    <em>{t("Cover")}</em>
                  ) : (
                    <button
                      type="button"
                      className="product-photo-cover"
                      aria-label={t("Make this the cover photo")}
                      title={t("Make this the cover photo")}
                      onClick={() => onChange({ imageUrls: [url, ...photos.filter((entry) => entry !== url)] })}
                    >
                      <Star size={14} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="product-photo-remove"
                    aria-label={t("Remove photo")}
                    title={t("Remove photo")}
                    onClick={() => onChange({ imageUrls: photos.filter((entry) => entry !== url) })}
                  >
                    <X size={14} />
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {photos.length < MAX_PRODUCT_PHOTOS && (
            <div className="product-picture-actions">
              <label className="outline-button logo-upload">
                {uploading ? t("Uploading…") : t("Add photos")}
                <input accept="image/*" type="file" multiple disabled={uploading} onChange={(event) => { void uploadPhotos(event.target.files); event.target.value = ""; }} />
              </label>
            </div>
          )}
          <p className="field-help">
            {isVoucher && !photos.length
              ? t("Leave it empty and the store shows this voucher's own gift card artwork, when it has one.")
              : t("Up to {max} photos. The cover is the one on the shelf; the rest show on the product's own page.", { max: MAX_PRODUCT_PHOTOS })}
          </p>
          {uploadError && <p className="field-help">{uploadError}</p>}
        </div>
      )}
      {onWebsite && (
        <label className="settings-field product-notes-field">
          <span>{t("About this item")}</span>
          <textarea
            value={value.listingDetails}
            onChange={(event) => onChange({ listingDetails: event.target.value })}
            rows={5}
            maxLength={4000}
            placeholder={t("What it is, what is included, sizes, care. Shown on the product's own page. Blank lines start new paragraphs.")}
          />
        </label>
      )}
      {onWebsite && !isVoucher && (
        <>
          <label className="settings-field">
            <span>{t("How it reaches the buyer")}</span>
            <select value={value.fulfilment} onChange={(event) => onChange({ fulfilment: event.target.value as ListingDraft["fulfilment"] })}>
              <option value="collect">{t("Collected in person")}</option>
              <option value="ship">{t("Posted (the payment page asks for an address)")}</option>
              <option value="download">{t("Digital download (files emailed to the buyer)")}</option>
            </select>
          </label>
          {value.fulfilment === "download" && (
            <div className="settings-field product-notes-field">
              <span>{t("Files the buyer gets")}</span>
              {value.downloadFiles.length ? (
                <ul className="product-download-files">
                  {value.downloadFiles.map((file) => (
                    <li key={file.path}>
                      <strong>{fileFormat(file.name)}</strong>
                      <span>{file.name}</span>
                      <span className="product-download-size">{fileSizeLabel(file.bytes)}</span>
                      <button
                        className="text-link-button"
                        type="button"
                        aria-label={t("Remove")}
                        onClick={() => onChange({ downloadFiles: value.downloadFiles.filter((entry) => entry.path !== file.path) })}
                      >
                        <X size={15} />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
              <div className="product-picture-actions">
                <label className="outline-button logo-upload">
                  {uploadingFile ? t("Uploading…") : t("Upload file")}
                  <input
                    accept={PRODUCT_FILE_ACCEPT}
                    type="file"
                    disabled={uploadingFile}
                    onChange={(event) => { void uploadDownload(event.target.files?.[0]); event.target.value = ""; }}
                  />
                </label>
              </div>
              <p className="field-help">
                {value.downloadFiles.length
                  ? t("The buyer is emailed these files with their receipt, with a private link to download them again. Uploading a new file of the same kind replaces the old one.")
                  : t("Upload each format you sell, such as a PDF and an EPUB. It shows on the store once it has a file.")}
              </p>
              {fileError && <p className="field-help">{fileError}</p>}
            </div>
          )}
        </>
      )}
      <div className="settings-field product-notes-field product-variants">
        <span>{isVoucher ? t("Options, e.g. $50, $100 and $200 of the same voucher") : t("Options, e.g. sizes or packs")}</span>
        {value.variants.length ? (
          <div className="product-variant-rows">
            {value.variants.map((variant, index) => {
              const change = (patch: Partial<VariantDraft>) =>
                onChange({ variants: value.variants.map((entry, at) => (at === index ? { ...entry, ...patch } : entry)) });
              return (
                <div className="product-variant-row" key={variant.id}>
                  <input
                    aria-label={t("Option name")}
                    value={variant.name}
                    maxLength={80}
                    placeholder={isVoucher ? t("e.g. $100 voucher") : t("e.g. Large")}
                    onChange={(event) => change({ name: event.target.value })}
                  />
                  <input
                    aria-label={t("Option price ({currency})", { currency })}
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="0.01"
                    value={variant.price}
                    placeholder={price || t("Price")}
                    onChange={(event) => change({ price: event.target.value })}
                  />
                  <input
                    aria-label={t("Option description")}
                    value={variant.description}
                    maxLength={300}
                    placeholder={t("Description (optional)")}
                    onChange={(event) => change({ description: event.target.value })}
                  />
                  <button
                    className="text-link-button"
                    type="button"
                    aria-label={t("Remove option")}
                    onClick={() => onChange({ variants: value.variants.filter((_, at) => at !== index) })}
                  >
                    <X size={15} />
                  </button>
                </div>
              );
            })}
          </div>
        ) : null}
        {value.variants.length < 20 && (
          <button
            className="outline-button"
            type="button"
            onClick={() => onChange({ variants: [...value.variants, { id: newVariantId(), name: "", price: "", description: "" }] })}
          >
            <Plus size={14} /> {t("Add an option")}
          </button>
        )}
        <p className="field-help">
          {isVoucher
            ? t("Each option has its own price and description; a blank price sells at the price above. All options share this voucher's gift card and email.")
            : t("Each option has its own price and description; a blank price sells at the price above. Stock, when counted, is shared across options.")}
        </p>
      </div>
    </>
  );
}
