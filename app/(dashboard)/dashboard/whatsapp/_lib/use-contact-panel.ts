"use client";

import { useCallback, useEffect, useState } from "react";
import { fetchContactDetail } from "@/actions/contacts";
import { getAccessToken } from "@/lib/client-session";
import {
  consentsOf,
  nextBooking,
  type ContactConsents,
  type NextBooking,
} from "./contact-view";
import { payableBookings, type PayableBooking } from "./payable-bookings";

/** What the panel shows of the person a conversation is linked to. */
export type ContactPanelData = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  /** `es` or `en`; null when the record has none. */
  language: string | null;
  /** `female`, `male` or `other`; null when not given. */
  gender: string | null;
  /** The day she was born, `YYYY-MM-DD`; null when not given. */
  birthdate: string | null;
  consents: ContactConsents;
  next: NextBooking | null;
  /** The bookings that wait for payment and can be given a payment link. */
  payable: PayableBooking[];
};

export type ContactPanelLoad =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "failed" }
  | { status: "ready"; panel: ContactPanelData };

/**
 * Reads the linked contact once when a conversation with one is opened (it is
 * not polled), with the action the contact's own page uses: it answers with her
 * record and her bookings, and asks the role itself. A contact that cannot be
 * read is a failure with a way to try again, never an empty panel.
 */
export function useContactPanel(contactId: string | null): {
  load: ContactPanelLoad;
  retry: () => void;
} {
  const [held, setHeld] = useState<{
    key: string;
    result: Exclude<ContactPanelLoad, { status: "idle" | "loading" }>;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const key = contactId === null ? null : `${contactId}|${attempt}`;

  useEffect(() => {
    if (contactId === null || key === null) return;
    let active = true;
    void fetchContactDetail(getAccessToken(), contactId)
      .then((detail) => {
        if (!active) return;
        if (!detail.found) {
          setHeld({ key, result: { status: "failed" } });
          return;
        }
        const { contact } = detail;
        const name = [contact.first_name, contact.last_name]
          .filter((part): part is string => Boolean(part && part.trim()))
          .join(" ");
        setHeld({
          key,
          result: {
            status: "ready",
            panel: {
              id: contact.id,
              name,
              email: contact.email,
              phone: contact.phone,
              language: contact.preferred_language ?? null,
              gender: contact.gender ?? null,
              birthdate: contact.birthdate ?? null,
              consents: consentsOf(contact),
              next: nextBooking(detail.bookings, Date.now()),
              payable: payableBookings(detail.bookings, Date.now()),
            },
          },
        });
      })
      .catch(() => {
        if (active) setHeld({ key, result: { status: "failed" } });
      });
    return () => {
      active = false;
    };
  }, [contactId, key]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  if (key === null) return { load: { status: "idle" }, retry };
  if (!held || held.key !== key) return { load: { status: "loading" }, retry };
  return { load: held.result, retry };
}
