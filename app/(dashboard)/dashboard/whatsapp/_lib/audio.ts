/**
 * The small sums of the thread's own audio player. PURE: no element, no
 * browser, so they are tested as they are.
 */

/** The speeds the player turns through, as WhatsApp's own does. */
export const AUDIO_SPEEDS = [1, 1.5, 2] as const;
export type AudioSpeed = (typeof AUDIO_SPEEDS)[number];

/** The speed after `speed`: 1, 1.5, 2 and round again. */
export function nextSpeed(speed: AudioSpeed): AudioSpeed {
  const at = AUDIO_SPEEDS.indexOf(speed);
  return AUDIO_SPEEDS[(at + 1) % AUDIO_SPEEDS.length]!;
}

/**
 * Seconds as a clock: `0:07`, `1:05`, `12:40`, `1:02:03`. What is not a time a
 * player can show (a length nobody knows yet, which a browser reports as NaN
 * or Infinity for some voice notes) is `0:00`, never "NaN:NaN".
 */
export function formatClock(seconds: number | null | undefined): string {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) {
    return "0:00";
  }
  const whole = Math.floor(seconds);
  const s = String(whole % 60).padStart(2, "0");
  const minutes = Math.floor(whole / 60);
  if (minutes < 60) return `${minutes}:${s}`;
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}:${s}`;
}

/** A length the bar can be drawn against, or null when it is not known. */
export function knownDuration(
  seconds: number | null | undefined,
): number | null {
  return typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0
    ? seconds
    : null;
}
