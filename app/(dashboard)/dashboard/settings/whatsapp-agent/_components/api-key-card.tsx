"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import {
  getAgentApiKeyStatus,
  saveAgentApiKey,
} from "@/actions/whatsapp-agent";
import { Button } from "@/components/ui/button";
import { INPUT_CLASS } from "@/constants/form-styles";
import { useDashboardLocale } from "@/hooks/use-dashboard-locale";
import { getAccessToken } from "@/lib/client-session";
import {
  KEY_MAX_LENGTH,
  readTypedKey,
  type AgentKeyStatus,
  type KeySaveError,
} from "@/lib/whatsapp/agent/api-key-shape";
import { formatStamp } from "@/lib/whatsapp/agent/screen-format";
import { notifySuccess, notifyWarning } from "@/lib/feedback";

type Notice =
  | { tone: "good"; key: "saved" }
  | { tone: "warn"; key: "savedUnverified" }
  | { tone: "bad"; key: `errors.${KeySaveError}` | "errors.unknown" }
  | null;

const TONE: Record<"good" | "warn" | "bad", string> = {
  good: "bg-green-50 text-green-800",
  warn: "bg-yellow-50 text-yellow-800",
  bad: "bg-red-50 text-red-700",
};

/**
 * The model's key, as an administrator keeps it: what is known about the one
 * in use (never the key itself, only its last four characters) and one field
 * to store a new one, which replaces it.
 *
 * The key travels to the server once, in the save, and is cleared from the
 * field as soon as the server answers; nothing here keeps it. `status` is
 * `null` when the server could not say (the page's read failed): the card
 * then offers to ask again instead of claiming there is no key.
 */
export function ApiKeyCard({
  status,
  onStatus,
}: {
  status: AgentKeyStatus | null;
  onStatus: (next: AgentKeyStatus | null) => void;
}) {
  const t = useTranslations("dashboard.whatsappAgent.apiKey");
  const tToasts = useTranslations("dashboard.toasts");
  const locale = useDashboardLocale();
  const id = useId();
  const [value, setValue] = useState("");
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState<"save" | "read" | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const working = useRef(false);

  const hasStored = status !== null && status.hint !== null;
  const usable = status !== null && status.source !== "none";

  async function reread() {
    if (working.current) return;
    working.current = true;
    setBusy("read");
    try {
      const reply = await getAgentApiKeyStatus(getAccessToken());
      onStatus(reply.ok ? reply.status : null);
    } catch {
      onStatus(null);
    } finally {
      working.current = false;
      setBusy(null);
    }
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (working.current) return;
    const typed = readTypedKey(value);
    if (!typed.ok) {
      if (typed.problem === "not_a_key") {
        setNotice({ tone: "bad", key: "errors.invalid" });
      }
      return;
    }
    working.current = true;
    setBusy("save");
    setNotice(null);
    try {
      const reply = await saveAgentApiKey(getAccessToken(), { key: typed.key });
      if (reply.ok) {
        setValue("");
        setShown(false);
        onStatus(reply.status);
        // Stored but not checked stays written on the card as well.
        if (reply.verified) notifySuccess(tToasts("apiKeySaved"));
        else {
          notifyWarning(tToasts("apiKeySaved"));
          setNotice({ tone: "warn", key: "savedUnverified" });
        }
      } else {
        setNotice({ tone: "bad", key: `errors.${reply.error}` });
      }
    } catch {
      // The connection dropped: nobody knows whether it was stored.
      setNotice({ tone: "bad", key: "errors.unknown" });
    } finally {
      working.current = false;
      setBusy(null);
    }
  }

  const statusText =
    status === null
      ? t("status.unknown")
      : status.unreadable
        ? t("status.unreadable", { hint: status.hint ?? "" })
        : status.source === "stored"
          ? t("status.stored", {
              hint: status.hint ?? "",
              when: status.updatedAt
                ? formatStamp(status.updatedAt, locale)
                : "",
            })
          : status.source === "environment"
            ? t("status.environment")
            : t("status.none");

  const form = (
    <form onSubmit={onSubmit} className="flex flex-col gap-3" noValidate>
      <div className="flex flex-col gap-1.5">
        <label
          htmlFor={`${id}-key`}
          className="text-petroleum-500 text-xs font-medium"
        >
          {hasStored ? t("field.labelReplace") : t("field.label")}
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <input
            id={`${id}-key`}
            name="agent-model-key"
            type={shown ? "text" : "password"}
            value={value}
            onChange={(event) => setValue(event.target.value)}
            maxLength={KEY_MAX_LENGTH}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            data-1p-ignore
            data-lpignore="true"
            placeholder={t("field.placeholder")}
            aria-describedby={`${id}-help`}
            disabled={busy !== null}
            className={`${INPUT_CLASS} min-w-0 flex-1 font-mono`}
          />
          <Button
            variant="ghost"
            aria-pressed={shown}
            onClick={() => setShown((now) => !now)}
          >
            {shown ? t("field.hide") : t("field.show")}
          </Button>
        </div>
        <p id={`${id}-help`} className="text-petroleum-400 text-xs">
          {t("field.help")}
        </p>
      </div>
      <div>
        <Button type="submit" disabled={busy !== null || value.trim() === ""}>
          {busy === "save" ? t("actions.saving") : t("actions.save")}
        </Button>
      </div>
    </form>
  );

  return (
    <section
      aria-labelledby={`${id}-heading`}
      className="border-sand-200 mt-6 flex max-w-3xl flex-col gap-3 rounded-2xl border bg-white p-6"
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

      <p
        role="status"
        className={`rounded-xl px-4 py-3 text-sm ${
          status !== null && usable && !status.unreadable
            ? "bg-sand-100 text-petroleum-700"
            : "bg-yellow-50 text-yellow-800"
        }`}
      >
        {statusText}
      </p>

      {status === null && (
        <div>
          <Button
            variant="outline"
            disabled={busy !== null}
            onClick={() => void reread()}
          >
            {busy === "read" ? t("actions.reading") : t("actions.retry")}
          </Button>
        </div>
      )}

      {notice && (
        <p
          role={notice.tone === "bad" ? "alert" : "status"}
          className={`rounded-xl px-4 py-3 text-sm ${TONE[notice.tone]}`}
        >
          {t(notice.key)}
        </p>
      )}

      {usable && !status?.unreadable ? (
        <details className="text-sm">
          <summary className="text-petroleum-700 cursor-pointer font-medium">
            {hasStored ? t("actions.replace") : t("actions.storeOwn")}
          </summary>
          <div className="mt-3">{form}</div>
        </details>
      ) : (
        form
      )}
    </section>
  );
}
