"use client";
import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { List, Plus, Map as MapIcon, AlertTriangle, Wrench, MapPin, Truck, User2, DollarSign, CheckCircle2, Send, ClipboardList } from "lucide-react";
import { useLanguage, formatNumber, localeOf } from "@/lib/i18n";
import { BUS_OUT_OF_DISPATCH_STATUS } from "@seum/shared";
import LegAssignModal from "@/components/LegAssignModal";
import styles from "./page.module.css";

const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000/api/v1";

const BREAKDOWN_KEYS: Record<string, string> = {
  engine_failure: "maintenance.breakdowns.ty.engine", transmission: "maintenance.breakdowns.ty.transmission", electrical: "maintenance.taskTypes.electrical",
  tire_blowout: "maintenance.breakdowns.ty.tire", brake_failure: "maintenance.breakdowns.ty.brake", suspension: "maintenance.breakdowns.ty.suspension",
  fuel_system: "maintenance.breakdowns.ty.fuel", cooling_system: "maintenance.breakdowns.ty.cooling", clutch: "maintenance.breakdowns.ty.clutch",
  body_damage: "maintenance.breakdowns.ty.body", accident: "maintenance.breakdowns.ty.accident", mechanical: "maintenance.breakdowns.ty.mechanical", other: "maintenance.breakdowns.ty.other",
};
const SEVERITY_COLORS: Record<string, string> = {
  low: "#64748b", medium: "#3b82f6", high: "#f59e0b", critical: "#dc2626",
};
const SEVERITY_KEYS: Record<string, string> = {
  low: "maintenance.priority.low", medium: "maintenance.priority.medium", high: "maintenance.priority.high", critical: "maintenance.priority.critical",
};
const STATUS_COLORS: Record<string, string> = {
  reported: "#dc2626", dispatched: "#f59e0b", in_progress: "#8b5cf6", resolved: "#059669",
};
const STATUS_KEYS: Record<string, string> = {
  reported: "maintenance.breakdowns.st.reported", dispatched: "maintenance.breakdowns.st.dispatched", in_progress: "maintenance.status.inProgress", resolved: "maintenance.breakdowns.st.resolved",
};
const TASK_STATUS_KEYS: Record<string, string> = {
  scheduled: "maintenance.status.scheduled", in_progress: "maintenance.status.inProgress", completed: "maintenance.status.completed", cancelled: "maintenance.status.cancelled",
};

function getToken() {
  if (typeof window === "undefined") return null;
  return localStorage.getItem("seum_access_token");
}

function heatColor(strength: number) {
  const hue = 0 - strength * 0.28;
  return `hsl(${hue}, 82%, ${52 - strength * 18}%)`;
}

/** B17(5): trip options must never show an empty "TR-… — → …" route. */
function tripOptionLabel(trip: any): string {
  const route = trip.routeName
    || (trip.origin && trip.destination ? `${trip.origin} → ${trip.destination}` : null)
    || trip.tripTitle
    || trip.agent
    || trip.agentName
    || trip.scheduledDate
    || "";
  return `${trip.tripNumber || trip.id}${route ? ` — ${route}` : ""}`;
}

