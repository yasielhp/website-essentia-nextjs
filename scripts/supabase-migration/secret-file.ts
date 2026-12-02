/**
 * Writing a file that holds secrets (password hashes, addresses) without the
 * two ways `writeFileSync(path, data, { mode: 0o600 })` fails: the mode applies
 * only when the file is CREATED (an existing 0644 file keeps 0644 and the
 * hashes stay world-readable), and an existing file is silently replaced.
 *
 * The content goes to a temporary file in the same directory, created with
 * `wx` at mode 0600 (so it is never readable by others, not even for an
 * instant), and is then moved into place: with `overwrite` false by a hard link,
 * which fails if the name exists (no race between "does it exist" and
 * "write it"), with `overwrite` true by an atomic rename, after which the
 * mode is 0600 whatever the old file had.
 */
import {
  chmodSync,
  closeSync,
  linkSync,
  openSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";

export function writeSecretFile(
  path: string,
  content: string | Uint8Array,
  overwrite = false,
): void {
  const tmp = join(
    dirname(path),
    `.${basename(path)}.${process.pid}.${Date.now()}.tmp`,
  );
  const fd = openSync(tmp, "wx", 0o600);
  try {
    writeFileSync(fd, content);
  } finally {
    closeSync(fd);
  }
  try {
    chmodSync(tmp, 0o600);
    if (overwrite) {
      renameSync(tmp, path);
      return;
    }
    try {
      linkSync(tmp, path);
    } catch (error) {
      if ((error as { code?: string }).code === "EEXIST") {
        throw new Error(
          `${path} already exists: refusing to overwrite it (it may hold the only copy of what you exported; pass --overwrite to replace it)`,
        );
      }
      throw error;
    }
    unlinkSync(tmp);
  } catch (error) {
    try {
      unlinkSync(tmp);
    } catch {
      // already moved or never created
    }
    throw error;
  }
}
