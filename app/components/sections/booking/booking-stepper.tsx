"use client";

import dynamic from "next/dynamic";
import { BookingHelpButton } from "./help-button";

/**
 * The booking flow reads `window` and browser storage as it goes, so it stays
 * client-only. Isolating it here keeps the surrounding page server-rendered.
 *
 * While it loads (and in the page's HTML) the help button is already there,
 * for the first step: the form puts its own, for the step on screen, in its
 * place as soon as it mounts.
 */
const BookingContent = dynamic(
  () =>
    import("./booking-content").then((m) => ({ default: m.BookingContent })),
  { ssr: false, loading: () => <BookingHelpButton stepId="service" /> },
);

export function BookingStepper() {
  return <BookingContent />;
}
