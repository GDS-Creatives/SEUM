"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { useRouter } from "next/navigation";
import { Search, Calendar, Bus, UserRound, MapPin, Clock, AlertTriangle, RefreshCw, Plus, Sparkles } from "lucide-react";
import { useLanguage, formatDate } from "@/lib/i18n";
import { statusKey, statusColor, statusFallback } from "@/lib/tripStatus";
import LegAssignModal from "@/components/LegAssignModal";
import DriverCalendarView from "@/components/DriverCalendarView";
import DispatchPlanModal from "@/components/DispatchPlanModal";
import { useSocketEvent } from "@/components/SocketProvider";
import { rangeForView, groupLegsByBus, groupLegsByDay, timelinePosition, type DispatchViewMode } from "./viewUtils";
import styles from "./page.module.css";

const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000/api/v1";

type LegStatus = "scheduled" | "en_route" | "completed" | "cancelled";

interface BusAvailability {
  id: string;
  plateNumber: string;
  make: string | null;
  model: string | null;
  vehicleType: string | null;
  capacitySeated: number;
  status: "available" | "busy" | "in_maintenance" | "out_of_service" | "document_expired" | "retired";
  conflictingLeg: string | null;
}

interface Leg {
  id: string; legId: string; tripId: string; tripNumber: string | null;
  tripTitle: string | null; tripStatus: string; routeName: string | null;
  agentId: string | null; agentName: string | null;
  legNo: number | null; legCode: string | null; origin: string; destination: string;
  legDate: string; departureTime: string | null; arrivalTime: string | null;
  routeType: string | null; notes: string | null; status: string;
  requiredVehicleCount: number | null; vehicleType: string | null;
  passengerCount: number; assignments: any[]; assignedBusCount: number;
  assignedDriverCount: number; totalCapacity: number; warnings: any[];
}

