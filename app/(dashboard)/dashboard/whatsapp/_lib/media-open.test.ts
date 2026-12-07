import { describe, expect, test } from "bun:test";
import { openFile, type FileOpener } from "./media-open";

/**
 * How a file is opened once its address is in hand. A browser answers `null`
 * to `window.open` whenever the new tab is opened with `noopener` (the HTML
 * spec), so the answer says nothing about whether it worked: the decision is
 * made BEFORE, by the kind of file, and a file is never opened twice.
 */

function stub() {
  const calls: { opened: string[]; assigned: string[] } = {
    opened: [],
    assigned: [],
  };
  const opener: FileOpener = {
    // What a real browser does with `noopener`: it opens the tab and says null.
    open: (url) => {
      calls.opened.push(url);
      return null;
    },
    assign: (url) => {
      calls.assigned.push(url);
    },
  };
  return { calls, opener };
}

describe("a file that the browser shows (a PDF)", () => {
  test("opens in a new tab and nowhere else, even though the browser says null", () => {
    const { calls, opener } = stub();
    openFile("https://files.test/a.pdf", true, opener);
    expect(calls).toEqual({
      opened: ["https://files.test/a.pdf"],
      assigned: [],
    });
  });
});

describe("a file that is downloaded (everything else)", () => {
  test("is fetched once, in this tab, and no blank tab is opened", () => {
    const { calls, opener } = stub();
    openFile("https://files.test/a.docx", false, opener);
    expect(calls).toEqual({
      opened: [],
      assigned: ["https://files.test/a.docx"],
    });
  });
});
