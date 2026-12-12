"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/services/api";
import { useLanguage } from "@/lib/i18n";
import { Plus, RefreshCw, Clock, User, Bus, Wallet, AlertTriangle, ChevronRight } from "lucide-react";
import styles from "./page.module.css";

type DriverLeg = {
  legId: string;
  legCode: string | null;
  legDate: string;
  departureTime: string | null;
  arrivalTime: string | null;
  origin: string;
  destination: string;
  status: string;
  paxPlanned: number | null;
  paxActual: number | null;
  busPlate: string | null;
  tripNumber: string | null;
  tripTitle: string | null;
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
const COMPLETABLE = new Set(["picked_up", "en_route"]);
const DELAYABLE = new Set(["scheduled", "assigned", "en_route", "at_pickup", "picked_up"]);

function actionsFor(status: string): StatusAction[] {
  const acts: StatusAction[] = [];
  if (STARTABLE.has(status)) acts.push({ kind: "start", labelKey: "drivers.schedule.startLeg", next: "en_route" });
  if (PICKUPABLE.has(status)) acts.push({ kind: "pickup", labelKey: "drivers.schedule.atPickup", next: "at_pickup" });
  if (PAXABLE.has(status)) acts.push({ kind: "pickedUp", labelKey: "drivers.schedule.pickedUp", next: "picked_up", needsPax: true });
  if (COMPLETABLE.has(status)) acts.push({ kind: "complete", labelKey: "drivers.schedule.completeLeg", next: "completed" });
  if (DELAYABLE.has(status)) acts.push({ kind: "delay", labelKey: "drivers.schedule.delay", next: "delayed", needsDelay: true });
  return acts;
}

export default function DriverSchedulesPage() {
  const { lang, t } = useLanguage();
  const [legs, setLegs] = useState<DriverLeg[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [activeLeg, setActiveLeg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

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
        body.paxActual = parseInt(pax, 10) || 0;
      }
      if (act.kind === "delay") {
        const reason = window.prompt(t("drivers.schedule.delayReason"), "");
        if (!reason || reason.trim().length < 3) {
          window.alert("Delay reason must be at least 3 characters");
          return;
        }
        const est = window.prompt(t("drivers.schedule.estimatedTime"), "");
        if (!est) { window.alert("Estimated time is required"); return; }
        body.delayReason = reason.trim();
        body.estimatedAt = est;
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

  const handleExpense = async (leg: DriverLeg) => {
    const amount = window.prompt("Expense amount (SAR)", "");
    if (!amount) return;
    const desc = window.prompt("Expense description", "");
    if (!desc) return;
    setSaving(true);
    try {
      await api.post("/operations/drivers/expenses", {
        tripId: leg.tripNumber || "",
        legId: leg.legId,
        amount: parseFloat(amount),
        description: desc,
        currency: "SAR",
      });
      window.alert(t("drivers.schedule.expenseAdded"));
      await loadLegs();
    } catch (err: any) {
      window.alert(err.message || t("drivers.common.networkError"));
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
        <button className={styles.btnRefresh} onClick={refresh}>
          <RefreshCw size={16} /> {t("drivers.schedule.refresh")}
        </button>
      </header>

      {todayLegs.length > 0 && (
        <section className={styles.section}>
          <span className={styles.sectionLabel}>{t("drivers.schedule.today")}</span>
          {todayLegs.map((leg) => (
            <LegCard key={leg.legId} leg={leg} actions={actionsFor(leg.status)} onStatus={handleStatus} onExpense={handleExpense} active={activeLeg === leg.legId} saving={saving} t={t} lang={lang} statusColor={statusColor} />
          ))}
        </section>
      )}

      {tomorrowLegs.length > 0 && (
        <section className={styles.section}>
          <span className={styles.sectionLabel}>{t("drivers.schedule.tomorrow")}</span>
          {tomorrowLegs.map((leg) => (
            <LegCard key={leg.legId} leg={leg} actions={actionsFor(leg.status)} onStatus={handleStatus} onExpense={handleExpense} active={activeLeg === leg.legId} saving={saving} t={t} lang={lang} statusColor={statusColor} />
          ))}
        </section>
      )}

      {(todayLegs.length === 0 && tomorrowLegs.length === 0) && (
        <div className={styles.empty}>
          <User size={32} />
          <p>{t("drivers.schedule.noLegs")}</p>
        </div>
      )}
    </div>
  );
}

function LegCard({
  leg,
  actions,
  onStatus,
  onExpense,
  active,
  saving,
  t,
  lang,
  statusColor,
}: {
  leg: DriverLeg;
  actions: StatusAction[];
  onStatus: (leg: DriverLeg, act: StatusAction) => void | Promise<void>;
  onExpense: (leg: DriverLeg) => void | Promise<void>;
  active: boolean;
  saving: boolean;
  t: (key: string) => string;
  lang: "en" | "ar";
  statusColor: (s: string) => string;
}) {
  const dir = lang === "ar" ? "rtl" : "ltr";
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
        <div className={styles.row}>
          <Clock size={14} /> <span>{t("drivers.schedule.colTime")}: {leg.departureTime} – {leg.arrivalTime}</span>
        </div>
        <div className={styles.row}>
          <span>{t("drivers.schedule.colBus")}: {leg.busPlate || "—"}</span>
        </div>
        <div className={styles.row}>
          <span>{t("drivers.schedule.colPax")}: {leg.paxActual ?? leg.paxPlanned ?? 0}</span>
        </div>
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
