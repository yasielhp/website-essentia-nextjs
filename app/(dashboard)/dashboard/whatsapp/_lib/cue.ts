"use client";

import { play } from "cuelume";
import { isSoundEnabled } from "@/lib/feedback";

/**
 * The sound a new message makes in the dashboard: one short cue, from the same
 * synthesised set as the rest of the dashboard's feedback, behind the same
 * on/off switch (the one in the account menu, `isSoundEnabled`). A browser
 * that blocks audio until the page is used, or one with no Web Audio, plays
 * nothing and says nothing: a sound is never a reason for a poll to fail.
 */
export function playIncomingCue(): void {
  if (!isSoundEnabled()) return;
  try {
    play("attention");
  } catch {
    // Nothing to do: the counter on the menu still says it.
  }
}
