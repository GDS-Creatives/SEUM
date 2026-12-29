"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  Bus,
  Clock,
  MapPin,
  Phone,
  RefreshCw,
} from "lucide-react";
import { api } from "@/services/api";
import {
  formatDate,
  formatNumber,
  useLanguage,
  type Lang,
} from "@/lib/i18n";
import styles from "./page.module.css";

const POLL_MS = 30_000;
const RIYADH_OFFSET_MS = 3 * 60 * 60 * 1000;

type LivePosition = {
  latitude: number;
  longitude: number;
  recordedAt: string;
  ageSeconds: number;
  source: string | null;
};

type LiveVehicle = {
  busId?: string | null;
  plateNumber: string;
  vehicleType?: string | null;
  driverId?: string | null;
  driverName?: string | null;
  driverPhone?: string | null;
  secondDriverId?: string | null;
  secondDriverName?: string | null;
  secondDriverPhone?: string | null;
  isPartner: boolean;
  partnerCompanyName?: string | null;
};

type LiveOperationRow = {
  legId: string;
  legCode: string | null;
  tripId: string;
  tripNumber: string | null;
  tripTitle: string | null;
  groupNo: string | null;
  legDate: string;
  origin: string;
  destination: string;
  departureTime: string | null;
  arrivalTime: string | null;
  effectiveStart: string | null;
  status: string;
  paxPlanned: number | null;
  paxActual: number | null;
  delayReason: string | null;
  requiredVehicles: number;
  vehicles: LiveVehicle[];
  lastPosition: LivePosition | null;
  timeLeftSeconds: number | null;
  lateMinutes: number;
  notClosed: boolean;
};

type LiveOperationsSummary = {
  runningNow: number;
  late: number;
  next2h: number;
  unassigned: number;
  notClosed: number;
};

type LiveOperationsResponse = {
  date: string;
  now: string;
  timezone: string;
  summary: LiveOperationsSummary;
  runningNow: LiveOperationRow[];
  late: LiveOperationRow[];
  next2h: LiveOperationRow[];
  unassigned: LiveOperationRow[];
  notClosed: LiveOperationRow[];
};

type Translate = (key: string) => string;

const RUNNING_STATUSES = new Set(["en_route", "at_pickup", "picked_up", "delayed"]);
const UPCOMING_STATUSES = new Set(["scheduled", "assigned"]);

const STATUS_CLASS: Record<string, string> = {
  scheduled: "statusScheduled",
  assigned: "statusAssigned",
  en_route: "statusEnRoute",
  at_pickup: "statusAtPickup",
  picked_up: "statusPickedUp",
  delayed: "statusDelayed",
  completed: "statusCompleted",
  cancelled: "statusCancelled",
};

function riyadhToday(): string {
  return new Date(Date.now() + RIYADH_OFFSET_MS).toISOString().slice(0, 10);
}

