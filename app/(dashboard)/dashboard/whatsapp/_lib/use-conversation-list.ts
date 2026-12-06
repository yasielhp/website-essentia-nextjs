"use client";

import { useCallback, useState } from "react";
import { type ConversationPage, type FilterName } from "./api";
import { inboxApi } from "./client";
import { appendConversations, mergeConversations } from "./thread";
import type { ConversationSummary } from "@/lib/whatsapp/inbox/types";
import { usePolled, type PolledStatus } from "./use-polled";

/** The wait between two reads of the list. */
export const LIST_INTERVAL_MS = 20_000;

type More = {
  key: string;
  items: ConversationSummary[];
  cursor: string | null;
  loading: boolean;
  failed: boolean;
};

export type ConversationList = {
  status: PolledStatus;
  conversations: ConversationSummary[];
  hasMore: boolean;
  loadingMore: boolean;
  loadMoreFailed: boolean;
  refreshFailed: boolean;
  loadMore: () => void;
  reload: () => void;
};

/**
 * The list of conversations for a filter and a search: its first page is read
 * again every 20 seconds (and when the screen knows something changed), the
 * pages below it are read when asked for and kept until the filter or the
 * search changes. A conversation that moves up while pages are loaded is not
 * shown twice.
 */
export function useConversationList(
  filter: FilterName,
  q: string,
): ConversationList {
  const key = `${filter}|${q}`;
  const first = usePolled<ConversationPage>({
    key,
    intervalMs: LIST_INTERVAL_MS,
    load: () => inboxApi.conversations({ filter, q }),
  });
  const [extra, setExtra] = useState<More | null>(null);
  const more = extra && extra.key === key ? extra : null;
  const nextCursor = more ? more.cursor : (first.data?.nextCursor ?? null);

  const loadMore = useCallback(() => {
    const cursor = nextCursor;
    if (!cursor || more?.loading) return;
    setExtra({
      key,
      items: more?.items ?? [],
      cursor,
      loading: true,
      failed: false,
    });
    void inboxApi
      .conversations({ filter, q, cursor })
      .then((result) => {
        setExtra((prev) => {
          if (!prev || prev.key !== key) return prev;
          return result.ok
            ? {
                ...prev,
                items: appendConversations(
                  prev.items,
                  result.value.conversations,
                ),
                cursor: result.value.nextCursor,
                loading: false,
                failed: false,
              }
            : { ...prev, loading: false, failed: true };
        });
      })
      .catch(() => {
        setExtra((prev) =>
          prev && prev.key === key
            ? { ...prev, loading: false, failed: true }
            : prev,
        );
      });
  }, [filter, key, more, nextCursor, q]);

  return {
    status: first.status,
    conversations: first.data
      ? mergeConversations(first.data.conversations, more?.items ?? [])
      : [],
    hasMore: nextCursor !== null,
    loadingMore: more?.loading === true,
    loadMoreFailed: more?.failed === true,
    refreshFailed: first.refreshFailed,
    loadMore,
    reload: first.reload,
  };
}
