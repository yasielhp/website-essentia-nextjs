"use client";

import dynamic from "next/dynamic";
import { BookingHelpButton } from "./help-button";

/**
 * The booking flow reads `window` and browser storage as it goes, so it stays
 * client-only. Isolating it here keeps the surrounding page server-rendered.
 *
 * While the form's code loads, `loading` shows the help button for the first
 * step (whether that fallback is also in the server's HTML has not been seen:
 * no build was run for it); the form puts its own, for the step on screen, in
 * its place as soon as it mounts.
 */
const BookingContent = dynamic(
  () =>
    import("./booking-content").then((m) => ({ default: m.BookingContent })),
  { ssr: false, loading: () => <BookingHelpButton stepId="service" /> },
);

export function BookingStepper() {
  return <BookingContent />;
}