export default function DailyDispatchPage() {
  const router = useRouter();
  const { lang, t } = useLanguage();
  const today = new Date().toISOString().slice(0, 10);
  const twoDaysLater = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);

  const [legs, setLegs] = useState<Leg[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [dateFrom, setDateFrom] = useState(today);
  const [dateTo, setDateTo] = useState("");
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [assignOpen, setAssignOpen] = useState(false);
  const [assignLeg, setAssignLeg] = useState<Leg | null>(null);
  const [showCalendar, setShowCalendar] = useState(false);
  const [planOpen, setPlanOpen] = useState(false);
  const [showScrollHint, setShowScrollHint] = useState(true);
  const [busAvailability, setBusAvailability] = useState<BusAvailability[]>([]);
  const [busLoading, setBusLoading] = useState(false);
  const [statusErrors, setStatusErrors] = useState<Record<string, string>>({});
  const [statusBusyId, setStatusBusyId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<DispatchViewMode>("week");
  const [selectedDate, setSelectedDate] = useState(today);
  const legRequestSeq = useRef(0);
  const busRequestSeq = useRef(0);
  // Day and month views must load the whole visible range; only the week
  // table paginates. The API caps pageSize at 200.
  const pageSize = viewMode === "week" ? 50 : 200;

  const handleTableScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    const { scrollLeft, scrollWidth, clientWidth } = e.currentTarget;
    const atEnd = scrollLeft + clientWidth >= scrollWidth - 2;
    setShowScrollHint(scrollLeft < 20 && !atEnd);
  }, []);

  useEffect(() => {
    // Auto-hide scroll hint after 5 seconds
    const timer = setTimeout(() => setShowScrollHint(false), 5000);
    return () => clearTimeout(timer);
  }, []);

  const fetchLegs = useCallback(async () => {
    // Date range changes can produce overlapping requests. Only the newest
    // response may update the table, otherwise an older request can overwrite
    // the result the user just asked for (10 Dec report, item 8).
    const seq = ++legRequestSeq.current;
    setLoading(true);
    try {
      const token = localStorage.getItem("seum_access_token");
      const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
      if (search) params.set("search", search);
      if (statusFilter) params.set("status", statusFilter);
      if (dateFrom) params.set("startDate", dateFrom);
      if (dateTo) params.set("endDate", dateTo);
      const res = await fetch(`${API}/operations/dispatch?${params}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json();
      if (seq !== legRequestSeq.current) return;
      if (json.success) {
        setLegs(json.data);
        setTotal(json.meta.total);
      }
    } catch {} finally {
      if (seq === legRequestSeq.current) setLoading(false);
    }
  }, [page, pageSize, search, statusFilter, dateFrom, dateTo]);

  const fetchBusAvailability = useCallback(async () => {
    const seq = ++busRequestSeq.current;
    setBusLoading(true);
    try {
      const token = localStorage.getItem("seum_access_token");
      // Fetch for the date range (start date to end date)
      const params = new URLSearchParams({ date: dateFrom });
      if (dateTo && dateTo !== dateFrom) params.set("endDate", dateTo);
      const res = await fetch(`${API}/operations/buses/availability?${params}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json();
      if (seq !== busRequestSeq.current) return;
      if (json.success) {
        setBusAvailability(json.data);
      }
    } catch {} finally {
      if (seq === busRequestSeq.current) setBusLoading(false);
    }
  }, [dateFrom, dateTo]);

  useEffect(() => { fetchLegs(); }, [fetchLegs]);
  useEffect(() => { fetchBusAvailability(); }, [fetchBusAvailability]);

  // Realtime: listen for leg status changes and update the dispatch table live
  useSocketEvent<{ tenantId: string; tripId: string; legId?: string; legCode?: string; status: string; delayMinutes?: number; delayReason?: string }>("trip:status_changed", (payload) => {
    setLegs((prev) => prev.map((leg) => {
      if (leg.id === payload.legId || leg.legCode === payload.legCode) {
        return { ...leg, status: payload.status, ...(payload.delayMinutes !== undefined ? { delayMinutes: payload.delayMinutes } : {}), ...(payload.delayReason !== undefined ? { delayReason: payload.delayReason } : {}) };
      }
      return leg;
    }));
  });

  function applyView(mode: DispatchViewMode, date = selectedDate) {
    const range = rangeForView(mode, date);
    setViewMode(mode);
    setDateFrom(range.startDate);
    setDateTo(range.endDate);
    setPage(1);
  }

  function changeSelectedDate(value: string) {
    // A cleared/partial <input type="date"> emits "": keep the previous date
    // rather than pushing an invalid range through the view helpers.
    if (!value) return;
    setSelectedDate(value);
    applyView(viewMode, value);
  }

  const handleSearch = () => { setPage(1); fetchLegs(); };

  const totalPages = Math.ceil(total / pageSize);

  const statusOptions: { value: LegStatus; label: string }[] = [
    { value: "scheduled", label: t("trips.dispatch.statusScheduled") },
    { value: "en_route", label: t("trips.dispatch.statusEnRoute") },
    { value: "completed", label: t("trips.dispatch.statusCompleted") },
    { value: "cancelled", label: t("trips.dispatch.statusCancelled") },
  ];

  /** Check if a leg is past-dated but still shows as scheduled */
  function isLegOverdue(leg: any): boolean {
    if (leg.status !== "scheduled") return false;
    if (!leg.legDate) return false;
    const legDate = new Date(leg.legDate);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return legDate < today;
  }

  async function setLegStatus(leg: Leg, nextStatus: LegStatus) {
    setStatusErrors((prev) => {
      if (!(leg.id in prev)) return prev;
      const next = { ...prev };
      delete next[leg.id];
      return next;
    });
    setStatusBusyId(leg.id);
    try {
      const token = localStorage.getItem("seum_access_token");
      const res = await fetch(`${API}/operations/trip-legs/${leg.id}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ status: nextStatus }),
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.success) {
        setLegs((prev) => prev.map((l) => l.id === leg.id ? json.data : l));
      } else {
        const message =
          json?.error?.message || json?.message || t("trips.dispatch.statusUpdateFailed");
        setStatusErrors((prev) => ({ ...prev, [leg.id]: message }));
      }
    } catch {
      setStatusErrors((prev) => ({ ...prev, [leg.id]: t("trips.dispatch.statusUpdateFailed") }));
    } finally {
      setStatusBusyId(null);
    }
  }

  function openAssign(leg: Leg) {
    setAssignLeg(leg);
    setAssignOpen(true);
  }

  function busStatusKey(status: string): string {
    const key = status === "in_maintenance" ? "inMaintenance"
      : status === "out_of_service" ? "outOfService"
        : status === "document_expired" ? "documentExpired"
          : status;
    return `trips.dispatch.${key}`;
  }

  function busStatusColor(status: string): string {
    return status === "available" ? "#10b981"
      : status === "busy" ? "#f59e0b"
        : status === "in_maintenance" ? "#ef4444"
          : status === "out_of_service" ? "#6b7280"
            : status === "document_expired" ? "#f97316"
              : "#6b7280";
  }

  function legBusList(leg: Leg) {
    if (leg.assignedBusCount === 0) return <span className={styles.muted}>{t("trips.dispatch.unassigned")}</span>;
    return (
      <div style={{ fontSize: 11, lineHeight: 1.4 }}>
        {leg.assignments.map((a: any) => {
          const busAvail = busAvailability.find((b) => b.id === a.busId || b.plateNumber === a.plateNumber);
          const statusLabel = busAvail ? t(busStatusKey(busAvail.status)) : "";
          const statusColor = busAvail ? busStatusColor(busAvail.status) : "#6b7280";
          return (
            <div key={a.id} className={styles.busChip}>
              {a.plateNumber || a.busId}
              {busAvail && <span style={{ marginLeft: 6, fontSize: 10, color: statusColor }}>{statusLabel}</span>}
              {a.driverName ? ` · ${a.driverName}` : ""}
              {busAvail?.conflictingLeg && <span style={{ marginLeft: 6, fontSize: 10, color: "#f59e0b" }} title={busAvail.conflictingLeg}>⚠ {t("trips.dispatch.busyWith").replace("{{leg}}", busAvail.conflictingLeg)}</span>}
            </div>
          );
        })}
      </div>
    );
  }

  function warningsHtml(leg: Leg) {
    if (!leg.warnings || leg.warnings.length === 0) return null;
    return (
      <div className={styles.warnWrap}>
        {leg.warnings.map((w: any, i: number) => (
          <span key={i} className={styles.warnChip} title={w.message}>
            <AlertTriangle size={10} /> {w.code === "capacity" ? t("trips.dispatch.warnCapacity")
              : w.code === "vehicle_type" ? t("trips.dispatch.warnVehicleType")
                : t("trips.dispatch.warnVehicleCount")}
          </span>
        ))}
      </div>
    );
  }

  const busGroups = groupLegsByBus(viewMode === "day" ? legs.filter((leg) => leg.legDate === dateFrom) : legs);
  const dayGroups = groupLegsByDay(legs);
  const monthAnchor = /^\d{4}-\d{2}-\d{2}$/.test(dateFrom) ? dateFrom : today;
  const monthStart = new Date(`${monthAnchor.slice(0, 7)}-01T00:00:00Z`);
  const monthDayCount = new Date(
    Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth() + 1, 0)
  ).getUTCDate();
  const monthCells: (string | null)[] = [
    ...Array.from({ length: monthStart.getUTCDay() }, () => null),
    ...Array.from({ length: monthDayCount }, (_, index) => {
      const day = new Date(monthStart);
      day.setUTCDate(index + 1);
      return day.toISOString().slice(0, 10);
    }),
  ];

  function renderDayTimeline() {
    if (loading) return <div className={styles.tableEmpty}>{t("trips.dispatch.loading")}</div>;
    if (busGroups.size === 0) return <div className={styles.tableEmpty}>{t("trips.dispatch.noLegs")}</div>;
    return (
      <div className={styles.timeline}>
        {Array.from(busGroups.entries()).map(([busId, busLegs]) => {
          const assignment = busLegs[0]?.assignments?.find((a: any) => a.busId === busId);
          const availability = busAvailability.find((bus) => bus.id === busId);
          const plate = assignment?.plateNumber || availability?.plateNumber || (busId === "unassigned" ? t("trips.dispatch.unassigned") : busId);
          return (
            <div key={busId} className={styles.timelineBus}>
              <div className={styles.timelineBusHeader}>
                <span>{plate}</span>
                <span className={styles.timelineBusMeta}>
                  {availability?.vehicleType || ""} {availability ? `· ${t(busStatusKey(availability.status))}` : ""} · {busLegs.length} {t("trips.dispatch.legsSummary")}
                </span>
              </div>
              <div className={styles.timelineHours}>
                {Array.from({ length: 19 }, (_, index) => (
                  <div key={index} className={styles.timelineHour}>{String(index + 5).padStart(2, "0")}:00</div>
                ))}
              </div>
              <div className={styles.timelineGrid}>
                {Array.from({ length: 19 }, (_, index) => <div key={index} className={styles.timelineCell} style={{ gridRow: 1 }} />)}
                {busLegs.map((leg) => {
                  const position = timelinePosition(leg);
                  return (
                    <div
                      key={leg.id}
                      className={styles.timelineLeg}
                      style={{ gridColumn: `${position.column} / span ${position.span}`, gridRow: 1 }}
                      onClick={() => router.push(`/dashboard/trips/${leg.tripId}`)}
                      title={`${leg.origin} → ${leg.destination}`}
                    >
                      <span className={styles.timelineLegTitle}>
                        {leg.departureTime?.slice(0, 5) || "—"}{leg.arrivalTime ? `–${leg.arrivalTime.slice(0, 5)}` : ""} · {leg.legCode || `S${leg.legNo}`}
                      </span>
                      <span className={styles.timelineLegMeta}>{leg.tripNumber} · {leg.origin} → {leg.destination}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  function renderMonthView() {
    if (loading) return <div className={styles.tableEmpty}>{t("trips.dispatch.loading")}</div>;
    return (
      <div className={styles.monthGrid}>
        {monthCells.map((date, index) => date ? (
          <div key={date} className={styles.monthDay}>
            <div className={styles.monthDayNumber}>{Number(date.slice(8, 10))}</div>
            {(dayGroups.get(date) || []).map((leg) => (
              <div
                key={leg.id}
                className={styles.monthLeg}
                style={{ borderLeft: `3px solid ${statusColor(leg.status)}` }}
                onClick={() => router.push(`/dashboard/trips/${leg.tripId}`)}
                title={`${leg.origin} → ${leg.destination}`}
              >
                <span className={styles.monthLegTime}>
                  {leg.departureTime?.slice(0, 5) || "—"}{leg.arrivalTime ? `–${leg.arrivalTime.slice(0, 5)}` : ""} · {leg.legCode || `S${leg.legNo}`}
                </span>
                <span className={styles.monthLegRoute}>{leg.tripNumber} · {leg.origin} → {leg.destination}</span>
              </div>
            ))}
          </div>
        ) : <div key={`empty-${index}`} className={`${styles.monthDay} ${styles.monthDayMuted}`} />)}
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <div className={styles.pageHeader}>
        <div>
          <h1 className={styles.pageTitle}>{t("trips.dispatch.title")}</h1>
          <p className={styles.pageDesc}>{t("trips.dispatch.desc")}</p>
        </div>
        <div className={styles.headerActions}>
          <button className={styles.secondaryBtn} onClick={() => { setDateFrom(today); setDateTo(today); setPage(1); fetchLegs(); }}>
            <Calendar size={12} /> {t("trips.dispatch.today")}
          </button>
          <button className={styles.secondaryBtn} onClick={() => { setDateFrom(today); setDateTo(twoDaysLater); setPage(1); fetchLegs(); }}>
            <Calendar size={12} /> {t("trips.dispatch.today")} +2
          </button>
          <button className={styles.refreshBtn} onClick={fetchLegs} disabled={loading}>
            <RefreshCw size={12} />
          </button>
          <button
            className={styles.secondaryBtn}
            onClick={() => setPlanOpen(true)}
          >
            <Sparkles size={12} /> {t("trips.dispatch.proposePlan")}
          </button>
          <button
            className={styles.secondaryBtn}
            onClick={() => setShowCalendar((prev) => !prev)}
          >
            <UserRound size={12} /> {t("trips.dispatch.driverCalendar")}
          </button>
        </div>
      </div>

      <div className={styles.viewControls}>
        {(["day", "week", "month"] as DispatchViewMode[]).map((mode) => (
          <button
            key={mode}
            type="button"
            className={`${styles.viewButton} ${viewMode === mode ? styles.viewButtonActive : ""}`}
            onClick={() => applyView(mode)}
          >
            {t(`trips.dispatch.view${mode.charAt(0).toUpperCase() + mode.slice(1)}`)}
          </button>
        ))}
        <input
          type="date"
          className={styles.viewDateInput}
          value={selectedDate}
          onChange={(event) => changeSelectedDate(event.target.value)}
          aria-label={t("trips.dispatch.selectDate")}
        />
      </div>

      <div className={styles.controls}>
        <div className={styles.dateWrap}>
          <label className={styles.controlLabel}>{t("trips.dispatch.dateRange")}</label>
          <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
          <span className={styles.dateDash}>→</span>
          <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
        </div>
        <div className={styles.statusWrap}>
          <label className={styles.controlLabel}>{t("trips.dispatch.colStatus")}</label>
          <select value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); fetchLegs(); }}>
            <option value="">{t("trips.list.allStatus")}</option>
            {statusOptions.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
        </div>
        <div className={styles.searchWrap}>
          <Search size={13} className={styles.searchIcon} />
          <input className={styles.searchInput} placeholder={t("trips.dispatch.searchPh")} value={search}
            onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => e.key === "Enter" && handleSearch()} />
          <button className={styles.searchBtn} onClick={handleSearch} disabled={loading}>
            {t("common.search") || "Search"}
          </button>
        </div>
      </div>

      {viewMode === "day" ? renderDayTimeline() : viewMode === "month" ? renderMonthView() : (
      <div className={styles.tableWrapContainer} onScroll={handleTableScroll}>
        <div className={styles.tableWrap}>
          <div className={`${styles.scrollHint} ${showScrollHint ? styles.scrollHintVisible : ''}`}>
            <span className={styles.scrollHintIcon}>→</span>
            {t("trips.dispatch.scrollHint")}
          </div>
          <div className={`${styles.scrollFade} ${showScrollHint ? styles.scrollFadeVisible : ''}`}></div>
          <table className={styles.table}>
          <thead>
            <tr>
              <th style={{ width: 70 }}>{t("trips.dispatch.colSerial")}</th>
              <th style={{ width: 95 }}>{t("trips.dispatch.colTripSerial")}</th>
              <th style={{ width: 100 }}>{t("trips.dispatch.colAgent")}</th>
              <th style={{ width: 95 }}>{t("trips.dispatch.colDate")}</th>
              <th style={{ width: 70 }}>{t("trips.dispatch.colTime")}</th>
              <th>{t("trips.dispatch.colOrigin")}</th>
              <th>{t("trips.dispatch.colDestination")}</th>
              <th style={{ width: 70 }}>{t("trips.dispatch.colPax")}</th>
              <th style={{ width: 100 }}>{t("trips.dispatch.colVehicles")}</th>
              <th style={{ width: 120 }}>{t("trips.dispatch.colBus")}</th>
              <th style={{ width: 110 }}>{t("trips.dispatch.colDriver")}</th>
              <th style={{ width: 95 }}>{t("trips.dispatch.colStatus")}</th>
              <th style={{ width: 110 }}>{t("trips.dispatch.colWarnings")}</th>
              <th style={{ width: 110 }}>{t("trips.dispatch.colActions")}</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={14} className={styles.tableEmpty}>{t("trips.dispatch.loading")}</td></tr>
            ) : legs.length === 0 ? (
              <tr><td colSpan={14} className={styles.tableEmpty}>{t("trips.dispatch.noLegs")}</td></tr>
            ) : legs.map((leg) => (
              <tr key={leg.id} className={styles.clickableRow} onClick={() => router.push(`/dashboard/trips/${leg.tripId}`)}>
                <td className={styles.serialCell}>{leg.legCode || `S${leg.legNo ?? ""}`}</td>
                <td className={styles.muted}>{leg.tripNumber || "—"}</td>
                <td className={styles.muted}>{leg.agentName || "—"}</td>
                <td>{formatDate(leg.legDate, lang)}</td>
                <td>
                  <span className={styles.timeCell}>
                    <Clock size={10} />
                    {leg.departureTime ? leg.departureTime.slice(0, 5) : "—"}
                  </span>
                </td>
                <td><span className={styles.routeCell}><MapPin size={11} /> {leg.origin}</span></td>
                <td><span className={styles.routeCell}>{leg.destination}</span></td>
                <td className={styles.paxCell}>{leg.passengerCount}</td>
                <td className={styles.vehiclesCell}>
                  {leg.assignedBusCount} of {leg.requiredVehicleCount ?? 1}
                </td>
                <td>{legBusList(leg)}</td>
                <td>
                  <span className={styles.driverCell}>
                    {leg.assignedDriverCount === 0 ? (
                      <span className={styles.muted}>{t("trips.dispatch.unassigned")}</span>
                    ) : (
                      leg.assignments.map((a: any) => <span key={a.id}>{a.driverName || "—"}</span>)
                    )}
                  </span>
                </td>
                <td>
                  <span className={styles.statusDot} style={{ background: statusColor(isLegOverdue(leg) ? "delayed" : leg.status) }} />
                  <span className={styles.statusLabel}>
                    {isLegOverdue(leg) ? t("trips.dispatch.statusOverdue") : t(statusKey(leg.status)) || statusFallback(leg.status)}
                  </span>
                </td>
                <td>{warningsHtml(leg)}</td>
                <td>
                  <div className={styles.statusActions}>
                    <button
                      className={styles.assignBtn}
                      onClick={(e) => {
                        e.stopPropagation();
                        openAssign(leg);
                      }}
                      disabled={loading}
                    >
                      <Plus size={11} /> {t("trips.dispatch.assign")}
                    </button>
                    {statusOptions.map((o) => (
                      <button
                        key={o.value}
                        className={styles.statusBtn}
                        disabled={leg.status === o.value || loading || statusBusyId === leg.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          setLegStatus(leg, o.value);
                        }}
                      >
                        {o.label}
                      </button>
                    ))}
                  </div>
                  {statusErrors[leg.id] && (
                    <div className={styles.statusError} role="alert" onClick={(e) => e.stopPropagation()}>
                      {statusErrors[leg.id]}
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </div>
      )}

      {viewMode === "week" && totalPages > 1 && (
        <div className={styles.pagination}>
          <button disabled={page <= 1} onClick={() => setPage(page - 1)}>{t("trips.list.prev")}</button>
          <span>{t("trips.list.page")} {page} {t("trips.list.of")} {totalPages}</span>
          <button disabled={page >= totalPages} onClick={() => setPage(page + 1)}>{t("trips.list.next")}</button>
        </div>
      )}

      {showCalendar && (
        <div className={styles.calendarCard}>
          <DriverCalendarView startDate={dateFrom} endDate={dateTo} />
        </div>
      )}

      {assignLeg && (
        <LegAssignModal
          open={assignOpen}
          onClose={() => { setAssignOpen(false); setAssignLeg(null); }}
          leg={assignLeg}
          onAssigned={() => { setAssignOpen(false); setAssignLeg(null); fetchLegs(); }}
        />
      )}

      <DispatchPlanModal
        open={planOpen}
        date={selectedDate}
        onClose={() => setPlanOpen(false)}
        onApproved={() => { setPlanOpen(false); fetchLegs(); }}
      />
    </div>
  );
}
