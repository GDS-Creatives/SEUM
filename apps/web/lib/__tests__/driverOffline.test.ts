import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  FLUSH_LOCK_NAME,
  FLUSH_LOCK_STORAGE_KEY,
  FLUSH_LOCK_TTL_MS,
  MAX_RECEIPT_BYTES,
  QUEUE_PREFIX,
  SNAPSHOT_PREFIX,
  clearDriverOfflineData,
  clearQueue,
  dataUrlToFile,
  enqueueItem,
  flushQueue,
  getQueue,
  loadLegsSnapshot,
  newQueueId,
  readReceiptFile,
  removeQueueItem,
  saveLegsSnapshot,
  updateQueueItem,
  type QueuedExpenseItem,
  type QueuedReceivedItem,
  type QueuedStatusItem,
} from "@/lib/driverOffline";

if (typeof globalThis.crypto === "undefined" || typeof globalThis.crypto.randomUUID !== "function") {
  vi.stubGlobal("crypto", {
    ...(typeof globalThis.crypto === "undefined" ? {} : globalThis.crypto),
    randomUUID: () => `uuid-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`,
  });
}

function setUser(id: string) {
  localStorage.setItem("seum_user", JSON.stringify({ id, email: `${id}@example.test` }));
}

function makeLeg(overrides: Record<string, unknown> = {}) {
  return {
    legId: "leg-1",
    status: "scheduled",
    preDelayStatus: null,
    legDate: "2026-12-29",
    departureTime: "08:00",
    pickupPoint: "Arrivals hall",
    busPlate: "ABC 123",
    ...overrides,
  };
}

function makeStatus(overrides: Partial<QueuedStatusItem> = {}): QueuedStatusItem {
  const at = overrides.createdAt || "2026-12-29T08:00:00.000Z";
  return {
    id: newQueueId(),
    kind: "status",
    legId: "leg-1",
    legCode: "TR-1-S1",
    label: "Start leg TR-1-S1",
    payload: { status: "en_route" },
    occurredAt: at,
    baseStatus: "scheduled",
    baseLegDate: "2026-12-29",
    baseDepartureTime: "08:00",
    basePickupPoint: "Arrivals hall",
    baseBusPlate: "ABC 123",
    state: "pending",
    createdAt: at,
    ...overrides,
  };
}

function makeReceived(overrides: Partial<QueuedReceivedItem> = {}): QueuedReceivedItem {
  const at = overrides.createdAt || "2026-12-29T08:10:00.000Z";
  return {
    id: newQueueId(),
    kind: "received",
    legId: "leg-1",
    legCode: "TR-1-S1",
    label: "Received TR-1-S1",
    occurredAt: at,
    baseLegDate: "2026-12-29",
    baseDepartureTime: "08:00",
    basePickupPoint: "Arrivals hall",
    baseBusPlate: "ABC 123",
    state: "pending",
    createdAt: at,
    ...overrides,
  };
}

function makeExpense(overrides: Partial<QueuedExpenseItem> = {}): QueuedExpenseItem {
  const at = overrides.createdAt || "2026-12-29T08:20:00.000Z";
  return {
    id: newQueueId(),
    kind: "expense",
    legId: "leg-1",
    legCode: "TR-1-S1",
    label: "Expense 150 SAR — Fuel",
    payload: {
      expense_category: "fuel",
      amount: 150,
      description: "Fuel fill",
      date: "2026-12-29",
      trip_id: "trip-1",
      leg_id: "leg-1",
    },
    occurredAt: at,
    clientEventId: newQueueId(),
    state: "pending",
    createdAt: at,
    ...overrides,
  };
}

function makeHandlers(legs: ReturnType<typeof makeLeg>[]) {
  return {
    legs,
    sendStatus: vi.fn().mockResolvedValue({}),
    sendReceived: vi.fn().mockResolvedValue({ driverReceivedAt: "2026-12-29T09:15:00.000Z" }),
    sendExpense: vi.fn().mockResolvedValue({ id: "exp-1" }),
    sendReceipt: vi.fn().mockResolvedValue({}),
  };
}

