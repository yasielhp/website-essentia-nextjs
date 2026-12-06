"use client";

import { useEffect, useState } from "react";

/** `value` as it stood `delayMs` ago and has not changed since: what a search sends, so typing is not a request per letter. */
export function useDebounced<T>(value: T, delayMs: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);
  return settled;
}
