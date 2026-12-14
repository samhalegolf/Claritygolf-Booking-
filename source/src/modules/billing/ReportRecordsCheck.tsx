// Billing › Reports: "Check records" for the date range on show.
//
// A report is only as complete as the bank records behind it. The check asks
// the bank for the whole range again, runs the auto approvals, and says what
// it found: nothing new (the report was already complete), what it just added
// or approved (the report was short, and is reloaded), and what is still
// waiting for someone to review. The work is done on the server
// (checkBankRange in _shared/akahu.mts).
import { useEffect, useState } from "react";
import { t, tn } from "../../lib/i18n";

type CheckResult = {
  inRange: number;
  added: number;
  matchedToInvoices: number;
  approvedIn: number;
  approvedOut: number;
  waitingIn: number;
  waitingOut: number;
  earliestRecord: string | null;
};

type CheckState =
  | { step: "idle" }
  | { step: "checking" }
  | { step: "done"; result: CheckResult }
  | { step: "failed"; message: string };

export function ReportRecordsCheck({ start, end, onChanged }: { start: string; end: string; onChanged: () => void }) {
  const [state, setState] = useState<CheckState>({ step: "idle" });

  // A result is about one range: forget it when the range moves.
  useEffect(() => setState({ step: "idle" }), [start, end]);

  async function check() {
    setState({ step: "checking" });
    try {
      const response = await fetch("/api/akahu-sync", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "checkRange", start, end }),
      });
      const data = await response.json().catch(() => ({}));
      if (response.status === 503) throw new Error(t("No bank feed is connected, so there are no bank records to check."));
      if (!response.ok) throw new Error(data?.message || t("Could not check the bank records."));
      const result = data as CheckResult;
      setState({ step: "done", result });
      if (result.added || result.matchedToInvoices || result.approvedIn || result.approvedOut) onChanged();
    } catch (error) {
      setState({ step: "failed", message: error instanceof Error ? error.message : t("Could not check the bank records.") });
    }
  }

  const result = state.step === "done" ? state.result : null;
  const fixed = result ? result.added + result.matchedToInvoices + result.approvedIn + result.approvedOut : 0;
  const waiting = result ? result.waitingIn + result.waitingOut : 0;
  const short = !!result?.earliestRecord && result.earliestRecord > start;

  return (
    <div className="report-records-check">
      <button className="outline-button" type="button" onClick={() => void check()} disabled={!start || !end || state.step === "checking"}>
        {state.step === "checking" ? t("Checking…") : t("Check records")}
      </button>
      {state.step === "idle" && (
        <span className="field-help">{t("Pulls this date range from the bank again and runs the auto approvals, so nothing is missing from the report.")}</span>
      )}
      {state.step === "failed" && <span className="field-help report-check-warn" role="alert">{state.message}</span>}
      {result && (
        <ul className="report-check-list" role="status">
          <li className={short ? "report-check-warn" : "report-check-ok"}>
            {short
              ? t("The bank feed only goes back to {date}. Anything before that is not in this report.", { date: result.earliestRecord || "" })
              : result.added
              ? tn(result.added, "{count} bank record was missing and has been pulled in.", "{count} bank records were missing and have been pulled in.")
              : tn(result.inRange, "All {count} bank record for this range was already here.", "All {count} bank records for this range were already here.")}
          </li>
          {short && result.added > 0 && (
            <li className="report-check-ok">
              {tn(result.added, "{count} bank record was missing and has been pulled in.", "{count} bank records were missing and have been pulled in.")}
            </li>
          )}
          <li className="report-check-ok">
            {result.approvedIn + result.approvedOut + result.matchedToInvoices
              ? t("Auto approvals had not all run: {out} money out and {in} money in just approved, {invoices} matched to invoices.", {
                  out: result.approvedOut,
                  in: result.approvedIn,
                  invoices: result.matchedToInvoices,
                })
              : t("Auto approvals had all run already.")}
          </li>
          <li className={waiting ? "report-check-warn" : "report-check-ok"}>
            {waiting
              ? t("{out} money out and {in} money in from this range are still waiting for you to review, so they are not in the report.", {
                  out: result.waitingOut,
                  in: result.waitingIn,
                })
              : t("Nothing from this range is waiting for review.")}
          </li>
          {fixed > 0 && <li>{t("The report has been reloaded with the changes.")}</li>}
        </ul>
      )}
    </div>
  );
}
