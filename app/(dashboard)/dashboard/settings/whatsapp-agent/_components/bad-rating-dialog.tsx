"use client";

import { useEffect, useId, useRef, type Dispatch } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { SELECT_CLASS, TEXTAREA_CLASS } from "@/constants/form-styles";
import {
  EXPECTED_TEXT_MAX,
  RATING_REASONS,
  expectedView,
  type BadModal,
  type BadModalAction,
} from "@/lib/whatsapp/agent/rating-state";
import type { FeedbackReason } from "@/lib/whatsapp/agent/types";

/**
 * «¿Qué tendría que haber dicho?»: the window a «Mal» opens. A native
 * `<dialog>` opened with `showModal()`, so the focus is trapped inside, the
 * page behind is inert and Escape closes it, as the panel's other dialogs
 * (`ConfirmDialog`) do. It exists only while it is open.
 *
 * - Labelled by its title and described by its explanation; the text box has
 *   its own label, is marked required, and says how many of the 2000
 *   characters are used.
 * - The focus starts in the text box and goes back to the «Mal» button that
 *   opened it when it closes.
 * - Cancel, Escape and a click on the backdrop SAVE NOTHING, and are not
 *   honoured while a save is in flight (a write begun is finished).
 * - Pressing Save with nothing written says so beside the box and keeps the
 *   focus there; the server's refusals are shown inside, with the window still
 *   open and the text untouched.
 *
 * What the text may hold is `rating-state.ts`'s, which says the same thing as
 * the server before it does. Everything typed here is plain text.
 */
