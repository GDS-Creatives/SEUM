"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "@/services/api";
import { useLanguage } from "@/lib/i18n";
import { RefreshCw, Clock, User, Bus, Wallet, MapPin, Phone, Check } from "lucide-react";
import DriverPwaStatus from "@/components/DriverPwaStatus";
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

export default function DriverSchedulesPage() {
  const { lang, t } = useLanguage();
  const [legs, setLegs] = useState<DriverLeg[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [activeLeg, setActiveLeg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Expense + receipt dialog. If the expense was created but the photo upload
  // failed, its id is kept so retrying uploads the photo instead of duplicating
  // the expense.
  const [expenseLeg, setExpenseLeg] = useState<DriverLeg | null>(null);
  const [expenseError, setExpenseError] = useState("");
  const [createdExpenseId, setCreatedExpenseId] = useState<string | null>(null);

  const loadLegs = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await api.get<DriverLeg[]>("/operations/drivers/me/legs");
      setLegs(Array.isArray(data) ? data : []);
    } catch (err: any) {
      setError(err.message || t("drivers.common.networkError"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    loadLegs();
  }, [loadLegs]);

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
      await api.patch(`/operations/drivers/legs/${leg.legId}/status`, body);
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
      const result = await api.post<{ legId: string; driverReceivedAt: string }>(
        `/operations/drivers/legs/${leg.legId}/received`,
        {},
      );
      const receivedAt = result?.driverReceivedAt || new Date().toISOString();
      setLegs((prev) => prev.map((item) =>
        item.legId === leg.legId ? { ...item, driverReceivedAt: receivedAt } : item
      ));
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

    setSaving(true);
    setExpenseError("");
    try {
      let expenseId = createdExpenseId;
      if (!expenseId) {
        const created = await api.post<{ id: string }>("/operations/drivers/expenses", {
          expense_category: form.category,
          amount,
          description: form.description.trim(),
          date: new Date().toISOString().slice(0, 10),
          trip_id: expenseLeg.tripId,
          leg_id: expenseLeg.legId,
        });
        expenseId = created.id;
        setCreatedExpenseId(expenseId);
      }

      const receipt = new FormData();
      receipt.append("receipt", form.receipt);
      try {
        await api.upload(`/operations/drivers/expenses/${expenseId}/receipt`, receipt);
      } catch {
        setExpenseError(t("drivers.schedule.expenseReceiptFailed"));
        return;
      }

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

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h1>{t("drivers.schedule.myLegs")}</h1>
        <div className={styles.headerActions}>
          <DriverPwaStatus />
          <button className={styles.btnRefresh} onClick={refresh}>
            <RefreshCw size={16} /> {t("drivers.schedule.refresh")}
          </button>
        </div>
      </header>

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
