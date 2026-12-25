"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@components/ui/button";
import { typedCodeInput, type CouponView } from "@/lib/coupons/step-state";

/**
 * The coupon row of the payment step: the prompt «¿Tienes un cupón?», the field
 * with its Apply button, and the line of a coupon in force («Cupón CODE · −7,00
 * € · Quitar»). It decides nothing about the coupon: what each state is, what
 * the answers mean and when the button to the bank is off are in
 * `app/lib/coupons/step-state.ts`, and this only draws the view it is given and
 * says what she did (apply, remove, close).
 *
 * WHAT A SCREEN READER GETS
 *  - the field has a visible label, and while a check runs it is read-only (not
 *    disabled: a disabled field drops the focus it has) and marked busy;
 *  - the result is a polite live region that is always in the page, so what
 *    it says (checking, applied, the coupon not adding) is announced when it
 *    changes; an error is its own `role="alert"` and is tied to the field with
 *    `aria-describedby`;
 *  - Remove is named after the coupon it removes: «Quitar cupón BIENVENIDA10».
 *
 * WHAT THE PHONE GETS: the field is 16 px or more (below that iOS zooms the
 * page when it takes focus) and the row wraps instead of overflowing a narrow
 * screen.
 *
 * FOCUS: opening the field, and a failed apply, move it to the field only when
 * SHE caused them (a refusal that arrives on its own, from a code kept in the
 * browser, never steals it); removing and closing return it to the prompt,
 * which is where the button she pressed used to be.
 */

/**
 * The id of the coupon row, so the form can bring it into view when the last
 * step or the bank refuses the coupon (the notice is in this row, inside the
 * summary, and the button she pressed is below it).
 */
export const COUPON_ROW_ID = "booking-coupon-row";

export type CouponLineProps = {
  view: CouponView;
  /** The discount as the page writes money, without its sign: «7,00 €». */
  amountText: string | null;
  onApply: (text: string) => void;
  onRemove: () => void;
  /** She closed the field (after a refusal, this forgets the code that failed). */
  onDismiss: () => void;
};

const SPINNER =
  "border-petroleum-200 border-t-petroleum-600 size-4 shrink-0 animate-spin rounded-full border-2";

/** A button that reads as a link, with a hit area taller than its text. */
const LINK_BUTTON =
  "text-petroleum-600 hover:text-petroleum-800 -my-2 py-2 max-md:py-3 text-sm underline underline-offset-2 transition-colors focus-visible:ring-2 focus-visible:ring-petroleum-500 focus-visible:outline-none rounded-sm";

export function CouponField({
  view,
  autoFocus,
  onApply,
  onClose,
}: {
  view: CouponView;
  autoFocus: boolean;
  onApply: (text: string) => void;
  onClose: () => void;
}) {
  const t = useTranslations("booking.couponStep");
  const id = useId();
  const errorId = `${id}-error`;
  // The code she tried (a refusal), or the one being checked (she pressed
  // Apply again): never a blank field in the middle of her retry.
  const [text, setText] = useState(view.rejected ?? view.code ?? "");
  const checking = view.line === "checking";
  // Nothing can be changed while a check runs or the confirmation is in
  // flight (`view.frozen`): the field only reads, the buttons are off.
  const locked = checking || view.frozen;
  const error = view.line === "error" ? view.notice : null;

  return (
    <form
      noValidate
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        // Enter applies, as the button does.
        event.preventDefault();
        if (!locked) onApply(text);
      }}
    >
      <label htmlFor={id} className="text-petroleum-500 text-sm font-medium">
        {t("fieldLabel")}
      </label>
      <div className="flex items-center gap-2">
        <input
          id={id}
          type="text"
          value={text}
          onChange={(event) => setText(typedCodeInput(event.target.value))}
          // Read-only, not disabled, while a check runs: a disabled field
          // drops the focus it has, and the check would leave her nowhere.
          readOnly={locked}
          aria-busy={checking || undefined}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          autoFocus={autoFocus}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={32}
          // `text-base` (16 px) on a phone: smaller makes iOS zoom the page.
          className={`bg-sand-100 text-petroleum-700 min-w-0 flex-1 rounded-xl border px-4 py-2.5 text-base tracking-wide uppercase transition-colors duration-200 outline-none focus:ring-2 md:text-sm ${
            error
              ? "border-red-300 focus:border-red-400 focus:ring-red-100"
              : "border-sand-300 focus:border-petroleum-400 focus:ring-petroleum-100"
          }`}
        />
        {checking && <span aria-hidden="true" className={SPINNER} />}
        <Button
          type="submit"
          variant="outline"
          size="md"
          disabled={locked}
          className="shrink-0 px-5"
        >
          {t("apply")}
        </Button>
      </div>
      {error && (
        <p id={errorId} role="alert" className="text-sm text-red-600">
          {t(`errors.${error}`)}
          {view.nothingCharged && <> {t("nothingCharged")}</>}
        </p>
      )}
      <div>
        <button
          type="button"
          className={LINK_BUTTON}
          disabled={locked}
          onClick={onClose}
        >
          {t("cancel")}
        </button>
      </div>
    </form>
  );
}

