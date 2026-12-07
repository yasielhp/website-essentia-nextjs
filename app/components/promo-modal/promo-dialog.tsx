"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { X } from "lucide-react";
import type { PromoReplyText } from "@/lib/promo/response";
import { createBackdropGuard } from "./backdrop-guard";
import { lockScroll } from "./scroll-lock";
import { PromoCaptureForm, type CaptureLabels } from "./promo-capture";
import type { CaptureOutcome } from "./capture";
import { isDrawableTarget, type PromoTarget } from "./target";

/**
 * What a `capture` window brings in place of its code and its button: the
 * site's words, the door that takes the address and the two callbacks. Null
 * is a `button` window, drawn exactly as it always was.
 */
export type PromoCapture = {
  labels: CaptureLabels;
  subscribe: (email: string, consent: boolean) => Promise<CaptureOutcome>;
  /** The door took the address: the container remembers the window as used. */
  onSubscribed: () => void;
};

/**
 * The window itself, as a modal dialog. Everything it shows arrives as props
 * (the container decides WHETHER to show it, `decide.ts`), and every word of the
 * administrator's is drawn as a TEXT NODE: the setting is admin input, so
 * nothing here ever builds markup from it.
 *
 * A native `<dialog>` opened with `showModal()`, as the dashboard's dialogs
 * are: the browser gives it the focus trap (the rest of the page is inert),
 * the top layer (above the cookie button and the header, whatever their
 * z-index) and the Escape key. On top of that:
 *
 *  - `role="dialog"`, `aria-modal`, named by its title and described by its
 *    text;
 *  - the focus goes to the dialog itself, not to a button: a window that
 *    appears while somebody is reading must not put a key press (Space, Enter)
 *    on its button, and a screen reader reads its name and text first;
 *  - Escape, the close button and a click on the backdrop all close it; a
 *    click only counts when it STARTED on the backdrop too, so selecting text
 *    and letting go outside the card does not close it;
 *  - the page behind does not scroll while it is open, and the focus goes back
 *    to what had it when it closes;
 *  - on a phone it is a card at the bottom with a 16 px gutter, on a larger
 *    screen centred; the entrance is a short fade and rise that
 *    `prefers-reduced-motion` turns off (`motion-safe:`), and it is declared
 *    in CSS (`starting:`), so there is no state to flip after mounting.
 *
 * The button is a link, not a `Button`: that one splits its text into letters
 * joined by no-break spaces, and a 40-character label then cannot wrap on a
 * phone. Where it goes is `target` (`target.ts`): the booking page of her
 * language by default, an address of this site the administrator typed (the
 * same tab, through `next/link` with the path exactly as written: the
 * locale-aware Link would prefix the language again), or a full `https://`
 * address (a new tab, `rel="noopener noreferrer"`, and a word for a screen
 * reader that it opens one). A target that is not an address the setting could
 * hold is not made into a link at all: the window is not drawn, because a
 * window with no working button is worse than none.
 */
