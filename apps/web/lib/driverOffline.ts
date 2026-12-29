/**
 * D29: offline driver schedule snapshot + queued actions.
 *
 * Pure browser helpers (no React, no API imports) so they are safe to use in
 * SSR, jsdom tests and the driver PWA page. Everything is stored in
 * localStorage per signed-in user; every function degrades silently when
 * storage is unavailable.
 */

export const SNAPSHOT_PREFIX = "seum_driver_legs_v1:";
export const QUEUE_PREFIX = "seum_driver_queue_v1:";
export const USER_STORAGE_KEY = "seum_user";
/** Receipt photos up to ~1.5 MB are kept inline as data URLs; larger ones are omitted. */
export const MAX_RECEIPT_BYTES = 1.5 * 1024 * 1024;
/** Cross-tab flush lock (Web Locks name + localStorage fallback key/TTL). */
export const FLUSH_LOCK_NAME = "seum-driver-queue-flush";
export const FLUSH_LOCK_STORAGE_KEY = "seum_driver_flush_lock_v1";
export const FLUSH_LOCK_TTL_MS = 30_000;

export interface LegsSnapshot<T = unknown> {
  savedAt: string;
  legs: T[];
}

export interface OfflineLeg {
  legId: string;
  status: string;
  preDelayStatus?: string | null;
  legDate: string;
  departureTime?: string | null;
  pickupPoint?: string | null;
  busPlate?: string | null;
  driverReceivedAt?: string | null;
  paxActual?: number | null;
}

export type QueueItemState = "pending" | "conflict" | "failed";

export interface ReceiptData {
  name: string;
  type: string;
  dataUrl: string;
}

interface QueueItemBase {
  id: string;
  legId: string;
  legCode: string | null;
  label: string;
  occurredAt: string;
  state: QueueItemState;
  error?: string;
  createdAt: string;
}

export interface StatusPayload {
  status: string;
  paxActual?: number;
  delayReason?: string;
  estimatedAt?: string;
}

export interface QueuedStatusItem extends QueueItemBase {
  kind: "status";
  payload: StatusPayload;
  baseStatus: string;
  baseLegDate: string;
  baseDepartureTime: string | null;
  basePickupPoint: string | null;
  baseBusPlate: string | null;
}

export interface QueuedReceivedItem extends QueueItemBase {
  kind: "received";
  baseLegDate: string;
  baseDepartureTime: string | null;
  basePickupPoint: string | null;
  baseBusPlate: string | null;
}

export interface ExpensePayload {
  expense_category: string;
  amount: number;
  description: string;
  date: string;
  trip_id: string;
  leg_id: string;
}

/** POST body for a queued expense: carries the stable idempotency key. */
export interface ExpenseCreatePayload extends ExpensePayload {
  clientEventId: string;
}

export interface QueuedExpenseItem extends QueueItemBase {
  kind: "expense";
  payload: ExpensePayload;
  /** Stable idempotency key sent as `clientEventId` so a lost response never duplicates. */
  clientEventId?: string;
  receipt?: ReceiptData;
  receiptOmitted?: boolean;
  createdExpenseId?: string;
}

export type QueueItem = QueuedStatusItem | QueuedReceivedItem | QueuedExpenseItem;

type OptionalQueueMeta = { id?: string; state?: QueueItemState; createdAt?: string };

export type QueueItemInput =
  | (Omit<QueuedStatusItem, "id" | "state" | "createdAt"> & OptionalQueueMeta)
  | (Omit<QueuedReceivedItem, "id" | "state" | "createdAt"> & OptionalQueueMeta)
  | (Omit<QueuedExpenseItem, "id" | "state" | "createdAt"> & OptionalQueueMeta);

// ─── storage helpers ───

function getStorage(): Storage | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage;
  } catch {
    return null;
  }
}

