import type { GiftCopy } from "../_lib/copy";

/** What the table shows: the cards, or the orders nobody paid. */
export type GiftListView = "cards" | "unpaid";

/**
 * The two views of the list, as a pill of two buttons over the table. The
 * orders never paid are apart from the cards (most are a buyer who left the
 * bank's page) and counted in their tab, so one that should have been paid is
 * not missed.
 */
export function ViewTabs({
  copy,
  view,
  unpaid,
  onChange,
}: {
  copy: GiftCopy;
  view: GiftListView;
  /** How many orders were never paid; null until it is known. */
  unpaid: number | null;
  onChange: (view: GiftListView) => void;
}) {
  return (
    <div
      role="group"
      aria-label={copy.views.label}
      className="bg-sand-100 flex w-fit gap-1 rounded-full p-1"
    >
      {(["cards", "unpaid"] as const).map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={view === option}
          onClick={() => onChange(option)}
          className={`rounded-full px-4 py-1.5 text-sm font-medium transition-colors ${
            view === option
              ? "text-petroleum-700 bg-white shadow-sm"
              : "text-petroleum-400 hover:text-petroleum-600"
          }`}
        >
          {copy.views[option]}
          {option === "unpaid" && unpaid ? (
            <span className="ml-1.5 text-xs tabular-nums">{unpaid}</span>
          ) : null}
        </button>
      ))}
    </div>
  );
}
