// A client's full profile: one page, a wall of blocks, each showing the last
// few things that happened in it.
//
// Like the Business Hub it borrows its layout from, this is a map and not a
// second place to do the work. Every block opens the screen that already owns
// that record: the tabs on the client's row in the list, or their player
// profile for notes, swing reviews and video.

import type { ReactNode } from "react";
import { ArrowLeft, ArrowRight, MapPin, Phone } from "lucide-react";
import { t, tn } from "../../lib/i18n";
import { activeTerminology } from "../../lib/activeMarket";
import { formatMoney } from "../../lib/money";
import { buildWeekDays, formatRange, itemService, itemWeek } from "../calendar/calendarModel";
import { notificationKindLabel, notificationStatusLabel } from "../notifications/notificationModel";
import { passBalanceSummary } from "../passes/passBalance";
import type { PlayerProfileTool } from "../player-profiles/playerTools";
import {
  ClarityBookingPages,
  ClarityCalendar,
  ClarityEmail,
  ClarityLessonsProgrammes,
  ClarityPassesCredits,
  ClarityPayments,
  ClarityProfile,
  ClarityVideoAnalysis,
  type IconComponent,
} from "../shared/ClarityIcons";
import { Loading } from "../shared/Loading";
import type { ClientProfileTab } from "./clientMatching";
import type { ClientProfileController } from "./useClientProfileController";

/** How many recent rows a block shows before it sends you to the full list. */
const RECENT = 3;

/** What the player side of the app holds for this client, newest first. */
export type ClientProfileRecords = {
  notes: Array<{ id: string; title: string; at: string }>;
  reviews: Array<{ id: string; at: string }>;
  videos: Array<{ id: string; title: string; at: string }>;
};

type Row = { key: string; title: ReactNode; detail?: ReactNode; when?: string };

function Block({
  Icon,
  title,
  summary,
  rows,
  empty,
  loading,
  onOpen,
}: {
  Icon: IconComponent;
  title: string;
  summary?: string;
  rows: Row[];
  empty: string;
  loading?: boolean;
  onOpen: () => void;
}) {
  return (
    <section className="bh-section">
      <h3>
        <Icon size={14} />
        {title}
        <button className="client-page-open" onClick={onOpen} type="button">
          {t("View all")}
          <ArrowRight size={14} />
        </button>
      </h3>
      {summary ? (
        <div className="bh-cell">
          <p className="bh-cell-summary">{summary}</p>
        </div>
      ) : null}
      {loading ? (
        <div className="bh-cell">
          <Loading what={title.toLowerCase()} />
        </div>
      ) : rows.length ? (
        rows.map((row) => (
          <div className="bh-cell client-page-row" key={row.key}>
            <div>
              <strong>{row.title}</strong>
              {row.detail ? <span>{row.detail}</span> : null}
            </div>
            {row.when ? <em>{row.when}</em> : null}
          </div>
        ))
      ) : (
        <div className="bh-cell">
          <p className="bh-cell-summary">{empty}</p>
        </div>
      )}
    </section>
  );
}

