"use client";

import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { IconSpinner } from "@/components/ui/icons";
import {
  formatClock,
  knownDuration,
  nextSpeed,
  type AudioSpeed,
} from "../_lib/audio";
import { mediaResolver } from "../_lib/media-browser";

/**
 * A voice note or an audio of the thread, with the inbox's own player instead
 * of the browser's (the owner's choice, 2026-12-07): play and pause, where it
 * is, how long it is, and a speed that turns 1×, 1.5×, 2×.
 *
 * NOTHING IS ASKED OF THE SERVER UNTIL PLAY IS PRESSED: the file's address is
 * signed for 60 seconds, so it is asked for at that moment and not when the
 * thread is drawn (a thread full of audios signs nothing). If the address
 * stopped working by the time it is used, ONE new one is asked for and the
 * audio goes on from where it was; after that the player says it could not
 * open the file.
 */
export function AudioPlayer({ messageId }: { messageId: string }) {
  const t = useTranslations("dashboard.whatsappInbox.media");
  const audio = useRef<HTMLAudioElement>(null);
  /** Whether a second address was already asked for. */
  const renewed = useRef(false);
  const [status, setStatus] = useState<
    "idle" | "loading" | "playing" | "paused" | "error"
  >("idle");
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState<number | null>(null);
  const [speed, setSpeed] = useState<AudioSpeed>(1);

  /** Gives the element an address (a fresh one when asked) and plays from `at`. */
  const start = async (fresh: boolean, at: number) => {
    const element = audio.current;
    if (!element) return;
    setStatus("loading");
    const result = await mediaResolver.resolve(messageId, { fresh });
    if (!result.ok) {
      setStatus("error");
      return;
    }
    element.src = result.value.url;
    element.playbackRate = speed;
    if (at > 0) element.currentTime = at;
    try {
      await element.play();
    } catch {
      // The element says why through `onError`; a play refused for any other
      // reason (the tab lost the gesture) leaves it ready to be pressed again.
      setStatus((now) => (now === "loading" ? "paused" : now));
    }
  };

  const toggle = () => {
    const element = audio.current;
    if (!element || status === "loading") return;
    if (status === "playing") {
      element.pause();
      return;
    }
    if (!element.getAttribute("src")) {
      void start(false, 0);
      return;
    }
    void element.play().catch(() => {});
  };

  const failed = () => {
    const element = audio.current;
    if (!element) return;
    mediaResolver.forget(messageId);
    if (renewed.current) {
      setStatus("error");
      return;
    }
    renewed.current = true;
    const at = element.currentTime || 0;
    element.removeAttribute("src");
    void start(true, at);
  };

  const length = knownDuration(duration);
  const playing = status === "playing";

  return (
    <div className="flex flex-col gap-1">
      <div className="bg-sand-100 text-petroleum-700 flex w-64 max-w-full items-center gap-2.5 rounded-full py-1.5 pr-3 pl-1.5">
        <button
          type="button"
          onClick={toggle}
          disabled={status === "loading"}
          aria-label={playing ? t("pause") : t("play")}
          className="bg-petroleum-700 hover:bg-petroleum-800 focus-visible:ring-petroleum-500 inline-flex size-9 shrink-0 items-center justify-center rounded-full text-white transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none disabled:opacity-70"
        >
          {status === "loading" ? (
            <IconSpinner className="size-4 animate-spin" />
          ) : playing ? (
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              className="size-4"
              fill="currentColor"
            >
              <rect x="6" y="5" width="4" height="14" rx="1" />
              <rect x="14" y="5" width="4" height="14" rx="1" />
            </svg>
          ) : (
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              className="size-4 translate-x-px"
              fill="currentColor"
            >
              <path d="M8 5.14v13.72a1 1 0 0 0 1.5.86l11-6.86a1 1 0 0 0 0-1.72l-11-6.86A1 1 0 0 0 8 5.14Z" />
            </svg>
          )}
        </button>
        <input
          type="range"
          min={0}
          max={length ?? 0}
          step={0.1}
          value={length === null ? 0 : Math.min(current, length)}
          disabled={length === null}
          aria-label={t("seek")}
          aria-valuetext={formatClock(current)}
          onChange={(event) => {
            const element = audio.current;
            const to = Number(event.target.value);
            if (!element || !Number.isFinite(to)) return;
            element.currentTime = to;
            setCurrent(to);
          }}
          className="accent-petroleum-700 h-1 min-w-0 flex-1 cursor-pointer disabled:cursor-default"
        />
        <span className="shrink-0 text-xs tabular-nums">
          {length === null || playing || current > 0
            ? formatClock(current)
            : formatClock(length)}
          {length !== null && (playing || current > 0) && (
            <span className="text-petroleum-400"> / {formatClock(length)}</span>
          )}
        </span>
        <button
          type="button"
          onClick={() => {
            const next = nextSpeed(speed);
            setSpeed(next);
            if (audio.current) audio.current.playbackRate = next;
          }}
          aria-label={t("speed", { speed })}
          className="hover:bg-sand-200 focus-visible:ring-petroleum-500 shrink-0 rounded-full px-1.5 py-0.5 text-xs font-medium tabular-nums focus-visible:ring-2 focus-visible:outline-none"
        >
          {speed}×
        </button>
      </div>
      {status === "error" && (
        <p className="text-xs italic opacity-80" role="status">
          {t("error")}
        </p>
      )}
      {/* The sound itself: no address until play is pressed, no controls of
          the browser's own. */}
      <audio
        ref={audio}
        preload="none"
        onPlay={() => setStatus("playing")}
        onPause={() => setStatus((now) => (now === "error" ? now : "paused"))}
        onEnded={() => {
          setStatus("paused");
          setCurrent(0);
        }}
        onTimeUpdate={(event) => setCurrent(event.currentTarget.currentTime)}
        onLoadedMetadata={(event) => setDuration(event.currentTarget.duration)}
        onDurationChange={(event) => setDuration(event.currentTarget.duration)}
        onError={failed}
        className="hidden"
      />
    </div>
  );
}
