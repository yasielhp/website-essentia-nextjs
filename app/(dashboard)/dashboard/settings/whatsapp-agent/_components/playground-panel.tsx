"use client";

import {
  useCallback,
  useEffect,
  useId,
  useReducer,
  useRef,
  useState,
} from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { SELECT_CLASS, TEXTAREA_CLASS } from "@/constants/form-styles";
import {
  getAgentPlaygroundSession,
  listAgentPlaygroundSessions,
  startAgentPlaygroundSession,
} from "@/actions/whatsapp-agent";
import { useDashboardLocale } from "@/hooks/use-dashboard-locale";
import { getAccessToken } from "@/lib/client-session";
import {
  promptInUse,
  testsUnsavedText,
  type EditorState,
} from "@/lib/whatsapp/agent/editor-state";
import {
  CHAT_TEXT_MAX,
  CHAT_TURN_LIMIT,
  chatReducer,
  INITIAL_CHAT,
  needsNewConversation,
  runSend,
  sendBlock,
  type ChatAction,
  type ChatDeps,
} from "@/lib/whatsapp/agent/playground-state";
import { formatUsd } from "@/lib/whatsapp/agent/screen-format";
import type { PromptSource } from "@/lib/whatsapp/agent/types";
import { postAgentRoute } from "./calls";
import { ChatLines } from "./chat-lines";
import { PersonaPicker, type PersonaMode } from "./persona-picker";
import { TraceDetails } from "./trace-details";

/**
 * The right pane: a test conversation with the real agent. The loop and the
 * tools are the real ones, in rehearsal: reading services, prices and free
 * slots is real, `booking_link` gives the real link, and «pasar a una persona»
 * is only shown. Nothing is sent to WhatsApp and no conversation or booking is
 * touched.
 *
 * What it tests is the SAVED draft (or the live prompt), never the text in the
 * editor's box, and the screen says so while there are unsaved changes. A
 * conversation keeps the client and the prompt it began with: changing either
 * starts a new one. Saving the draft in the middle of a conversation makes the
 * next message `prompt_changed`, and the way out is «Nueva conversación».
 *
 * Every state of the chat, the caps and what each failure means is decided in
 * `lib/whatsapp/agent/playground-state.ts`; this draws it and presses the
 * buttons.
 */
