"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { IconFilter, IconSearch, IconX } from "@/components/ui/icons";
import { LoadFailed } from "@/components/dashboard/load-failed";
import { OptionSelect } from "@/components/ui/option-select";
import type { ConversationSummary } from "@/lib/whatsapp/inbox/types";
import type { SupportedLocale } from "@/utils/format";
import type { FilterName } from "../_lib/api";
import { inboxHref } from "../_lib/selection";
import { listTime } from "../_lib/times";
import { badgeText } from "../_lib/unread-cue";
import type { PolledStatus } from "../_lib/use-polled";

/**
 * The left column: the search with the filter beside it, and the
 * conversations, newest message first.
 *
 * Every name and every line of preview is a stranger's text and is drawn as
 * text. A conversation is a link to its address (`?c=<id>`), so the back
 * button of a phone, a reload and a link sent by email all land on it.
 */

/** «Todas» first: it is what opens marked, and the order of the list. */
const FILTERS: FilterName[] = ["all", "unanswered", "closed"];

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

/**
 * The filter: an icon beside the search (the owner's choice, 2026-12-07,
 * instead of a row of tabs) that opens the dashboard's own list, the one every
 * other select has, with the chosen one marked. «Todas» is first and what the
 * screen opens on. The icon is filled while the list is narrowed, because
 * nothing else on the screen says so.
 */
export function FilterMenu({
  filter,
  onFilter,
  unanswered,
  defaultOpen = false,
}: {
  filter: FilterName;
  onFilter: (filter: FilterName) => void;
  /** How many conversations wait for an answer, from the menu's counter; null when not known. */
  unanswered: number | null;
  /** For a test of the open list; nothing else needs it. */
  defaultOpen?: boolean;
}) {
  const t = useTranslations("dashboard.whatsappInbox");
  return (
    <OptionSelect<FilterName>
      value={filter}
      onChange={onFilter}
      ariaLabel={t("list.filter")}
      defaultOpen={defaultOpen}
      options={FILTERS.map((name) => ({
        value: name,
        label: t(`list.tabs.${name}`),
        badge:
          name === "unanswered"
            ? (badgeText(unanswered) ?? undefined)
            : undefined,
      }))}
      iconTrigger={{
        icon: <IconFilter className="size-4" />,
        title: t(`list.tabs.${filter}`),
        className: `focus-visible:ring-petroleum-500 flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full border transition-colors outline-none focus-visible:ring-2 focus-visible:ring-offset-1 ${
          filter === "all"
            ? "border-sand-300 text-petroleum-500 hover:bg-sand-100 bg-white"
            : "border-petroleum-700 bg-petroleum-700 text-white"
        }`,
      }}
    />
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
        {/* The page's name is in the bar above; this one is kept for screen
            readers only (the owner asked for it off the screen, 2026-12-07). */}
        <h1 className="sr-only">{t("title")}</h1>
        <div className="flex items-center gap-2">
          <div className="relative min-w-0 flex-1">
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
          <FilterMenu
            filter={filter}
            onFilter={onFilter}
            unanswered={unanswered}
          />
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
