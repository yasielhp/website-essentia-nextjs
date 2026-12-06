import { isMediaUrlFresh } from "./media-plan";
import type { ApiResult, MediaAddress } from "./api";

/**
 * The signed addresses of files, asked for once and reused for a little
 * while: PURE (the request and the clock are handed in).
 *
 * The server signs an address for 60 seconds and gives it to an administrator
 * only. A thread with ten photos must not ask ten times on every poll, so an
 * address is kept for 45 seconds (`MEDIA_URL_KEEP_MS`), two screens drawing
 * the same file at the same moment share one request, and a request that
 * failed is never kept: the next try asks again. `fresh: true` skips what is
 * kept (an address that has just stopped working, or a click on a file that
 * has been on screen for minutes).
 *
 * The addresses live in this object, in memory, and nowhere else: not in
 * storage, not in the page's address.
 */

/** The most addresses kept at once; the oldest goes first. */
export const MEDIA_CACHE_MAX = 100;

export function createMediaResolver(deps: {
  fetchAddress: (messageId: string) => Promise<ApiResult<MediaAddress>>;
  now: () => number;
}) {
  const kept = new Map<string, { at: number; address: MediaAddress }>();
  const inflight = new Map<string, Promise<ApiResult<MediaAddress>>>();

  return {
    async resolve(
      messageId: string,
      options: { fresh?: boolean } = {},
    ): Promise<ApiResult<MediaAddress>> {
      const now = deps.now();
      if (!options.fresh) {
        const hit = kept.get(messageId);
        if (hit && isMediaUrlFresh(hit.at, now)) {
          return { ok: true, value: hit.address };
        }
        const pending = inflight.get(messageId);
        if (pending) return pending;
      }
      const request = deps
        .fetchAddress(messageId)
        .then((result): ApiResult<MediaAddress> => {
          if (result.ok) {
            kept.delete(messageId);
            kept.set(messageId, { at: deps.now(), address: result.value });
            while (kept.size > MEDIA_CACHE_MAX) {
              const oldest = kept.keys().next().value;
              if (oldest === undefined) break;
              kept.delete(oldest);
            }
          }
          return result;
        })
        .catch((): ApiResult<MediaAddress> => ({ ok: false, error: "network" }))
        .finally(() => {
          if (inflight.get(messageId) === request) inflight.delete(messageId);
        });
      inflight.set(messageId, request);
      return request;
    },
    /** Forgets an address (it stopped working). */
    forget(messageId: string): void {
      kept.delete(messageId);
    },
    size: () => kept.size,
  };
}

export type MediaResolver = ReturnType<typeof createMediaResolver>;