export function PlaygroundPanel({
  configured,
  editor,
}: {
  configured: boolean;
  editor: EditorState;
}) {
  const t = useTranslations("dashboard.whatsappAgent.playground");
  const locale = useDashboardLocale();
  const id = useId();
  const [chat, dispatch] = useReducer(chatReducer, INITIAL_CHAT);
  const [mode, setMode] = useState<PersonaMode>("fictional");
  const [text, setText] = useState("");
  const endRef = useRef<HTMLDivElement>(null);
  const sending = useRef(false);

  // The day's spending, read once when the pane opens (and kept by each turn).
  useEffect(() => {
    let cancelled = false;
    void listAgentPlaygroundSessions(getAccessToken())
      .then((reply) => {
        if (!cancelled && reply.ok) {
          dispatch({ type: "budget", budget: reply.budget });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // The newest line comes into view.
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "nearest" });
  }, [chat.lines.length, chat.pending, chat.failure]);

  const deps: ChatDeps = {
    start: (input) => startAgentPlaygroundSession(getAccessToken(), input),
    turn: (input) => postAgentRoute("turn", input),
    read: (sessionId) => getAgentPlaygroundSession(getAccessToken(), sessionId),
    now: () => new Date(),
  };

  const needsContact = mode === "contact" && chat.persona.kind !== "contact";
  const block = sendBlock(chat, text, configured);
  const canSend = block === null && !needsContact;
  const inUse = promptInUse(editor.view, chat.source);
  const publishedAvailable = editor.view?.published != null;

  const send = useCallback(async () => {
    if (sending.current || !canSend) return;
    sending.current = true;
    const sent = text;
    const watch = (action: ChatAction) => {
      dispatch(action);
      // The box empties only when the message was answered (or the server's
      // account shows it was): a refused one stays, to be sent again.
      if (action.type === "turnOk" || action.type === "synced") setText("");
    };
    try {
      await runSend(deps, chat, sent, watch);
    } finally {
      sending.current = false;
    }
    // `deps` is rebuilt every render from stable functions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canSend, chat, text]);

  const turnsMax = chat.session
    ? chat.session.turns + chat.session.turnsLeft
    : CHAT_TURN_LIMIT;
  const failureText = chat.failure ? t(`errors.${chat.failure.key}`) : null;

  return (
    <section
      aria-labelledby={`${id}-heading`}
      className="border-sand-200 flex min-w-0 flex-col gap-4 rounded-2xl border bg-white p-6"
    >
      <div>
        <h2
          id={`${id}-heading`}
          className="font-display text-petroleum-700 text-xl"
        >
          {t("heading")}
        </h2>
        <p className="text-petroleum-400 mt-1 text-sm">{t("intro")}</p>
      </div>

      {!configured && (
        <div
          role="status"
          className="rounded-xl bg-yellow-50 px-4 py-3 text-sm text-yellow-800"
        >
          <p className="font-medium">{t("notConfigured.title")}</p>
          <p className="mt-1">{t("notConfigured.body")}</p>
        </div>
      )}

      <PersonaPicker
        mode={mode}
        onMode={(next) => {
          setMode(next);
          // Back to a fictional client at once; a contact is chosen by name.
          if (next === "fictional") {
            dispatch({
              type: "persona",
              persona: { kind: "fictional", locale: null },
            });
          }
        }}
        persona={chat.persona}
        onPersona={(persona) => dispatch({ type: "persona", persona })}
        disabled={chat.pending !== null}
      />

      <div className="flex flex-col gap-1.5">
        <label
          htmlFor={`${id}-source`}
          className="text-petroleum-500 text-xs font-medium"
        >
          {t("source.label")}
        </label>
        <select
          id={`${id}-source`}
          value={chat.source}
          disabled={chat.pending !== null}
          onChange={(event) =>
            dispatch({
              type: "source",
              source: event.target.value as PromptSource,
            })
          }
          className={`${SELECT_CLASS} max-w-xs`}
        >
          <option value="draft">{t("source.draft")}</option>
          <option value="published" disabled={!publishedAvailable}>
            {publishedAvailable
              ? t("source.published")
              : t("source.noPublished")}
          </option>
        </select>
        <p className="text-petroleum-400 text-xs">
          {inUse
            ? t(`source.using.${inUse.kind}`, { version: inUse.version })
            : t("source.usingNone")}
        </p>
      </div>

      {testsUnsavedText(editor) && (
        <p
          role="status"
          className="rounded-xl bg-yellow-50 px-4 py-3 text-sm text-yellow-800"
        >
          {t("unsaved")}
        </p>
      )}

      <p className="text-petroleum-500 text-xs" aria-live="polite">
        {t("caps.turns", {
          used: chat.session?.turns ?? 0,
          max: turnsMax,
        })}
        {" · "}
        {t("caps.cost", {
          cost: formatUsd(chat.session?.costCents ?? 0, locale),
        })}
        {chat.budget &&
          ` · ${t("caps.day", {
            spent: formatUsd(chat.budget.spentCents, locale),
            cap: formatUsd(chat.budget.capCents, locale),
          })}`}
      </p>

      <div
        role="log"
        aria-live="polite"
        aria-label={t("log")}
        className="border-sand-200 bg-sand-50 flex max-h-[32rem] min-h-48 flex-col gap-4 overflow-y-auto rounded-xl border p-4"
      >
        {chat.lines.length === 0 && chat.pending === null ? (
          <p className="text-petroleum-400 m-auto text-center text-sm">
            {t("empty")}
          </p>
        ) : (
          <ChatLines
            lines={chat.lines}
            sessionId={chat.session?.id ?? null}
            ratings={chat.ratings}
            onRated={(index, rating) =>
              dispatch({ type: "rating", index, rating })
            }
            pending={chat.pending}
          />
        )}
        {chat.pending !== null && (
          <p className="text-petroleum-400 text-xs" role="status">
            {t("composer.sending")}
          </p>
        )}
        {chat.failure && (
          <div
            role="alert"
            className="flex flex-col gap-2 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-800"
          >
            <p>{failureText}</p>
            {chat.failure.costCents !== null && chat.failure.costCents > 0 && (
              <p className="text-xs">
                {t("failedCost", {
                  cost: formatUsd(chat.failure.costCents, locale),
                })}
              </p>
            )}
            {chat.failure.partialText && (
              <div className="text-xs">
                <p className="font-medium">{t("partial")}</p>
                <p className="whitespace-pre-wrap">
                  {chat.failure.partialText}
                </p>
              </div>
            )}
            {chat.failure.trace && (
              <TraceDetails trace={chat.failure.trace} failed />
            )}
            {needsNewConversation(chat.failure) && (
              <div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => dispatch({ type: "reset" })}
                >
                  {t("newConversation")}
                </Button>
              </div>
            )}
          </div>
        )}
        <div ref={endRef} />
      </div>

      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
        className="flex flex-col gap-2"
      >
        <label
          htmlFor={`${id}-text`}
          className="text-petroleum-500 text-xs font-medium"
        >
          {t("composer.label")}
        </label>
        <textarea
          id={`${id}-text`}
          rows={3}
          value={text}
          maxLength={CHAT_TEXT_MAX}
          disabled={!configured || chat.pending !== null}
          placeholder={t("composer.placeholder")}
          aria-describedby={`${id}-block`}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            // Enter sends; Shift+Enter is a line break (a WhatsApp message has
            // them). Never while an input method is composing a character.
            if (
              event.key === "Enter" &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              void send();
            }
          }}
          className={TEXTAREA_CLASS}
        />
        <p id={`${id}-block`} className="text-petroleum-400 text-xs">
          {needsContact
            ? t("blocks.pick_contact")
            : block && block !== "pending" && block !== "empty"
              ? t(`blocks.${block}`)
              : t("composer.hint")}
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={!canSend}>
            {chat.pending !== null ? t("composer.sending") : t("composer.send")}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={
              chat.pending !== null ||
              (chat.lines.length === 0 && !chat.failure)
            }
            onClick={() => dispatch({ type: "reset" })}
          >
            {t("newConversation")}
          </Button>
        </div>
      </form>
    </section>
  );
}
