"use client";

import type { SupportedLocale } from "@/utils/format";
import type { ContactBonus } from "@/types/bonus";
import type { BookingEventRow } from "@/lib/booking-events/types";
import type { BookingRefundView } from "@/lib/bookings/refund-rules";
import {
  couponRowOf,
  type BookingCouponView,
} from "@/lib/coupons/booking-coupon-line";
import { BonusCard } from "./bonus-card";
import { CouponCard } from "./coupon-card";
import { PaymentLinkCard } from "./payment-link-card";
import { payLinkCardView, type PayLinkStateRead } from "./payment-link-view";
import { RefundCard } from "./refund-card";
import type {
  BookingDetail,
  ClientContact,
  CreatorProfile,
  StaffPerson,
} from "./types";
import {
  ClientCard,
  DateTimeCard,
  HistoryCard,
  LocationCard,
  MetaStrip,
  NotesCard,
  ReservedByCard,
  ServiceCard,
  StaffCard,
} from "./booking-detail-sections";
import { displayNotes } from "./booking-notes";

/**
 * Everything known about one booking: the strip along the top, then a card for
 * the service, the professional, where it happens, when, for whom, what they
 * wrote, who booked it — and last of all, the trail of everything that has
 * happened to it.
 *
 * The order they appear in is the only thing this file decides; each card reads
 * its own fields and brings its own wording.
 */
export function BookingDetailBody({
  booking,
  creator,
  contact,
  events,
  bonuses,
  staffPerson,
  refund,
  coupon,
  payLink,
  locale,
  linkToTransaction,
  onPaymentRecorded,
}: {
  booking: BookingDetail;
  creator: CreatorProfile | null;
  /** The client's record, when the booking is linked to one. */
  contact: ClientContact | null;
  events: BookingEventRow[];
  /** The client's bonuses, for drawing a session from one. */
  bonuses: ContactBonus[];
  /** The professional assigned to it, if the booking has one. */
  staffPerson: StaffPerson | null;
  /** The online payment and its refund; null for a partner or no access. */
  refund: BookingRefundView | null;
  /** The coupon this booking took, when the read found one; null says nothing. */
  coupon: BookingCouponView | null;
  /** What the server says of the booking's payment link; null: not read. */
  payLink: PayLinkStateRead | null;
  locale: SupportedLocale;
  /** Whether the reader may open the transactions screen. */
  linkToTransaction: boolean;
  /** Called after money is taken at the counter, so the screen reloads. */
  onPaymentRecorded: () => void;
}) {
  const notes = displayNotes(booking.notes);
  const couponRow = couponRowOf(coupon, booking);
  const drawnBonus =
    booking.payment_mode === "bonus"
      ? bonuses.find((bonus) => bonus.id === booking.bonus_id)
      : undefined;
  const payLinkView = payLinkCardView({
    status: booking.status,
    state: payLink,
    now: new Date(),
  });

  return (
    <>
      <MetaStrip
        booking={booking}
        locale={locale}
        bonuses={bonuses}
        linkToTransaction={linkToTransaction}
        onPaymentRecorded={onPaymentRecorded}
      />

      <div className="space-y-6">
        {/* Under the strip that carries the payment: it says why the price is
        the one it is. */}
        {couponRow && <CouponCard row={couponRow} locale={locale} />}
        {drawnBonus && booking.contact_id && (
          <BonusCard bonus={drawnBonus} contactId={booking.contact_id} />
        )}
        {/* A booking waiting for the client's payment: whether its hour is
        held and the way to make her a link. Shown only while it waits. */}
        {payLinkView.show && (
          <PaymentLinkCard
            bookingId={booking.id}
            view={payLinkView}
            locale={locale}
            onIssued={onPaymentRecorded}
          />
        )}
        {/* First when money went through Redsys: a refund owed is the thing
        on this booking somebody has to act on. */}
        {refund &&
          (refund.orderId ||
            refund.onlineEur > 0 ||
            refund.unverifiedEur > 0 ||
            refund.duplicates.length > 0) && (
            <RefundCard
              bookingId={booking.id}
              view={refund}
              locale={locale}
              onRecorded={onPaymentRecorded}
            />
          )}
        <ServiceCard booking={booking} staffPerson={staffPerson} />
        {staffPerson && <StaffCard staffPerson={staffPerson} />}
        {booking.location && <LocationCard booking={booking} />}
        <DateTimeCard booking={booking} locale={locale} />
        <ClientCard booking={booking} contact={contact} locale={locale} />
        {notes && <NotesCard notes={notes} />}
        <ReservedByCard booking={booking} creator={creator} />
        {/* Last, and read as a trail: it is the record consulted when someone
        asks why the hour moved or says they were never told, not something to
        scroll past on the way to the client's phone number. */}
        {events.length > 0 && <HistoryCard events={events} locale={locale} />}
      </div>
    </>
  );
}
