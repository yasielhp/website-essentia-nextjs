import type { ReactNode } from "react";

/**
 * One group of settings. Each carries its own heading ("All sessions", "All
 * vouchers"…), so the card adds none: it only gathers what belongs together.
 */
export function SettingsCard({
  id,
  children,
}: {
  id: string;
  children: ReactNode;
}) {
  return (
    <section
      id={`settings-${id}`}
      className="border-sand-200 scroll-mt-20 rounded-2xl border bg-white p-6"
    >
      {children}
    </section>
  );
}
