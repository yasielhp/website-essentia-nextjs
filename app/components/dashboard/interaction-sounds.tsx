"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { cueForClick, type PressTarget } from "@/lib/interaction-sounds";
import { interactionSounds } from "@/lib/interaction-sounds.browser";

/** Whether a link opens another page of this tab (a path change will follow). */
function leavesPage(link: PressTarget, event: MouseEvent): boolean {
  if (!(link instanceof HTMLAnchorElement)) return false;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
    return false;
  if (link.target === "_blank" || link.hasAttribute("download")) return false;
  return (
    link.origin === window.location.origin &&
    link.pathname !== window.location.pathname
  );
}

/**
 * The sound of pressing and of moving between pages, for the whole dashboard.
 * Mounted once in its root layout; the public site has no sounds.
 */
export function InteractionSounds() {
  const pathname = usePathname();
  const last = useRef(pathname);

  useEffect(() => {
    // In capture: a switch or a link inside a row stops the click there.
    function onClick(event: MouseEvent) {
      // `element.click()` from the code is not a press.
      if (!event.isTrusted || !(event.target instanceof Element)) return;
      interactionSounds.gesture();
      const cue = cueForClick({
        target: event.target,
        detail: event.detail,
        focused: document.activeElement,
        leavesPage: (link) => leavesPage(link, event),
      });
      if (cue) interactionSounds.press(cue);
    }
    const onHistory = () => interactionSounds.gesture();
    document.addEventListener("click", onClick, true);
    window.addEventListener("popstate", onHistory);
    return () => {
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("popstate", onHistory);
    };
  }, []);

  useEffect(() => {
    if (last.current === pathname) return;
    last.current = pathname;
    interactionSounds.routeChanged();
  }, [pathname]);

  return null;
}