export function BadRatingDialog({
  state,
  dispatch,
  onSave,
  returnTo,
}: {
  state: BadModal;
  dispatch: Dispatch<BadModalAction>;
  /** Judged and sent by the owner of the rating; the window only asks. */
  onSave: () => void;
  /** The id of the «Mal» button: the focus goes back to it. */
  returnTo: string;
}) {
  const t = useTranslations("dashboard.whatsappAgent.rating");
  const id = useId();
  const titleId = `${id}-title`;
  const descId = `${id}-desc`;
  const textId = `${id}-text`;
  const counterId = `${id}-counter`;
  const problemId = `${id}-problem`;
  const dialogRef = useRef<HTMLDialogElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);

  // The listeners are put once, so they read the latest of these.
  const savingRef = useRef(state.saving);
  const dispatchRef = useRef(dispatch);
  useEffect(() => {
    savingRef.current = state.saving;
    dispatchRef.current = dispatch;
  }, [state.saving, dispatch]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || dialog.open) return;
    dialog.showModal();
    textRef.current?.focus();

    // A click closes it only when the button went DOWN on the backdrop too: a
    // drag that selects text in the box and lets go outside the window also
    // ends in a `click` on the dialog, and that must not throw away what was
    // written (this is the one dialog of the panel that holds typed text).
    let pressedOnBackdrop = false;
    const rememberPress = (event: MouseEvent) => {
      pressedOnBackdrop = event.target === dialog;
    };
    const closeOnBackdrop = (event: MouseEvent) => {
      const onBackdrop = event.target === dialog && pressedOnBackdrop;
      pressedOnBackdrop = false;
      if (onBackdrop && !savingRef.current) {
        dispatchRef.current({ type: "close" });
      }
    };
    // The browser can close a modal dialog on its own (a second Escape with no
    // other interaction in between closes it whatever `cancel` said), and the
    // state would go on saying it is open: the page locked behind a window
    // nobody can see. A native close is read as what it is, a close, except
    // while a save is in flight, when the window stays until its answer.
    const onNativeClose = () => {
      if (savingRef.current) {
        if (!dialog.open) dialog.showModal();
      } else {
        dispatchRef.current({ type: "close" });
      }
    };
    dialog.addEventListener("mousedown", rememberPress);
    dialog.addEventListener("click", closeOnBackdrop);
    dialog.addEventListener("close", onNativeClose);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      dialog.removeEventListener("mousedown", rememberPress);
      dialog.removeEventListener("click", closeOnBackdrop);
      // Before `close()` below, which would otherwise answer itself.
      dialog.removeEventListener("close", onNativeClose);
      document.body.style.overflow = previousOverflow;
      if (dialog.open) dialog.close();
      document.getElementById(returnTo)?.focus();
    };
    // Once per time it is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A refusal of the text puts the cursor back in the box, so it can be fixed.
  useEffect(() => {
    if (state.problem && !state.saving) textRef.current?.focus();
  }, [state.problem, state.saving]);

  const view = expectedView(state);
  // The text is shown as wrong once it was tried, or at once when it is too long.
  const problem = state.problem ?? (view.over ? "too_long" : null);

  return (
    <dialog
      ref={dialogRef}
      role="dialog"
      aria-labelledby={titleId}
      aria-describedby={descId}
      // Escape fires `cancel`; the page's state decides whether this is mounted.
      onCancel={(event) => {
        event.preventDefault();
        if (!state.saving) dispatch({ type: "close" });
      }}
      className="m-auto w-[calc(100vw-2rem)] max-w-lg bg-transparent p-0 backdrop:bg-black/40"
    >
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          onSave();
        }}
        className="w-full rounded-2xl bg-white p-6 shadow-xl"
      >
        <h2 id={titleId} className="font-display text-petroleum-700 text-xl">
          {t("dialog.title")}
        </h2>
        <p id={descId} className="text-petroleum-400 mt-2 text-sm">
          {t("dialog.description")}
        </p>

        <div className="mt-4 flex flex-col gap-1.5">
          <label
            htmlFor={textId}
            className="text-petroleum-500 text-xs font-medium"
          >
            {t("dialog.expectedLabel")}
            <span className="text-red-400" aria-hidden="true">
              {" "}
              *
            </span>
            <span className="sr-only"> ({t("dialog.required")})</span>
          </label>
          <textarea
            ref={textRef}
            id={textId}
            rows={6}
            value={state.text}
            disabled={state.saving}
            required
            aria-required="true"
            aria-invalid={problem ? true : undefined}
            aria-describedby={`${counterId}${problem ? ` ${problemId}` : ""}`}
            onChange={(event) =>
              dispatch({ type: "text", text: event.target.value })
            }
            className={`${TEXTAREA_CLASS} aria-[invalid=true]:border-red-400`}
          />
          <div className="flex items-start justify-between gap-3 text-xs">
            <p
              id={problemId}
              role={problem ? "alert" : undefined}
              className="text-red-600"
            >
              {problem ? t(`problems.${problem}`) : ""}
            </p>
            <p
              id={counterId}
              className={`shrink-0 ${view.over ? "text-red-600" : "text-petroleum-400"}`}
            >
              {t("dialog.counter", {
                count: view.count,
                max: EXPECTED_TEXT_MAX,
              })}
            </p>
          </div>
        </div>

        <div className="mt-3 flex flex-col gap-1.5">
          <label
            htmlFor={`${id}-reason`}
            className="text-petroleum-500 text-xs font-medium"
          >
            {t("dialog.reasonLabel")}
          </label>
          <select
            id={`${id}-reason`}
            value={state.reason}
            disabled={state.saving}
            onChange={(event) =>
              dispatch({
                type: "reason",
                reason: event.target.value as FeedbackReason | "",
              })
            }
            className={SELECT_CLASS}
          >
            <option value="">{t("dialog.reasonNone")}</option>
            {RATING_REASONS.map((reason) => (
              <option key={reason} value={reason}>
                {t(`reasons.${reason}`)}
              </option>
            ))}
          </select>
        </div>

        <div className="mt-6 flex justify-end gap-3">
          <Button
            type="button"
            variant="outline"
            size="md"
            disabled={state.saving}
            onClick={() => dispatch({ type: "close" })}
          >
            {t("dialog.cancel")}
          </Button>
          <Button type="submit" size="md" disabled={state.saving}>
            {state.saving ? t("dialog.saving") : t("dialog.save")}
          </Button>
        </div>
      </form>
    </dialog>
  );
}
