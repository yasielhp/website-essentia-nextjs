"use client";

import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { isPromoPath } from "./decide";
import { whenIdle } from "./idle";

/**
 * Where the promotional window enters the public site: a tiny client wrapper
 * that renders NOTHING (so the server markup of every page is exactly what it
 * was, and the pages stay static) until the browser is idle, and then loads the
 * window's own code as a chunk of its own (`next/dynamic`, `ssr: false`: no
 * server render, no hydration, nothing in the page's first JavaScript). On a
 * page where the window never shows (`isPromoPath`: the booking flow, her
 * account, the checkouts…) the chunk is not even fetched.
 *
 * It is mounted in the page layout (`app/(site)/[locale]/(page)/layout.tsx`),
 * inside the consent manager and the translations, and not in the root layout
 * of the site: the 404 and the error screens replace the page layout and so
 * never carry it, and what the window reads (its words for "Close", the
 * visitor's answer to the cookie notice) is provided there.
 *
 * `usePathname` only reads the path, so it does not turn the pages dynamic the
 * way `useSearchParams` would.
 */
const PromoModal = dynamic(() => import("./promo-modal"), { ssr: false });

export function PromoModalLoader({ locale }: { locale: string }) {
  const pathname = usePathname();
  const [idle, setIdle] = useState(false);

  useEffect(() => whenIdle(() => setIdle(true)), []);

  if (!idle || !isPromoPath(pathname)) return null;
  return <PromoModal locale={locale} />;
}
