// The one way a paid lesson is marked: "Paid · Card".
//
// Hovering says a little more (the amount, the receipt or invoice, the day).
// Clicking opens the receipt, which links on to Stripe when the money came
// through it. Inside something that is already a button -- a row in a pull
// list -- leave onOpen off and it is a plain label.

import { Check } from "lucide-react";
import { t } from "../../lib/i18n";
import { paidLabel, type LessonPayment, type PaymentRecord } from "./lessonPayment";

export function PaidTag({
  payment,
  onOpen,
  large = false,
}: {
  payment: LessonPayment;
  onOpen?: (record: PaymentRecord) => void;
  /** The size of the button it stands in for, in a row of actions. */
  large?: boolean;
}) {
  const className = large ? "paid-tag is-large" : "paid-tag";
  const detail = payment.detail.filter(Boolean);
  const content = (
    <>
      <Check size={large ? 16 : 12} aria-hidden="true" />
      {paidLabel(payment)}
    </>
  );
  if (!onOpen) {
    return (
      <span className={className} title={detail.join("\n")}>
        {content}
      </span>
    );
  }
  return (
    <button
      className={className}
      title={[...detail, t("Click for the receipt")].join("\n")}
      onClick={(event) => {
        // A tag often sits on a row that is itself clickable.
        event.stopPropagation();
        onOpen(payment.record);
      }}
      type="button"
    >
      {content}
    </button>
  );
}
