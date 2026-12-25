"use client";

import { useId, useState, type KeyboardEvent } from "react";
import { useTranslations } from "next-intl";
import { ConfirmDialog } from "../../messages/email/confirm-dialog";
import { useUnsavedGuard } from "@/hooks/use-unsaved-guard";
import type { AgentKeyStatus } from "@/lib/whatsapp/agent/api-key-shape";
import { isDirty } from "@/lib/whatsapp/agent/editor-state";
import { ApiKeyCard } from "./api-key-card";
import { CorrectionsPanel } from "./corrections-panel";
import { PlaygroundPanel } from "./playground-panel";
import { PromptEditor } from "./prompt-editor";
import { useAgentEditor } from "./use-agent-editor";
import { WhatsAppWelcomeSettings } from "./welcome-panel";

type Tab = "prompt" | "corrections" | "welcome";
const TABS: readonly Tab[] = ["prompt", "corrections", "welcome"];

/**
 * The page's three sections, as tabs of ONE page and both kept mounted (the one
 * that is not shown is only hidden): what was typed in the editor survives a
 * visit to the corrections, a conversation of the playground survives it too,
 * and a draft the suggestion just wrote is already in the editor when it is
 * opened. The editor's state lives here because the corrections need it (a
 * suggestion is only asked on a saved prompt, and it hands back the new one).
 *
 * Unsaved text is protected: a link that would leave the page asks first, and
 * the browser asks before the tab is closed.
 *
 * The third is the inbox's automatic welcome: not the agent's (no model writes
 * it, and it does go out when switched on), but the other thing WhatsApp says
 * by itself, so the two are set in one place.
 *
 * What is known about the model's key comes from the server with the page
 * (`keyStatus`, never the key) and is kept here, because saving a key in its
 * card is what lets the playground and the corrections call the model. A
 * status nobody could read (`null`) is not "no key": the screens stay usable
 * and the server says so if a call finds none.
 */
export function AgentWorkspace({
  keyStatus: initialKeyStatus,
}: {
  keyStatus: AgentKeyStatus | null;
}) {
  const t = useTranslations("dashboard.whatsappAgent");
  const id = useId();
  const editor = useAgentEditor();
  const [keyStatus, setKeyStatus] = useState(initialKeyStatus);
  const configured = keyStatus === null || keyStatus.source !== "none";
  const [tab, setTab] = useState<Tab>("prompt");
  // The corrections and the welcome are read when first opened, not before.
  const [visited, setVisited] = useState<Tab[]>([]);
  const guard = useUnsavedGuard(
    isDirty(editor.state) && editor.state.busy === null,
  );

  const tabId = (value: Tab) => `${id}-tab-${value}`;
  const panelId = (value: Tab) => `${id}-panel-${value}`;

  function show(next: Tab) {
    setTab(next);
    setVisited((now) => (now.includes(next) ? now : [...now, next]));
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const step =
      event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    const target =
      event.key === "Home"
        ? TABS[0]
        : event.key === "End"
          ? TABS[TABS.length - 1]
          : step !== 0
            ? TABS[(TABS.indexOf(tab) + step + TABS.length) % TABS.length]
            : undefined;
    if (!target) return;
    event.preventDefault();
    show(target);
    document.getElementById(tabId(target))?.focus();
  }

  return (
    <div className="px-6 py-8 lg:px-10">
      <h1 className="font-display text-petroleum-700 text-3xl">{t("title")}</h1>
      <p className="text-petroleum-400 mt-2 max-w-3xl text-sm">{t("intro")}</p>
      <p
        role="note"
        className="text-petroleum-500 bg-sand-100 mt-3 max-w-3xl rounded-xl px-4 py-3 text-sm"
      >
        {t("notConnected")}
      </p>

      <ApiKeyCard status={keyStatus} onStatus={setKeyStatus} />

      <div
        role="tablist"
        aria-label={t("tabs.label")}
        onKeyDown={onKeyDown}
        className="border-sand-200 mt-6 flex gap-1 border-b"
      >
        {TABS.map((value) => (
          <button
            key={value}
            id={tabId(value)}
            type="button"
            role="tab"
            aria-selected={tab === value}
            aria-controls={panelId(value)}
            tabIndex={tab === value ? 0 : -1}
            onClick={() => show(value)}
            className={`focus-visible:ring-petroleum-500 -mb-px min-h-11 rounded-t-lg border-b-2 px-5 text-sm font-medium focus-visible:ring-2 focus-visible:outline-none ${
              tab === value
                ? "border-petroleum-700 text-petroleum-700"
                : "text-petroleum-400 hover:text-petroleum-700 border-transparent"
            }`}
          >
            {t(`tabs.${value}`)}
          </button>
        ))}
      </div>

      <div
        id={panelId("prompt")}
        role="tabpanel"
        aria-labelledby={tabId("prompt")}
        hidden={tab !== "prompt"}
        className="mt-6"
      >
        <div className="grid items-start gap-6 lg:grid-cols-2">
          <PromptEditor editor={editor} />
          <PlaygroundPanel configured={configured} editor={editor.state} />
        </div>
      </div>

      <div
        id={panelId("corrections")}
        role="tabpanel"
        aria-labelledby={tabId("corrections")}
        hidden={tab !== "corrections"}
        className="mt-6"
      >
        {visited.includes("corrections") && (
          <CorrectionsPanel
            configured={configured}
            editor={editor}
            onShowEditor={() => {
              show("prompt");
              document.getElementById(tabId("prompt"))?.focus();
            }}
          />
        )}
      </div>

      <div
        id={panelId("welcome")}
        role="tabpanel"
        aria-labelledby={tabId("welcome")}
        hidden={tab !== "welcome"}
        className="mt-6"
      >
        {visited.includes("welcome") && (
          <section className="border-sand-200 rounded-2xl border bg-white p-6">
            <WhatsAppWelcomeSettings />
          </section>
        )}
      </div>

      {guard.pending && (
        <ConfirmDialog
          title={t("discard.title")}
          body={t("discard.body")}
          yesLabel={t("discard.yes")}
          workingLabel={t("discard.yes")}
          noLabel={t("discard.no")}
          returnTo={tabId("prompt")}
          busy={false}
          onCancel={guard.stay}
          onConfirm={guard.leave}
        />
      )}
    </div>
  );
}
