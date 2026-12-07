import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from "node:crypto";

/**
 * Seals and opens the model's key, so the database only ever holds it sealed
 * (`whatsapp_agent_api_keys.ciphertext`): a dump, a backup or a query as
 * `postgres` does not give the key away. SERVER ONLY (`node:crypto`).
 *
 *  - AES-256-GCM, a fresh 12-byte nonce for every seal, the provider's name as
 *    additional data (a sealed text moved to another provider's row does not
 *    open).
 *  - The cipher's key is DERIVED (HKDF-SHA256, a label of its own) from a
 *    secret only the server holds, never that secret itself: the same secret
 *    signs other things, and this keeps the two uses apart.
 *  - `openSecret` takes EVERY candidate secret and tries each: what was sealed
 *    with one still opens after another is added in front of it. With none
 *    that opens it the answer is `null`, never a throw and never a guess: the
 *    screen then says the key has to be typed again.
 *
 * What this does NOT protect against: somebody who holds the server's own
 * secrets (they could call the provider's console just as well). It is
 * protection of the key AT REST.
 */

const VERSION = "v1";
const SALT = "essentia:whatsapp-agent";
const INFO = "model-api-key:aes-256-gcm:v1";
const NONCE_BYTES = 12;
const TAG_BYTES = 16;

const cipherKey = (secret: string): Buffer =>
  Buffer.from(hkdfSync("sha256", secret, SALT, INFO, 32));

/** `v1.<nonce>.<tag>.<sealed>`, each part base64url. */
export function sealSecret(
  plain: string,
  secret: string,
  context: string,
): string {
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv("aes-256-gcm", cipherKey(secret), nonce);
  cipher.setAAD(Buffer.from(context, "utf8"));
  const sealed = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [
    VERSION,
    nonce.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    sealed.toString("base64url"),
  ].join(".");
}

/** The text that was sealed, or `null` when no candidate opens it. */
export function openSecret(
  sealed: string,
  secrets: readonly string[],
  context: string,
): string | null {
  const parts = sealed.split(".");
  if (parts.length !== 4 || parts[0] !== VERSION) return null;
  const nonce = Buffer.from(parts[1]!, "base64url");
  const tag = Buffer.from(parts[2]!, "base64url");
  const body = Buffer.from(parts[3]!, "base64url");
  if (nonce.length !== NONCE_BYTES || tag.length !== TAG_BYTES) return null;
  if (body.length === 0) return null;

  for (const secret of secrets) {
    try {
      const decipher = createDecipheriv(
        "aes-256-gcm",
        cipherKey(secret),
        nonce,
      );
      decipher.setAAD(Buffer.from(context, "utf8"));
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(body), decipher.final()]).toString(
        "utf8",
      );
    } catch {
      // Not this secret (or the text was changed): the next one.
    }
  }
  return null;
}