beforeEach(() => {
  localStorage.clear();
  Object.defineProperty(window.navigator, "locks", { configurable: true, value: undefined });
  setUser("u1");
});

describe("driverOffline snapshot cache", () => {
  it("saves and loads the leg snapshot per signed-in user", () => {
    setUser("u1");
    const legs = [{ legId: "leg-1", status: "scheduled" }];
    const saved = saveLegsSnapshot(legs);
    expect(saved).not.toBeNull();
    expect(saved!.savedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(localStorage.getItem(SNAPSHOT_PREFIX + "u1")).toContain("leg-1");

    const loaded = loadLegsSnapshot<{ legId: string; status: string }>();
    expect(loaded?.legs).toEqual(legs);
    expect(loaded?.savedAt).toBe(saved!.savedAt);

    setUser("u2");
    expect(loadLegsSnapshot()).toBeNull();
    saveLegsSnapshot([{ legId: "leg-2" }]);

    setUser("u1");
    expect(loadLegsSnapshot<{ legId: string }>()?.legs[0].legId).toBe("leg-1");
  });

  it("falls back to the anon key when no user payload is stored", () => {
    localStorage.removeItem("seum_user");
    saveLegsSnapshot([{ legId: "leg-anon" }]);
    expect(localStorage.getItem(SNAPSHOT_PREFIX + "anon")).toContain("leg-anon");
    expect(loadLegsSnapshot<{ legId: string }>()?.legs[0].legId).toBe("leg-anon");
  });

  it("clears snapshots and queues for every user even after seum_user was removed", () => {
    setUser("u1");
    saveLegsSnapshot([{ legId: "leg-1" }]);
    enqueueItem(makeStatus());
    setUser("u2");
    saveLegsSnapshot([{ legId: "leg-2" }]);
    enqueueItem(makeStatus({ legId: "leg-2" }));

    localStorage.removeItem("seum_user");
    clearDriverOfflineData();

    expect(localStorage.getItem(SNAPSHOT_PREFIX + "u1")).toBeNull();
    expect(localStorage.getItem(SNAPSHOT_PREFIX + "u2")).toBeNull();
    expect(localStorage.getItem(QUEUE_PREFIX + "u1")).toBeNull();
    expect(localStorage.getItem(QUEUE_PREFIX + "u2")).toBeNull();
    expect(loadLegsSnapshot()).toBeNull();
    expect(getQueue()).toEqual([]);
  });
});

describe("driverOffline queue primitives", () => {
  it("enqueues, updates and removes items per user and persists them", () => {
    const queued = enqueueItem(makeStatus());
    expect(queued.id).toBeTruthy();
    expect(queued.state).toBe("pending");
    expect(getQueue()).toHaveLength(1);
    expect(getQueue()[0].id).toBe(queued.id);

    const updated = updateQueueItem(queued.id, { state: "conflict", error: "Office changed this leg" });
    expect(updated?.state).toBe("conflict");
    expect(getQueue()[0].state).toBe("conflict");
    expect(getQueue()[0].error).toBe("Office changed this leg");

    setUser("u2");
    expect(getQueue()).toEqual([]);
    enqueueItem(makeStatus({ legId: "leg-2" }));
    expect(getQueue()).toHaveLength(1);

    setUser("u1");
    expect(removeQueueItem(queued.id)).toBe(true);
    expect(getQueue()).toEqual([]);
    expect(removeQueueItem("missing")).toBe(false);

    enqueueItem(makeStatus());
    clearQueue();
    expect(getQueue()).toEqual([]);
  });

  it("auto-fills missing queue metadata and generates unique ids", () => {
    const { id: _omitted, ...withoutId } = makeStatus();
    const queued = enqueueItem({ ...withoutId, state: undefined, createdAt: undefined } as any);
    expect(queued.id).toBeTruthy();
    expect(queued.state).toBe("pending");
    expect(queued.createdAt).toBeTruthy();

    const ids = new Set(Array.from({ length: 20 }, () => newQueueId()));
    expect(ids.size).toBe(20);
  });
});

describe("driverOffline receipts", () => {
  it("reads a small receipt photo as a data URL and reconstructs a File", async () => {
    const file = new File(["receipt-bytes"], "receipt.jpg", { type: "image/jpeg" });
    const receipt = await readReceiptFile(file);
    expect(receipt).not.toBeNull();
    expect(receipt!.name).toBe("receipt.jpg");
    expect(receipt!.type).toBe("image/jpeg");
    expect(receipt!.dataUrl.startsWith("data:")).toBe(true);

    const rebuilt = dataUrlToFile(receipt!);
    expect(rebuilt).not.toBeNull();
    expect(rebuilt!.name).toBe("receipt.jpg");
    expect(rebuilt!.type).toBe("image/jpeg");
    expect(rebuilt!.size).toBe(file.size);
  });

  it("refuses photos larger than the inline limit", async () => {
    const big = { name: "big.jpg", type: "image/jpeg", size: MAX_RECEIPT_BYTES + 1 } as File;
    await expect(readReceiptFile(big)).resolves.toBeNull();
  });
});

describe("driverOffline flushQueue", () => {
  it("shares one flight when two flushes run concurrently", async () => {
    const item = enqueueItem(makeStatus());
    const handlers = makeHandlers([makeLeg()]);

    const first = flushQueue(handlers);
    const second = flushQueue(handlers);
    expect(second).toBe(first);

    const [r1, r2] = await Promise.all([first, second]);
    expect(r1).toEqual(r2);
    expect(r1.sent).toBe(1);
    expect(r1.conflicts).toBe(0);
    expect(handlers.sendStatus).toHaveBeenCalledTimes(1);
    expect(handlers.sendStatus).toHaveBeenCalledWith("leg-1", {
      status: "en_route",
      occurredAt: item.occurredAt,
    });
    expect(getQueue()).toHaveLength(0);
  });

  it("sends queued statuses in createdAt order and chains optimistic leg status", async () => {
    const later = makeStatus({
      legId: "leg-1",
      payload: { status: "at_pickup" },
      baseStatus: "en_route",
      occurredAt: "2026-12-29T08:05:00.000Z",
      createdAt: "2026-12-29T08:05:00.000Z",
    });
    const earlier = makeStatus({
      legId: "leg-1",
      payload: { status: "en_route" },
      baseStatus: "scheduled",
      occurredAt: "2026-12-29T08:00:00.000Z",
      createdAt: "2026-12-29T08:00:00.000Z",
    });
    enqueueItem(later);
    enqueueItem(earlier);
    const handlers = makeHandlers([makeLeg()]);

    const result = await flushQueue(handlers);
    expect(result.sent).toBe(2);
    const sentStatuses = handlers.sendStatus.mock.calls.map(([, body]) => body.status);
    expect(sentStatuses).toEqual(["en_route", "at_pickup"]);
    expect(getQueue()).toEqual([]);
  });

  it("parks a conflict instead of overwriting when the office changed the leg", async () => {
    const item = enqueueItem(makeStatus());
    const handlers = makeHandlers([makeLeg({ status: "completed" })]);

    const result = await flushQueue(handlers);
    expect(result.sent).toBe(0);
    expect(result.conflicts).toBe(1);
    expect(handlers.sendStatus).not.toHaveBeenCalled();
    const [parked] = getQueue();
    expect(parked.id).toBe(item.id);
    expect(parked.state).toBe("conflict");
    expect(parked.error).toMatch(/Office changed this leg to completed/);

    // A second flush never auto-sends conflict items.
    await flushQueue(handlers);
    expect(handlers.sendStatus).not.toHaveBeenCalled();
    expect(getQueue()[0].state).toBe("conflict");
  });

  it("accepts a queued action when the leg is delayed back to the same effective status", async () => {
    const item = enqueueItem(makeStatus({
      payload: { status: "at_pickup" },
      baseStatus: "en_route",
    }));
    const handlers = makeHandlers([makeLeg({ status: "delayed", preDelayStatus: "en_route" })]);
    const result = await flushQueue(handlers);
    expect(result.sent).toBe(1);
    expect(handlers.sendStatus).toHaveBeenCalledWith("leg-1", {
      status: "at_pickup",
      occurredAt: item.occurredAt,
    });
  });

  it("marks a server-rejected status as conflict with the server message", async () => {
    enqueueItem(makeStatus());
    const handlers = makeHandlers([makeLeg()]);
    handlers.sendStatus.mockRejectedValue({ status: 422, message: "Cannot move a scheduled leg to en route." });
    const result = await flushQueue(handlers);
    expect(result.conflicts).toBe(1);
    expect(getQueue()[0].state).toBe("conflict");
    expect(getQueue()[0].error).toBe("Cannot move a scheduled leg to en route.");
  });

  it("aborts and keeps pending items on a network error", async () => {
    const item = enqueueItem(makeStatus());
    const handlers = makeHandlers([makeLeg()]);
    handlers.sendStatus.mockRejectedValue(new TypeError("Failed to fetch"));
    const result = await flushQueue(handlers);
    expect(result.aborted).toBe(true);
    expect(result.sent).toBe(0);
    expect(getQueue()).toHaveLength(1);
    expect(getQueue()[0].id).toBe(item.id);
    expect(getQueue()[0].state).toBe("pending");
  });

  it("keeps a queued received action as conflict when already received or leg details changed", async () => {
    const already = enqueueItem(makeReceived());
    const handlers = makeHandlers([makeLeg({ driverReceivedAt: "2026-12-29T07:00:00.000Z" })]);
    let result = await flushQueue(handlers);
    expect(result.conflicts).toBe(1);
    expect(handlers.sendReceived).not.toHaveBeenCalled();
    expect(getQueue().find((i) => i.id === already.id)?.error).toMatch(/already confirmed as received/);

    removeQueueItem(already.id);
    const changed = enqueueItem(makeReceived());
    const handlers2 = makeHandlers([makeLeg({ pickupPoint: "New terminal" })]);
    result = await flushQueue(handlers2);
    expect(result.conflicts).toBe(1);
    expect(handlers2.sendReceived).not.toHaveBeenCalled();
    expect(getQueue().find((i) => i.id === changed.id)?.error).toMatch(/changed the time, pickup point or bus/);
  });

  it("exports the callbacks' signature for received items", async () => {
    const item = enqueueItem(makeReceived());
    const handlers = makeHandlers([makeLeg()]);
    const result = await flushQueue(handlers);
    expect(result.sent).toBe(1);
    expect(handlers.sendReceived).toHaveBeenCalledWith("leg-1", { occurredAt: item.occurredAt });
    expect(getQueue()).toEqual([]);
  });

  it("never re-creates an expense after a failed receipt upload", async () => {
    const item = enqueueItem(makeExpense({
      payload: {
        expense_category: "fuel",
        amount: 150,
        description: "Fuel fill",
        date: "1999-01-01",
        trip_id: "trip-1",
        leg_id: "leg-1",
      },
      occurredAt: "2026-12-28T23:30:00.000Z",
      createdAt: "2026-12-28T23:30:00.000Z",
      receipt: { name: "receipt.jpg", type: "image/jpeg", dataUrl: "data:image/jpeg;base64,AAAA" },
    }));
    const handlers = makeHandlers([makeLeg()]);
    handlers.sendReceipt.mockRejectedValueOnce({ status: 500, message: "Upload failed" });

    const first = await flushQueue(handlers);
    expect(first.failed).toBe(1);
    expect(first.sent).toBe(0);
    expect(handlers.sendExpense).toHaveBeenCalledTimes(1);
    expect(handlers.sendExpense.mock.calls[0][0].date).toBe("2026-12-28");
    expect(handlers.sendReceipt).toHaveBeenCalledTimes(1);

    const stored = getQueue().find((i) => i.id === item.id);
    expect(stored?.kind).toBe("expense");
    expect(stored?.state).toBe("failed");
    if (stored?.kind === "expense") {
      expect(stored.createdExpenseId).toBe("exp-1");
    }
    expect(stored?.error).toMatch(/receipt upload failed/);

    updateQueueItem(item.id, { state: "pending", error: undefined });
    const second = await flushQueue(handlers);
    expect(second.sent).toBe(1);
    expect(handlers.sendExpense).toHaveBeenCalledTimes(1);
    expect(handlers.sendReceipt).toHaveBeenCalledTimes(2);
    expect(handlers.sendReceipt.mock.calls[1][0]).toBe("exp-1");
    expect(getQueue()).toEqual([]);
  });

  it("sends expense-only receipts once and removes the item", async () => {
    enqueueItem(makeExpense({
      receiptOmitted: true,
      receipt: undefined,
    }));
    const handlers = makeHandlers([makeLeg()]);
    const result = await flushQueue(handlers);
    expect(result.sent).toBe(1);
    expect(handlers.sendExpense).toHaveBeenCalledTimes(1);
    expect(handlers.sendReceipt).not.toHaveBeenCalled();
    expect(getQueue()).toEqual([]);
  });

  it("keeps a stable clientEventId and reuses it when a create response is lost", async () => {
    const item = enqueueItem(makeExpense({ clientEventId: "evt-stable-1" }));
    const handlers = makeHandlers([makeLeg()]);
    handlers.sendExpense.mockRejectedValueOnce(new TypeError("Failed to fetch"));

    const first = await flushQueue(handlers);
    expect(first.aborted).toBe(true);
    expect(first.sent).toBe(0);
    expect(handlers.sendExpense).toHaveBeenCalledTimes(1);
    expect(handlers.sendExpense.mock.calls[0][0]).toMatchObject({
      clientEventId: "evt-stable-1",
      date: item.occurredAt.slice(0, 10),
    });
    const stored = getQueue()[0];
    expect(stored.kind).toBe("expense");
    if (stored.kind === "expense") {
      expect(stored.clientEventId).toBe("evt-stable-1");
      expect(stored.createdExpenseId).toBeUndefined();
    }

    const second = await flushQueue(handlers);
    expect(second.sent).toBe(1);
    expect(handlers.sendExpense).toHaveBeenCalledTimes(2);
    expect(handlers.sendExpense.mock.calls[1][0].clientEventId).toBe("evt-stable-1");
    expect(getQueue()).toEqual([]);
  });

  it("generates and persists a clientEventId for legacy queued expenses before sending", async () => {
    enqueueItem(makeExpense({ clientEventId: undefined, receipt: undefined, receiptOmitted: true }));
    const handlers = makeHandlers([makeLeg()]);
    handlers.sendExpense.mockRejectedValueOnce(new TypeError("Failed to fetch"));

    const first = await flushQueue(handlers);
    expect(first.aborted).toBe(true);
    const stored = getQueue()[0];
    expect(stored.kind).toBe("expense");
    const generated = stored.kind === "expense" ? stored.clientEventId : undefined;
    expect(typeof generated).toBe("string");
    expect((generated || "").length).toBeGreaterThan(0);
    expect(handlers.sendExpense.mock.calls[0][0].clientEventId).toBe(generated);

    const second = await flushQueue(handlers);
    expect(second.sent).toBe(1);
    expect(handlers.sendExpense).toHaveBeenCalledTimes(2);
    expect(handlers.sendExpense.mock.calls[1][0].clientEventId).toBe(generated);
    expect(getQueue()).toEqual([]);
  });

  it("marks a replayed expense as done with the existing id without creating it again", async () => {
    const receipt = { name: "receipt.jpg", type: "image/jpeg", dataUrl: "data:image/jpeg;base64,AAAA" };
    const item = enqueueItem(makeExpense({ clientEventId: "evt-replay-1", receipt }));
    const handlers = makeHandlers([makeLeg()]);
    handlers.sendExpense.mockResolvedValue({ id: "existing-exp-9" });

    const result = await flushQueue(handlers);
    expect(result.sent).toBe(1);
    expect(result.failed).toBe(0);
    expect(handlers.sendExpense).toHaveBeenCalledTimes(1);
    expect(handlers.sendExpense).toHaveBeenCalledWith(expect.objectContaining({
      clientEventId: "evt-replay-1",
      amount: 150,
      date: item.occurredAt.slice(0, 10),
    }));
    expect(handlers.sendReceipt).toHaveBeenCalledTimes(1);
    expect(handlers.sendReceipt).toHaveBeenCalledWith("existing-exp-9", receipt);
    expect(getQueue()).toEqual([]);

    const again = await flushQueue(handlers);
    expect(again.sent).toBe(0);
    expect(handlers.sendExpense).toHaveBeenCalledTimes(1);
    expect(handlers.sendReceipt).toHaveBeenCalledTimes(1);
  });

  it("skips the flush without sending when another tab holds the Web Lock", async () => {
    const requestMock = vi.fn(
      async (_name: string, _options: unknown, callback: (lock: unknown) => Promise<unknown>) => callback(null),
    );
    Object.defineProperty(window.navigator, "locks", { configurable: true, value: { request: requestMock } });
    enqueueItem(makeStatus());
    const handlers = makeHandlers([makeLeg()]);

    const result = await flushQueue(handlers);
    expect(result.skipped).toBe(true);
    expect(result.sent).toBe(0);
    expect(handlers.sendStatus).not.toHaveBeenCalled();
    expect(getQueue()).toHaveLength(1);
    expect(requestMock).toHaveBeenCalledWith(FLUSH_LOCK_NAME, { ifAvailable: true }, expect.any(Function));
  });

  it("flushes normally when the Web Lock is granted", async () => {
    const requestMock = vi.fn(
      async (_name: string, _options: unknown, callback: (lock: unknown) => Promise<unknown>) =>
        callback({ name: FLUSH_LOCK_NAME }),
    );
    Object.defineProperty(window.navigator, "locks", { configurable: true, value: { request: requestMock } });
    enqueueItem(makeStatus());
    const handlers = makeHandlers([makeLeg()]);

    const result = await flushQueue(handlers);
    expect(result.sent).toBe(1);
    expect(result.skipped).toBeUndefined();
    expect(handlers.sendStatus).toHaveBeenCalledTimes(1);
    expect(getQueue()).toEqual([]);
  });

  it("skips the flush in the localStorage fallback when another tab holds a fresh lock", async () => {
    localStorage.setItem(FLUSH_LOCK_STORAGE_KEY, JSON.stringify({ id: "other-tab", at: Date.now() }));
    enqueueItem(makeStatus());
    const handlers = makeHandlers([makeLeg()]);

    const result = await flushQueue(handlers);
    expect(result.skipped).toBe(true);
    expect(result.sent).toBe(0);
    expect(handlers.sendStatus).not.toHaveBeenCalled();
    expect(getQueue()).toHaveLength(1);
    const lock = JSON.parse(localStorage.getItem(FLUSH_LOCK_STORAGE_KEY) || "{}");
    expect(lock.id).toBe("other-tab");
  });

  it("takes over a stale localStorage lock older than 30s and releases it", async () => {
    localStorage.setItem(
      FLUSH_LOCK_STORAGE_KEY,
      JSON.stringify({ id: "stale-tab", at: Date.now() - FLUSH_LOCK_TTL_MS - 1000 }),
    );
    enqueueItem(makeStatus());
    const handlers = makeHandlers([makeLeg()]);

    const result = await flushQueue(handlers);
    expect(result.sent).toBe(1);
    expect(result.skipped).toBeUndefined();
    expect(handlers.sendStatus).toHaveBeenCalledTimes(1);
    expect(getQueue()).toEqual([]);
    expect(localStorage.getItem(FLUSH_LOCK_STORAGE_KEY)).toBeNull();
  });
});