export function PromoDialog({
  text,
  code,
  discountLine,
  codeLabel,
  closeLabel,
  newTabLabel,
  target,
  capture = null,
  onClose,
  onApply,
}: {
  text: PromoReplyText;
  code: string | null;
  /** «10 % de descuento», or null when there is no coupon. */
  discountLine: string | null;
  /** «Código»: said to a screen reader before the code. */
  codeLabel: string;
  closeLabel: string;
  /** «se abre en una pestaña nueva»: said to a screen reader after an outside link's text. */
  newTabLabel: string;
  /** Where the button goes (`promoTarget`); not read by a `capture` window, which has no link. */
  target: PromoTarget | null;
  /** A window that asks for an address; null for the button window. */
  capture?: PromoCapture | null;
  onClose: () => void;
  onApply: () => void;
}) {
  const id = useId();
  const titleId = `${id}-title`;
  const bodyId = `${id}-body`;
  const chipId = `${id}-code`;
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [backdrop] = useState(createBackdropGuard);

  // The listeners are put once and read the latest callbacks.
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || dialog.open) return;
    const returnTo =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    dialog.showModal();
    dialog.focus();
    // The page behind stops scrolling, and does not jump sideways by the
    // scrollbar's width when it loses its scrollbar (`scroll-lock.ts`).
    const unlock = lockScroll({
      body: document.body,
      window,
      root: document.documentElement,
    });

    return () => {
      unlock();
      if (dialog.open) dialog.close();
      if (returnTo?.isConnected) returnTo.focus();
    };
  }, []);

  const eyebrow = text.eyebrow.trim();
  const body = text.body.trim();
  // What a screen reader reads after the title: the text, and the code with its
  // discount (the chip), which is what the window is for.
  const describedBy =
    [body !== "" ? bodyId : null, code !== null ? chipId : null]
      .filter((value): value is string => value !== null)
      .join(" ") || undefined;

  // Never a link to an address nobody checked: the hooks above have run, and
  // nothing is drawn (the effect finds no dialog to open). A capture window
  // has no link to check.
  if (capture === null && (target === null || !isDrawableTarget(target))) {
    return null;
  }
  const link = target !== null && isDrawableTarget(target) ? target : null;
  const topLine = text.topLine.trim();

  const buttonClass =
    "bg-petroleum-700 hover:bg-petroleum-800 active:bg-petroleum-900 focus-visible:ring-petroleum-500 mt-2 inline-flex min-h-12 w-full items-center justify-center rounded-full px-6 py-3 text-center text-base font-medium break-words text-white transition-colors duration-200 ease-in-out focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none motion-reduce:transition-none sm:w-auto sm:px-8";

  return (
    <dialog
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={describedBy}
      tabIndex={-1}
      // Escape fires `cancel`: the container decides what closing means.
      onCancel={(event) => {
        event.preventDefault();
        onCloseRef.current();
      }}
      onPointerDown={(event) => {
        backdrop.press(event.target === event.currentTarget);
      }}
      onClick={(event) => {
        if (backdrop.click(event.target === event.currentTarget)) {
          onCloseRef.current();
        }
      }}
      // `m-0` and the auto margins live here: Tailwind's reset gives every
      // element `margin: 0`, which cancels the browser's own centring of a
      // modal. On a phone the top margin is auto, which sets the card on the
      // bottom edge, with 16 px at the sides and under it; from `sm` up the
      // vertical margins are auto too, which centres it.
      className="m-0 mx-auto mt-auto mb-4 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-y-auto bg-transparent p-0 text-inherit backdrop:bg-black/50 focus:outline-none sm:my-auto"
    >
      <div className="bg-sand-100 relative flex w-full flex-col items-center gap-3 rounded-3xl px-6 pt-12 pb-8 text-center shadow-xl motion-safe:transition-[opacity,translate] motion-safe:duration-300 motion-safe:ease-out motion-safe:starting:translate-y-6 motion-safe:starting:opacity-0">
        <button
          type="button"
          onClick={onClose}
          aria-label={closeLabel}
          className="text-petroleum-700 hover:bg-petroleum-50 focus-visible:ring-petroleum-500 absolute top-2 right-2 grid size-11 cursor-pointer place-items-center rounded-full transition-colors focus-visible:ring-2 focus-visible:outline-none motion-reduce:transition-none"
        >
          <X aria-hidden="true" className="size-5" />
        </button>

        {capture !== null && topLine !== "" && (
          <p className="text-petroleum-500 text-sm break-words">{topLine}</p>
        )}
        {eyebrow !== "" && (
          <p className="text-petroleum-500 text-xs font-medium tracking-[0.18em] break-words uppercase">
            {eyebrow}
          </p>
        )}
        <h2
          id={titleId}
          className="font-display text-petroleum-700 text-3xl leading-tight tracking-wide text-balance break-words"
        >
          {text.title}
        </h2>
        {body !== "" && (
          <p
            id={bodyId}
            className="text-petroleum-500 text-sm leading-relaxed font-light break-words"
          >
            {body}
          </p>
        )}
        {capture === null && code !== null && (
          <p
            id={chipId}
            className="border-petroleum-400 text-petroleum-700 inline-flex max-w-full flex-wrap items-center justify-center gap-x-2 rounded-full border border-dashed px-4 py-1.5 text-sm"
          >
            <span className="sr-only">{codeLabel}: </span>
            <span
              translate="no"
              className="font-body tracking-[0.12em] break-all"
            >
              {code}
            </span>
            {discountLine !== null && (
              <>
                <span aria-hidden="true">·</span>
                <span>{discountLine}</span>
              </>
            )}
          </p>
        )}
        {capture !== null ? (
          <PromoCaptureForm
            buttonText={text.button}
            fineprint={text.fineprint}
            labels={capture.labels}
            subscribe={capture.subscribe}
            onSubscribed={capture.onSubscribed}
            onDone={onClose}
            buttonClass={buttonClass}
            describedBy={body !== "" ? bodyId : undefined}
          />
        ) : link !== null && link.external ? (
          <a
            href={link.href}
            target="_blank"
            rel="noopener noreferrer"
            onClick={onApply}
            className={buttonClass}
          >
            {text.button}
            <span className="sr-only"> ({newTabLabel})</span>
          </a>
        ) : link !== null ? (
          <Link href={link.href} onClick={onApply} className={buttonClass}>
            {text.button}
          </Link>
        ) : null}
      </div>
    </dialog>
  );
}
