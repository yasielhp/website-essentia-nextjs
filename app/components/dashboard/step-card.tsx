import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";

/**
 * The step being answered in a form that goes step by step: a white card, as
 * in «Nueva reserva». Once answered it folds into a `CompletedRow`.
 */
export function StepCard({
  title,
  next,
  onNext,
  disabled,
  children,
}: {
  title: string;
  /** The button that closes the step; none on a last one that saves instead. */
  next?: string;
  onNext?: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <section className="border-sand-200 animate-fade-in-up flex flex-col gap-4 rounded-2xl border bg-white p-6">
      <h2 className="text-petroleum-500 text-sm font-semibold">{title}</h2>
      {children}
      {next && (
        <Button
          type="button"
          size="sm"
          onClick={onNext}
          disabled={disabled}
          className="self-start"
        >
          {next}
        </Button>
      )}
    </section>
  );
}
