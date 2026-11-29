import { getPathname } from "../../../i18n/navigation";

/**
 * Where the window's button goes: the booking page of the visitor's language
 * (`/booking`, `/es/reserva`), through the router's own helper so a renamed
 * route cannot leave this one behind, and with the coupon's code as `?cupon=`
 * when the window carries one. The booking page already reads that parameter
 * (`codeFromSearch`), so the code also arrives in a browser that will not keep
 * anything in its storage (a private window).
 */
export function promoBookingHref(
  locale: "en" | "es",
  code: string | null,
): string {
  return getPathname({
    locale,
    href:
      code === null
        ? "/booking"
        : { pathname: "/booking", query: { cupon: code } },
  });
}
