import { z } from "zod";
import {
  createRateLimiter,
  type RateLimiter,
} from "@/lib/campaigns/rate-limit";
import { signingSecretCandidates } from "@/lib/env";
import { loggable } from "@/lib/whatsapp/safe-log";
import {
  AGENT_CALL_DEADLINE_MS,
  asAdmin,
  Broke,
  databaseAnswered,
  type AdminCall,
  type AdminReadFailure,
} from "./admin-call";
import {
  keyHint,
  readTypedKey,
  type AgentKeySaveReply,
  type AgentKeyStatus,
  type AgentKeyStatusReply,
} from "./api-key-shape";
import { openSecret, sealSecret } from "./key-cipher";
import {
  agentApiKeyFromEnv,
  checkApiKey,
  KEY_CHECK_TIMEOUT_MS,
  type KeyCheck,
} from "./model";

/**
 * The model's key, kept by the centre itself (owner's decision, 2026-12-07):
 * an administrator types it into the agent's screen and replaces it there
 * whenever she wants, instead of a developer setting a variable in Vercel.
 * SERVER ONLY.
 *
 *  - WHERE: one row of `whatsapp_agent_api_keys`, the key SEALED
 *    (`key-cipher.ts`) with a secret only the server holds, and its last four
 *    characters in clear so the screen can say which key it is. This module is
 *    the only one that names the table.
 *  - WHO: administrators only, through `asAdmin` like everything of the agent.
 *    The key is read for a call of the model INSIDE the caller's own door
 *    (`resolveAgentApiKey(call)`), so nothing reads it before the role check.
 *  - THE KEY NEVER GOES BACK to a browser: what an administrator is told is
 *    `AgentKeyStatus` (which source, the last four characters, when). It is
 *    never logged either: a failure logs the database's code and message.
 *  - WHICH KEY CALLS: the stored one; when none is stored, or the stored one
 *    cannot be opened or read, the `ANTHROPIC_API_KEY` variable if the server
 *    has it; else none, which is a normal state (`not_configured`).
 *  - A SAVE first asks the provider whether it accepts the key (a free
 *    request). A key the provider REFUSES is not saved (`rejected`); when
 *    nobody can tell (no answer in time) it is saved and the answer says it
 *    was not verified.
 *  - NOTHING DELETES a key: it is replaced (`agent-writes.test.ts`).
 */

const PROVIDER = "anthropic";

/** A save waits for the provider's verdict too, so it gets longer than a read. */
export const KEY_SAVE_DEADLINE_MS = 12_000;

const saveLimiter = createRateLimiter({ max: 10, windowMs: 10 * 60_000 });

export type ApiKeyDeps = {
  /** Asks the provider whether it accepts a key. Default: the real request. */
  check?: (key: string, options: { timeoutMs: number }) => Promise<KeyCheck>;
  limiter?: RateLimiter;
  now?: () => Date;
  deadlineMs?: number;
};

type Stored = {
  /** The row's own words, when there is a row. */
  row: { hint: string; updatedAt: string | null } | null;
  /** The key, opened; null when there is no row or it does not open. */
  key: string | null;
};

const NOTHING_STORED: Stored = { row: null, key: null };

/**
 * The stored key, opened. A table that cannot be read (the migration not
 * applied yet, the database down) is "nothing stored", noted in the log: the
 * environment's key still serves, and a screen that only wants to say whether
 * there is a key does not fail for it.
 */
async function readStored(call: AdminCall): Promise<Stored> {
  const answer = await call.run(
    "read the stored key",
    call.db
      .from("whatsapp_agent_api_keys")
      .select("ciphertext, hint, updated_at")
      .eq("provider", PROVIDER)
      .maybeSingle(),
  );
  if (answer.error) {
    console.error(
      "[whatsapp-agent] the stored key could not be read",
      loggable(answer.error),
    );
    return NOTHING_STORED;
  }
  const row = answer.data as {
    ciphertext?: unknown;
    hint?: unknown;
    updated_at?: unknown;
  } | null;
  if (!row || typeof row.ciphertext !== "string") return NOTHING_STORED;
  return {
    row: {
      hint: typeof row.hint === "string" ? row.hint : "",
      updatedAt: typeof row.updated_at === "string" ? row.updated_at : null,
    },
    key: openSecret(
      row.ciphertext,
      signingSecretCandidates("agent-key"),
      PROVIDER,
    ),
  };
}

