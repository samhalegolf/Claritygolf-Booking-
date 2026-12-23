// The extras that can go out with a hire, each with a quantity. Used by the
// staff booking form and the public hire page, so both offer and limit the
// same things.

import { t } from "../../lib/i18n";
import { extraLeft, extraLineTotal, MAX_EXTRA_QUANTITY, type HireExtra, type HireExtraChoice, type HireExtraHolder } from "../../../netlify/functions/_shared/hire-extras.mts";

type Props = {
  extras: HireExtra[];
  choices: HireExtraChoice[];
  onChange: (choices: HireExtraChoice[]) => void;
  /** Hires already holding extras, to work out how many are left. */
  holders: HireExtraHolder[];
  startDate: string;
  endDate: string;
  days: number;
  money: (amount: number) => string;
};

export function extraPriceLabel(extra: Pick<HireExtra, "price" | "priceMode">, money: (amount: number) => string) {
  return extra.priceMode === "day" ? t("{amount} per day", { amount: money(extra.price) }) : t("{amount} per hire", { amount: money(extra.price) });
}

export default function HireExtrasPicker({ extras, choices, onChange, holders, startDate, endDate, days, money }: Props) {
  if (!extras.length) return null;
  const quantityOf = (id: string) => choices.find((choice) => choice.extraId === id)?.quantity ?? 0;
  const setQuantity = (id: string, quantity: number) =>
    onChange([...choices.filter((choice) => choice.extraId !== id), ...(quantity > 0 ? [{ extraId: id, quantity }] : [])]);

  return (
    <fieldset className="hire-extras">
      <legend>{t("Extras")}</legend>
      {extras.map((extra) => {
        const left = extraLeft(extra, holders, startDate, endDate);
        const quantity = quantityOf(extra.id);
        const most = Math.min(MAX_EXTRA_QUANTITY, left ?? MAX_EXTRA_QUANTITY);
        return (
          <label className="hire-extra" key={extra.id}>
            <span>
              <strong>{extra.name}</strong>
              <small>
                {extraPriceLabel(extra, money)}
                {left !== null ? ` · ${left === 0 ? t("None left for these days") : t("{count} left", { count: left })}` : ""}
              </small>
              {extra.description ? <small>{extra.description}</small> : null}
            </span>
            <input
              aria-label={t("How many: {name}", { name: extra.name })}
              className="w-price"
              disabled={most === 0 && quantity === 0}
              inputMode="numeric"
              max={most}
              min={0}
              onChange={(event) => setQuantity(extra.id, Math.max(0, Math.min(most, Math.floor(Number(event.target.value) || 0))))}
              type="number"
              value={quantity || ""}
              placeholder="0"
            />
            {quantity > 0 ? <em>{money(extraLineTotal(extra.price, extra.priceMode, quantity, days))}</em> : null}
          </label>
        );
      })}
    </fieldset>
  );
}
