/**
 * How a file is opened once its signed address is in hand: PURE.
 *
 * The decision is made by the KIND of file, never by what `window.open`
 * answers. A tab opened with `noopener` (which every tab of this screen is)
 * always answers `null`, whether it opened or not (the HTML spec), so reading
 * the answer to fall back on a second way made a download fetch the file twice
 * and leave a blank tab behind.
 *
 *  - A file the browser shows (a PDF, `inline`) opens in a new tab and nothing
 *    else is done.
 *  - Every other file is downloaded: its address forces a download header, so
 *    going to it in THIS tab saves it without leaving the page, and no blank
 *    tab is opened for it.
 */

/** The two things a browser can be asked to do with an address. */
export type FileOpener = {
  /** A new tab, without the opener. Its answer is never read. */
  open: (url: string) => unknown;
  /** This tab goes to the address (a download header keeps it on the page). */
  assign: (url: string) => void;
};

export function openFile(
  url: string,
  inline: boolean,
  opener: FileOpener,
): void {
  if (inline) opener.open(url);
  else opener.assign(url);
}