function statusOf(stored: Stored): AgentKeyStatus {
  const fallback = agentApiKeyFromEnv() !== null ? "environment" : "none";
  return {
    source: stored.key !== null ? "stored" : fallback,
    hint: stored.row ? stored.row.hint : null,
    updatedAt: stored.row ? stored.row.updatedAt : null,
    unreadable: stored.row !== null && stored.key === null,
  };
}

/**
 * The key a call of the model goes out with, read inside the caller's door:
 * the stored one, else the environment's, else null.
 */
export async function resolveAgentApiKey(
  call: AdminCall,
): Promise<string | null> {
  const stored = await readStored(call);
  return stored.key ?? agentApiKeyFromEnv();
}

const toFailure = (
  error: AdminReadFailure,
): "forbidden" | "failed" | "timeout" =>
  error === "too_large" ? "failed" : error;

/** What the screen says about the key. Never throws. */
export async function agentApiKeyStatusCore(
  accessToken: string | null,
  deps: ApiKeyDeps = {},
): Promise<AgentKeyStatusReply> {
  const run = await asAdmin(
    accessToken,
    deps.deadlineMs ?? AGENT_CALL_DEADLINE_MS,
    "read the model key's status",
    async (call) => statusOf(await readStored(call)),
  );
  return run.done
    ? { ok: true, status: run.value }
    : { ok: false, error: toFailure(run.error) };
}

const saveSchema = z.strictObject({ key: z.string().max(2_000) });

/**
 * Stores `raw.key` as the model's key, replacing the one there was. `raw` is
 * `{ key }` and nothing else. Never throws.
 */
export async function saveAgentApiKeyCore(
  accessToken: string | null,
  raw: unknown,
  deps: ApiKeyDeps = {},
): Promise<AgentKeySaveReply> {
  const run = await asAdmin(
    accessToken,
    deps.deadlineMs ?? KEY_SAVE_DEADLINE_MS,
    "save the model's key",
    async (call): Promise<AgentKeySaveReply> => {
      const input = saveSchema.safeParse(raw);
      if (!input.success) return { ok: false, error: "invalid" };
      const typed = readTypedKey(input.data.key);
      if (!typed.ok) return { ok: false, error: "invalid" };
      if (!(deps.limiter ?? saveLimiter).take(call.admin.userId)) {
        return { ok: false, error: "rate_limited" };
      }

      const secret = signingSecretCandidates("agent-key")[0];
      if (!secret) {
        console.error(
          "[whatsapp-agent] the model's key cannot be sealed: the server has no secret to seal it with",
        );
        return { ok: false, error: "failed" };
      }

      const verdict = await call.run(
        "ask the provider about the key",
        (deps.check ?? checkApiKey)(typed.key, {
          timeoutMs: KEY_CHECK_TIMEOUT_MS,
        }),
      );
      if (verdict === "rejected") return { ok: false, error: "rejected" };

      const hint = keyHint(typed.key);
      const updatedAt = (deps.now?.() ?? new Date()).toISOString();
      call.wrote = true;
      const written = await call.run(
        "store the model's key",
        call.db.from("whatsapp_agent_api_keys").upsert(
          {
            provider: PROVIDER,
            ciphertext: sealSecret(typed.key, secret, PROVIDER),
            hint,
            updated_by: call.admin.userId,
            updated_at: updatedAt,
          },
          { onConflict: "provider" },
        ),
      );
      if (written.error) {
        if (databaseAnswered(written.error)) call.wrote = false;
        throw new Broke("store the model's key", written.error);
      }
      return {
        ok: true,
        status: { source: "stored", hint, updatedAt, unreadable: false },
        verified: verdict === "ok",
      };
    },
  );
  return run.done ? run.value : { ok: false, error: toFailure(run.error) };
}
