import { play } from "cuelume";
import { createSoundController } from "@/lib/interaction-sounds";

/** The one controller of the page. The sound switch is the engine's own. */
export const interactionSounds = createSoundController({
  play: (cue) => {
    try {
      play(cue, { emphasis: "subtle" });
    } catch {
      // A browser with no audio: a sound is never a reason for anything to fail.
    }
  },
  now: () => Date.now(),
  defer: (fn) => {
    const timer = setTimeout(fn, 0);
    return () => clearTimeout(timer);
  },
});
