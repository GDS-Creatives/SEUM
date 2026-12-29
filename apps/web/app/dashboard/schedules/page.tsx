"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "@/services/api";
import { formatDateTime, useLanguage } from "@/lib/i18n";
import { RefreshCw, Clock, User, Bus, Wallet, MapPin, Phone, Check, WifiOff } from "lucide-react";
import DriverPwaStatus from "@/components/DriverPwaStatus";
import {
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
  type FlushMessages,
  type QueueItem,
  type QueuedExpenseItem,
  type QueuedStatusItem,
} from "@/lib/driverOffline";
import styles from "./page.module.css";

type DriverLeg = {
  legId: string;
  tripId: string;
  legCode: string | null;
  legDate: string;
  departureTime: string | null;
  arrivalTime: string | null;
  origin: string;
  destination: string;
  pickupPoint: string | null;
  status: string;
  preDelayStatus: string | null;
  paxPlanned: number | null;
  paxActual: number | null;
  busPlate: string | null;
  tripNumber: string | null;
  tripTitle: string | null;
  groupLeader: string | null;
  groupLeaderNo: string | null;
  agentPhone: string | null;
  driverReceivedAt?: string | null;
};

type StatusAction =
  | { kind: "start"; labelKey: "drivers.schedule.startLeg"; next: "en_route" }
  | { kind: "pickup"; labelKey: "drivers.schedule.atPickup"; next: "at_pickup" }
  | { kind: "pickedUp"; labelKey: "drivers.schedule.pickedUp"; next: "picked_up"; needsPax: true }
  | { kind: "complete"; labelKey: "drivers.schedule.completeLeg"; next: "completed" }
  | { kind: "delay"; labelKey: "drivers.schedule.delay"; next: "delayed"; needsDelay: true };

const STARTABLE = new Set(["scheduled", "assigned"]);
const PICKUPABLE = new Set(["en_route"]);
const PAXABLE = new Set(["at_pickup"]);
const COMPLETABLE = new Set(["picked_up"]);
const DELAYABLE = new Set(["scheduled", "assigned", "en_route", "at_pickup", "picked_up", "delayed"]);

const EXPENSE_CATEGORIES = [
  { value: "fuel", key: "finance.expenses.catFuel" },
  { value: "tolls", key: "finance.expenses.catTolls" },
  { value: "parking", key: "finance.expenses.catParking" },
  { value: "meals", key: "finance.expenses.catMeals" },
  { value: "other", key: "finance.expenses.catOther" },
] as const;

/** Delayed legs resume from the status recorded before the delay. */
function effectiveStatus(leg: DriverLeg): string {
  return leg.status === "delayed" ? leg.preDelayStatus || "assigned" : leg.status;
}

function actionsFor(leg: DriverLeg): StatusAction[] {
  const status = effectiveStatus(leg);
  const acts: StatusAction[] = [];
  if (STARTABLE.has(status)) acts.push({ kind: "start", labelKey: "drivers.schedule.startLeg", next: "en_route" });
  if (PICKUPABLE.has(status)) acts.push({ kind: "pickup", labelKey: "drivers.schedule.atPickup", next: "at_pickup" });
  if (PAXABLE.has(status)) acts.push({ kind: "pickedUp", labelKey: "drivers.schedule.pickedUp", next: "picked_up", needsPax: true });
  if (COMPLETABLE.has(status)) acts.push({ kind: "complete", labelKey: "drivers.schedule.completeLeg", next: "completed" });
  if (DELAYABLE.has(leg.status)) acts.push({ kind: "delay", labelKey: "drivers.schedule.delay", next: "delayed", needsDelay: true });
  return acts;
}

/** ApiError (with HTTP status) vs network/fetch failure (no status). */
function hasHttpStatus(err: unknown): boolean {
  const status = (err as { status?: unknown } | null)?.status;
  return typeof status === "number" && status >= 400;
}

function formatClock(iso: string | null, lang: "en" | "ar"): string {
  if (!iso) return "";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "";
  return parsed.toLocaleTimeString(lang === "ar" ? "ar-SA" : "en-GB", { hour: "2-digit", minute: "2-digit" });
}