export function CouponLine({
  view,
  amountText,
  onApply,
  onRemove,
  onDismiss,
}: CouponLineProps) {
  const t = useTranslations("booking.couponStep");
  // The field is open because she opened it (the prompt) or because a refusal
  // brought it back; `acted` is whether SHE did something to it, which is what
  // gives it the focus.
  const [opened, setOpened] = useState(false);
  const [acted, setActed] = useState(false);
  const promptRef = useRef<HTMLButtonElement>(null);
  const removeRef = useRef<HTMLButtonElement>(null);
  const focusPrompt = useRef(false);
  // She applied a code and is waiting for its answer: when it is applied the
  // focus goes to the Remove button that has taken the place of the field she
  // was typing in. Only then: a coupon that arrives on its own (a link, the
  // browser's copy) never takes the focus.
  const focusRemove = useRef(false);

  const holding = view.line === "applied" || view.line === "beaten";
  const showField =
    view.line === "error" ||
    (opened && (view.line === "prompt" || view.line === "checking"));

  // Back to the prompt after removing or closing: put the focus where the
  // button she pressed was, once the prompt is there.
  useEffect(() => {
    if (focusPrompt.current && view.line === "prompt" && !showField) {
      focusPrompt.current = false;
      promptRef.current?.focus();
    }
    if (focusRemove.current) {
      if (view.line === "applied" || view.line === "beaten") {
        focusRemove.current = false;
        removeRef.current?.focus();
      } else if (view.line === "error" || view.line === "prompt") {
        // It did not become a coupon: nothing to hand the focus to.
        focusRemove.current = false;
      }
    }
  });

  const status =
    view.line === "checking"
      ? t("checking")
      : view.line === "applied" && view.code && amountText
        ? t("announceApplied", { code: view.code, amount: amountText })
        : view.line === "beaten"
          ? t("beaten")
          : "";

  return (
    <div id={COUPON_ROW_ID} className="flex scroll-mt-24 flex-col gap-2">
      {holding && view.code ? (
        <div className="flex items-baseline justify-between gap-3 text-sm">
          <span className="text-petroleum-400 min-w-0 break-words">
            {t("applied", { code: view.code })}
            <span aria-hidden="true"> · </span>
            <button
              ref={removeRef}
              type="button"
              className={LINK_BUTTON}
              aria-label={t("removeNamed", { code: view.code })}
              disabled={view.frozen}
              onClick={() => {
                focusPrompt.current = true;
                setOpened(false);
                setActed(false);
                onRemove();
              }}
            >
              {t("remove")}
            </button>
          </span>
          {view.line === "applied" && amountText && (
            <span className="text-petroleum-700 shrink-0">−{amountText}</span>
          )}
        </div>
      ) : showField ? (
        <CouponField
          // A refusal brings the field back with the code that failed.
          key={view.line === "error" ? `error-${view.code ?? ""}` : "typing"}
          view={view}
          autoFocus={acted}
          onApply={(text) => {
            focusRemove.current = true;
            setActed(true);
            // The field stays on screen, read-only, while it is checked.
            setOpened(true);
            onApply(text);
          }}
          onClose={() => {
            focusPrompt.current = true;
            setOpened(false);
            setActed(false);
            onDismiss();
          }}
        />
      ) : view.line === "checking" ? (
        <div className="flex items-center gap-2 text-sm">
          <span aria-hidden="true" className={SPINNER} />
          <span className="text-petroleum-400 min-w-0 break-words">
            {view.code ? t("applied", { code: view.code }) : t("label")}
          </span>
        </div>
      ) : (
        <div className="flex items-baseline text-sm">
          <button
            ref={promptRef}
            type="button"
            className={LINK_BUTTON}
            disabled={view.frozen}
            onClick={() => {
              setOpened(true);
              setActed(true);
            }}
          >
            {t("prompt")}
          </button>
        </div>
      )}
      <p
        aria-live="polite"
        // What is said when a coupon is applied is already on the row; it is
        // announced, not repeated on screen.
        className={
          // Only the coupon the online discount beats is said on screen: the
          // spinner shows a check, and words appearing and going would make
          // the card jump.
          view.line === "beaten"
            ? "text-petroleum-500 text-sm leading-relaxed"
            : "sr-only"
        }
      >
        {status}
      </p>
    </div>
  );
}
