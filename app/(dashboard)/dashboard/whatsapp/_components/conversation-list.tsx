"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { IconSearch, IconX } from "@/components/ui/icons";
import { LoadFailed } from "@/components/dashboard/load-failed";
import type { ConversationSummary } from "@/lib/whatsapp/inbox/types";
import type { SupportedLocale } from "@/utils/format";
import type { FilterName } from "../_lib/api";
import { inboxHref } from "../_lib/selection";
import { listTime } from "../_lib/times";
import { badgeText } from "../_lib/unread-cue";
import type { PolledStatus } from "../_lib/use-polled";

/**
 * The left column: the filters, the search and the conversations, newest
 * message first.
 *
 * Every name and every line of preview is a stranger's text and is drawn as
 * text. A conversation is a link to its address (`?c=<id>`), so the back
 * button of a phone, a reload and a link sent by email all land on it.
 */

const FILTERS: FilterName[] = ["unanswered", "all", "closed"];

export function ConversationRow({
  conversation,
  selected,
  now,
  locale,
}: {
  conversation: ConversationSummary;
  selected: boolean;
  now: number;
  locale: SupportedLocale;
}) {
  const t = useTranslations("dashboard.whatsappInbox");
  const unread = conversation.unreadCount > 0;
  const badge = badgeText(conversation.unreadCount);
  const waiting = conversation.unansweredSince !== null;
  return (
    <li>
      <Link
        href={inboxHref(conversation.id)}
        scroll={false}
        prefetch={false}
        aria-current={selected ? "true" : undefined}
        className={`border-sand-100 flex flex-col gap-0.5 border-b px-4 py-3 transition-colors ${
          selected ? "bg-sand-100" : "hover:bg-sand-50"
        }`}
      >
        <span className="flex items-baseline justify-between gap-3">
          <span
            className={`text-petroleum-700 truncate text-sm ${unread ? "font-semibold" : "font-medium"}`}
          >
            {conversation.displayName}
          </span>
          <time
            dateTime={conversation.lastMessageAt ?? undefined}
            className={`shrink-0 text-xs ${unread ? "text-petroleum-700" : "text-petroleum-300"}`}
          >
            {listTime(conversation.lastMessageAt, now, locale, {
              today: t("thread.today"),
              yesterday: t("thread.yesterday"),
            })}
          </time>
        </span>
        <span className="flex items-center justify-between gap-3">
          <span
            className={`truncate text-sm ${unread ? "text-petroleum-700" : "text-petroleum-400"}`}
          >
            {conversation.lastMessageDirection === "out" && t("list.you")}
            {conversation.preview !== ""
              ? conversation.preview
              : t("list.noPreview")}
          </span>
          {badge ? (
            <span
              role="img"
              aria-label={t("list.unread", { count: conversation.unreadCount })}
              className="bg-petroleum-700 inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full px-1.5 text-[11px] font-semibold text-white"
            >
              {badge}
            </span>
          ) : (
            waiting && (
              <span
                role="img"
                aria-label={t("list.waiting")}
                title={t("list.waiting")}
                className="bg-sand-600 size-2 shrink-0 rounded-full"
              />
            )
          )}
        </span>
      </Link>
    </li>
  );
}

export function ConversationList({
  filter,
  onFilter,
  search,
  onSearch,
  status,
  conversations,
  hasMore,
  loadingMore,
  loadMoreFailed,
  refreshFailed,
  onLoadMore,
  onRetry,
  selectedId,
  now,
  locale,
  unanswered,
}: {
  filter: FilterName;
  onFilter: (filter: FilterName) => void;
  search: string;
  onSearch: (text: string) => void;
  status: PolledStatus;
  conversations: ConversationSummary[];
  hasMore: boolean;
  loadingMore: boolean;
  loadMoreFailed: boolean;
  refreshFailed: boolean;
  onLoadMore: () => void;
  onRetry: () => void;
  selectedId: string | null;
  now: number;
  locale: SupportedLocale;
  /** How many conversations wait for an answer, from the menu's counter; null when not known. */
  unanswered: number | null;
}) {
  const t = useTranslations("dashboard.whatsappInbox");
  const searching = search.trim() !== "";

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="border-sand-200 flex flex-col gap-3 border-b px-4 py-3">
        <h1 className="font-display text-petroleum-700 text-2xl">
          {t("title")}
        </h1>
        <div
          role="tablist"
          aria-label={t("list.heading")}
          className="flex gap-1"
        >
          {FILTERS.map((name) => {
            const count = name === "unanswered" ? badgeText(unanswered) : null;
            return (
              <button
                key={name}
                type="button"
                role="tab"
                aria-selected={filter === name}
                onClick={() => onFilter(name)}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium transition-colors ${
                  filter === name
                    ? "bg-petroleum-700 text-white"
                    : "text-petroleum-500 hover:bg-sand-100"
                }`}
              >
                {t(`list.tabs.${name}`)}
                {count && (
                  <span
                    className={`rounded-full px-1.5 text-[11px] ${filter === name ? "bg-white/20" : "bg-sand-200"}`}
                  >
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <div className="relative">
          <IconSearch className="text-petroleum-300 pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            maxLength={100}
            autoComplete="off"
            aria-label={t("list.search")}
            placeholder={t("list.search")}
            onChange={(event) => onSearch(event.target.value)}
            className="border-sand-300 text-petroleum-700 focus:border-petroleum-500 h-10 w-full rounded-full border bg-white pr-9 pl-9 text-sm outline-none"
          />
          {searching && (
            <button
              type="button"
              aria-label={t("list.searchClear")}
              onClick={() => onSearch("")}
              className="text-petroleum-400 hover:text-petroleum-700 absolute top-1/2 right-3 -translate-y-1/2"
            >
              <IconX className="size-4" />
            </button>
          )}
        </div>
      </div>

      {refreshFailed && status === "ready" && (
        <p
          role="status"
          className="bg-sand-100 text-petroleum-500 px-4 py-2 text-xs"
        >
          {t("list.refreshFailed")}
        </p>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto">
        {status === "loading" && (
          <p
            role="status"
            aria-busy="true"
            className="text-petroleum-400 px-4 py-8 text-center text-sm"
          >
            …
          </p>
        )}
        {status === "failed" && (
          <LoadFailed className="px-4 py-10" onRetry={onRetry} />
        )}
        {status === "denied" && (
          <p
            role="alert"
            className="text-petroleum-400 px-4 py-10 text-center text-sm"
          >
            {t("thread.denied")}
          </p>
        )}
        {status === "ready" && conversations.length === 0 && (
          <p className="text-petroleum-400 px-4 py-10 text-center text-sm">
            {searching ? t("list.empty.search") : t(`list.empty.${filter}`)}
          </p>
        )}
        {conversations.length > 0 && (
          <ul aria-label={t("list.heading")}>
            {conversations.map((conversation) => (
              <ConversationRow
                key={conversation.id}
                conversation={conversation}
                selected={conversation.id === selectedId}
                now={now}
                locale={locale}
              />
            ))}
          </ul>
        )}
        {hasMore && (
          <div className="flex flex-col items-center gap-2 px-4 py-4">
            {loadMoreFailed && (
              <p role="alert" className="text-petroleum-400 text-xs">
                {t("list.loadMoreFailed")}
              </p>
            )}
            <button
              type="button"
              onClick={onLoadMore}
              disabled={loadingMore}
              className="border-petroleum-700 text-petroleum-700 hover:bg-petroleum-50 rounded-full border px-5 py-2 text-sm font-medium disabled:opacity-50"
            >
              {t("list.loadMore")}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