export default function BreakdownsPage() {
  const { lang, t } = useLanguage();
  const [activeTab, setActiveTab] = useState<"list" | "report" | "heatmap">("list");

  // List state
  const [breakdowns, setBreakdowns] = useState<any[]>([]);
  const [buses, setBuses] = useState<any[]>([]);
  const [trips, setTrips] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [busFilter, setBusFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [severityFilter, setSeverityFilter] = useState("");

  // Report form state
  const [form, setForm] = useState({
    bus_id: "", trip_id: "", breakdown_type: "mechanical", severity: "medium",
    location: "", location_lat: "", location_lng: "", description: "",
  });
  const [submitError, setSubmitError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  // Action modals
  const [actionRow, setActionRow] = useState<any>(null);
  const [actionType, setActionType] = useState<"dispatch" | "resolve" | null>(null);
  const [mechanicName, setMechanicName] = useState("");
  const [resolveNotes, setResolveNotes] = useState("");
  const [resolveCost, setResolveCost] = useState("");
  const [actionLoading, setActionLoading] = useState(false);
  const [actionError, setActionError] = useState("");

  // Workflow enhancements (10 Dec report)
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [affectedLegs, setAffectedLegs] = useState<any[]>([]);
  const [legsLoading, setLegsLoading] = useState(false);
  const [replacementSuggestions, setReplacementSuggestions] = useState<any[]>([]);
  const [suggestLoading, setSuggestLoading] = useState(false);
  const [busOutOfDispatchId, setBusOutOfDispatchId] = useState<string | null>(null);
  const [outOfDispatchError, setOutOfDispatchError] = useState("");

  // B8 workflow: linked maintenance order + per-leg reassignment
  const [creatingOrderId, setCreatingOrderId] = useState<string | null>(null);
  const [orderError, setOrderError] = useState("");
  const [reassignLeg, setReassignLeg] = useState<any>(null);

  // Heatmap state
  const [heatmap, setHeatmap] = useState<any>({ locations: [] });
  const [heatLoading, setHeatLoading] = useState(false);

  function fmtDateTime(d: string | null) {
    if (!d) return "—";
    return new Date(d).toLocaleString(localeOf(lang), { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
  }

  const fetchTrips = useCallback(async (busId?: string) => {
    const token = getToken();
    try {
      // B8: only the selected bus's trips (direct trips.bus_id or any leg
      // assignment), not every trip in the company.
      const params = new URLSearchParams({ page: "1", pageSize: "100" });
      if (busId) params.set("busId", busId);
      const res = await fetch(`${API}/operations/trips?${params}`, { headers: { Authorization: `Bearer ${token}` } });
      const data = await res.json();
      if (data.success) setTrips(data.data || []);
    } catch {}
  }, []);

  const fetchBuses = useCallback(async () => {
    const token = getToken();
    try {
      const res = await fetch(`${API}/fleet/buses?pageSize=100`, { headers: { Authorization: `Bearer ${token}` } });
      const data = await res.json();
      if (data.success) {
        setBuses((data.data || []).filter((b: any) => b.status !== "retired" && b.status !== "sold"));
        setForm((f) => ({ ...f, bus_id: data.data?.[0]?.id || "" }));
      }
    } catch {}
  }, []);

  useEffect(() => { fetchBuses(); }, [fetchBuses]);
  useEffect(() => { if (activeTab === "report") fetchTrips(form.bus_id); }, [activeTab, form.bus_id, fetchTrips]);

  async function fetchBreakdowns() {
    setLoading(true);
    const token = getToken();
    try {
      const params = new URLSearchParams({ pageSize: "100" });
      if (busFilter) params.set("bus_id", busFilter);
      if (statusFilter) params.set("status", statusFilter);
      if (severityFilter) params.set("severity", severityFilter);
      const res = await fetch(`${API}/maintenance/breakdowns?${params}`, { headers: { Authorization: `Bearer ${token}` } });
      const data = await res.json();
      if (data.success) setBreakdowns(data.data || []);
    } catch {}
    setLoading(false);
  }

  useEffect(() => { if (activeTab === "list") fetchBreakdowns(); }, [activeTab, busFilter, statusFilter, severityFilter]);

  async function fetchHeatmap() {
    setHeatLoading(true);
    const token = getToken();
    try {
      const res = await fetch(`${API}/maintenance/breakdowns/heatmap`, { headers: { Authorization: `Bearer ${token}` } });
      const data = await res.json();
      if (data.success) setHeatmap(data.data);
    } catch {}
    setHeatLoading(false);
  }

  useEffect(() => { if (activeTab === "heatmap") fetchHeatmap(); }, [activeTab]);

  async function handleReport(e: React.FormEvent) {
    e.preventDefault();
    setSubmitError("");
    setSubmitting(true);
    const token = getToken();
    try {
      const res = await fetch(`${API}/maintenance/breakdowns`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          bus_id: form.bus_id,
          trip_id: form.trip_id || undefined,
          breakdown_type: form.breakdown_type,
          severity: form.severity,
          location: form.location,
          location_lat: form.location_lat ? Number(form.location_lat) : undefined,
          location_lng: form.location_lng ? Number(form.location_lng) : undefined,
          description: form.description || undefined,
        }),
      });
      const data = await res.json();
      if (!data.success) { setSubmitError(data.error?.message || t("maintenance.breakdowns.reportFailed")); return; }
      setForm((f) => ({ ...f, trip_id: "", breakdown_type: "mechanical", severity: "medium", location: "", location_lat: "", location_lng: "", description: "" }));
      setActiveTab("list");
      fetchBreakdowns();
    } catch { setSubmitError(t("maintenance.common.networkError")); }
    setSubmitting(false);
  }

  function openDispatch(row: any) {
    setActionRow(row);
    setActionType("dispatch");
    setMechanicName("");
    setActionError("");
  }

  function openResolve(row: any) {
    setActionRow(row);
    setActionType("resolve");
    setResolveNotes("");
    setResolveCost("");
    setActionError("");
  }

  async function runAction() {
    if (!actionRow) return;
    setActionLoading(true);
    setActionError("");
    const token = getToken();
    try {
      const body =
        actionType === "dispatch" ? { mechanic: mechanicName }
        : { notes: resolveNotes || undefined, cost: resolveCost ? Number(resolveCost) : undefined };
      const res = await fetch(`${API}/maintenance/breakdowns/${actionRow.id}/${actionType === "dispatch" ? "dispatch" : "resolve"}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!data.success) { setActionError(data.error?.message || t("maintenance.taskDetail.actionFailed")); return; }
      setActionRow(null);
      setActionType(null);
      fetchBreakdowns();
    } catch { setActionError(t("maintenance.common.networkError")); }
    setActionLoading(false);
  }

  async function handleStart(row: any) {
    setActionLoading(true);
    const token = getToken();
    try {
      await fetch(`${API}/maintenance/breakdowns/${row.id}/start`, {
        method: "PATCH", headers: { Authorization: `Bearer ${token}` },
      });
      fetchBreakdowns();
    } catch {}
    setActionLoading(false);
  }

  // ── Workflow enhancements (10 Dec report) ──

  async function fetchTripLegs(tripId: string) {
    const token = getToken();
    const res = await fetch(`${API}/operations/trips/${tripId}`, { headers: { Authorization: `Bearer ${token}` } });
    const data = await res.json();
    if (!data.success) return [];
    // B8: GET /operations/trips/:id returns { trip: { ..., legs }, passengers }.
    return data.data?.trip?.legs || data.data?.legs || [];
  }

  async function toggleLegs(row: any) {
    if (expandedId === row.id) { setExpandedId(null); return; }
    setExpandedId(row.id);
    if (!row.tripId) { setAffectedLegs([]); return; }
    setLegsLoading(true);
    try { setAffectedLegs(await fetchTripLegs(row.tripId)); } catch { setAffectedLegs([]); }
    setLegsLoading(false);
  }

  async function createMaintenanceOrder(row: any) {
    setCreatingOrderId(row.id);
    setOrderError("");
    const token = getToken();
    try {
      const res = await fetch(`${API}/maintenance/breakdowns/${row.id}/maintenance-order`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (!data.success) { setOrderError(data.error?.message || t("maintenance.breakdowns.orderFailed")); return; }
      fetchBreakdowns();
    } catch { setOrderError(t("maintenance.common.networkError")); }
    setCreatingOrderId(null);
  }

  async function handleLegReassigned() {
    const tripId = reassignLeg?.tripId || breakdowns.find((b: any) => b.id === expandedId)?.tripId;
    if (tripId) {
      try { setAffectedLegs(await fetchTripLegs(tripId)); } catch {}
    }
    fetchBreakdowns();
  }

  async function takeBusOutOfDispatch(row: any) {
    setBusOutOfDispatchId(row.id);
    setOutOfDispatchError("");
    const token = getToken();
    try {
      // B18: buses.status accepts active/maintenance/retired/sold. The derived
      // availability value "in_maintenance" is display-only and was rejected.
      const res = await fetch(`${API}/fleet/buses/${row.busId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ status: BUS_OUT_OF_DISPATCH_STATUS }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok === false || !data?.success) {
        setOutOfDispatchError(data?.error?.message || data?.message || t("maintenance.breakdowns.outOfDispatchFailed"));
        setBusOutOfDispatchId(null);
        return;
      }
      fetchBreakdowns();
    } catch {
      setOutOfDispatchError(t("maintenance.common.networkError"));
    }
    setBusOutOfDispatchId(null);
  }

  async function suggestReplacement(row: any) {
    setSuggestLoading(true);
    const token = getToken();
    try {
      if (!row.tripId) { setReplacementSuggestions([]); return; }
      let legs = expandedId === row.id ? affectedLegs : [];
      if (legs.length === 0) {
        legs = await fetchTripLegs(row.tripId);
        setExpandedId(row.id);
        setAffectedLegs(legs);
      }
      const leg = legs.find((l: any) => !["completed", "cancelled"].includes(l.status)) || legs[0];
      if (!leg) { setReplacementSuggestions([]); return; }
      const params = new URLSearchParams({
        pax: String(leg.paxPlanned ?? leg.passengerCount ?? 0),
        legDate: leg.legDate || new Date().toISOString().slice(0, 10),
        excludeLegId: leg.id,
      });
      if (leg.vehicleType) params.set("vehicleType", leg.vehicleType);
      if (leg.departureTime) params.set("departureTime", String(leg.departureTime).slice(0, 5));
      if (leg.arrivalTime) params.set("arrivalTime", String(leg.arrivalTime).slice(0, 5));
      const res = await fetch(`${API}/operations/trips/suggest-vehicles?${params}`, { headers: { Authorization: `Bearer ${token}` } });
      const data = await res.json();
      if (data.success) {
        const payload = data.data;
        setReplacementSuggestions(Array.isArray(payload) ? payload : (payload?.suggestedVehicles || []));
      } else {
        setReplacementSuggestions([]);
      }
    } catch { setReplacementSuggestions([]); }
    setSuggestLoading(false);
  }

  // Heatmap layout: cluster blocks by location
  const maxCount = heatmap.locations.reduce((m: number, l: any) => Math.max(m, l.count), 1);
  const gridCols = Math.max(2, Math.ceil(Math.sqrt(heatmap.locations.length || 1)));

  return (
    <div className={styles.page}>
      <div className={styles.header}>
        <div>
          <h1>{t("maintenance.breakdowns.title")}</h1>
          <p className={styles.subtitle}>{t("maintenance.breakdowns.sub")}</p>
        </div>
      </div>

      <div className={styles.tabs}>
        <button className={`${styles.tab} ${activeTab === "list" ? styles.tabActive : ""}`} onClick={() => setActiveTab("list")}><List size={14} /> {t("maintenance.breakdowns.tabList")}</button>
        <button className={`${styles.tab} ${activeTab === "report" ? styles.tabActive : ""}`} onClick={() => setActiveTab("report")}><Plus size={14} /> {t("maintenance.breakdowns.tabReport")}</button>
        <button className={`${styles.tab} ${activeTab === "heatmap" ? styles.tabActive : ""}`} onClick={() => setActiveTab("heatmap")}><MapIcon size={14} /> {t("maintenance.breakdowns.tabHeat")}</button>
      </div>

      {activeTab === "list" && (
        <>
          <div className={styles.filters}>
            <select value={busFilter} onChange={(e) => setBusFilter(e.target.value)} className={styles.filterSelect}>
              <option value="">{t("maintenance.breakdowns.filterBus")}</option>
              {buses.map((b) => <option key={b.id} value={b.id}>{b.plateNumber} — {b.model}</option>)}
            </select>
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className={styles.filterSelect}>
              <option value="">{t("maintenance.breakdowns.filterStatus")}</option>
              {Object.entries(STATUS_KEYS).map(([v, k]) => <option key={v} value={v}>{t(k)}</option>)}
            </select>
            <select value={severityFilter} onChange={(e) => setSeverityFilter(e.target.value)} className={styles.filterSelect}>
              <option value="">{t("maintenance.breakdowns.filterSeverity")}</option>
              {Object.keys(SEVERITY_COLORS).map((s) => <option key={s} value={s}>{t(SEVERITY_KEYS[s] || s)}</option>)}
            </select>
          </div>

          {orderError && <div className={styles.error}>{orderError}</div>}
          {outOfDispatchError && <div className={styles.error} role="alert">{outOfDispatchError}</div>}

          {loading ? <div className={styles.loading}>{t("maintenance.breakdowns.loading")}</div> : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>{t("maintenance.breakdowns.colBus")}</th><th>{t("maintenance.breakdowns.colType")}</th><th>{t("maintenance.breakdowns.colSeverity")}</th><th>{t("maintenance.breakdowns.colLocation")}</th><th>{t("maintenance.breakdowns.colReported")}</th><th>{t("maintenance.breakdowns.colStatus")}</th><th>{t("maintenance.breakdowns.colAction")}</th>
                  </tr>
                </thead>
                <tbody>
                  {breakdowns.map((b) => (
                    <>
                    <tr key={b.id}>
                      <td>
                        <span className={styles.plateLink}>{b.bus?.plateNumber || "—"}</span>
                        <div className={styles.cellSub}>{b.bus?.make} {b.bus?.model}</div>
                        {b.route && <div className={styles.cellSub}>{b.route.name}</div>}
                      </td>
                      <td>
                        <span className={styles.typeLabel}>{t(BREAKDOWN_KEYS[b.breakdownType] || b.breakdownType)}</span>
                        {b.description && <div className={styles.cellSub}>{b.description.slice(0, 60)}</div>}
                      </td>
                      <td>
                        <span className={styles.severityBadge} style={{ background: (SEVERITY_COLORS[b.severity] || "#6b7280") + "18", color: SEVERITY_COLORS[b.severity] || "#6b7280" }}>
                          {t(SEVERITY_KEYS[b.severity] || b.severity)}
                        </span>
                      </td>
                      <td>
                        <span className={styles.locCell}><MapPin size={12} /> {b.location}</span>
                      </td>
                      <td>{fmtDateTime(b.createdAt)}</td>
                      <td>
                        <span className={styles.statusBadge} style={{ background: (STATUS_COLORS[b.status] || "#6b7280") + "18", color: STATUS_COLORS[b.status] || "#6b7280" }}>
                          {t(STATUS_KEYS[b.status] || b.status)}
                        </span>
                        {b.dispatchedMechanic && <div className={styles.cellSub}><User2 size={10} /> {b.dispatchedMechanic}</div>}
                        {b.cost != null && b.status === "resolved" && <div className={styles.cellSub}><DollarSign size={10} /> {formatNumber(Number(b.cost), lang)}</div>}
                      </td>
                      <td>
                        {b.status === "reported" && (
                          <button className={styles.dispatchBtn} onClick={() => openDispatch(b)} disabled={actionLoading !== null}>
                            <Send size={12} /> {t("maintenance.breakdowns.actDispatch")}
                          </button>
                        )}
                        {b.status === "dispatched" && (
                          <button className={styles.startBtn} onClick={() => handleStart(b)} disabled={actionLoading !== null}>
                            <Wrench size={12} /> {t("maintenance.taskDetail.start")}
                          </button>
                        )}
                        {b.status === "in_progress" && (
                          <button className={styles.resolveBtn} onClick={() => openResolve(b)} disabled={actionLoading !== null}>
                            <CheckCircle2 size={12} /> {t("maintenance.breakdowns.actResolve")}
                          </button>
                        )}
                        <div className={styles.workflowActions}>
                          {b.tripId && (
                            <button className={styles.workflowBtn} onClick={() => toggleLegs(b)} disabled={legsLoading}>
                              <List size={10} /> {expandedId === b.id ? t("maintenance.breakdowns.hideLegs") : t("maintenance.breakdowns.showLegs")}
                            </button>
                          )}
                          <button className={styles.workflowBtn} onClick={() => takeBusOutOfDispatch(b)} disabled={busOutOfDispatchId === b.id}>
                            <Truck size={10} /> {t("maintenance.breakdowns.outOfDispatch")}
                          </button>
                          <button className={styles.workflowBtn} onClick={() => suggestReplacement(b)} disabled={suggestLoading}>
                            <Wrench size={10} /> {t("maintenance.breakdowns.suggestReplacement")}
                          </button>
                          {b.maintenanceTaskId ? (
                            <Link href={`/dashboard/maintenance/${b.maintenanceTaskId}`} className={styles.workflowBtn}>
                              <ClipboardList size={10} /> {t("maintenance.breakdowns.maintenanceOrder")}
                              {b.maintenanceTask?.status ? ` · ${t(TASK_STATUS_KEYS[b.maintenanceTask.status] || b.maintenanceTask.status)}` : ""}
                            </Link>
                          ) : (
                            <button className={styles.workflowBtn} onClick={() => createMaintenanceOrder(b)} disabled={creatingOrderId === b.id}>
                              <ClipboardList size={10} /> {creatingOrderId === b.id ? t("maintenance.breakdowns.creatingOrder") : t("maintenance.breakdowns.createOrder")}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                    {expandedId === b.id && (
                      <tr className={styles.workflowDetail}>
                        <td colSpan={7}>
                          {legsLoading ? <div className={styles.loading}>{t("common.loading")}</div> : affectedLegs.length === 0 ? (
                            <div className={styles.cellSub}>{t("maintenance.breakdowns.noLegs")}</div>
                          ) : (
                            <div className={styles.legsList}>
                              <strong>{t("maintenance.breakdowns.affectedLegs")}</strong>
                              {affectedLegs.map((leg: any) => (
                                <div key={leg.id} className={styles.legItem}>
                                  <span className={styles.legCode}>{leg.legCode || leg.id}</span>
                                  <span>{leg.origin} → {leg.destination}</span>
                                  <span className={styles.legStatus}>{leg.status}</span>
                                  {!["completed", "cancelled"].includes(leg.status) && (
                                    <button type="button" className={styles.workflowBtn} onClick={() => setReassignLeg({ ...leg, assignments: leg.assignments || [] })}>
                                      <Wrench size={10} /> {t("maintenance.breakdowns.reassignLeg")}
                                    </button>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                          {replacementSuggestions.length > 0 && (
                            <div className={styles.replacementList}>
                              <strong>{t("maintenance.breakdowns.replacementBuses")}</strong>
                              {replacementSuggestions.map((bus: any) => (
                                <div key={bus.id} className={styles.replacementItem}>
                                  <span className={styles.legCode}>{bus.plateNumber}</span>
                                  <span>{bus.make} {bus.model}</span>
                                  <span className={styles.cellSub}>{bus.seats} {t("maintenance.breakdowns.seats")}</span>
                                </div>
                              ))}
                            </div>
                          )}
                        </td>
                      </tr>
                    )}
                    </>
                  ))}
                  {breakdowns.length === 0 && (
                    <tr><td colSpan={7} className={styles.emptyState}>{t("maintenance.breakdowns.empty")}</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {activeTab === "report" && (
        <form className={styles.form} onSubmit={handleReport}>
          {submitError && <div className={styles.error}>{submitError}</div>}
          <div className={styles.formRow}>
            <div className={styles.field}>
              <label>{t("maintenance.breakdowns.formBus")}</label>
              <select name="bus_id" value={form.bus_id} onChange={(e) => setForm({ ...form, bus_id: e.target.value, trip_id: "" })}>
                {buses.map((b) => <option key={b.id} value={b.id}>{b.plateNumber} — {b.make} {b.model}</option>)}
              </select>
            </div>
            <div className={styles.field}>
              <label>{t("maintenance.breakdowns.formTrip")}</label>
              <select name="trip_id" value={form.trip_id} onChange={(e) => setForm({ ...form, trip_id: e.target.value })}>
                <option value="">{t("maintenance.breakdowns.phTrip")}</option>
                {trips.map((t: any) => <option key={t.id} value={t.id}>{tripOptionLabel(t)}</option>)}
              </select>
            </div>
            <div className={styles.field}>
              <label>{t("maintenance.breakdowns.formType")}</label>
              <select value={form.breakdown_type} onChange={(e) => setForm({ ...form, breakdown_type: e.target.value })}>
                {Object.entries(BREAKDOWN_KEYS).map(([v, k]) => <option key={v} value={v}>{t(k)}</option>)}
              </select>
            </div>
            <div className={styles.field}>
              <label>{t("maintenance.breakdowns.colSeverity")}</label>
              <select value={form.severity} onChange={(e) => setForm({ ...form, severity: e.target.value })}>
                {["low", "medium", "high", "critical"].map((s) => <option key={s} value={s}>{t(SEVERITY_KEYS[s])}</option>)}
              </select>
            </div>
            <div className={`${styles.field} ${styles.fieldHalf}`}>
              <label>{t("maintenance.breakdowns.formLocation")}</label>
              <input type="text" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} placeholder={t("maintenance.breakdowns.phLocation")} required />
            </div>
            <div className={styles.field}>
              <label>{t("maintenance.breakdowns.formLat")}</label>
              <input type="number" step="any" min="-90" max="90" value={form.location_lat} onChange={(e) => setForm({ ...form, location_lat: e.target.value })} placeholder="24.7136" />
            </div>
            <div className={styles.field}>
              <label>{t("maintenance.breakdowns.formLng")}</label>
              <input type="number" step="any" min="-180" max="180" value={form.location_lng} onChange={(e) => setForm({ ...form, location_lng: e.target.value })} placeholder="46.6753" />
            </div>
            <div className={`${styles.field} ${styles.fieldFull}`}>
              <label>{t("common.description")}</label>
              <textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={3} placeholder={t("maintenance.breakdowns.phDesc")} />
            </div>
          </div>
          <div className={styles.formActions}>
            <button type="submit" className={styles.primaryBtn} disabled={submitting || !form.bus_id || !form.location.trim()}>
              {submitting ? t("maintenance.breakdowns.reporting") : t("maintenance.breakdowns.tabReport")}
            </button>
          </div>
        </form>
      )}

      {activeTab === "heatmap" && (
        <div className={styles.heatWrap}>
          <div className={styles.heatHeader}>
            <div>
              <h3><MapIcon size={14} /> {t("maintenance.breakdowns.heatTitle")}</h3>
              <p className={styles.cellSub}>{t("maintenance.breakdowns.heatSub")}</p>
            </div>
            {!heatLoading && heatmap.locations.length > 0 && (
              <div className={styles.heatStats}>
                <span className={styles.heatStat}><strong>{heatmap.total}</strong> {t("maintenance.breakdowns.heatTotal")}</span>
                <span className={styles.heatStatOpen}><strong>{heatmap.open}</strong> {t("maintenance.breakdowns.heatOpen")}</span>
                <span className={styles.heatStatLoc}><strong>{heatmap.locations.length}</strong> {t("maintenance.breakdowns.heatLocations")}</span>
              </div>
            )}
          </div>
          {heatLoading ? <div className={styles.loading}>{t("maintenance.breakdowns.heatLoading")}</div> : (
            heatmap.locations.length === 0 ? (
              <div className={styles.emptyState}>{t("maintenance.breakdowns.heatEmpty")}</div>
            ) : (
              <div className={styles.heatGrid} style={{ gridTemplateColumns: `repeat(${gridCols}, 1fr)` }}>
                {heatmap.locations.map((l: any, i: number) => {
                  const strength = maxCount > 0 ? l.count / maxCount : 0;
                  return (
                    <div key={`${l.location}-${i}`} className={styles.heatCell} style={{ background: heatColor(strength), opacity: 0.75 + strength * 0.25 }}>
                      <div className={styles.heatNum}>{l.count}</div>
                      <div className={styles.heatLoc}>{l.location}</div>
                      <div className={styles.heatMeta}>
                        {l.openCount > 0 && <span className={styles.heatOpen}>{l.openCount} {t("maintenance.breakdowns.heatOpen")}</span>}
                        {l.avgCost != null && <span>{formatNumber(Number(l.avgCost), lang)} {t("maintenance.breakdowns.heatAvgCost")}</span>}
                      </div>
                    </div>
                  );
                })}
              </div>
            )
          )}
        </div>
      )}

      {actionRow && actionType === "dispatch" && (
        <div className={styles.overlay} onClick={() => setActionRow(null)}>
          <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
            <h2>{t("maintenance.breakdowns.modalDispatchTitle")}</h2>
            <p className={styles.modalSub}>
              <Truck size={12} /> {actionRow.bus?.plateNumber} — {actionRow.location}
            </p>
            {actionError && <div className={styles.error}>{actionError}</div>}
            <div className={styles.field}>
              <label>{t("maintenance.breakdowns.modalMechanic")}</label>
              <input type="text" value={mechanicName} onChange={(e) => setMechanicName(e.target.value)} placeholder={t("maintenance.breakdowns.phMechanic")} />
            </div>
            <div className={styles.modalActions}>
              <button className={styles.secondaryBtn} onClick={() => setActionRow(null)}>{t("common.back")}</button>
              <button className={styles.dispatchBtn} onClick={runAction} disabled={actionLoading || !mechanicName.trim()}>
                <Send size={14} /> {actionLoading ? t("maintenance.breakdowns.dispatching") : t("maintenance.breakdowns.confirmDispatch")}
              </button>
            </div>
          </div>
        </div>
      )}

      {reassignLeg && (
        <LegAssignModal
          open={true}
          onClose={() => setReassignLeg(null)}
          leg={reassignLeg}
          onAssigned={handleLegReassigned}
        />
      )}

      {actionRow && actionType === "resolve" && (
        <div className={styles.overlay} onClick={() => setActionRow(null)}>
          <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
            <h2>{t("maintenance.breakdowns.modalResolveTitle")}</h2>
            <p className={styles.modalSub}>
              <Truck size={12} /> {actionRow.bus?.plateNumber} — {actionRow.location}
            </p>
            {actionError && <div className={styles.error}>{actionError}</div>}
            <div className={styles.field}>
              <label>{t("maintenance.breakdowns.modalNotes")}</label>
              <textarea value={resolveNotes} onChange={(e) => setResolveNotes(e.target.value)} rows={3} placeholder={t("maintenance.breakdowns.phNotes")} />
            </div>
            <div className={styles.field}>
              <label>{t("maintenance.breakdowns.modalCost")}</label>
              <input type="number" min="0" step="0.01" value={resolveCost} onChange={(e) => setResolveCost(e.target.value)} />
            </div>
            <div className={styles.modalActions}>
              <button className={styles.secondaryBtn} onClick={() => setActionRow(null)}>{t("common.back")}</button>
              <button className={styles.resolveBtn} onClick={runAction} disabled={actionLoading}>
                {actionLoading ? t("maintenance.breakdowns.resolving") : t("maintenance.breakdowns.confirmResolve")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