export function ClientProfilePage({
  clientProfile,
  records,
  onBack,
  onOpenTab,
  onOpenPlayerTool,
}: {
  clientProfile: ClientProfileController;
  records: ClientProfileRecords;
  /** Back to wherever the page was opened from. */
  onBack: () => void;
  /** Open one of the tabs on the client's row in the list. */
  onOpenTab: (tab: ClientProfileTab) => void;
  /** Open this client's player profile on one of its tools. */
  onOpenPlayerTool: (tool: PlayerProfileTool) => void;
}) {
  const {
    selectedClient,
    selectedClientAppointments,
    selectedClientNotifications,
    services,
    clientPasses,
    clientPassesLoadState,
    clientTransactions,
    clientTransactionsLoadState,
    transactionDateLabel,
    billingWorkspaceEnabled,
    openPosCheckoutForClient,
    startClientEdit,
  } = clientProfile;
  if (!selectedClient) return null;

  const terms = activeTerminology();
  const initials =
    selectedClient.name
      .split(/\s+/)
      .filter(Boolean)
      .map((word) => word[0])
      .join("")
      .slice(0, 2)
      .toUpperCase() || "?";
  const passBalance = passBalanceSummary(clientPasses);

  // The list is oldest first; the wall wants the latest at the top.
  const bookingRows: Row[] = selectedClientAppointments
    .slice(-RECENT)
    .reverse()
    .map((appointment) => ({
      key: appointment.id,
      title: itemService(appointment, services)?.name ?? appointment.title,
      when: `${buildWeekDays(itemWeek(appointment))[appointment.day].label}, ${formatRange(appointment.start, appointment.duration)}`,
    }));

  const passRows: Row[] = clientPasses
    .filter((pass) => pass.status === "active")
    .slice(0, RECENT)
    .map((pass) => ({
      key: pass.id,
      title: pass.name,
      when: `${pass.creditsAvailable} / ${pass.creditsAllocated}`,
    }));

  const transactionRows: Row[] = clientTransactions.slice(0, RECENT).map((row) =>
    row.kind === "coupon"
      ? {
          key: `coupon-${row.coupon.id}`,
          title: row.coupon.kind === "credit" ? t("Account credit") : row.coupon.code,
          when: `${formatMoney(row.coupon.remainingValue, row.coupon.currency)} · ${transactionDateLabel(row.date)}`,
        }
      : row.kind === "sale"
        ? {
            key: `sale-${row.sale.id}`,
            title: row.sale.description || row.sale.receiptNumber,
            when: `${formatMoney(row.sale.amount, row.sale.currency)} · ${transactionDateLabel(row.date)}`,
          }
        : {
            key: `invoice-${row.invoice.id}`,
            title: row.invoice.invoiceNumber,
            detail: row.invoice.status,
            when: `${formatMoney(row.invoice.total, row.invoice.currency)} · ${transactionDateLabel(row.date)}`,
          },
  );

  const emailRows: Row[] = selectedClientNotifications.slice(0, RECENT).map((notification) => ({
    key: notification.id,
    title: notification.subject || notificationKindLabel(notification.kind),
    detail: notificationStatusLabel(notification),
    when: notification.createdAt ? transactionDateLabel(notification.createdAt) : "",
  }));

  return (
    <section className="module-page business-hub client-profile-page">
      <button className="outline-button client-page-back" onClick={onBack} type="button">
        <ArrowLeft size={16} />
        {t("Back")}
      </button>

      <article className="bh-identity">
        <span className="bh-avatar" aria-hidden="true">
          {initials}
        </span>
        <div className="bh-identity-main">
          <div className="bh-identity-name">
            <strong>{selectedClient.name}</strong>
            <span className="bh-role">
              {tn(selectedClient.count, "{count} booking", "{count} bookings")}
            </span>
          </div>
          <div className="bh-identity-facts">
            <div>
              <span>
                <ClarityEmail size={14} />
                {t("Email")}
              </span>
              <strong>{selectedClient.email || t("Not set")}</strong>
            </div>
            <div>
              <span>
                <Phone size={14} />
                {t("Phone")}
              </span>
              <strong>{selectedClient.phone || t("Not set")}</strong>
            </div>
            {selectedClient.address ? (
              <div>
                <span>
                  <MapPin size={14} />
                  {t("Address")}
                </span>
                <strong>{selectedClient.address}</strong>
              </div>
            ) : null}
          </div>
        </div>
        <div className="client-page-actions">
          {billingWorkspaceEnabled && (
            <button className="primary-button" onClick={() => openPosCheckoutForClient(selectedClient)} type="button">
              <ClarityPayments size={16} />
              {t("Checkout")}
            </button>
          )}
          <button
            className="outline-button"
            onClick={() => {
              // The edit form lives on the client's row in the list.
              onOpenTab("bookings");
              startClientEdit();
            }}
            type="button"
          >
            <ClarityProfile size={16} />
            {t("Edit")}
          </button>
        </div>
      </article>

      <div className="bh-sections">
        <Block
          Icon={ClarityCalendar}
          title={t("Booking history")}
          rows={bookingRows}
          empty={t("No appointments yet.")}
          onOpen={() => onOpenTab("bookings")}
        />
        <Block
          Icon={ClarityPassesCredits}
          title={t("Passes")}
          summary={
            clientPassesLoadState === "loaded"
              ? `${passBalance.credits} · ${passBalance.credits === 1 ? t("Pass credit available") : t("Pass credits available")}`
              : undefined
          }
          rows={passRows}
          empty={t("No active passes")}
          loading={clientPassesLoadState === "loading"}
          onOpen={() => onOpenTab("passes")}
        />
        <Block
          Icon={ClarityPayments}
          title={t("Transactions")}
          rows={transactionRows}
          empty={t("No transactions for this client yet.")}
          loading={clientTransactionsLoadState === "loading"}
          onOpen={() => onOpenTab("transactions")}
        />
        <Block
          Icon={ClarityEmail}
          title={t("Emails sent")}
          rows={emailRows}
          empty={t("No email receipts recorded yet.")}
          onOpen={() => onOpenTab("notifications")}
        />
        <Block
          Icon={ClarityBookingPages}
          title={t("{serviceSingular} notes", { serviceSingular: terms.serviceSingular })}
          rows={records.notes.slice(0, RECENT).map((note) => ({
            key: note.id,
            title: note.title || t("Untitled"),
            when: transactionDateLabel(note.at),
          }))}
          empty={t("No {serviceSingular} notes yet.", { serviceSingular: terms.serviceSingular.toLowerCase() })}
          onOpen={() => onOpenPlayerTool("notes")}
        />
        <Block
          Icon={ClarityLessonsProgrammes}
          title={t("Swing reviews")}
          rows={records.reviews.slice(0, RECENT).map((review) => ({
            key: review.id,
            title: t("Swing review"),
            when: transactionDateLabel(review.at),
          }))}
          empty={t("No swing reviews yet.")}
          onOpen={() => onOpenPlayerTool("reviews")}
        />
        <Block
          Icon={ClarityVideoAnalysis}
          title={t("Videos")}
          rows={records.videos.slice(0, RECENT).map((video) => ({
            key: video.id,
            title: video.title || t("Untitled"),
            when: transactionDateLabel(video.at),
          }))}
          empty={t("No videos yet.")}
          onOpen={() => onOpenPlayerTool("videos")}
        />
      </div>
    </section>
  );
}
