"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { fetchBookingCoupon } from "@/actions/booking-coupon-view";
import { getAccessToken } from "@/lib/client-session";

/**
 * A line on the edit screen of a booking that took a coupon: changing its
 * session type or its place re-prices it at the LIST price, so the discount is
 * lost, and nobody should find that out afterwards. Nothing is drawn for a
 * booking with no coupon, and nothing while it is being read or if the read
 * fails (the screen is then the one it always was: `fetchBookingCoupon`
 * answers `null` for any failure, including a booking this person may not see).
 */
export function CouponNote({ bookingId }: { bookingId: string }) {
  const t = useTranslations("dashboard.bookings.edit");
  const [code, setCode] = useState<{ bookingId: string; code: string } | null>(
    null,
  );

  useEffect(() => {
    let cancelled = false;
    void fetchBookingCoupon(getAccessToken(), bookingId).then(
      (view) => {
        if (!cancelled) setCode(view ? { bookingId, code: view.code } : null);
      },
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [bookingId]);

  // A note read for another booking is not this booking's.
  if (code === null || code.bookingId !== bookingId) return null;
  return (
    <p
      role="note"
      className="rounded-xl bg-yellow-50 px-4 py-3 text-sm text-yellow-800"
    >
      {t("couponNote", { code: code.code })}
    </p>
  );
}
