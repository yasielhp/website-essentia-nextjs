"use client";

import { useState } from "react";
import Image from "next/image";
import { useTranslations } from "next-intl";
import { METHOD_VIDEO_POSTER, METHOD_VIDEO_VIMEO_ID } from "@/constants/method";
import { vimeoEmbedSrc } from "./vimeo";

const FRAME =
  "relative aspect-video w-full overflow-hidden rounded-2xl bg-petroleum-800";

function Photo({ poster }: { poster: string }) {
  // A photo that sits beside the words: decorative, so no alternative text.
  return (
    <Image
      src={poster}
      alt=""
      fill
      sizes="(max-width: 768px) 100vw, 768px"
      className="object-cover"
    />
  );
}

/**
 * What the slot draws for a state, with nothing of its own: `src` is the
 * player's address (null when there is no video), `started` whether somebody
 * pressed the button. Split from `MethodVideo` so each state can be drawn
 * without a browser.
 */
export function MethodVideoView({
  src,
  started,
  onStart,
  poster = METHOD_VIDEO_POSTER,
}: {
  src: string | null;
  started: boolean;
  onStart: () => void;
  poster?: string;
}) {
  const t = useTranslations("method.block");

  // No video: the photo and nothing else, and nothing of Vimeo.
  if (src === null) {
    return (
      <div className={FRAME}>
        <Photo poster={poster} />
      </div>
    );
  }

  if (started) {
    return (
      <div className={FRAME}>
        <iframe
          src={src}
          className="absolute inset-0 h-full w-full"
          allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
          allowFullScreen
          referrerPolicy="strict-origin-when-cross-origin"
          title={t("videoTitle")}
        />
      </div>
    );
  }

  // The poster with a play button: still nothing of Vimeo.
  return (
    <div className={FRAME}>
      <Photo poster={poster} />
      <button
        type="button"
        onClick={onStart}
        aria-label={t("playVideo")}
        className="focus-visible:ring-sand-50 absolute inset-0 flex cursor-pointer items-center justify-center bg-black/20 transition-colors hover:bg-black/30 focus-visible:ring-2 focus-visible:outline-none focus-visible:ring-inset"
      >
        <span className="rounded-full bg-black/40 p-5 backdrop-blur-sm">
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 24 24"
            fill="white"
            className="size-8"
            aria-hidden="true"
          >
            <path d="M8 5v14l11-7z" />
          </svg>
        </span>
      </button>
    </div>
  );
}

/**
 * The slot of the method's video, on the home page.
 *
 * With no video (`METHOD_VIDEO_VIMEO_ID` is null, or is not a Vimeo number) it
 * is the centre's own photo and nothing else. With one, the photo becomes its
 * poster, with a play button: NOTHING of Vimeo loads with the page, not its
 * script, not its cookies and not its segments; the player is added the moment
 * somebody presses the button, and starts by itself because they asked for it.
 */
export function MethodVideo({
  vimeoId = METHOD_VIDEO_VIMEO_ID,
  poster,
}: {
  /** Overridable so both states can be drawn without changing the constant. */
  vimeoId?: string | null;
  poster?: string;
}) {
  const [started, setStarted] = useState(false);
  return (
    <MethodVideoView
      src={vimeoEmbedSrc(vimeoId)}
      started={started}
      onStart={() => setStarted(true)}
      poster={poster}
    />
  );
}
