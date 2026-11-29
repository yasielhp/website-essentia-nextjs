"use client";

import { Component, type ReactNode } from "react";

/**
 * Whatever goes wrong inside the promotional window, the page does not hear of
 * it. Without this, an error in the window (or in its code failing to load) is
 * caught by the nearest error boundary up the tree, which is the site's error
 * screen: a visitor who came for a treatment would see "something went wrong"
 * because a promotion failed. The window is an extra; losing it is the cost.
 *
 * It renders nothing once it has caught, and says so in the console with the
 * `[promo]` prefix so the failure is not silent for whoever looks.
 */
export class PromoBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(error: unknown): void {
    console.error(
      "[promo] the promotional window failed and was left out:",
      error,
    );
  }

  render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}