export default function DriverSchedulesPage() {
  const { lang, t } = useLanguage();
  const [legs, setLegs] = useState<DriverLeg[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [activeLeg, setActiveLeg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // D29: offline mode, snapshot fallback and the waiting-to-send queue.
  const [isOffline, setIsOffline] = useState(false);
  const [usingSnapshot, setUsingSnapshot] = useState(false);
  const [snapshotAt, setSnapshotAt] = useState<string | null>(null);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [flushing, setFlushing] = useState(false);
  const [notice, setNotice] = useState("");
  const [noticeKind, setNoticeKind] = useState<"info" | "success" | "warn" | "">("");

  // Expense + receipt dialog. If the expense was created but the photo upload
  // failed, its id is kept so retrying uploads the photo instead of duplicating
  // the expense.
  const [expenseLeg, setExpenseLeg] = useState<DriverLeg | null>(null);
  const [expenseError, setExpenseError] = useState("");
  const [createdExpenseId, setCreatedExpenseId] = useState<string | null>(null);

  const showNotice = useCallback((message: string, kind: "info" | "success" | "warn") => {
    setNotice(message);
    setNoticeKind(kind);
  }, []);

  const storeLegs = useCallback((list: DriverLeg[], fromSnapshot: boolean) => {
    setLegs(list);
    setUsingSnapshot(fromSnapshot);
    if (!fromSnapshot) {
      const snap = saveLegsSnapshot(list);
      if (snap) setSnapshotAt(snap.savedAt);
    }
  }, []);

  const loadLegs = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await api.get<DriverLeg[]>("/operations/drivers/me/legs");
      const list = Array.isArray(data) ? data : [];
      storeLegs(list, false);
    } catch (err: any) {
      const offlineNow = typeof navigator !== "undefined" && navigator.onLine === false;
      const httpError = hasHttpStatus(err);
      if (offlineNow || !httpError) {
        const snapshot = loadLegsSnapshot<DriverLeg>();
        if (snapshot) {
          setLegs(snapshot.legs);
          setSnapshotAt(snapshot.savedAt);
          setUsingSnapshot(true);
          setError("");
          return;
        }
      }
      setError(err?.message || t("drivers.common.networkError"));
    } finally {
      setLoading(false);
    }
  }, [storeLegs, t]);

  /** Refresh legs without flipping the page into the loading screen (used by flushes). */
  const refreshLegsSilently = useCallback(async (): Promise<DriverLeg[]> => {
    const data = await api.get<DriverLeg[]>("/operations/drivers/me/legs");
    const list = Array.isArray(data) ? data : [];
    storeLegs(list, false);
    return list;
  }, [storeLegs]);

  const flushNow = useCallback(async () => {
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    if (getQueue().length === 0) return;
    setFlushing(true);
    try {
      const messages: FlushMessages = {
        legMissing: t("drivers.queue.conflictLegMissing"),
        legChanged: (status: string) =>
          `${t("drivers.queue.conflictLegChanged")} ${status} ${t("drivers.queue.conflictNotApplied")}`,
        alreadyReceived: t("drivers.queue.conflictAlreadyReceived"),
        legDetailsChanged: t("drivers.queue.conflictLegDetailsChanged"),
        expenseUploadFailed: t("drivers.queue.conflictReceiptUpload"),
        genericError: t("drivers.queue.genericError"),
      };
      const result = await flushQueue<DriverLeg>({
        loadLegs: refreshLegsSilently,
        sendStatus: (legId, body) => api.patch(`/operations/drivers/legs/${legId}/status`, body),
        sendReceived: (legId, body) =>
          api.post<{ driverReceivedAt?: string }>(`/operations/drivers/legs/${legId}/received`, body),
        sendExpense: (payload) => api.post<{ id: string }>("/operations/drivers/expenses", payload),
        sendReceipt: async (expenseId, receipt) => {
          const file = dataUrlToFile(receipt);
          if (!file) return;
          const form = new FormData();
          form.append("receipt", file, receipt.name);
          await api.upload(`/operations/drivers/expenses/${expenseId}/receipt`, form);
        },
        messages,
      });
      setQueue(getQueue());
      if (result.skipped) {
        // Another tab holds the flush lock and is sending the queue.
      } else if (result.aborted) {
        showNotice(t("drivers.offline.flushAborted"), "warn");
      } else if (result.conflicts > 0) {
        showNotice(t("drivers.queue.sentWithConflicts"), "warn");
      } else if (result.failed > 0) {
        showNotice(t("drivers.queue.failedNotice"), "warn");
      } else if (result.sent > 0) {
        showNotice(t("drivers.queue.sentNotice"), "success");
      }
      if (result.sent > 0) {
        try {
          await refreshLegsSilently();
        } catch {
          /* keep the legs we already have */
        }
      }
    } finally {
      setFlushing(false);
      setQueue(getQueue());
    }
  }, [refreshLegsSilently, showNotice, t]);

  useEffect(() => {
    loadLegs();
  }, [loadLegs]);

  useEffect(() => {
    setQueue(getQueue());
    setIsOffline(typeof navigator !== "undefined" && navigator.onLine === false);
  }, []);

  useEffect(() => {
    const onOffline = () => setIsOffline(true);
    const onOnline = () => {
      setIsOffline(false);
      void (async () => {
        if (getQueue().length > 0) {
          await flushNow();
        } else {
          try {
            await refreshLegsSilently();
          } catch {
            /* next refresh will retry */
          }
        }
      })();
    };
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    return () => {
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
    };
  }, [flushNow, refreshLegsSilently]);

  const refresh = () => loadLegs();

  const statusColor = (s: string) => {
    switch (s) {
      case "completed": return "#10b981";
      case "in_progress": case "en_route": return "#3b82f6";
      case "at_pickup": case "picked_up": return "#f59e0b";
      case "delayed": return "#ef4444";
      case "cancelled": return "#6b7280";
      default: return "#9ca3af";
    }
  };

  const queueStatusUpdate = (leg: DriverLeg, act: StatusAction, body: any) => {
    const occurredAt = new Date().toISOString();
    const code = leg.legCode || leg.legId;
    let label: string;
    switch (act.kind) {
      case "start":
        label = `${t("drivers.queue.actStart")} ${code}`;
        break;
      case "pickup":
        label = `${t("drivers.queue.actAtPickup")} ${code}`;
        break;
      case "pickedUp":
        label = `${t("drivers.queue.actPickedUp")} ${typeof body.paxActual === "number" ? body.paxActual : 0} ${t("drivers.queue.paxUnit")}`;
        break;
      case "complete":
        label = `${t("drivers.queue.actComplete")} ${code}`;
        break;
      default:
        label = `${t("drivers.queue.actDelay")} ${code}`;
        break;
    }
    const payload: QueuedStatusItem["payload"] = { status: body.status };
    if (typeof body.paxActual === "number") payload.paxActual = body.paxActual;
    if (typeof body.delayReason === "string") payload.delayReason = body.delayReason;
    if (typeof body.estimatedAt === "string") payload.estimatedAt = body.estimatedAt;
    enqueueItem({
      kind: "status",
      legId: leg.legId,
      legCode: leg.legCode,
      label,
      payload,
      occurredAt,
      baseStatus: effectiveStatus(leg),
      baseLegDate: leg.legDate,
      baseDepartureTime: leg.departureTime ?? null,
      basePickupPoint: leg.pickupPoint ?? null,
      baseBusPlate: leg.busPlate ?? null,
      createdAt: occurredAt,
    });
    setQueue(getQueue());
    showNotice(t("drivers.offline.savedOnPhone"), "info");
    setLegs((prev) => {
      const next = prev.map((item) => {
        if (item.legId !== leg.legId) return item;
        if (act.next === "delayed") {
          return { ...item, status: "delayed", preDelayStatus: effectiveStatus(item) };
        }
        return {
          ...item,
          status: act.next,
          preDelayStatus: null,
          ...(typeof body.paxActual === "number" ? { paxActual: body.paxActual } : {}),
        };
      });
      saveLegsSnapshot(next);
      return next;
    });
  };

  const queueReceived = (leg: DriverLeg): string => {
    const occurredAt = new Date().toISOString();
    enqueueItem({
      kind: "received",
      legId: leg.legId,
      legCode: leg.legCode,
      label: `${t("drivers.queue.actReceived")} ${leg.legCode || leg.legId}`,
      occurredAt,
      baseLegDate: leg.legDate,
      baseDepartureTime: leg.departureTime ?? null,
      basePickupPoint: leg.pickupPoint ?? null,
      baseBusPlate: leg.busPlate ?? null,
      createdAt: occurredAt,
    });
    setQueue(getQueue());
    showNotice(t("drivers.offline.savedOnPhone"), "info");
    return occurredAt;
  };

  const applyReceivedLocally = (legId: string, receivedAt: string) => {
    setLegs((prev) => {
      const next = prev.map((item) =>
        item.legId === legId ? { ...item, driverReceivedAt: receivedAt } : item,
      );
      saveLegsSnapshot(next);
      return next;
    });
  };

  const handleStatus = async (leg: DriverLeg, act: StatusAction) => {
    setActiveLeg(leg.legId);
    setSaving(true);
    try {
      const body: any = { status: act.next };
      if (act.kind === "pickedUp") {
        const pax = window.prompt(t("drivers.schedule.paxActualLabel"), String(leg.paxPlanned || 0));
        if (pax === null) return;
        const parsed = parseInt(pax, 10);
        if (!Number.isFinite(parsed) || parsed < 0 || String(parsed) !== pax.trim()) {
          window.alert(t("drivers.schedule.paxActualInvalid"));
          return;
        }
        body.paxActual = parsed;
      }
      if (act.kind === "delay") {
        const reason = window.prompt(t("drivers.schedule.delayReason"), "");
        if (!reason || reason.trim().length < 3) {
          window.alert(t("drivers.schedule.delayReasonInvalid"));
          return;
        }
        const minutesRaw = window.prompt(t("drivers.schedule.delayMinutes"), "");
        const minutes = parseInt(minutesRaw || "", 10);
        if (!Number.isFinite(minutes) || minutes < 1) {
          window.alert(t("drivers.schedule.delayMinutesInvalid"));
          return;
        }
        body.delayReason = reason.trim();
        // The server stores the new estimated pickup time; the driver enters
        // the delay in minutes and we convert it here.
        body.estimatedAt = new Date(Date.now() + minutes * 60_000).toISOString();
      }
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        queueStatusUpdate(leg, act, body);
        return;
      }
      try {
        await api.patch(`/operations/drivers/legs/${leg.legId}/status`, body);
      } catch (err: any) {
        if (!hasHttpStatus(err)) {
          queueStatusUpdate(leg, act, body);
          return;
        }
        throw err;
      }
      setNotice("");
      setNoticeKind("");
      window.alert(t("drivers.schedule.statusUpdated"));
      await loadLegs();
    } catch (err: any) {
      window.alert(err.message || t("drivers.common.networkError"));
    } finally {
      setActiveLeg(null);
      setSaving(false);
    }
  };

  const openExpense = (leg: DriverLeg) => {
    setCreatedExpenseId(null);
    setExpenseError("");
    setExpenseLeg(leg);
  };

  /** D27: driver confirms he received the leg (time, pickup point and bus). */
  const handleReceived = async (leg: DriverLeg) => {
    setActiveLeg(leg.legId);
    setSaving(true);
    try {
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        const occurredAt = queueReceived(leg);
        applyReceivedLocally(leg.legId, occurredAt);
        return;
      }
      try {
        const result = await api.post<{ legId: string; driverReceivedAt: string }>(
          `/operations/drivers/legs/${leg.legId}/received`,
          {},
        );
        const receivedAt = result?.driverReceivedAt || new Date().toISOString();
        setNotice("");
        setNoticeKind("");
        applyReceivedLocally(leg.legId, receivedAt);
      } catch (err: any) {
        if (!hasHttpStatus(err)) {
          const occurredAt = queueReceived(leg);
          applyReceivedLocally(leg.legId, occurredAt);
          return;
        }
        throw err;
      }
    } catch (err: any) {
      window.alert(err.message || t("drivers.common.networkError"));
    } finally {
      setActiveLeg(null);
      setSaving(false);
    }
  };

  const handleExpenseSubmit = async (form: { category: string; amount: string; description: string; receipt: File | null }) => {
    if (!expenseLeg) return;
    const amount = parseFloat(form.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setExpenseError(t("drivers.schedule.expenseAmountInvalid"));
      return;
    }
    if (!form.description.trim()) {
      setExpenseError(t("drivers.schedule.expenseDescriptionRequired"));
      return;
    }
    if (!form.receipt) {
      setExpenseError(t("drivers.schedule.expenseReceiptRequired"));
      return;
    }

    const leg = expenseLeg;
    const occurredAt = new Date().toISOString();
    const payload = {
      expense_category: form.category,
      amount,
      description: form.description.trim(),
      date: occurredAt.slice(0, 10),
      trip_id: leg.tripId,
      leg_id: leg.legId,
    };

    setSaving(true);
    setExpenseError("");
    try {
      const queueExpense = async (existingExpenseId?: string) => {
        const receipt = form.receipt ? await readReceiptFile(form.receipt) : null;
        const category = EXPENSE_CATEGORIES.find((c) => c.value === form.category);
        const categoryLabel = category ? t(category.key) : form.category;
        const item: QueuedExpenseItem = {
          kind: "expense",
          id: "",
          legId: leg.legId,
          legCode: leg.legCode,
          label: `${t("drivers.queue.actExpense")} ${amount} ${t("drivers.queue.sarUnit")} — ${categoryLabel}`,
          payload,
          occurredAt,
          clientEventId: newQueueId(),
          state: "pending",
          createdAt: occurredAt,
          ...(existingExpenseId ? { createdExpenseId: existingExpenseId } : {}),
          ...(receipt ? { receipt } : {}),
          ...(!receipt ? { receiptOmitted: true } : {}),
        };
        enqueueItem(item);
        setQueue(getQueue());
        showNotice(t("drivers.offline.savedOnPhone"), "info");
        setExpenseLeg(null);
        setCreatedExpenseId(null);
      };

      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        await queueExpense();
        return;
      }

      let expenseId = createdExpenseId;
      if (!expenseId) {
        try {
          const created = await api.post<{ id: string }>("/operations/drivers/expenses", payload);
          expenseId = created.id;
          setCreatedExpenseId(expenseId);
        } catch (err: any) {
          if (!hasHttpStatus(err)) {
            await queueExpense();
            return;
          }
          throw err;
        }
      }

      const receipt = new FormData();
      receipt.append("receipt", form.receipt);
      try {
        await api.upload(`/operations/drivers/expenses/${expenseId}/receipt`, receipt);
      } catch (err: any) {
        if (!hasHttpStatus(err)) {
          await queueExpense(expenseId);
          return;
        }
        setExpenseError(t("drivers.schedule.expenseReceiptFailed"));
        return;
      }

      setNotice("");
      setNoticeKind("");
      window.alert(t("drivers.schedule.expenseAdded"));
      setExpenseLeg(null);
      setCreatedExpenseId(null);
      await loadLegs();
    } catch (err: any) {
      setExpenseError(err.message || t("drivers.common.networkError"));
    } finally {
      setSaving(false);
    }
  };

  const handleRetryItem = async (id: string) => {
    updateQueueItem(id, { state: "pending", error: undefined });
    setQueue(getQueue());
    await flushNow();
  };

  const handleDiscardItem = (id: string) => {
    removeQueueItem(id);
    setQueue(getQueue());
  };

  if (loading) {
    return (
      <div className={styles.page}>
        <div className={styles.empty}>{t("drivers.common.saving")}</div>
      </div>
    );
  }

  if (error) {
    return (
      <div className={styles.page}>
        <div className={styles.error}>{error}</div>
        <button className={styles.btnRefresh} onClick={refresh}>{t("drivers.schedule.refresh")}</button>
      </div>
    );
  }

  const today = new Date().toISOString().slice(0, 10);
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const todayLegs = legs.filter((l) => l.legDate === today);
  const tomorrowLegs = legs.filter((l) => l.legDate === tomorrow);
  const showOfflineBanner = isOffline || usingSnapshot;

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h1>{t("drivers.schedule.myLegs")}</h1>
        <div className={styles.headerActions}>
          {isOffline && (
            <span className={styles.offlineChip} role="status">
              <WifiOff size={12} /> {t("drivers.offline.chip")}
            </span>
          )}
          <DriverPwaStatus />
          <button className={styles.btnRefresh} onClick={refresh}>
            <RefreshCw size={16} /> {t("drivers.schedule.refresh")}
          </button>
        </div>
      </header>

      {showOfflineBanner && (
        <div className={styles.offlineBanner} role="status">
          <WifiOff size={14} />
          <span>
            {t("drivers.offline.banner")}
            {snapshotAt ? ` ${formatClock(snapshotAt, lang)}` : ""}
          </span>
        </div>
      )}

      {notice && (
        <div
          className={`${styles.notice} ${
            noticeKind === "warn" ? styles.noticeWarn : noticeKind === "success" ? styles.noticeSuccess : styles.noticeInfo
          }`}
          role="status"
        >
          {notice}
        </div>
      )}

      {queue.length > 0 && (
        <section className={styles.queuePanel} aria-label={t("drivers.queue.title")}>
          <div className={styles.queueHead}>
            <h2 className={styles.queueTitle}>
              {t("drivers.queue.title")} ({queue.length})
            </h2>
            <div className={styles.queueActions}>
              {isOffline && <span className={styles.queueOfflineHint}>{t("drivers.offline.sendNowOfflineHint")}</span>}
              <button
                type="button"
                className={styles.actionBtn}
                onClick={() => void flushNow()}
                disabled={flushing || isOffline}
              >
                {flushing ? t("drivers.queue.sending") : t("drivers.queue.sendNow")}
              </button>
            </div>
          </div>
          <ul className={styles.queueList}>
            {queue.map((item) => (
              <li key={item.id} className={styles.queueItem}>
                <div className={styles.queueItemMain}>
                  <span className={styles.queueLabel}>{item.label}</span>
                  <span className={styles.queueTime}>{formatDateTime(item.occurredAt, lang)}</span>
                </div>
                <div className={styles.queueItemState}>
                  {item.state === "pending" && (
                    <>
                      <span className={`${styles.stateChip} ${styles.statePending}`}>
                        {t("drivers.queue.waiting")}
                      </span>
                      <span className={styles.queueNote}>{t("drivers.queue.willSendWhenOnline")}</span>
                    </>
                  )}
                  {item.state === "conflict" && (
                    <>
                      <span className={`${styles.stateChip} ${styles.stateError}`}>
                        {t("drivers.queue.conflict")}
                      </span>
                      <span className={styles.queueError}>{item.error || t("drivers.queue.genericError")}</span>
                      <button
                        type="button"
                        className={styles.actionBtn}
                        onClick={() => handleDiscardItem(item.id)}
                      >
                        {t("drivers.queue.discard")}
                      </button>
                    </>
                  )}
                  {item.state === "failed" && (
                    <>
                      <span className={`${styles.stateChip} ${styles.stateError}`}>
                        {t("drivers.queue.failed")}
                      </span>
                      <span className={styles.queueError}>{item.error || t("drivers.queue.genericError")}</span>
                      <button
                        type="button"
                        className={styles.actionBtn}
                        onClick={() => void handleRetryItem(item.id)}
                        disabled={flushing}
                      >
                        {t("drivers.queue.retry")}
                      </button>
                      <button
                        type="button"
                        className={styles.actionBtn}
                        onClick={() => handleDiscardItem(item.id)}
                      >
                        {t("drivers.queue.discard")}
                      </button>
                    </>
                  )}
                </div>
                {item.kind === "expense" && item.receiptOmitted && (
                  <div className={styles.queueWarn}>{t("drivers.queue.receiptOmitted")}</div>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {todayLegs.length > 0 && (
        <section className={styles.section}>
          <span className={styles.sectionLabel}>{t("drivers.schedule.today")}</span>
          {todayLegs.map((leg) => (
            <LegCard key={leg.legId} leg={leg} actions={actionsFor(leg)} onStatus={handleStatus} onExpense={openExpense} onReceived={handleReceived} active={activeLeg === leg.legId} saving={saving} t={t} lang={lang} statusColor={statusColor} />
          ))}
        </section>
      )}

      {tomorrowLegs.length > 0 && (
        <section className={styles.section}>
          <span className={styles.sectionLabel}>{t("drivers.schedule.tomorrow")}</span>
          {tomorrowLegs.map((leg) => (
            <LegCard key={leg.legId} leg={leg} actions={actionsFor(leg)} onStatus={handleStatus} onExpense={openExpense} onReceived={handleReceived} active={activeLeg === leg.legId} saving={saving} t={t} lang={lang} statusColor={statusColor} />
          ))}
        </section>
      )}

      {(todayLegs.length === 0 && tomorrowLegs.length === 0) && (
        <div className={styles.empty}>
          <User size={32} />
          <p>{t("drivers.schedule.noLegs")}</p>
        </div>
      )}

      {expenseLeg && (
        <ExpenseDialog
          leg={expenseLeg}
          saving={saving}
          error={expenseError}
          onClose={() => { if (!saving) { setExpenseLeg(null); setCreatedExpenseId(null); } }}
          onSubmit={handleExpenseSubmit}
          t={t}
          lang={lang}
        />
      )}
    </div>
  );
}

function LegCard({
  leg,
  actions,
  onStatus,
  onExpense,
  onReceived,
  active,
  saving,
  t,
  lang,
  statusColor,
}: {
  leg: DriverLeg;
  actions: StatusAction[];
  onStatus: (leg: DriverLeg, act: StatusAction) => void | Promise<void>;
  onExpense: (leg: DriverLeg) => void;
  onReceived: (leg: DriverLeg) => void | Promise<void>;
  active: boolean;
  saving: boolean;
  t: (key: string) => string;
  lang: "en" | "ar";
  statusColor: (s: string) => string;
}) {
  const dir = lang === "ar" ? "rtl" : "ltr";
  const receiptLocked = leg.status === "completed" || leg.status === "cancelled";
  const receivedTime = leg.driverReceivedAt
    ? (() => {
        const parsed = new Date(leg.driverReceivedAt);
        return Number.isNaN(parsed.getTime())
          ? ""
          : parsed.toLocaleTimeString(lang === "ar" ? "ar-SA" : "en-GB", { hour: "2-digit", minute: "2-digit" });
      })()
    : "";
  return (
    <article className={`${styles.card} ${active ? styles.cardActive : ""}`} dir={dir}>
      <div className={styles.cardHead}>
        <span className={styles.legCode}>{leg.legCode}</span>
        <span className={`badge ${styles.badge}`} style={{ backgroundColor: statusColor(leg.status) }}>{leg.status}</span>
      </div>
      <div className={styles.cardBody}>
        <div className={styles.row}>
          <Bus size={14} /> <span>{t("drivers.schedule.colRoute")}: {leg.origin} → {leg.destination}</span>
        </div>
        {leg.pickupPoint && (
          <div className={styles.row}>
            <MapPin size={14} /> <span>{t("drivers.schedule.pickupPoint")}: {leg.pickupPoint}</span>
          </div>
        )}
        <div className={styles.row}>
          <Clock size={14} /> <span>{t("drivers.schedule.colTime")}: {leg.departureTime} – {leg.arrivalTime}</span>
        </div>
        <div className={styles.row}>
          <span>{t("drivers.schedule.colBus")}: {leg.busPlate || "—"}</span>
        </div>
        {!receiptLocked && (
          <div className={styles.row}>
            {leg.driverReceivedAt ? (
              <span className={styles.receivedChip}>
                {t("drivers.schedule.received")} ✓{receivedTime ? ` ${receivedTime}` : ""}
              </span>
            ) : (
              <button
                type="button"
                className={styles.receivedBtn}
                onClick={() => onReceived(leg)}
                disabled={saving}
              >
                <Check size={14} /> {t("drivers.schedule.received")}
              </button>
            )}
          </div>
        )}
        <div className={styles.row}>
          <span>{t("drivers.schedule.colPax")}: {leg.paxActual ?? leg.paxPlanned ?? 0}</span>
        </div>
        {(leg.groupLeader || leg.groupLeaderNo) && (
          <div className={styles.row}>
            <Phone size={14} />
            <span>
              {t("drivers.schedule.groupLeader")}: {leg.groupLeader || "—"}
              {leg.groupLeaderNo && (
                <> <a className={styles.contactLink} href={`tel:${leg.groupLeaderNo}`}>{leg.groupLeaderNo}</a></>
              )}
            </span>
          </div>
        )}
        {leg.agentPhone && (
          <div className={styles.row}>
            <Phone size={14} />
            <span>{t("drivers.schedule.agentPhone")}: <a className={styles.contactLink} href={`tel:${leg.agentPhone}`}>{leg.agentPhone}</a></span>
          </div>
        )}
      </div>
      <div className={styles.cardFoot}>
        {actions.length > 0 && (
          <div className={styles.actions}>
            {actions.map((act) => (
              <button
                key={act.kind}
                className={styles.actionBtn}
                onClick={() => onStatus(leg, act)}
                disabled={saving}
              >
                {t(act.labelKey)}
              </button>
            ))}
            <button className={styles.actionBtn} onClick={() => onExpense(leg)} disabled={saving}>
              <Wallet size={14} /> {t("drivers.schedule.addExpense")}
            </button>
          </div>
        )}
      </div>
    </article>
  );
}

function ExpenseDialog({
  leg,
  saving,
  error,
  onClose,
  onSubmit,
  t,
  lang,
}: {
  leg: DriverLeg;
  saving: boolean;
  error: string;
  onClose: () => void;
  onSubmit: (form: { category: string; amount: string; description: string; receipt: File | null }) => void | Promise<void>;
  t: (key: string) => string;
  lang: "en" | "ar";
}) {
  const [category, setCategory] = useState("other");
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const [receipt, setReceipt] = useState<File | null>(null);

  return (
    <div className={styles.modalBackdrop} role="dialog" aria-modal="true" aria-label={t("drivers.schedule.expenseTitle")} dir={lang === "ar" ? "rtl" : "ltr"}>
      <form
        className={styles.modal}
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit({ category, amount, description, receipt });
        }}
      >
        <h2 className={styles.modalTitle}>{t("drivers.schedule.expenseTitle")} · {leg.legCode}</h2>
        {error && <div className={styles.error}>{error}</div>}

        <label className={styles.field}>
          <span>{t("drivers.schedule.expenseCategory")}</span>
          <select className={styles.input} value={category} onChange={(e) => setCategory(e.target.value)} disabled={saving}>
            {EXPENSE_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{t(c.key)}</option>)}
          </select>
        </label>

        <label className={styles.field}>
          <span>{t("drivers.schedule.expenseAmount")}</span>
          <input className={styles.input} name="amount" type="number" min="0.01" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} disabled={saving} required />
        </label>

        <label className={styles.field}>
          <span>{t("drivers.schedule.expenseDescription")}</span>
          <input className={styles.input} name="description" value={description} onChange={(e) => setDescription(e.target.value)} disabled={saving} required />
        </label>

        <label className={styles.field}>
          <span>{t("drivers.schedule.expenseReceipt")}</span>
          <input
            className={styles.input}
            name="receipt"
            type="file"
            accept="image/jpeg,image/png,image/gif,application/pdf"
            capture="environment"
            onChange={(e) => setReceipt(e.target.files?.[0] || null)}
            disabled={saving}
          />
        </label>
        {receipt && <span className={styles.fileName}>{receipt.name}</span>}

        <div className={styles.modalActions}>
          <button type="button" className={styles.actionBtn} onClick={onClose} disabled={saving}>{t("drivers.schedule.expenseCancel")}</button>
          <button type="submit" className={`${styles.actionBtn} ${styles.submitBtn}`} disabled={saving}>
            {saving ? t("drivers.schedule.saving") : t("drivers.schedule.expenseSubmit")}
          </button>
        </div>
      </form>
    </div>
  );
}
