// The photos of something shown to the public: a product in the shop, a thing
// to hire. Added from the coach's computer, with the first as the cover.
//
// Photos go where the website's pictures go: shrunk in the browser, into the
// public site-media bucket, so a page can show them to strangers.

import { useRef, useState } from "react";
import { Star, X } from "lucide-react";

import { MAX_PRODUCT_PHOTOS } from "../../../netlify/functions/_shared/online-shop.mts";
import { t } from "../../lib/i18n";
import { prepareImage } from "../site-builder/imagePrep";
import { uploadSiteImage } from "../site-builder/siteApi";

export function PhotoPicker({ photos, onChange, help }: { photos: string[]; onChange: (photos: string[]) => void; help: string }) {
  // Uploads finish one after another while the form may have moved on, so each
  // one adds to what is there now, not to what was there when it started.
  const latest = useRef(photos);
  latest.current = photos;
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");

  async function upload(files: FileList | null) {
    const chosen = Array.from(files || []).slice(0, MAX_PRODUCT_PHOTOS - latest.current.length);
    if (!chosen.length) return;
    setUploading(true);
    setError("");
    try {
      for (const file of chosen) {
        const prepared = await prepareImage(file);
        const url = await uploadSiteImage(prepared.type, prepared.dataBase64);
        latest.current = [...latest.current, url];
        onChange(latest.current);
      }
    } catch (cause) {
      setError(cause instanceof Error && cause.message !== "unreadable" && cause.message !== "not-an-image" ? cause.message : t("Could not read that picture. Try a JPG or PNG."));
    } finally {
      setUploading(false);
    }
  }

  return (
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
                  onClick={() => onChange([url, ...photos.filter((entry) => entry !== url)])}
                >
                  <Star size={14} />
                </button>
              )}
              <button
                type="button"
                className="product-photo-remove"
                aria-label={t("Remove photo")}
                title={t("Remove photo")}
                onClick={() => onChange(photos.filter((entry) => entry !== url))}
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
            <input accept="image/*" type="file" multiple disabled={uploading} onChange={(event) => { void upload(event.target.files); event.target.value = ""; }} />
          </label>
        </div>
      )}
      <p className="field-help">{help}</p>
      {error && <p className="field-help">{error}</p>}
    </div>
  );
}
