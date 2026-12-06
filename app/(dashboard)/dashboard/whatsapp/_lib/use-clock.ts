"use client";

import { useEffect, useState } from "react";

/**
 * The screen's clock, in milliseconds, redrawn every `tickMs` (15 seconds by
 * default: the reply box counts minutes). Nothing else reads the time while
 * drawing: a countdown is `window.remainingMs` less what this clock has
 * advanced since the read, so the screen says «2 h 5 min» without asking the
 * server again, and the box closes at the minute the window does.
 */
export function useClock(tickMs = 15_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), tickMs);
    return () => window.clearInterval(timer);
  }, [tickMs]);
  return now;
}