/** Stable per-user suffix so one driver's queue/snapshot never leaks to another. */
export function currentDriverUserKey(): string {
  const store = getStorage();
  if (!store) return "anon";
  try {
    const raw = store.getItem(USER_STORAGE_KEY);
    if (!raw) return "anon";
    const parsed = JSON.parse(raw) as { id?: unknown; userId?: unknown; user_id?: unknown } | null;
    const id = parsed?.id ?? parsed?.userId ?? parsed?.user_id;
    return typeof id === "string" && id.trim() ? id.trim() : "anon";
  } catch {
    return "anon";
  }
}

// ─── snapshot cache ───

export function saveLegsSnapshot<T>(legs: T[]): LegsSnapshot<T> | null {
  const store = getStorage();
  if (!store) return null;
  const snapshot: LegsSnapshot<T> = {
    savedAt: new Date().toISOString(),
    legs: Array.isArray(legs) ? legs : [],
  };
  try {
    store.setItem(SNAPSHOT_PREFIX + currentDriverUserKey(), JSON.stringify(snapshot));
  } catch {
    return null;
  }
  return snapshot;
}

export function loadLegsSnapshot<T = unknown>(): LegsSnapshot<T> | null {
  const store = getStorage();
  if (!store) return null;
  try {
    const raw = store.getItem(SNAPSHOT_PREFIX + currentDriverUserKey());
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LegsSnapshot<T>> | null;
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.legs)) return null;
    return {
      savedAt: typeof parsed.savedAt === "string" ? parsed.savedAt : new Date().toISOString(),
      legs: parsed.legs,
    };
  } catch {
    return null;
  }
}

/**
 * Wipe offline driver data for every user (logout / session expiry). Scans all
 * prefixed keys because `seum_user` may already be removed when this runs.
 */
export function clearDriverOfflineData(): void {
  const store = getStorage();
  if (!store) return;
  try {
    if (typeof store.key === "function" && typeof store.length === "number") {
      const targets: string[] = [];
      for (let index = 0; index < store.length; index += 1) {
        const key = store.key(index);
        if (key && (key.startsWith(SNAPSHOT_PREFIX) || key.startsWith(QUEUE_PREFIX))) {
          targets.push(key);
        }
      }
      for (const key of targets) store.removeItem(key);
      return;
    }
    // Minimal storage shim without key()/length: clear the current user's keys.
    const suffix = currentDriverUserKey();
    store.removeItem(SNAPSHOT_PREFIX + suffix);
    store.removeItem(QUEUE_PREFIX + suffix);
  } catch {
    /* storage unavailable */
  }
}

// ─── queue primitives ───

