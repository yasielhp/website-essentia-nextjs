import { describe, expect, test } from "bun:test";
import {
  createCountsStore,
  type CountsRead,
  type CountsStoreDeps,
} from "./counts-store";

/**
 * The menu's counter, with a fake route and a clock wound by hand: one timer
 * for any number of watchers, a cue only when the unread total goes up (never
 * on the first reading), a refusal ends the chain, and a read that fails
 * keeps the last numbers.
 */

function setup(answers: CountsRead[], over: Partial<CountsStoreDeps> = {}) {
  const timers = new Map<number, () => void>();
  let id = 0;
  let hidden = false;
  const visibility = new Set<() => void>();
  const cues: number[] = [];
  let reads = 0;
  const store = createCountsStore({
    read: async () => {
      reads += 1;
      return (
        answers.shift() ?? { ok: true, value: { unread: 0, unanswered: 0 } }
      );
    },
    cue: () => cues.push(reads),
    intervalMs: 20_000,
    isHidden: () => hidden,
    setTimer: (callback) => {
      id += 1;
      timers.set(id, callback);
      return id;
    },
    clearTimer: (timer) => {
      timers.delete(timer as number);
    },
    listenVisibility: (callback) => {
      visibility.add(callback);
      return () => visibility.delete(callback);
    },
    ...over,
  });
  const settle = async () => {
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
  };
  /** Fires every timer that is waiting, as the clock reaching them would. */
  const tick = async () => {
    for (const [key, callback] of [...timers]) {
      timers.delete(key);
      callback();
    }
    await settle();
  };
  return {
    store,
    settle,
    tick,
    cues,
    reads: () => reads,
    timers: () => timers.size,
    listening: () => visibility.size,
    hide: (value: boolean) => {
      hidden = value;
    },
    show: () => visibility.forEach((callback) => callback()),
  };
}

const counts = (unread: number, unanswered = 0): CountsRead => ({
  ok: true,
  value: { unread, unanswered },
});

describe("the numbers", () => {
  test("nothing is known until the first reading, and then the numbers are the route's", async () => {
    const s = setup([counts(3, 2)]);
    expect(s.store.getSnapshot()).toEqual({ unread: null, unanswered: null });
    s.store.subscribe(() => {});
    await s.settle();
    expect(s.store.getSnapshot()).toEqual({ unread: 3, unanswered: 2 });
  });

  test("a reading that changes nothing keeps the very same snapshot, and tells nobody", async () => {
    const s = setup([counts(3, 2), counts(3, 2)]);
    let heard = 0;
    s.store.subscribe(() => (heard += 1));
    await s.settle();
    const first = s.store.getSnapshot();
    expect(heard).toBe(1);
    await s.tick();
    expect(s.store.getSnapshot()).toBe(first);
    expect(heard).toBe(1);
  });

  test("a reading that fails keeps the last numbers, and the chain goes on", async () => {
    const s = setup([counts(3), { ok: false, error: "failed" }, counts(4)]);
    s.store.subscribe(() => {});
    await s.settle();
    await s.tick();
    expect(s.store.getSnapshot().unread).toBe(3);
    expect(s.timers()).toBe(1);
    await s.tick();
    expect(s.store.getSnapshot().unread).toBe(4);
  });
});

describe("the cue", () => {
  test("never on the first reading, only when the unread total goes up", async () => {
    const s = setup([counts(5), counts(5), counts(7), counts(2), counts(3)]);
    s.store.subscribe(() => {});
    await s.settle();
    expect(s.cues).toEqual([]);
    await s.tick();
    expect(s.cues).toEqual([]);
    await s.tick();
    expect(s.cues).toEqual([3]);
    await s.tick();
    expect(s.cues).toEqual([3]);
    await s.tick();
    expect(s.cues).toEqual([3, 5]);
  });

  test("a second message in a conversation that was already unread raises the total, and sounds", async () => {
    const s = setup([counts(1, 1), counts(2, 1)]);
    s.store.subscribe(() => {});
    await s.settle();
    await s.tick();
    expect(s.cues).toHaveLength(1);
  });

  test("a failed reading is not a drop to zero: the next one is compared with the last good one", async () => {
    const s = setup([counts(2), { ok: false, error: "network" }, counts(3)]);
    s.store.subscribe(() => {});
    await s.settle();
    await s.tick();
    await s.tick();
    expect(s.cues).toHaveLength(1);
  });
});

describe("one timer for everybody", () => {
  test("two watchers share one chain; the last to leave stops it", async () => {
    const s = setup([counts(1), counts(1)]);
    const first = s.store.subscribe(() => {});
    const second = s.store.subscribe(() => {});
    await s.settle();
    expect(s.reads()).toBe(1);
    expect(s.store.active()).toBe(true);
    first();
    expect(s.store.active()).toBe(true);
    second();
    expect(s.store.active()).toBe(false);
    expect(s.timers()).toBe(0);
    expect(s.listening()).toBe(0);
    await s.tick();
    expect(s.reads()).toBe(1);
  });

  test("a watcher that comes back starts a new chain and reads at once", async () => {
    const s = setup([counts(1), counts(2)]);
    const leave = s.store.subscribe(() => {});
    await s.settle();
    leave();
    s.store.subscribe(() => {});
    await s.settle();
    expect(s.reads()).toBe(2);
    expect(s.store.getSnapshot().unread).toBe(2);
    // The unread total went 1 → 2 across the gap: that is news, and it sounds.
    expect(s.cues).toHaveLength(1);
  });

  test("a watcher that leaves twice does no harm", async () => {
    const s = setup([counts(1)]);
    const leave = s.store.subscribe(() => {});
    leave();
    leave();
    expect(s.store.active()).toBe(false);
  });
});

describe("a hidden tab, a refusal and a refresh", () => {
  test("nothing is read while the tab is hidden; showing it reads now", async () => {
    const s = setup([counts(1), counts(2)]);
    s.store.subscribe(() => {});
    await s.settle();
    s.hide(true);
    await s.tick();
    expect(s.reads()).toBe(1);
    s.hide(false);
    s.show();
    await s.settle();
    expect(s.reads()).toBe(2);
  });

  test("a refusal (the session is over, or not an administrator's) ends the chain for good", async () => {
    const s = setup([{ ok: false, error: "forbidden" }, counts(9)]);
    s.store.subscribe(() => {});
    await s.settle();
    expect(s.timers()).toBe(0);
    await s.tick();
    expect(s.reads()).toBe(1);
    expect(s.store.getSnapshot().unread).toBeNull();
  });

  test("a 401 (no token went out, or the Auth server could not be asked) does NOT end the chain: the next reading may carry a good one", async () => {
    const s = setup([
      counts(2),
      { ok: false, error: "unauthenticated" },
      counts(5),
    ]);
    s.store.subscribe(() => {});
    await s.settle();
    await s.tick();
    expect(s.timers()).toBe(1);
    expect(s.store.getSnapshot().unread).toBe(2);
    await s.tick();
    expect(s.store.getSnapshot().unread).toBe(5);
    expect(s.cues).toHaveLength(1);
  });

  test("refresh reads now, and does nothing when nobody is watching", async () => {
    const s = setup([counts(1), counts(0)]);
    s.store.refresh();
    await s.settle();
    expect(s.reads()).toBe(0);
    s.store.subscribe(() => {});
    await s.settle();
    s.store.refresh();
    await s.settle();
    expect(s.reads()).toBe(2);
    expect(s.store.getSnapshot().unread).toBe(0);
  });
});
