"use client";

import { useCallback, useEffect, useReducer, useRef } from "react";
import { useTranslations } from "next-intl";
import {
  getAgentPrompt,
  publishAgentPrompt,
  restoreAgentPrompt,
  saveAgentPromptDraft,
} from "@/actions/whatsapp-agent";
import { getAccessToken } from "@/lib/client-session";
import {
  editorReducer,
  INITIAL_EDITOR,
  publishInput,
  restoreInput,
  saveInput,
  type EditorState,
  type EditorWrite,
} from "@/lib/whatsapp/agent/editor-state";
import { notifySuccess } from "@/lib/feedback";
import type { PromptWriteReply } from "@/lib/whatsapp/agent/prompts";

/**
 * The editor's state and the three writes behind its buttons. Every decision
 * is `editor-state.ts`'s (what may be pressed, what is sent, what an answer
 * becomes); this only reads the prompt when the screen opens, runs one write
 * at a time and hands each answer to the reducer. A call that throws (the
 * connection dropped) is `settledUnknown`: nobody knows whether it landed, and
 * the screen says so and asks to read again.
 */
const WRITTEN = {
  save: "saved",
  publish: "published",
  restore: "restored",
} as const;

export function useAgentEditor() {
  const t = useTranslations("dashboard.whatsappAgent.editor");
  const [state, dispatch] = useReducer(editorReducer, INITIAL_EDITOR);
  // The latest state, for a write that is pressed after a render it was not made in.
  const latest = useRef<EditorState>(state);
  useEffect(() => {
    latest.current = state;
  }, [state]);
  const writing = useRef(false);

  const read = useCallback(
    async (how: "load" | "keep" | "discard" | "refresh") => {
      try {
        const reply = await getAgentPrompt(getAccessToken());
        if (!reply.ok) {
          dispatch({ type: "loadFailed" });
          return;
        }
        dispatch(
          how === "load"
            ? { type: "loaded", view: reply.view }
            : how === "refresh"
              ? { type: "refreshed", view: reply.view }
              : {
                  type: "reloaded",
                  view: reply.view,
                  keepText: how === "keep",
                },
        );
      } catch {
        dispatch({ type: "loadFailed" });
      }
    },
    [],
  );

  useEffect(() => {
    void read("load");
  }, [read]);

  const write = useCallback(
    async (
      kind: EditorWrite,
      call: (state: EditorState) => Promise<PromptWriteReply>,
    ) => {
      if (writing.current) return;
      writing.current = true;
      dispatch({ type: "begin", write: kind });
      try {
        const reply = await call(latest.current);
        dispatch({ type: "settled", write: kind, reply });
        // A refusal is said by the editor itself, over the text.
        if (reply.ok) notifySuccess(t(`notices.${WRITTEN[kind]}`));
      } catch {
        dispatch({ type: "settledUnknown" });
      } finally {
        writing.current = false;
      }
    },
    [t],
  );

  return {
    state,
    dispatch,
    /** Reads the prompt again. `retry` after a failed first read. */
    retry: useCallback(() => {
      dispatch({ type: "loading" });
      void read("load");
    }, [read]),
    reload: useCallback(
      (keepText: boolean): void => {
        void read(keepText ? "keep" : "discard");
      },
      [read],
    ),
    /**
     * Reads the prompt again and lets the reducer decide about the box (it
     * keeps what was typed since). For after something this screen did.
     */
    refresh: useCallback((): void => {
      void read("refresh");
    }, [read]),
    save: useCallback(
      () =>
        write("save", (s) =>
          saveAgentPromptDraft(getAccessToken(), saveInput(s)),
        ),
      [write],
    ),
    publish: useCallback(
      () =>
        write("publish", (s) =>
          publishAgentPrompt(getAccessToken(), publishInput(s)),
        ),
      [write],
    ),
    restore: useCallback(
      (version: number) =>
        write("restore", (s) =>
          restoreAgentPrompt(getAccessToken(), restoreInput(s, version)),
        ),
      [write],
    ),
  };
}

export type AgentEditor = ReturnType<typeof useAgentEditor>;
