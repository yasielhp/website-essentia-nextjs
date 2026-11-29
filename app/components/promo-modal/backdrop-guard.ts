/**
 * Whether a click on the dialog's backdrop closes it. A click only counts when
 * the press that began it was on the backdrop too: selecting text inside the
 * card and letting go outside it makes a click whose target is the dialog
 * (their common ancestor), and closing the window on that would throw away what
 * she was reading. Pure, so the rule is tested without a pointer.
 */
export type BackdropGuard = {
  /** A pointer went down; `onBackdrop` is whether its target was the dialog itself. */
  press(onBackdrop: boolean): void;
  /** A click arrived; true when it closes the dialog. Each press is good for one click. */
  click(onBackdrop: boolean): boolean;
};

export function createBackdropGuard(): BackdropGuard {
  let pressedOnBackdrop = false;
  return {
    press(onBackdrop) {
      pressedOnBackdrop = onBackdrop;
    },
    click(onBackdrop) {
      const closes = onBackdrop && pressedOnBackdrop;
      pressedOnBackdrop = false;
      return closes;
    },
  };
}
