"use client";

import { useId, useReducer, useState } from "react";
import { ThumbsDown, ThumbsUp } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { INPUT_CLASS } from "@/constants/form-styles";
import { rateAgentMessage } from "@/actions/whatsapp-agent";
import { getAccessToken } from "@/lib/client-session";
import { clip } from "@/lib/whatsapp/agent/screen-format";
import {
  badInput,
  badModalReducer,
  checkExpected,
  CLOSED_MODAL,
  goodInput,
  RATE_CALL_FAILED,
  RATING_NOTE_MAX,
  rateOutcome,
  type LineRating,
  type RateInput,
  type RateProblem,
} from "@/lib/whatsapp/agent/rating-state";
import { BadRatingDialog } from "./bad-rating-dialog";
import { notifySuccess } from "@/lib/feedback";

const PILL =
  "focus-visible:ring-petroleum-500 inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60";

/**
 * «Bien» and «Mal» under an answer of the agent.
 *
 * «Bien» is saved AT ONCE, with nothing else asked; once saved, «Añadir nota»
 * offers the optional note (the same answer again, with it). «Mal» opens the
 * window «¿Qué tendría que haber dicho?», whose text is required. Either can
 * be changed later: rating again replaces the first rating, and the state is
 * shown on the answer (the pressed button, and what should have been said).
 *
 * The line is rated by the index the SERVER gave it; the snapshot of the
 * conversation is the server's own, never sent from here.
 */
export function RatingBar({
  sessionId,
  index,
  rating,
  onRated,
}: {
  sessionId: string;
  index: number;
  rating: LineRating | undefined;
  onRated: (index: number, rating: LineRating) => void;
}) {
  const t = useTranslations("dashboard.whatsappAgent.rating");
  const tToasts = useTranslations("dashboard.toasts");
  const id = useId();
  const badButtonId = `${id}-bad`;
  const noteId = `${id}-note`;
  const [busy, setBusy] = useState<"good" | "note" | null>(null);
  const [problem, setProblem] = useState<RateProblem | null>(null);
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState("");
  const [modal, dispatchModal] = useReducer(badModalReducer, CLOSED_MODAL);

  async function send(input: RateInput) {
    try {
      const outcome = rateOutcome(
        await rateAgentMessage(getAccessToken(), input),
      );
      if (outcome.kind === "saved") notifySuccess(tToasts("ratingSaved"));
      return outcome;
    } catch {
      return RATE_CALL_FAILED;
    }
  }

  async function pressGood() {
    if (busy || rating?.rating === "good") return;
    setBusy("good");
    setProblem(null);
    const outcome = await send(goodInput(sessionId, index));
    setBusy(null);
    if (outcome.kind === "saved") onRated(index, outcome.rating);
    else setProblem(outcome.problem);
  }

  async function saveNote() {
    if (busy) return;
    setBusy("note");
    setProblem(null);
    const outcome = await send(goodInput(sessionId, index, note));
    setBusy(null);
    if (outcome.kind === "saved") {
      onRated(index, outcome.rating);
      setNoteOpen(false);
    } else {
      setProblem(outcome.problem);
    }
  }

  async function saveBad() {
    if (modal.saving) return;
    const checked = checkExpected(modal.text);
    if (!checked.ok) {
      dispatchModal({ type: "problem", problem: checked.problem });
      return;
    }
    dispatchModal({ type: "submit" });
    const outcome = await send(
      badInput(sessionId, index, checked.text, modal.reason),
    );
    if (outcome.kind === "saved") {
      onRated(index, outcome.rating);
      dispatchModal({ type: "saved" });
    } else {
      dispatchModal({ type: "problem", problem: outcome.problem });
    }
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div
        role="group"
        aria-label={t("group")}
        className="flex flex-wrap items-center gap-2"
      >
        <button
          type="button"
          aria-pressed={rating?.rating === "good"}
          aria-label={t("goodLabel")}
          disabled={busy !== null}
          onClick={() => void pressGood()}
          className={`${PILL} ${
            rating?.rating === "good"
              ? "border-green-300 bg-green-50 text-green-800"
              : "border-sand-200 text-petroleum-500 hover:bg-sand-50 bg-white"
          }`}
        >
          <ThumbsUp className="size-3.5" aria-hidden="true" />
          {t("good")}
        </button>
        <button
          id={badButtonId}
          type="button"
          aria-pressed={rating?.rating === "bad"}
          aria-label={t("badLabel")}
          aria-haspopup="dialog"
          disabled={busy !== null}
          onClick={() =>
            dispatchModal({
              type: "open",
              messageIndex: index,
              existing: rating,
            })
          }
          className={`${PILL} ${
            rating?.rating === "bad"
              ? "border-red-300 bg-red-50 text-red-700"
              : "border-sand-200 text-petroleum-500 hover:bg-sand-50 bg-white"
          }`}
        >
          <ThumbsDown className="size-3.5" aria-hidden="true" />
          {t("bad")}
        </button>
        <span role="status" className="text-petroleum-400 text-xs">
          {busy !== null ? t("saving") : rating ? t("saved") : ""}
        </span>
      </div>

      {problem && (
        <p role="alert" className="text-xs text-red-600">
          {t(`problems.${problem}`)}
        </p>
      )}

      {rating?.rating === "bad" && rating.expectedText && (
        <p className="text-petroleum-500 text-xs">
          <span className="font-medium">{t("shouldHaveSaid")}</span>{" "}
          <span className="whitespace-pre-wrap">
            {clip(rating.expectedText, 240)}
          </span>
          {rating.reason ? ` · ${t(`reasons.${rating.reason}`)}` : ""}
        </p>
      )}

      {rating?.rating === "good" && !noteOpen && (
        <div className="flex items-center gap-2 text-xs">
          {rating.note && (
            <span className="text-petroleum-500 whitespace-pre-wrap">
              {clip(rating.note, 240)}
            </span>
          )}
          <button
            type="button"
            onClick={() => {
              setNote(rating.note ?? "");
              setNoteOpen(true);
            }}
            className="text-petroleum-500 focus-visible:ring-petroleum-500 rounded underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:outline-none"
          >
            {rating.note ? t("editNote") : t("addNote")}
          </button>
        </div>
      )}

      {rating?.rating === "good" && noteOpen && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={noteId} className="text-petroleum-500 text-xs">
            {t("noteLabel")}
          </label>
          <input
            id={noteId}
            type="text"
            value={note}
            maxLength={RATING_NOTE_MAX}
            disabled={busy !== null}
            onChange={(event) => setNote(event.target.value)}
            onKeyDown={(event) => {
              // Enter saves the note, as a one-line box does; it never submits a form.
              if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void saveNote();
              }
            }}
            className={INPUT_CLASS}
          />
          <div className="flex gap-2">
            <Button
              size="sm"
              disabled={busy !== null}
              onClick={() => void saveNote()}
            >
              {busy === "note" ? t("saving") : t("saveNote")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy !== null}
              onClick={() => setNoteOpen(false)}
            >
              {t("dialog.cancel")}
            </Button>
          </div>
        </div>
      )}

      {modal.messageIndex !== null && (
        <BadRatingDialog
          state={modal}
          dispatch={dispatchModal}
          onSave={() => void saveBad()}
          returnTo={badButtonId}
        />
      )}
    </div>
  );
}
