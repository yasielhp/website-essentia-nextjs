import type { ReactNode } from "react";
import ConsentManagerProvider from "./provider";

/**
 * Consent management wrapper. `locale` picks the banner's language (the page's
 * own); `thirdPartyScripts={false}` keeps Google Tag Manager, and so Analytics,
 * Clarity and the Meta pixel, out of the subtree whatever the visitor accepts.
 * @see https://c15t.com/docs/frameworks/nextjs/quickstart
 */
export function ConsentManager({
  children,
  locale,
  thirdPartyScripts = true,
}: {
  children: ReactNode;
  locale: string;
  thirdPartyScripts?: boolean;
}) {
  return (
    <ConsentManagerProvider
      locale={locale}
      thirdPartyScripts={thirdPartyScripts}
    >
      {children}
    </ConsentManagerProvider>
  );
}
