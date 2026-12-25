"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { checkGiftCard } from "@/actions/gift-redeem";
import {
  giftCodeFromHash,
  holdGiftCode,
  readGiftCode,
  readHeldGiftCode,
} from "@/lib/gifts/redeem-link";

/**
 * The gift card of the payment step. It lives in the form and not in the step,
 * because the button that confirms needs it and the step is gone from the page
 * when she goes back. A code comes from the emailed card's link (`#gift=…`),
 * from this visit's own copy or from the field, and is asked about whenever the
 * payment step is on screen with a session type; the server judges it again
 * when the booking is confirmed.
 */

export type GiftStepError =
  | "empty"
  | "not_found"
  | "used"
  | "expired"
  | "wrong_treatment"
  | "rate_limited"
  | "failed";

export type GiftView = {
  line: "prompt" | "checking" | "applied" | "error";
  code: string | null;
  error: GiftStepError | null;
  /** With `wrong_treatment`: what the card is for. */
  treatment: string | null;
};

const PROMPT: GiftView = {
  line: "prompt",
  code: null,
  error: null,
  treatment: null,
};

/** A code that will never work again is not kept; one for another treatment is. */
const HOPELESS: readonly GiftStepError[] = ["not_found", "used", "expired"];

export type GiftStep = {
  view: GiftView;
  /** The code in hand, checked or not: shown before the payment step. */
  held: string | null;
  apply: (text: string) => void;
  remove: () => void;
  /** The last step refused it. */
  refuse: (error: GiftStepError) => void;
  /** It paid for the booking. */
  spent: () => void;
};

export function useGiftStep({
  active,
  tierId,
}: {
  /** The payment step is on screen. */
  active: boolean;
  tierId: string | null;
}): GiftStep {
  const [held, setHeld] = useState<string | null>(null);
  const [view, setView] = useState<GiftView>(PROMPT);
  // Only the answer to the last question counts.
  const asked = useRef(0);

  useEffect(() => {
    const { pathname, search, hash } = window.location;
    const linked = giftCodeFromHash(hash);
    if (linked) {
      holdGiftCode(linked);
      window.history.replaceState(
        window.history.state,
        "",
        `${pathname}${search}`,
      );
    }
    // After the first render, so the page the server sent and this one agree.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setHeld(linked ?? readHeldGiftCode());
  }, []);

  const fail = useCallback(
    (error: GiftStepError, code: string | null, treatment?: string) => {
      if (HOPELESS.includes(error)) {
        holdGiftCode(null);
        setHeld(null);
      }
      setView({
        line: "error",
        code,
        error,
        treatment: treatment ?? null,
      });
    },
    [],
  );

  const ask = useCallback(
    (code: string, tier: string) => {
      const mine = ++asked.current;
      setView({ line: "checking", code, error: null, treatment: null });
      void checkGiftCard({ code, tierId: tier })
        .catch(() => ({ ok: false, error: "failed" }) as const)
        .then((answer) => {
          if (asked.current !== mine) return;
          if (!answer.ok) {
            fail(
              answer.error,
              code,
              "treatment" in answer ? answer.treatment : undefined,
            );
            return;
          }
          holdGiftCode(answer.code);
          setHeld(answer.code);
          setView({ ...PROMPT, line: "applied", code: answer.code });
        });
    },
    [fail],
  );

  // She arrives at the payment step with a card in hand (or comes back to it
  // with another treatment): it is asked about on its own.
  const askedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!active) {
      askedFor.current = null;
      return;
    }
    if (!held || !tierId) return;
    const key = `${held}|${tierId}`;
    if (askedFor.current === key) return;
    askedFor.current = key;

    ask(held, tierId);
  }, [active, held, tierId, ask]);

  return {
    view,
    held,
    apply: (text) => {
      if (!tierId) return;
      if (!text.trim()) return fail("empty", null);
      const code = readGiftCode(text);
      if (!code) return fail("not_found", text.trim().toUpperCase());
      askedFor.current = `${code}|${tierId}`;
      ask(code, tierId);
    },
    remove: () => {
      asked.current++;
      holdGiftCode(null);
      setHeld(null);
      setView(PROMPT);
    },
    refuse: (error) => fail(error, view.code),
    spent: () => holdGiftCode(null),
  };
}
