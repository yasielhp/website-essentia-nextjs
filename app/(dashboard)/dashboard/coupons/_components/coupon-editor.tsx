"use client";

import { CouponForm } from "./coupon-form";
import { useScopeLoad, useSegmentsLoad } from "./use-coupon-data";
import type { CouponView } from "@/lib/coupons/read";

/**
 * The form with what it reads: the services and session types the coupon may
 * apply to (read when the page opens) and the saved segments (read only when
 * "a saved segment" is chosen). `CouponForm` itself only draws what it is
 * handed, so it can be drawn in any state.
 */
export function CouponEditor({
  coupon,
  codeLocked,
}: {
  coupon: CouponView | null;
  codeLocked: boolean;
}) {
  const scope = useScopeLoad();
  const segments = useSegmentsLoad();
  return (
    <CouponForm
      coupon={coupon}
      codeLocked={codeLocked}
      scope={scope.load}
      segments={segments.load}
      onRetryScope={scope.retry}
      onNeedSegments={segments.need}
      onRetrySegments={segments.retry}
    />
  );
}