export function newQueueId(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
  } catch {
    /* fall through */
  }
  return `q-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function isQueueItem(value: unknown): value is QueueItem {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<QueueItem>;
  return typeof item.id === "string" && typeof item.kind === "string" && typeof item.legId === "string";
}

function readQueue(): QueueItem[] {
  const store = getStorage();
  if (!store) return [];
  try {
    const raw = store.getItem(QUEUE_PREFIX + currentDriverUserKey());
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isQueueItem) : [];
  } catch {
    return [];
  }
}

function writeQueue(items: QueueItem[]): void {
  const store = getStorage();
  if (!store) return;
  try {
    store.setItem(QUEUE_PREFIX + currentDriverUserKey(), JSON.stringify(items));
  } catch {
    /* quota / unavailable */
  }
}

export function getQueue(): QueueItem[] {
  return readQueue();
}

export function enqueueItem(input: QueueItemInput): QueueItem {
  const item = {
    ...input,
    id: input.id || newQueueId(),
    state: input.state || "pending",
    createdAt: input.createdAt || new Date().toISOString(),
  } as QueueItem;
  const items = readQueue();
  items.push(item);
  writeQueue(items);
  return item;
}

export function updateQueueItem(id: string, patch: Partial<QueueItem>): QueueItem | null {
  const items = readQueue();
  let updated: QueueItem | null = null;
  const next = items.map((item) => {
    if (item.id !== id) return item;
    updated = { ...item, ...patch } as QueueItem;
    return updated;
  });
  if (updated) writeQueue(next);
  return updated;
}

export function removeQueueItem(id: string): boolean {
  const items = readQueue();
  const next = items.filter((item) => item.id !== id);
  if (next.length === items.length) return false;
  writeQueue(next);
  return true;
}

export function clearQueue(): void {
  const store = getStorage();
  if (!store) return;
  try {
    store.removeItem(QUEUE_PREFIX + currentDriverUserKey());
  } catch {
    /* unavailable */
  }
}

// ─── receipt helpers ───

/**
 * Read a receipt photo as a data URL when it is small enough to live in
 * localStorage. Returns null when too large or unreadable so the caller can
 * still queue the expense with `receiptOmitted: true`.
 */
export function readReceiptFile(file: File, maxBytes: number = MAX_RECEIPT_BYTES): Promise<ReceiptData | null> {
  if (!file || typeof file.size !== "number" || file.size > maxBytes) return Promise.resolve(null);
  if (typeof FileReader === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const reader = new FileReader();
      reader.onload = () => {
        const result = typeof reader.result === "string" ? reader.result : "";
        if (!result.startsWith("data:")) {
          resolve(null);
          return;
        }
        resolve({
          name: file.name || "receipt",
          type: file.type || "application/octet-stream",
          dataUrl: result,
        });
      };
      reader.onerror = () => resolve(null);
      reader.onabort = () => resolve(null);
      reader.readAsDataURL(file);
    } catch {
      resolve(null);
    }
  });
}

/** Rebuild a File from a queued receipt data URL (base64 or plain). */
export function dataUrlToFile(receipt: ReceiptData): File | null {
  try {
    if (typeof File === "undefined") return null;
    const match = /^data:([^;,]*)?(;base64)?,([\s\S]*)$/.exec(receipt.dataUrl);
    if (!match) return null;
    const mime = receipt.type || match[1] || "application/octet-stream";
    const body = match[3];
    const binary = match[2] ? atob(body) : decodeURIComponent(body);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return new File([bytes], receipt.name || "receipt", { type: mime });
  } catch {
    return null;
  }
}

// ─── flush ───

export interface FlushStatusBody extends StatusPayload {
  occurredAt: string;
}

export interface FlushMessages {
  legMissing: string;
  legChanged: (status: string) => string;
  alreadyReceived: string;
  legDetailsChanged: string;
  expenseUploadFailed: string;
  genericError: string;
}

export const DEFAULT_FLUSH_MESSAGES: FlushMessages = {
  legMissing: "This leg is no longer assigned to you — not applied",
  legChanged: (status) => `Office changed this leg to ${status} — not applied`,
  alreadyReceived: "This leg was already confirmed as received — not applied",
  legDetailsChanged: "The office changed the time, pickup point or bus for this leg — not applied",
  expenseUploadFailed: "Expense saved, but the receipt upload failed — retry to send the photo",
  genericError: "Could not send — try again",
};

export interface FlushOptions<L extends OfflineLeg = OfflineLeg> {
  /** Pre-fetched legs (used when `loadLegs` is not supplied). */
  legs?: L[];
  /** Fetches fresh server legs inside the flush lock. */
  loadLegs?: () => Promise<L[]>;
  sendStatus: (legId: string, body: FlushStatusBody) => Promise<unknown>;
  sendReceived: (legId: string, body: { occurredAt: string }) => Promise<{ driverReceivedAt?: string } | void>;
  sendExpense: (payload: ExpenseCreatePayload) => Promise<{ id: string }>;
  sendReceipt: (expenseId: string, receipt: ReceiptData) => Promise<unknown>;
  messages?: Partial<FlushMessages>;
}

export interface FlushResult {
  sent: number;
  conflicts: number;
  failed: number;
  aborted: boolean;
  error?: string;
  /** True when another tab holds the flush lock; nothing was sent. */
  skipped?: boolean;
}

export function effectiveStatus(leg: Pick<OfflineLeg, "status" | "preDelayStatus">): string {
  if (leg.status !== "delayed") return leg.status;
  return leg.preDelayStatus || "assigned";
}

function errorStatus(err: unknown): number | undefined {
  const status = (err as { status?: unknown } | null)?.status;
  return typeof status === "number" ? status : undefined;
}

function errorMessage(err: unknown, fallback: string): string {
  const message = (err as { message?: unknown } | null)?.message;
  return typeof message === "string" && message.trim() ? message : fallback;
}

function isConflictStatus(status: number | undefined): boolean {
  return status === 404 || status === 409 || status === 422;
}

function sameBaseValue(a: unknown, b: unknown): boolean {
  return (a == null ? "" : String(a)) === (b == null ? "" : String(b));
}

function markConflict(id: string, error: string): void {
  updateQueueItem(id, { state: "conflict", error });
}

function applyStatusLocally(leg: OfflineLeg, item: QueuedStatusItem): void {
  if (item.payload.status === "delayed") {
    leg.preDelayStatus = effectiveStatus(leg);
    leg.status = "delayed";
  } else {
    leg.status = item.payload.status;
    leg.preDelayStatus = null;
    if (item.payload.status === "picked_up" && typeof item.payload.paxActual === "number") {
      leg.paxActual = item.payload.paxActual;
    }
  }
}

function skippedFlushResult(): FlushResult {
  return { sent: 0, conflicts: 0, failed: 0, aborted: false, skipped: true };
}

interface LockManagerLike {
  request?: (
    name: string,
    options: { ifAvailable: boolean },
    callback: (lock: unknown) => Promise<FlushResult>,
  ) => Promise<FlushResult>;
}

function parseFlushLock(raw: string | null): { id: string; at: number } | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { id?: unknown; at?: unknown } | null;
    if (!parsed || typeof parsed.id !== "string" || typeof parsed.at !== "number" || !Number.isFinite(parsed.at)) {
      return null;
    }
    return { id: parsed.id, at: parsed.at };
  } catch {
    return null;
  }
}

/** Fallback cross-tab lock in localStorage: free when missing or older than 30s. */
function tryAcquireStorageFlushLock(lockId: string): boolean {
  const store = getStorage();
  if (!store) return true;
  try {
    const existing = parseFlushLock(store.getItem(FLUSH_LOCK_STORAGE_KEY));
    if (existing && Date.now() - existing.at <= FLUSH_LOCK_TTL_MS) return false;
    store.setItem(FLUSH_LOCK_STORAGE_KEY, JSON.stringify({ id: lockId, at: Date.now() }));
    const verify = parseFlushLock(store.getItem(FLUSH_LOCK_STORAGE_KEY));
    return !verify || verify.id === lockId;
  } catch {
    return true;
  }
}

function releaseStorageFlushLock(lockId: string): void {
  const store = getStorage();
  if (!store) return;
  try {
    const current = parseFlushLock(store.getItem(FLUSH_LOCK_STORAGE_KEY));
    if (current && current.id === lockId) store.removeItem(FLUSH_LOCK_STORAGE_KEY);
  } catch {
    /* storage unavailable */
  }
}

/**
 * Cross-tab exclusive flush: Web Locks when available (skip when another tab
 * holds it), otherwise a localStorage lock with a 30s stale takeover.
 */
async function executeWithFlushLock<L extends OfflineLeg>(options: FlushOptions<L>): Promise<FlushResult> {
  const locks = typeof navigator !== "undefined"
    ? (navigator as Navigator & { locks?: LockManagerLike }).locks
    : undefined;
  if (locks && typeof locks.request === "function") {
    return locks.request(FLUSH_LOCK_NAME, { ifAvailable: true }, async (lock) => {
      if (!lock) return skippedFlushResult();
      return runFlush(options);
    });
  }
  const lockId = newQueueId();
  if (!tryAcquireStorageFlushLock(lockId)) return skippedFlushResult();
  try {
    return await runFlush(options);
  } finally {
    releaseStorageFlushLock(lockId);
  }
}

let activeFlush: Promise<FlushResult> | null = null;

/** True while a flush is running (single-flight). */
export function isFlushInProgress(): boolean {
  return activeFlush !== null;
}

/**
 * Send queued actions once, in createdAt order. Concurrent callers share the
 * same promise (same tab) and a cross-tab lock ensures only one tab flushes
 * at a time so nothing is ever sent twice. Each success is removed from
 * storage immediately; conflicts are parked (never auto-retried).
 */
export function flushQueue<L extends OfflineLeg = OfflineLeg>(options: FlushOptions<L>): Promise<FlushResult> {
  if (activeFlush) return activeFlush;
  const run = executeWithFlushLock(options).catch((err: unknown): FlushResult => ({
    sent: 0,
    conflicts: 0,
    failed: 0,
    aborted: true,
    error: errorMessage(err, "Could not send"),
  }));
  activeFlush = run;
  run.finally(() => {
    if (activeFlush === run) activeFlush = null;
  });
  return run;
}

async function runFlush<L extends OfflineLeg>(options: FlushOptions<L>): Promise<FlushResult> {
  const messages: FlushMessages = { ...DEFAULT_FLUSH_MESSAGES, ...(options.messages || {}) };
  const result: FlushResult = { sent: 0, conflicts: 0, failed: 0, aborted: false };

  let workingLegs: OfflineLeg[];
  try {
    const source = options.loadLegs ? await options.loadLegs() : options.legs || [];
    workingLegs = source.map((leg) => ({ ...leg }));
  } catch (err) {
    result.aborted = true;
    result.error = errorMessage(err, messages.genericError);
    return result;
  }

  const queue = [...readQueue()].sort((a, b) => {
    const ta = Date.parse(a.createdAt);
    const tb = Date.parse(b.createdAt);
    const va = Number.isNaN(ta) ? 0 : ta;
    const vb = Number.isNaN(tb) ? 0 : tb;
    return va - vb;
  });

  for (const queued of queue) {
    // Re-read storage so discards/retries made in the UI while flushing win.
    const current = readQueue().find((item) => item.id === queued.id);
    if (!current || current.state !== "pending") continue;
    const item = current;

    if (item.kind === "status") {
      const leg = workingLegs.find((candidate) => candidate.legId === item.legId);
      if (!leg) {
        markConflict(item.id, messages.legMissing);
        result.conflicts += 1;
        continue;
      }
      const effective = effectiveStatus(leg);
      const sameCompletion =
        leg.status === "completed"
        && item.payload.status === "completed"
        && item.baseStatus === "picked_up";
      const terminalBlocked = (leg.status === "completed" || leg.status === "cancelled") && !sameCompletion;
      if ((effective !== item.baseStatus && !sameCompletion) || terminalBlocked) {
        markConflict(item.id, messages.legChanged(effective));
        result.conflicts += 1;
        continue;
      }
      try {
        await options.sendStatus(item.legId, { ...item.payload, occurredAt: item.occurredAt });
        removeQueueItem(item.id);
        result.sent += 1;
        applyStatusLocally(leg, item);
      } catch (err) {
        const status = errorStatus(err);
        if (status === undefined) {
          result.aborted = true;
          result.error = errorMessage(err, messages.genericError);
          return result;
        }
        if (isConflictStatus(status)) {
          markConflict(item.id, errorMessage(err, messages.genericError));
          result.conflicts += 1;
        } else {
          updateQueueItem(item.id, { state: "failed", error: errorMessage(err, messages.genericError) });
          result.failed += 1;
        }
      }
      continue;
    }

    if (item.kind === "received") {
      const leg = workingLegs.find((candidate) => candidate.legId === item.legId);
      if (!leg) {
        markConflict(item.id, messages.legMissing);
        result.conflicts += 1;
        continue;
      }
      if (leg.driverReceivedAt) {
        markConflict(item.id, messages.alreadyReceived);
        result.conflicts += 1;
        continue;
      }
      if (leg.status === "completed" || leg.status === "cancelled") {
        markConflict(item.id, messages.legChanged(leg.status));
        result.conflicts += 1;
        continue;
      }
      const changed =
        !sameBaseValue(leg.legDate, item.baseLegDate)
        || !sameBaseValue(leg.departureTime, item.baseDepartureTime)
        || !sameBaseValue(leg.pickupPoint, item.basePickupPoint)
        || !sameBaseValue(leg.busPlate, item.baseBusPlate);
      if (changed) {
        markConflict(item.id, messages.legDetailsChanged);
        result.conflicts += 1;
        continue;
      }
      try {
        const response = await options.sendReceived(item.legId, { occurredAt: item.occurredAt });
        removeQueueItem(item.id);
        result.sent += 1;
        leg.driverReceivedAt = (response && response.driverReceivedAt) || item.occurredAt;
      } catch (err) {
        const status = errorStatus(err);
        if (status === undefined) {
          result.aborted = true;
          result.error = errorMessage(err, messages.genericError);
          return result;
        }
        if (isConflictStatus(status)) {
          markConflict(item.id, errorMessage(err, messages.genericError));
          result.conflicts += 1;
        } else {
          updateQueueItem(item.id, { state: "failed", error: errorMessage(err, messages.genericError) });
          result.failed += 1;
        }
      }
      continue;
    }

    // Expense: create once (idempotent by clientEventId), remember
    // createdExpenseId before uploading, then remove. A failed upload retries
    // only the receipt photo; a lost create response replays the same key.
    const basePayload: ExpensePayload = { ...item.payload, date: item.occurredAt.slice(0, 10) };
    let expenseId = item.createdExpenseId;
    if (!expenseId) {
      let clientEventId = item.clientEventId;
      if (!clientEventId) {
        clientEventId = newQueueId();
        updateQueueItem(item.id, { clientEventId });
      }
      const payload: ExpenseCreatePayload = { ...basePayload, clientEventId };
      try {
        const created = await options.sendExpense(payload);
        expenseId = created && created.id ? String(created.id) : "";
        if (!expenseId) {
          updateQueueItem(item.id, { state: "failed", error: messages.genericError });
          result.failed += 1;
          continue;
        }
        updateQueueItem(item.id, { createdExpenseId: expenseId });
      } catch (err) {
        const status = errorStatus(err);
        if (status === undefined) {
          result.aborted = true;
          result.error = errorMessage(err, messages.genericError);
          return result;
        }
        if (isConflictStatus(status)) {
          markConflict(item.id, errorMessage(err, messages.genericError));
          result.conflicts += 1;
        } else {
          updateQueueItem(item.id, { state: "failed", error: errorMessage(err, messages.genericError) });
          result.failed += 1;
        }
        continue;
      }
    }
    if (item.receipt && !item.receiptOmitted) {
      try {
        await options.sendReceipt(expenseId, item.receipt);
      } catch (err) {
        const status = errorStatus(err);
        if (status === undefined) {
          result.aborted = true;
          result.error = errorMessage(err, messages.genericError);
          return result;
        }
        updateQueueItem(item.id, {
          state: "failed",
          error: status === 409 || status === 422 || status === 404
            ? errorMessage(err, messages.expenseUploadFailed)
            : messages.expenseUploadFailed,
        });
        result.failed += 1;
        continue;
      }
    }
    removeQueueItem(item.id);
    result.sent += 1;
  }

  return result;
}
