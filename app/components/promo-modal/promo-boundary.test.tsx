import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { PromoBoundary } from "./promo-boundary";

/**
 * The boundary that keeps the window's failures from the site's error screen.
 * React runs an error boundary only in a browser render, so what is tested is
 * the class itself: what it turns an error into, what it draws then, and what
 * it says.
 */

let errors: ReturnType<typeof spyOn>;
beforeEach(() => {
  errors = spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => errors.mockRestore());

describe("the boundary around the promotional window", () => {
  test("an error becomes a failed state: that is what makes React render the boundary again with it", () => {
    expect(PromoBoundary.getDerivedStateFromError()).toEqual({ failed: true });
  });

  test("while nothing has gone wrong it draws its child, untouched", () => {
    expect(
      renderToStaticMarkup(
        <PromoBoundary>
          <p>the window</p>
        </PromoBoundary>,
      ),
    ).toBe("<p>the window</p>");
  });

  test("after an error it draws NOTHING: not the child, not a message", () => {
    const boundary = new PromoBoundary({ children: <p>the window</p> });
    expect(boundary.state).toEqual({ failed: false });
    boundary.state = PromoBoundary.getDerivedStateFromError();
    expect(boundary.render()).toBeNull();
  });

  test("it says so in the console, with the prefix, and does not throw", () => {
    const boundary = new PromoBoundary({ children: null });
    const error = new Error("the dialog blew up");
    expect(() => boundary.componentDidCatch(error)).not.toThrow();
    expect(errors).toHaveBeenCalledTimes(1);
    expect(String(errors.mock.calls[0]![0])).toContain("[promo]");
    expect(errors.mock.calls[0]![1]).toBe(error);
  });
});