function formatClock(date: Date, lang: Lang): string {
  return date.toLocaleTimeString(lang === "ar" ? "ar-SA-u-nu-latn" : "en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

function statusLabel(status: string, t: Translate): string {
  switch (status) {
    case "scheduled":
      return t("liveOps.statusScheduled");
    case "assigned":
      return t("liveOps.statusAssigned");
    case "en_route":
      return t("liveOps.statusEnRoute");
    case "at_pickup":
      return t("liveOps.statusAtPickup");
    case "picked_up":
      return t("liveOps.statusPickedUp");
    case "delayed":
      return t("liveOps.statusDelayed");
    case "completed":
      return t("liveOps.statusCompleted");
    case "cancelled":
      return t("liveOps.statusCancelled");
    default:
      return status;
  }
}

function sourceLabel(source: string | null | undefined, t: Translate): string {
  if (source === "vehicle_screen") return t("liveOps.sourceVehicleScreen");
  if (source === "driver_phone") return t("liveOps.sourceDriverPhone");
  return t("liveOps.sourceUnknown");
}

function formatAgeLabel(seconds: number, lang: Lang, t: Translate): string {
  const safe = Math.max(0, Math.round(Number(seconds) || 0));
  if (safe < 60) {
    return t("liveOps.ageSeconds").replace("{n}", formatNumber(safe, lang));
  }
  const totalMinutes = Math.floor(safe / 60);
  if (totalMinutes < 60) {
    return t("liveOps.ageMinutes").replace("{n}", formatNumber(totalMinutes, lang));
  }
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (minutes > 0) {
    return t("liveOps.ageHoursMinutes")
      .replace("{n}", formatNumber(hours, lang))
      .replace("{m}", formatNumber(minutes, lang));
  }
  return t("liveOps.ageHours").replace("{n}", formatNumber(hours, lang));
}

/** Human duration: 5100s -> "1h 25m", 2700s -> "45m" (rounded up to the minute). */
function formatDurationLabel(seconds: number, lang: Lang, t: Translate): string {
  const totalMinutes = Math.max(0, Math.ceil((Number(seconds) || 0) / 60));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0 && minutes > 0) {
    return t("liveOps.hoursMinutes")
      .replace("{h}", formatNumber(hours, lang))
      .replace("{m}", formatNumber(minutes, lang));
  }
  if (hours > 0) {
    return t("liveOps.hours").replace("{h}", formatNumber(hours, lang));
  }
  return t("liveOps.minutes").replace("{m}", formatNumber(minutes, lang));
}

function safeTelHref(phone: string): string {
  return `tel:${phone.replace(/[^\d+]/g, "")}`;
}

function CallLink({
  name,
  phone,
  t,
}: {
  name: string | null | undefined;
  phone: string;
  t: Translate;
}) {
  const label = `${t("liveOps.callDriver")} ${name || ""}`.trim();
  return (
    <a className={styles.callBtn} href={safeTelHref(phone)} aria-label={label}>
      <Phone size={13} aria-hidden="true" />
      <span>{phone}</span>
    </a>
  );
}

function VehicleList({
  vehicles,
  t,
}: {
  vehicles: LiveVehicle[];
  t: Translate;
}) {
  if (vehicles.length === 0) {
    return (
      <span className={styles.noVehicleBadge}>
        <AlertTriangle size={13} aria-hidden="true" />
        {t("liveOps.noVehicle")}
      </span>
    );
  }
  return (
    <ul className={styles.vehicleList}>
      {vehicles.map((vehicle, index) => (
        <li
          className={styles.vehicleItem}
          key={`${vehicle.busId || vehicle.plateNumber || "vehicle"}-${index}`}
        >
          <div className={styles.vehicleHead}>
            <Bus size={14} aria-hidden="true" />
            <span className={styles.plate}>{vehicle.plateNumber || "—"}</span>
            {vehicle.vehicleType && (
              <span className={styles.vehicleType}>{vehicle.vehicleType}</span>
            )}
            {vehicle.isPartner && (
              <span className={styles.partnerTag}>
                {vehicle.partnerCompanyName
                  ? `${t("liveOps.partner")} · ${vehicle.partnerCompanyName}`
                  : t("liveOps.partner")}
              </span>
            )}
          </div>
          <div className={styles.driverLine}>
            {vehicle.driverName ? (
              <>
                <span className={styles.driverName}>
                  {`${t("liveOps.driver")}: ${vehicle.driverName}`}
                </span>
                {vehicle.driverPhone && (
                  <CallLink name={vehicle.driverName} phone={vehicle.driverPhone} t={t} />
                )}
              </>
            ) : (
              <span className={styles.muted}>{t("liveOps.noDriver")}</span>
            )}
            {vehicle.secondDriverName && (
              <>
                <span className={styles.driverName}>
                  {`${t("liveOps.secondDriver")}: ${vehicle.secondDriverName}`}
                </span>
                {vehicle.secondDriverPhone && (
                  <CallLink
                    name={vehicle.secondDriverName}
                    phone={vehicle.secondDriverPhone}
                    t={t}
                  />
                )}
              </>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

function LegRow({
  row,
  variant,
  lang,
  t,
}: {
  row: LiveOperationRow;
  variant: "running" | "late" | "next" | "unassigned" | "notClosed";
  lang: Lang;
  t: Translate;
}) {
  const isRunning = RUNNING_STATUSES.has(row.status);
  const isUpcoming = UPCOMING_STATUSES.has(row.status);
  const showTimeLeft = row.timeLeftSeconds != null && (
    isRunning || (isUpcoming && (variant === "next" || row.timeLeftSeconds > 0))
  );
  const showNotClosed = row.notClosed || variant === "notClosed";
  // Running legs never show a "Late X min" badge (a delayed running leg is
  // shown through its "Delayed" status badge). Not-started legs past pickup
  // appear in the Late section with their minutes late (minimum 1).
  const lateMinutes = isRunning ? 0 : Math.max(0, Number(row.lateMinutes) || 0);
  const showLateBadge = variant === "late" || lateMinutes > 0;
  const lateBadgeMinutes = Math.max(1, lateMinutes);
  const statusClass = styles[STATUS_CLASS[row.status] || "statusScheduled"];
  const times = [row.departureTime, row.arrivalTime].filter(Boolean).join(" – ");
  const rowToneClass = variant === "late"
    ? styles.legRowLate
    : variant === "notClosed"
      ? styles.legRowWarning
      : "";

  return (
    <article
      className={`${styles.legRow} ${rowToneClass}`}
      data-leg-id={row.legId}
    >
      <div className={styles.rowHeader}>
        <div className={styles.rowTitleWrap}>
          <span className={styles.legCode}>
            {row.legCode || row.tripNumber || row.legId}
          </span>
          {row.tripNumber && row.legCode && (
            <span className={styles.tripNumber}>{row.tripNumber}</span>
          )}
          {row.groupNo && (
            <span className={styles.metaChip}>
              {`${t("liveOps.group")} ${row.groupNo}`}
            </span>
          )}
          <span className={`${styles.statusBadge} ${statusClass}`}>
            {statusLabel(row.status, t)}
          </span>
          {showLateBadge && (
            <span className={styles.lateBadge}>
              {`${t("liveOps.late")} ${formatNumber(lateBadgeMinutes, lang)} ${t("liveOps.min")}`}
            </span>
          )}
          {showNotClosed && (
            <span className={styles.notClosedBadge}>{t("liveOps.notClosed")}</span>
          )}
        </div>
        <div className={styles.rowWhen}>
          <span>{formatDate(`${row.legDate}T12:00:00Z`, lang)}</span>
          {times && <span className={styles.times}>{times}</span>}
        </div>
      </div>

      <div className={styles.routeLine}>
        <span className={styles.routeStop}>{row.origin || "—"}</span>
        <span className={styles.routeArrow} aria-hidden="true">→</span>
        <span className={styles.routeStop}>{row.destination || "—"}</span>
        {row.paxPlanned != null && (
          <span className={styles.paxChip}>
            {row.paxActual != null
              ? `${t("liveOps.pax")} ${formatNumber(row.paxPlanned, lang)} / ${formatNumber(row.paxActual, lang)}`
              : `${t("liveOps.pax")} ${formatNumber(row.paxPlanned, lang)}`}
          </span>
        )}
      </div>

      <div className={styles.rowBody}>
        <div className={styles.vehicleCol}>
          <VehicleList vehicles={Array.isArray(row.vehicles) ? row.vehicles : []} t={t} />
        </div>
        <div className={styles.infoCol}>
          <div className={styles.infoLine}>
            <MapPin size={14} aria-hidden="true" />
            {row.lastPosition ? (
              <span>
                {`${Number(row.lastPosition.latitude).toFixed(4)}, ${Number(row.lastPosition.longitude).toFixed(4)} · ${formatAgeLabel(row.lastPosition.ageSeconds, lang, t)} · ${sourceLabel(row.lastPosition.source, t)}`}
              </span>
            ) : (
              <span className={styles.muted}>{t("liveOps.noPosition")}</span>
            )}
          </div>
          {showTimeLeft && (
            <div className={styles.infoLine}>
              <Clock size={14} aria-hidden="true" />
              <span>
                {`${isRunning ? t("liveOps.timeLeft") : t("liveOps.startsIn")} ${formatDurationLabel(row.timeLeftSeconds as number, lang, t)}`}
              </span>
            </div>
          )}
          {row.delayReason && (
            <div className={styles.delayReason}>{row.delayReason}</div>
          )}
        </div>
      </div>
    </article>
  );
}

function LegSection({
  title,
  rows,
  emptyText,
  variant,
  lang,
  t,
  warn,
  action,
  panel,
}: {
  title: string;
  rows: LiveOperationRow[];
  emptyText: string;
  variant: "running" | "late" | "next" | "unassigned" | "notClosed";
  lang: Lang;
  t: Translate;
  warn?: boolean;
  action?: ReactNode;
  panel?: ReactNode;
}) {
  return (
    <section className={`${styles.section} ${warn ? styles.sectionWarning : ""}`}>
      <div className={styles.sectionHead}>
        <h2 className={styles.sectionTitle}>{title}</h2>
        <span className={`${styles.countBadge} ${warn ? styles.countBadgeWarning : ""}`}>
          {formatNumber(rows.length, lang)}
        </span>
        {action && <div className={styles.sectionAction}>{action}</div>}
      </div>
      {panel}
      {rows.length === 0 ? (
        <p className={styles.empty}>{emptyText}</p>
      ) : (
        <div className={styles.rowList}>
          {rows.map((row, index) => (
            <LegRow
              key={`${row.legId}-${index}`}
              row={row}
              variant={variant}
              lang={lang}
              t={t}
            />
          ))}
        </div>
      )}
    </section>
  );
}

export default function LiveOperationsPage() {
  const { lang, t } = useLanguage();
  const [selectedDate, setSelectedDate] = useState<string>(() => riyadhToday());
  const [data, setData] = useState<LiveOperationsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [showCloseConfirm, setShowCloseConfirm] = useState(false);
  const [closeReason, setCloseReason] = useState("");
  const [closing, setClosing] = useState(false);
  const [notice, setNotice] = useState("");
  const [closeError, setCloseError] = useState("");
  const requestSeq = useRef(0);

  const load = useCallback(
    async (date: string) => {
      const seq = ++requestSeq.current;
      setBusy(true);
      try {
        const result = await api.get<LiveOperationsResponse>(
          `/live-operations?date=${encodeURIComponent(date)}`,
        );
        if (seq !== requestSeq.current) return;
        setData(result);
        setError("");
        setLastUpdated(new Date());
      } catch (err) {
        if (seq !== requestSeq.current) return;
        const detail = err instanceof Error && err.message ? ` ${err.message}` : "";
        setError(`${t("liveOps.loadFailed")}${detail}`);
      } finally {
        if (seq === requestSeq.current) {
          setBusy(false);
          setLoading(false);
        }
      }
    },
    [t],
  );

  useEffect(() => {
    load(selectedDate);
    const timer = setInterval(() => {
      load(selectedDate);
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [selectedDate, load]);

  const summary = data?.summary;
  const updatedLabel = lastUpdated ? formatClock(lastUpdated, lang) : null;
  const notClosedCount = data?.notClosed?.length || 0;

  function openCloseConfirm() {
    setCloseReason(t("liveOps.closeReasonDefault"));
    setCloseError("");
    setNotice("");
    setShowCloseConfirm(true);
  }

  async function handleCloseOldLegs() {
    setClosing(true);
    setCloseError("");
    setNotice("");
    try {
      const result = await api.post<{ closed: number; legIds: string[] }>(
        "/live-operations/close-legs",
        {
          olderThanDate: selectedDate,
          reason: closeReason.trim() || t("liveOps.closeReasonDefault"),
        },
      );
      setShowCloseConfirm(false);
      setNotice(
        t("liveOps.closedNotice").replace(
          "{n}",
          formatNumber(Number(result?.closed) || 0, lang),
        ),
      );
      await load(selectedDate);
    } catch (err) {
      const detail = err instanceof Error && err.message ? ` ${err.message}` : "";
      setCloseError(`${t("liveOps.closeFailed")}${detail}`);
    } finally {
      setClosing(false);
    }
  }

  return (
    <div className={styles.page}>
      <header className={styles.pageHeader}>
        <div>
          <h1 className={styles.pageTitle}>{t("liveOps.title")}</h1>
          <p className={styles.pageDesc}>{t("liveOps.subtitle")}</p>
          {updatedLabel && (
            <p className={styles.updatedLine}>
              {t("liveOps.updated").replace("{time}", updatedLabel)}
            </p>
          )}
        </div>
        <div className={styles.headerActions}>
          <label className={styles.dateField}>
            <span>{t("liveOps.dateLabel")}</span>
            <input
              className={styles.dateInput}
              type="date"
              aria-label={t("liveOps.dateLabel")}
              value={selectedDate}
              onChange={(event) => {
                const next = event.target.value;
                if (next) setSelectedDate(next);
              }}
            />
          </label>
          <button
            type="button"
            className={styles.refreshBtn}
            onClick={() => load(selectedDate)}
            disabled={busy}
          >
            <RefreshCw size={14} className={busy ? styles.spin : undefined} aria-hidden="true" />
            <span>{busy ? t("liveOps.refreshing") : t("liveOps.refresh")}</span>
          </button>
        </div>
      </header>

      {error && (
        <div className={styles.errorBanner} role="alert">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {closeError && (
        <div className={styles.errorBanner} role="alert">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>{closeError}</span>
        </div>
      )}

      {notice && (
        <div className={styles.noticeBanner} role="status">
          <span>{notice}</span>
        </div>
      )}

      {loading && !data ? (
        <div className={styles.loading}>{t("liveOps.loading")}</div>
      ) : null}

      {data && summary && (
        <>
          <div className={styles.summaryGrid}>
            <div className={`${styles.statCard} ${styles.statRunning}`}>
              <span className={styles.statValue}>{formatNumber(summary.runningNow, lang)}</span>
              <span className={styles.statLabel}>{t("liveOps.summaryRunning")}</span>
            </div>
            <div className={`${styles.statCard} ${styles.statLate}`}>
              <span className={styles.statValue}>{formatNumber(summary.late, lang)}</span>
              <span className={styles.statLabel}>{t("liveOps.summaryLate")}</span>
            </div>
            <div className={`${styles.statCard} ${styles.statNext}`}>
              <span className={styles.statValue}>{formatNumber(summary.next2h, lang)}</span>
              <span className={styles.statLabel}>{t("liveOps.summaryNext")}</span>
            </div>
            <div className={`${styles.statCard} ${styles.statUnassigned}`}>
              <span className={styles.statValue}>{formatNumber(summary.unassigned, lang)}</span>
              <span className={styles.statLabel}>{t("liveOps.summaryUnassigned")}</span>
            </div>
            <div className={`${styles.statCard} ${styles.statNotClosed}`}>
              <span className={styles.statValue}>{formatNumber(summary.notClosed, lang)}</span>
              <span className={styles.statLabel}>{t("liveOps.summaryNotClosed")}</span>
            </div>
          </div>

          <LegSection
            title={t("liveOps.secRunning")}
            rows={data.runningNow || []}
            emptyText={t("liveOps.emptyRunning")}
            variant="running"
            lang={lang}
            t={t}
          />
          <LegSection
            title={t("liveOps.secLate")}
            rows={data.late || []}
            emptyText={t("liveOps.emptyLate")}
            variant="late"
            lang={lang}
            t={t}
          />
          <LegSection
            title={t("liveOps.secNext")}
            rows={data.next2h || []}
            emptyText={t("liveOps.emptyNext")}
            variant="next"
            lang={lang}
            t={t}
          />
          <LegSection
            title={t("liveOps.secUnassigned")}
            rows={data.unassigned || []}
            emptyText={t("liveOps.emptyUnassigned")}
            variant="unassigned"
            lang={lang}
            t={t}
          />
          <LegSection
            title={t("liveOps.secNotClosed")}
            rows={data.notClosed || []}
            emptyText={t("liveOps.emptyNotClosed")}
            variant="notClosed"
            lang={lang}
            t={t}
            warn
            action={
              notClosedCount > 0 ? (
                <button
                  type="button"
                  className={styles.closeOldBtn}
                  onClick={openCloseConfirm}
                >
                  {t("liveOps.closeOld").replace("{n}", formatNumber(notClosedCount, lang))}
                </button>
              ) : undefined
            }
            panel={
              notClosedCount > 0 && showCloseConfirm ? (
                <div className={styles.closeConfirmPanel}>
                  <p className={styles.closeConfirmText}>
                    {t("liveOps.closeOldConfirm").replace("{date}", selectedDate)}
                  </p>
                  <label className={styles.closeReasonField}>
                    <span>{t("liveOps.closeReasonLabel")}</span>
                    <input
                      className={styles.closeReasonInput}
                      value={closeReason}
                      onChange={(event) => setCloseReason(event.target.value)}
                      maxLength={500}
                    />
                  </label>
                  <div className={styles.closeConfirmActions}>
                    <button
                      type="button"
                      className={styles.closeConfirmBtn}
                      onClick={handleCloseOldLegs}
                      disabled={closing}
                    >
                      {closing ? t("liveOps.closing") : t("liveOps.closeConfirm")}
                    </button>
                    <button
                      type="button"
                      className={styles.closeCancelBtn}
                      onClick={() => setShowCloseConfirm(false)}
                      disabled={closing}
                    >
                      {t("liveOps.closeCancel")}
                    </button>
                  </div>
                </div>
              ) : undefined
            }
          />
        </>
      )}
    </div>
  );
}
