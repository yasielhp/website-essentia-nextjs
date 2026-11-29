"use client";

import { Button } from "@components/ui/button";

export type StepNavigationLabels = {
  back: string;
  /** The text of the "next" button, already composed ("Next: Your details"). */
  next: string;
  /** Shown on "next", and on the final action, while the step is being checked. */
  checking: string;
  /** The final action: "Confirm", "Pay". */
  confirm: string;
  /** Shown on the final action while it is working. */
  confirming: string;
};

/**
 * The back / next / final-action row under a multi-step form.
 *
 * The booking form and the bonus purchase both walk through steps with the same
 * three buttons behaving the same way: "back" from the second step on, "next"
 * until the last step, and the final action there. The words are the callers',
 * so each flow keeps its own.
 */
export function StepNavigation({
  step,
  isLastStep,
  loading,
  checking,
  canProceed,
  backHidden = false,
  onBack,
  onNext,
  onConfirm,
  labels,
}: {
  step: number;
  isLastStep: boolean;
  loading: boolean;
  checking: boolean;
  canProceed: boolean;
  /**
   * The way back is closed: the booking form, once the booking is made, may
   * not change what the booking is. Default open, as every other caller.
   */
  backHidden?: boolean;
  onBack: () => void;
  onNext: () => void;
  onConfirm: () => void;
  labels: StepNavigationLabels;
}) {
  return (
    <div className="flex w-full items-center justify-center gap-3">
      {step > 0 && !backHidden && (
        <Button
          variant="outline"
          size="md"
          onClick={onBack}
          disabled={loading}
          className="flex-1 sm:flex-none"
        >
          {labels.back}
        </Button>
      )}
      {!isLastStep ? (
        <Button
          variant="solid"
          size="md"
          onClick={onNext}
          disabled={!canProceed || checking}
          className="flex-1 sm:flex-none"
        >
          {checking ? labels.checking : labels.next}
        </Button>
      ) : (
        <Button
          variant="solid"
          size="md"
          onClick={onConfirm}
          // `checking` holds the final action too: the booking form's payment
          // step is asking the server about a coupon, and a press in that time
          // would send a code nobody has checked. (The bonus checkout passes
          // `checking={false}`.)
          disabled={loading || checking}
          className="flex-1 sm:flex-none"
        >
          {loading
            ? labels.confirming
            : checking
              ? labels.checking
              : labels.confirm}
        </Button>
      )}
    </div>
  );
}
