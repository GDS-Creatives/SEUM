"use client";

import { useState, useEffect, useCallback, useRef, useMemo, Suspense } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Search, Calendar, Bus, UserRound, MapPin, Clock, AlertTriangle, RefreshCw, Plus, Sparkles, History, PencilLine, X } from "lucide-react";
import { useLanguage, formatDate } from "@/lib/i18n";
import { statusKey, statusColor, statusFallback } from "@/lib/tripStatus";
import LegAssignModal from "@/components/LegAssignModal";
import DriverCalendarView from "@/components/DriverCalendarView";
import DispatchPlanModal from "@/components/DispatchPlanModal";
import { useSocketEvent } from "@/components/SocketProvider";
import { rangeForView, groupLegsByBus, groupLegsByDay, timelinePosition, type DispatchViewMode } from "./viewUtils";
import {
  computeBoardConflictLegIds,
  countDispatchCounters,
  isValidIsoDate,
  matchesCounter,
  type CounterLeg,
  type DispatchBoardCounters,
  type DispatchBoardData,
  type DispatchCounterKey,
} from "@/services/dispatchBoard";
import styles from "./page.module.css";

const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000/api/v1";

type LegStatus = "scheduled" | "assigned" | "en_route" | "at_pickup" | "picked_up" | "delayed" | "completed" | "cancelled";
type NextStep = "en_route" | "at_pickup" | "picked_up" | "completed";

/** Statuses where a bus assigned to the leg is actively in use. */
const ACTIVE_LEG_STATUSES = new Set(["en_route", "at_pickup", "picked_up", "delayed"]);
const MAX_BUS_AVAILABILITY_DATES = 10;

// lib/tripStatus.ts predates the pickup milestones; keep the extra mappings local.
const EXTRA_STATUS_KEYS: Record<string, string> = {
  at_pickup: "trips.dispatch.statusAtPickup",
  picked_up: "trips.dispatch.statusPickedUp",
};
const EXTRA_STATUS_COLORS: Record<string, string> = {
  at_pickup: "#0ea5e9",
  picked_up: "#8b5cf6",
};

function legStatusKey(status: string): string {
  return EXTRA_STATUS_KEYS[status] || statusKey(status);
}

function legStatusColor(status: string): string {
  return EXTRA_STATUS_COLORS[status] || statusColor(status);
}

/**
 * The server stores a delayed leg's previous status in pre_delay_status so the
 * next transition can resume from where the leg was interrupted.
 */
function effectiveLegStatus(leg: { status: string; preDelayStatus?: string | null }): string {
  if (leg.status !== "delayed") return leg.status;
  return leg.preDelayStatus || "en_route";
}

function nextStepForStatus(status: string): NextStep | null {
  switch (status) {
    case "scheduled":
    case "assigned":
      return "en_route";
    case "en_route":
      return "at_pickup";
    case "at_pickup":
      return "picked_up";
    case "picked_up":
      return "completed";
    default:
      return null;
  }
}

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
  legType?: string | null; groupNo?: string | null; groupLeader?: string | null;
  pickupAt?: string | null;
  pickupPoint?: string | null;
  paxPlanned?: number | null;
  preDelayStatus?: string | null;
  cancelReason?: string | null;
  cancelledBy?: string | null;
  cancelledByName?: string | null;
  cancelledByType?: string | null;
  cancelledAt?: string | null;
  requiredVehicleCount: number | null; vehicleType: string | null;
  passengerCount: number; assignments: any[]; assignedBusCount: number;
  assignedDriverCount: number; totalCapacity: number; warnings: any[];
}

interface PendingChangeRequest {
  id: string;
  legId: string;
  legCode: string | null;
  tripId: string | null;
  tripNumber: string | null;
  status: string;
  requestedBy: string | null;
  requestedByName: string | null;
  requestedByType: string;
  reason: string | null;
  oldValues: Record<string, any>;
  newValues: Record<string, any>;
  changes?: any;
  decidedBy?: string | null;
  decidedByName?: string | null;
  decidedAt?: string | null;
  decisionNote?: string | null;
  createdAt: string | null;
}

interface AssignmentHistoryEntry {
  id: string;
  legId: string;
  assignmentId: string | null;
  action: string;
  busId: string | null;
  plateNumber: string | null;
  driverId: string | null;
  driverName: string | null;
  secondDriverId: string | null;
  secondDriverName: string | null;
  partnerVehicleId: string | null;
  partnerPlate: string | null;
  partnerDriverId: string | null;
  partnerDriverName: string | null;
  partnerCompanyName: string | null;
  reason: string | null;
  actorId: string | null;
  actorName: string | null;
  snapshot: any;
  createdAt: string | null;
}

interface ChangeFormState {
  legDate: string;
  departureTime: string;
  arrivalTime: string;
  paxPlanned: string;
  pickupPoint: string;
  origin: string;
  destination: string;
  reason: string;
}

const CHANGE_FIELD_DEFS: Array<{ key: keyof ChangeFormState; labelKey: string }> = [
  { key: "legDate", labelKey: "assignmentChanges.changeLegDate" },
  { key: "departureTime", labelKey: "assignmentChanges.changeDepartureTime" },
  { key: "arrivalTime", labelKey: "assignmentChanges.changeArrivalTime" },
  { key: "paxPlanned", labelKey: "assignmentChanges.changePaxPlanned" },
  { key: "pickupPoint", labelKey: "assignmentChanges.changePickupPoint" },
  { key: "origin", labelKey: "assignmentChanges.changeOrigin" },
  { key: "destination", labelKey: "assignmentChanges.changeDestination" },
];

function changeDisplayValue(key: string, value: any): string {
  if (value === null || value === undefined || value === "") return "—";
  if (key === "legDate") return String(value).slice(0, 10);
  if (key === "departureTime" || key === "arrivalTime") return String(value).slice(0, 5);
  return String(value);
}

function diffValues(oldValues: Record<string, any>, newValues: Record<string, any>) {
  const rows: Array<{ key: string; labelKey: string; oldText: string; newText: string }> = [];
  for (const def of CHANGE_FIELD_DEFS) {
    const oldVal = oldValues?.[def.key];
    const newVal = newValues?.[def.key];
    const a = oldVal === null || oldVal === undefined ? "" : String(oldVal);
    const b = newVal === null || newVal === undefined ? "" : String(newVal);
    if (a !== b) {
      rows.push({
        key: def.key,
        labelKey: def.labelKey,
        oldText: changeDisplayValue(def.key, oldVal),
        newText: changeDisplayValue(def.key, newVal),
      });
    }
  }
  return rows;
}

function historyActionLabelKey(action: string): string {
  switch (action) {
    case "assigned": return "assignmentChanges.actionAssigned";
    case "proposed": return "assignmentChanges.actionProposed";
    case "replaced": return "assignmentChanges.actionReplaced";
    case "approved": return "assignmentChanges.actionApproved";
    case "rejected": return "assignmentChanges.actionRejected";
    case "withdrawn": return "assignmentChanges.actionWithdrawn";
    case "cancelled": return "assignmentChanges.actionCancelled";
    case "removed": return "assignmentChanges.actionRemoved";
    case "updated": return "assignmentChanges.actionUpdated";
    case "change_requested": return "assignmentChanges.actionChangeRequested";
    case "change_request_accepted": return "assignmentChanges.actionChangeRequestAccepted";
    case "change_request_rejected": return "assignmentChanges.actionChangeRequestRejected";
    default: return "assignmentChanges.actionUpdated";
  }
}

function formatHistorySide(side: any): string {
  if (!side) return "";
  const parts: string[] = [];
  const bus = side.busPlate || side.partnerPlate;
  if (bus) parts.push(String(bus));
  if (side.driverName) {
    parts.push(side.secondDriverName ? `${side.driverName} + ${side.secondDriverName}` : String(side.driverName));
  } else if (side.secondDriverName) {
    parts.push(`+ ${side.secondDriverName}`);
  } else if (side.partnerDriverName) {
    parts.push(String(side.partnerDriverName));
  }
  return parts.join(" · ");
}

function historyEntrySummary(entry: AssignmentHistoryEntry): string | null {
  const snap = entry.snapshot;
  if (snap && (snap.old || snap.new)) {
    const oldText = formatHistorySide(snap.old)
      || (snap.old ? formatHistorySide({ driverName: entry.driverName, busPlate: entry.plateNumber }) : "");
    const newText = formatHistorySide(snap.new);
    if (oldText || newText) return `${oldText || "—"} → ${newText || "—"}`;
    const changeOld = snap.changes?.old;
    const changeNew = snap.changes?.new;
    if (changeOld && changeNew) {
      const rows = diffValues(changeOld, changeNew);
      if (rows.length > 0) {
        return rows.map((r) => `${r.oldText} → ${r.newText}`).join(", ");
      }
    }
  }
  const own = formatHistorySide({
    busPlate: entry.plateNumber,
    partnerPlate: entry.partnerPlate,
    driverName: entry.driverName,
    secondDriverName: entry.secondDriverName,
    partnerDriverName: entry.partnerDriverName,
  });
  if (own) return own;
  if (snap?.changes?.old && snap?.changes?.new) {
    const rows = diffValues(snap.changes.old, snap.changes.new);
    if (rows.length > 0) return rows.map((r) => `${r.oldText} → ${r.newText}`).join(", ");
  }
  return null;
}

interface PendingApproval {
  assignmentId: string;
  legId: string;
  legCode: string | null;
  tripId: string;
  tripNumber: string | null;
  legDate: string;
  departureTime: string | null;
  arrivalTime?: string | null;
  origin: string;
  destination: string;
  passengerCount: number;
  busId: string | null;
  plateNumber: string | null;
  capacitySeated: number;
  driverId: string | null;
  driverName: string | null;
  proposedBy: string | null;
  proposedByName: string | null;
  proposedAt: string | null;
  conflicts: string[];
}

function DailyDispatchPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const tripIdParam = searchParams?.get("tripId") || "";
  const legIdParam = searchParams?.get("legId") || "";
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
  const [busAvailabilityByDate, setBusAvailabilityByDate] = useState<Record<string, BusAvailability[]>>({});
  const [statusErrors, setStatusErrors] = useState<Record<string, string>>({});
  const [statusBusyId, setStatusBusyId] = useState<string | null>(null);
  const [paxEditLegId, setPaxEditLegId] = useState<string | null>(null);
  const [paxValue, setPaxValue] = useState("");
  const [cancelLegId, setCancelLegId] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [tripFilter, setTripFilter] = useState<{ tripId: string; legId: string | null; tripNumber: string | null; legCode: string | null } | null>(
    () => (tripIdParam ? { tripId: tripIdParam, legId: legIdParam || null, tripNumber: null, legCode: null } : null)
  );
  const [tripFilterError, setTripFilterError] = useState("");
  const [tripLookupDone, setTripLookupDone] = useState(!tripIdParam);
  const [viewMode, setViewMode] = useState<DispatchViewMode>("week");
  const [selectedDate, setSelectedDate] = useState(today);
  const [approvals, setApprovals] = useState<PendingApproval[]>([]);
  const [approvalsError, setApprovalsError] = useState("");
  const [approvalBusyId, setApprovalBusyId] = useState<string | null>(null);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [approvalActionErrors, setApprovalActionErrors] = useState<Record<string, string>>({});
  // D18: pending leg change requests, the request-change form and history panel.
  const [changeRequests, setChangeRequests] = useState<PendingChangeRequest[]>([]);
  const [changeRequestNotes, setChangeRequestNotes] = useState<Record<string, string>>({});
  const [changeRequestBusyId, setChangeRequestBusyId] = useState<string | null>(null);
  const [changeRequestErrors, setChangeRequestErrors] = useState<Record<string, string>>({});
  const [changeFormLeg, setChangeFormLeg] = useState<Leg | null>(null);
  const [changeForm, setChangeForm] = useState<ChangeFormState>({
    legDate: "", departureTime: "", arrivalTime: "", paxPlanned: "",
    pickupPoint: "", origin: "", destination: "", reason: "",
  });
  const [changeFormError, setChangeFormError] = useState("");
  const [changeFormBusy, setChangeFormBusy] = useState(false);
  const [historyLeg, setHistoryLeg] = useState<Leg | null>(null);
  const [historyEntries, setHistoryEntries] = useState<AssignmentHistoryEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  // D22: day counters, fleet stats and filters from the dispatch board.
  const [board, setBoard] = useState<DispatchBoardData | null>(null);
  const [counterFilter, setCounterFilter] = useState<DispatchCounterKey>("all");
  const [legTypeFilter, setLegTypeFilter] = useState("");
  const [cityFilter, setCityFilter] = useState("");
  const [agentFilter, setAgentFilter] = useState("");
  const legRequestSeq = useRef(0);
  const busRequestSeq = useRef(0);
  const tripLookupSeq = useRef(0);
  const boardRequestSeq = useRef(0);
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

  const tripFilterTripId = tripFilter?.tripId ?? "";

  const fetchApprovals = useCallback(async () => {
    try {
      const token = localStorage.getItem("seum_access_token");
      const res = await fetch(`${API}/operations/assignments/approvals`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json().catch(() => null);
      if (json?.success) {
        setApprovals(Array.isArray(json.data) ? json.data : []);
        setApprovalsError("");
        return;
      }
      if (res.status === 403) {
        setApprovals([]);
        setApprovalsError(json?.error?.message || t("trips.dispatch.approvalsForbidden"));
        return;
      }
      setApprovalsError(json?.error?.message || json?.message || t("trips.dispatch.approvalsLoadFailed"));
    } catch {
      // The approvals list is supplementary; a network failure must not block dispatch.
    }
  }, [t]);

  const fetchChangeRequests = useCallback(async () => {
    try {
      const token = localStorage.getItem("seum_access_token");
      const res = await fetch(`${API}/operations/change-requests?status=pending`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json().catch(() => null);
      if (json?.success && Array.isArray(json.data)) {
        setChangeRequests(json.data);
      } else if (res.status === 404) {
        // Older backend without D18 change requests: keep the page usable.
        setChangeRequests([]);
      } else {
        setChangeRequests([]);
      }
    } catch {
      // Change requests are supplementary; a network failure must not block dispatch.
    }
  }, []);

  const fetchLegs = useCallback(async () => {
    // When opened from a trip/leg link, wait until the trip lookup resolves the
    // leg's date so the first request already uses the right range.
    if (!tripLookupDone) return;
    // Date range changes can produce overlapping requests. Only the newest
    // response may update the table, otherwise an older request can overwrite
    // the result the user just asked for (10 Dec report, item 8).
    const seq = ++legRequestSeq.current;
    setLoading(true);
    try {
      const token = localStorage.getItem("seum_access_token");
      const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
      // D22: search is applied client-side over the loaded legs so group no,
      // driver names and plate numbers match even though the dispatch endpoint
      // only searches trip/leg serials and routes.
      if (statusFilter) params.set("status", statusFilter);
      if (dateFrom) params.set("startDate", dateFrom);
      if (dateTo) params.set("endDate", dateTo);
      // B29: filter by trip on the server so pagination and totals stay accurate.
      if (tripFilterTripId) params.set("tripId", tripFilterTripId);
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
    // D17: refresh pending approvals alongside the legs table.
    void fetchApprovals();
    // D18: refresh pending change requests alongside the legs table.
    void fetchChangeRequests();
  }, [page, pageSize, statusFilter, dateFrom, dateTo, tripLookupDone, tripFilterTripId, fetchApprovals, fetchChangeRequests]);

  // D22/B36: day counters, fleet stats and nearest days for the selected day.
  const fetchBoard = useCallback(async () => {
    const targetDate = isValidIsoDate(selectedDate)
      ? selectedDate
      : isValidIsoDate(dateFrom)
        ? dateFrom
        : new Date().toISOString().slice(0, 10);
    const seq = ++boardRequestSeq.current;
    try {
      const token = localStorage.getItem("seum_access_token");
      const res = await fetch(`${API}/dispatch-board?${new URLSearchParams({ date: targetDate })}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json().catch(() => null);
      if (seq !== boardRequestSeq.current) return;
      const data = json?.success ? json.data : null;
      if (
        data && typeof data === "object" && !Array.isArray(data)
        && Array.isArray(data.legs) && data.counters && data.stats
      ) {
        setBoard(data as DispatchBoardData);
      } else {
        setBoard(null);
      }
    } catch {
      // Board data is supplementary; a missing board must not break dispatch.
      if (seq === boardRequestSeq.current) setBoard(null);
    }
  }, [selectedDate, dateFrom]);

  useEffect(() => { void fetchBoard(); }, [fetchBoard]);

  // Bus availability is per calendar date (the endpoint ignores endDate), so
  // fetch each distinct leg date in view, capped to keep the request count bounded.
  const busDates = useMemo(() => {
    const dates = new Set<string>();
    for (const leg of legs) {
      const date = (leg.legDate || "").slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(date)) dates.add(date);
    }
    return Array.from(dates).sort().slice(0, MAX_BUS_AVAILABILITY_DATES);
  }, [legs]);
  const busDatesKey = busDates.join(",");

  const fetchBusAvailability = useCallback(async (dates: string[]) => {
    const seq = ++busRequestSeq.current;
    try {
      const token = localStorage.getItem("seum_access_token");
      const entries = await Promise.all(dates.map(async (date) => {
        const res = await fetch(`${API}/operations/buses/availability?${new URLSearchParams({ date })}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const json = await res.json().catch(() => null);
        return [date, json?.success && Array.isArray(json.data) ? (json.data as BusAvailability[]) : []] as const;
      }));
      if (seq !== busRequestSeq.current) return;
      setBusAvailabilityByDate(Object.fromEntries(entries));
    } catch {
      if (seq === busRequestSeq.current) setBusAvailabilityByDate({});
    }
  }, []);

  // B29: "Open in Dispatch" passes tripId and legId. Look the trip up so the
  // view opens on the leg's own date and filters the table to that trip.
  useEffect(() => {
    const seq = ++tripLookupSeq.current;
    if (!tripIdParam) {
      setTripFilter(null);
      setTripFilterError("");
      setTripLookupDone(true);
      return;
    }
    let cancelled = false;
    setTripLookupDone(false);
    setTripFilterError("");
    setTripFilter({ tripId: tripIdParam, legId: legIdParam || null, tripNumber: null, legCode: null });
    (async () => {
      const isStale = () => cancelled || seq !== tripLookupSeq.current;
      try {
        const token = localStorage.getItem("seum_access_token");
        const res = await fetch(`${API}/operations/trips/${encodeURIComponent(tripIdParam)}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const json = await res.json().catch(() => null);
        if (isStale()) return;
        if (!json?.success || !json.data) {
          setTripFilterError(t("trips.dispatch.tripNotFound"));
          return;
        }
        const payload = json.data;
        const trip = payload.trip || payload;
        const tripLegs: any[] = Array.isArray(trip.legs)
          ? trip.legs
          : Array.isArray(payload.legs) ? payload.legs : [];
        const targetLeg = legIdParam ? tripLegs.find((leg) => leg.id === legIdParam) : null;
        const openLeg = tripLegs.find((leg) => leg.status !== "completed" && leg.status !== "cancelled");
        const fallbackLeg = tripLegs[0];
        const rawDate = targetLeg?.legDate || openLeg?.legDate || fallbackLeg?.legDate || trip.scheduledDate;
        const targetDate = rawDate ? String(rawDate).slice(0, 10) : "";
        setTripFilter({
          tripId: tripIdParam,
          legId: legIdParam || null,
          tripNumber: trip.tripNumber || null,
          legCode: targetLeg?.legCode || null,
        });
        if (/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
          setSelectedDate(targetDate);
          const range = rangeForView(viewMode, targetDate);
          setDateFrom(range.startDate);
          setDateTo(range.endDate);
          setPage(1);
        }
      } catch {
        if (!isStale()) setTripFilterError(t("trips.dispatch.tripNotFound"));
      } finally {
        if (!isStale()) setTripLookupDone(true);
      }
    })();
    return () => { cancelled = true; };
    // Only the URL's trip/leg selection should trigger a lookup; changing the
    // view mode afterwards must not reset the dates back to the leg's date.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tripIdParam, legIdParam]);

  useEffect(() => { fetchLegs(); }, [fetchLegs]);
  useEffect(() => {
    if (!busDatesKey) {
      setBusAvailabilityByDate({});
      return;
    }
    fetchBusAvailability(busDatesKey.split(","));
  }, [busDatesKey, fetchBusAvailability]);

  function clearTripFilter() {
    tripLookupSeq.current += 1;
    setTripFilter(null);
    setTripFilterError("");
    setTripLookupDone(true);
    router.replace("/dashboard/trips/dispatch");
  }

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

  // D22: jump to the nearest earlier/later day that has legs (empty-day state).
  function jumpToDay(day: string) {
    if (!isValidIsoDate(day)) return;
    setSelectedDate(day);
    setDateFrom(day);
    setDateTo(day);
    setCounterFilter("all");
    setLegTypeFilter("");
    setCityFilter("");
    setAgentFilter("");
    setSearch("");
    setPage(1);
  }

  const handleSearch = () => { setPage(1); fetchLegs(); };

  const totalPages = Math.ceil(total / pageSize);

  const statusOptions: { value: LegStatus; label: string }[] = [
    { value: "scheduled", label: t("trips.dispatch.statusScheduled") },
    { value: "assigned", label: t("trips.dispatch.statusAssigned") },
    { value: "en_route", label: t("trips.dispatch.statusEnRoute") },
    { value: "at_pickup", label: t("trips.dispatch.statusAtPickup") },
    { value: "picked_up", label: t("trips.dispatch.statusPickedUp") },
    { value: "delayed", label: t("trips.dispatch.statusDelayed") },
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

  function clearStatusError(legId: string) {
    setStatusErrors((prev) => {
      if (!(legId in prev)) return prev;
      const next = { ...prev };
      delete next[legId];
      return next;
    });
  }

  async function setLegStatus(
    leg: Leg,
    nextStatus: LegStatus,
    extra?: { paxActual?: number; cancelReason?: string }
  ): Promise<boolean> {
    clearStatusError(leg.id);
    setStatusBusyId(leg.id);
    try {
      const token = localStorage.getItem("seum_access_token");
      const res = await fetch(`${API}/operations/trip-legs/${leg.id}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ status: nextStatus, ...(extra || {}) }),
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.success) {
        setLegs((prev) => prev.map((l) => l.id === leg.id ? (json.data || { ...l, status: nextStatus }) : l));
        void fetchBoard();
        return true;
      }
      const message =
        json?.error?.message || json?.message || t("trips.dispatch.statusUpdateFailed");
      setStatusErrors((prev) => ({ ...prev, [leg.id]: message }));
      return false;
    } catch {
      setStatusErrors((prev) => ({ ...prev, [leg.id]: t("trips.dispatch.statusUpdateFailed") }));
      return false;
    } finally {
      setStatusBusyId(null);
    }
  }

  function startPaxEdit(leg: Leg) {
    clearStatusError(leg.id);
    setCancelLegId(null);
    setCancelReason("");
    setPaxEditLegId(leg.id);
    setPaxValue(leg.passengerCount > 0 ? String(leg.passengerCount) : "");
  }

  async function submitPax(leg: Leg) {
    const trimmed = paxValue.trim();
    const pax = Number(trimmed);
    if (!trimmed || !Number.isInteger(pax) || pax < 0 || pax > 10000) {
      setStatusErrors((prev) => ({ ...prev, [leg.id]: t("trips.dispatch.paxActualInvalid") }));
      return;
    }
    const ok = await setLegStatus(leg, "picked_up", { paxActual: pax });
    if (ok) {
      setPaxEditLegId(null);
      setPaxValue("");
    }
  }

  function startCancelEdit(leg: Leg) {
    clearStatusError(leg.id);
    setPaxEditLegId(null);
    setPaxValue("");
    setCancelLegId(leg.id);
    setCancelReason("");
  }

  async function submitCancel(leg: Leg) {
    const reason = cancelReason.trim();
    if (reason.length < 3) return;
    const ok = await setLegStatus(leg, "cancelled", { cancelReason: reason });
    if (ok) {
      setCancelLegId(null);
      setCancelReason("");
    }
  }

  async function approveProposal(approval: PendingApproval) {
    setApprovalBusyId(approval.assignmentId);
    setApprovalActionErrors((prev) => {
      const next = { ...prev };
      delete next[approval.assignmentId];
      return next;
    });
    try {
      const token = localStorage.getItem("seum_access_token");
      const res = await fetch(`${API}/operations/assignments/${encodeURIComponent(approval.assignmentId)}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({}),
      });
      const json = await res.json().catch(() => null);
      if (json?.success) {
        await Promise.all([fetchLegs(), fetchApprovals(), fetchBoard()]);
      } else {
        setApprovalActionErrors((prev) => ({
          ...prev,
          [approval.assignmentId]: json?.error?.message || json?.message || t("trips.dispatch.approveFailed"),
        }));
      }
    } catch {
      setApprovalActionErrors((prev) => ({
        ...prev,
        [approval.assignmentId]: t("trips.dispatch.networkError"),
      }));
    } finally {
      setApprovalBusyId(null);
    }
  }

  async function rejectProposal(approval: PendingApproval) {
    const reason = rejectReason.trim();
    if (!reason) return;
    setApprovalBusyId(approval.assignmentId);
    setApprovalActionErrors((prev) => {
      const next = { ...prev };
      delete next[approval.assignmentId];
      return next;
    });
    try {
      const token = localStorage.getItem("seum_access_token");
      const res = await fetch(`${API}/operations/assignments/${encodeURIComponent(approval.assignmentId)}/reject`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ reason }),
      });
      const json = await res.json().catch(() => null);
      if (json?.success) {
        setRejectingId(null);
        setRejectReason("");
        await Promise.all([fetchLegs(), fetchApprovals(), fetchBoard()]);
      } else {
        setApprovalActionErrors((prev) => ({
          ...prev,
          [approval.assignmentId]: json?.error?.message || json?.message || t("trips.dispatch.rejectFailed"),
        }));
      }
    } catch {
      setApprovalActionErrors((prev) => ({
        ...prev,
        [approval.assignmentId]: t("trips.dispatch.networkError"),
      }));
    } finally {
      setApprovalBusyId(null);
    }
  }

  function legChangeBase(leg: Leg) {
    return {
      legDate: leg.legDate ? String(leg.legDate).slice(0, 10) : null,
      departureTime: leg.departureTime ? String(leg.departureTime).slice(0, 5) : null,
      arrivalTime: leg.arrivalTime ? String(leg.arrivalTime).slice(0, 5) : null,
      paxPlanned: leg.paxPlanned !== null && leg.paxPlanned !== undefined ? Number(leg.paxPlanned) : null,
      pickupPoint: leg.pickupPoint ?? null,
      origin: leg.origin ?? null,
      destination: leg.destination ?? null,
    };
  }

  function buildChangePayload(leg: Leg, form: ChangeFormState) {
    const oldValues = legChangeBase(leg);
    const changes: Record<string, any> = {};
    if (form.legDate && form.legDate !== oldValues.legDate) changes.legDate = form.legDate;
    if (form.departureTime && form.departureTime !== oldValues.departureTime) {
      changes.departureTime = form.departureTime;
    }
    const arrival = form.arrivalTime ? form.arrivalTime : null;
    if (arrival !== oldValues.arrivalTime) changes.arrivalTime = arrival;
    if (form.paxPlanned.trim() !== "") {
      const pax = Number(form.paxPlanned);
      if (Number.isFinite(pax) && pax >= 1
        && pax !== (oldValues.paxPlanned === null ? null : Number(oldValues.paxPlanned))) {
        changes.paxPlanned = Math.trunc(pax);
      }
    }
    const pickup = form.pickupPoint.trim() || null;
    if (pickup !== oldValues.pickupPoint) changes.pickupPoint = pickup;
    const origin = form.origin.trim();
    if (origin && origin !== oldValues.origin) changes.origin = origin;
    const destination = form.destination.trim();
    if (destination && destination !== oldValues.destination) changes.destination = destination;
    return { changes, oldValues, newValues: { ...oldValues, ...changes } };
  }

  async function openHistory(leg: Leg) {
    setHistoryLeg(leg);
    setHistoryEntries([]);
    setHistoryError("");
    setHistoryLoading(true);
    try {
      const token = localStorage.getItem("seum_access_token");
      const res = await fetch(`${API}/operations/legs/${leg.id}/history`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json().catch(() => null);
      if (json?.success && Array.isArray(json.data)) {
        setHistoryEntries(json.data);
      } else {
        setHistoryError(json?.error?.message || t("assignmentChanges.historyLoadFailed"));
      }
    } catch {
      setHistoryError(t("assignmentChanges.historyLoadFailed"));
    } finally {
      setHistoryLoading(false);
    }
  }

  function openChangeRequest(leg: Leg) {
    setChangeFormError("");
    setChangeForm({
      legDate: leg.legDate ? String(leg.legDate).slice(0, 10) : "",
      departureTime: leg.departureTime ? String(leg.departureTime).slice(0, 5) : "",
      arrivalTime: leg.arrivalTime ? String(leg.arrivalTime).slice(0, 5) : "",
      paxPlanned: leg.paxPlanned !== null && leg.paxPlanned !== undefined ? String(leg.paxPlanned) : "",
      pickupPoint: leg.pickupPoint || "",
      origin: leg.origin || "",
      destination: leg.destination || "",
      reason: "",
    });
    setChangeFormLeg(leg);
  }

  async function submitChangeRequest(e: React.FormEvent) {
    e.preventDefault();
    if (!changeFormLeg) return;
    setChangeFormError("");
    const { changes } = buildChangePayload(changeFormLeg, changeForm);
    if (Object.keys(changes).length === 0) {
      setChangeFormError(t("assignmentChanges.noChangesSelected"));
      return;
    }
    setChangeFormBusy(true);
    try {
      const token = localStorage.getItem("seum_access_token");
      const res = await fetch(`${API}/operations/legs/${changeFormLeg.id}/change-requests`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ changes, reason: changeForm.reason.trim() || undefined }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        setChangeFormError(json?.error?.message || json?.message || t("assignmentChanges.requestChangeFailed"));
        return;
      }
      setChangeFormLeg(null);
      await Promise.all([fetchLegs(), fetchChangeRequests()]);
    } catch {
      setChangeFormError(t("assignmentChanges.requestChangeFailed"));
    } finally {
      setChangeFormBusy(false);
    }
  }

  async function decideChangeRequest(req: PendingChangeRequest, decision: "accept" | "reject") {
    setChangeRequestBusyId(req.id);
    setChangeRequestErrors((prev) => {
      const next = { ...prev };
      delete next[req.id];
      return next;
    });
    try {
      const token = localStorage.getItem("seum_access_token");
      const note = (changeRequestNotes[req.id] || "").trim();
      const res = await fetch(`${API}/operations/change-requests/${encodeURIComponent(req.id)}/${decision}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(note ? { decisionNote: note } : {}),
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.success) {
        setChangeRequestNotes((prev) => {
          const next = { ...prev };
          delete next[req.id];
          return next;
        });
        await Promise.all([fetchLegs(), fetchChangeRequests(), fetchBoard()]);
      } else {
        setChangeRequestErrors((prev) => ({
          ...prev,
          [req.id]: json?.error?.message || json?.message
            || t(decision === "accept" ? "assignmentChanges.acceptFailed" : "assignmentChanges.rejectFailed"),
        }));
      }
    } catch {
      setChangeRequestErrors((prev) => ({
        ...prev,
        [req.id]: t("trips.dispatch.networkError"),
      }));
    } finally {
      setChangeRequestBusyId(null);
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
          : status === "in_use" ? "inUse"
            : status;
    return `trips.dispatch.${key}`;
  }

  function busStatusColor(status: string): string {
    return status === "available" ? "#10b981"
      : status === "busy" ? "#f59e0b"
        : status === "in_use" ? "#f59e0b"
          : status === "in_maintenance" ? "#ef4444"
            : status === "out_of_service" ? "#6b7280"
              : status === "document_expired" ? "#f97316"
                : "#6b7280";
  }

  function busAvailabilityFor(leg: Leg, assignment: any): BusAvailability | undefined {
    const date = (leg.legDate || "").slice(0, 10);
    const list = busAvailabilityByDate[date] || [];
    return list.find((b) => b.id === assignment.busId || (assignment.plateNumber && b.plateNumber === assignment.plateNumber));
  }

  function legBusList(leg: Leg) {
    if (leg.assignedBusCount === 0) return <span className={styles.muted}>{t("trips.dispatch.unassigned")}</span>;
    const legInUse = ACTIVE_LEG_STATUSES.has(leg.status);
    return (
      <div style={{ fontSize: 11, lineHeight: 1.4 }}>
        {leg.assignments.map((a: any) => {
          const busAvail = busAvailabilityFor(leg, a);
          // A scheduled leg's own bus is reported busy against this leg; do not
          // show "Busy" for the leg's own reservation.
          const ownReservation = busAvail?.status === "busy"
            && !!leg.legCode
            && busAvail.conflictingLeg === leg.legCode;
          const displayStatus = legInUse ? "in_use" : ownReservation ? "available" : busAvail?.status;
          const statusLabel = displayStatus ? t(busStatusKey(displayStatus)) : "";
          const statusColor = displayStatus ? busStatusColor(displayStatus) : "#6b7280";
          const conflict = busAvail?.conflictingLeg && busAvail.conflictingLeg !== leg.legCode
            ? busAvail.conflictingLeg
            : null;
          return (
            <div key={a.id} className={styles.busChip}>
              {a.plateNumber || a.busId}
              {displayStatus && <span style={{ marginLeft: 6, fontSize: 10, color: statusColor }}>{statusLabel}</span>}
              {a.driverName
                ? ` · ${a.driverName}${a.secondDriverName ? ` + ${a.secondDriverName}` : ""}`
                : (a.secondDriverName ? ` · ${a.secondDriverName}` : "")}
              {a.approvalStatus === "proposed" && (
                <span className={styles.proposedChip}>{t("trips.dispatch.proposed")}</span>
              )}
              {/* D27: driver receipt state shown for each assigned driver. */}
              {a.driverReceivedAt ? (
                <span
                  className={styles.receivedChip}
                  data-receipt="primary"
                  title={new Date(a.driverReceivedAt).toLocaleString()}
                >
                  {t("trips.dispatch.received")}
                </span>
              ) : (
                <span className={styles.notReceivedChip} data-receipt="primary">{t("trips.dispatch.notReceived")}</span>
              )}
              {/* Review fix 4: the second driver confirms receipt separately. */}
              {a.secondDriverId && (
                a.secondDriverReceivedAt ? (
                  <span
                    className={styles.receivedChip}
                    data-receipt="second"
                    title={new Date(a.secondDriverReceivedAt).toLocaleString()}
                  >
                    {t("trips.dispatch.received")}
                  </span>
                ) : (
                  <span className={styles.notReceivedChip} data-receipt="second">
                    {t("trips.dispatch.notReceived")}
                  </span>
                )
              )}
              {conflict && <span style={{ marginLeft: 6, fontSize: 10, color: "#f59e0b" }} title={conflict}>⚠ {t("trips.dispatch.busyWith").replace("{{leg}}", conflict)}</span>}
            </div>
          );
        })}
      </div>
    );
  }

  function cancelledByLine(leg: Leg) {
    const hasAttribution = Boolean(leg.cancelledBy || leg.cancelledByName || leg.cancelledByType);
    if (hasAttribution) {
      const typeLabel = t(
        leg.cancelledByType === "agent"
          ? "assignmentChanges.cancelledByAgent"
          : "assignmentChanges.cancelledByCompany",
      );
      return t("assignmentChanges.cancelledBy")
        .replace("{name}", leg.cancelledByName || leg.cancelledBy || "—")
        .replace("{type}", typeLabel)
        .replace("{reason}", leg.cancelReason || "—");
    }
    if (leg.cancelReason) {
      return t("assignmentChanges.cancelledByUnknown").replace("{reason}", leg.cancelReason);
    }
    return null;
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

  // D22: enrich the loaded dispatch legs with board metadata (group no, leg type,
  // exact start/end timing) so day counters and filters use the same rules as the
  // backend board and always match the visible list.
  const boardLegById = useMemo(() => {
    const map = new Map<string, any>();
    for (const boardLeg of board?.legs || []) map.set(boardLeg.legId, boardLeg);
    return map;
  }, [board]);

  const enrichedLegs = useMemo(() => legs.map((leg) => {
    const boardLeg = boardLegById.get(leg.id);
    return {
      ...leg,
      legType: leg.legType ?? boardLeg?.legType ?? leg.routeType ?? null,
      groupNo: leg.groupNo ?? boardLeg?.groupNo ?? null,
      startAt: boardLeg?.startAt ?? null,
      endAt: boardLeg?.endAt ?? null,
    };
  }), [legs, boardLegById]);

  const conflictIds = useMemo(
    () => computeBoardConflictLegIds(enrichedLegs as unknown as CounterLeg[]),
    [enrichedLegs],
  );

  const tripScopedLegs = useMemo(
    () => (tripFilter ? enrichedLegs.filter((leg) => leg.tripId === tripFilter.tripId) : enrichedLegs),
    [enrichedLegs, tripFilter],
  );

  const legTypeOptions = useMemo(() => {
    const set = new Set<string>();
    for (const leg of tripScopedLegs) {
      const type = (leg.legType || "").trim();
      if (type) set.add(type);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [tripScopedLegs]);

  const cityOptions = useMemo(() => {
    const set = new Set<string>();
    for (const leg of tripScopedLegs) {
      if (leg.origin) set.add(leg.origin);
      if (leg.destination) set.add(leg.destination);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [tripScopedLegs]);

  const agentOptions = useMemo(() => {
    const set = new Set<string>();
    for (const leg of tripScopedLegs) {
      if (leg.agentName) set.add(leg.agentName);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [tripScopedLegs]);

  const searchTerm = search.trim().toLowerCase();
  // Counter universe = every active list filter except the counter itself, so
  // each counter equals the number of rows shown when that counter is clicked.
  const counterUniverse = useMemo(() => tripScopedLegs.filter((leg) => {
    if (statusFilter && leg.status !== statusFilter) return false;
    if (legTypeFilter && (leg.legType || "") !== legTypeFilter) return false;
    if (cityFilter && leg.origin !== cityFilter && leg.destination !== cityFilter) return false;
    if (agentFilter && (leg.agentName || "") !== agentFilter) return false;
    if (searchTerm) {
      const assignments = leg.assignments || [];
      const haystack = [
        leg.legCode,
        leg.tripNumber,
        leg.tripTitle,
        leg.groupNo,
        leg.groupLeader,
        leg.agentName,
        leg.origin,
        leg.destination,
        ...assignments.flatMap((a: any) => [
          a.driverName, a.secondDriverName, a.partnerDriverName,
          a.plateNumber, a.partnerPlate, a.partnerCompanyName,
        ]),
      ].filter(Boolean).join(" ").toLowerCase();
      if (!haystack.includes(searchTerm)) return false;
    }
    return true;
  }), [tripScopedLegs, statusFilter, legTypeFilter, cityFilter, agentFilter, searchTerm]);

  const counters = useMemo(
    () => countDispatchCounters(counterUniverse as unknown as CounterLeg[], conflictIds),
    [counterUniverse, conflictIds],
  );

  const visibleLegs = useMemo(
    () => (counterFilter === "all"
      ? counterUniverse
      : counterUniverse.filter((leg) => matchesCounter(leg as unknown as CounterLeg, counterFilter, conflictIds))),
    [counterUniverse, counterFilter, conflictIds],
  );

  const boardStats = board?.stats || null;
  const prevNearest = board?.nearestDays?.previous || null;
  const nextNearest = board?.nearestDays?.next || null;
  const counterDefs: Array<{ key: DispatchCounterKey; label: string; count: number }> = [
    { key: "all", label: t("dispatchBoard.counterAll"), count: counters.all },
    { key: "unassigned", label: t("dispatchBoard.counterUnassigned"), count: counters.unassigned },
    { key: "partly", label: t("dispatchBoard.counterPartly"), count: counters.partly },
    { key: "waitingApproval", label: t("dispatchBoard.counterWaitingApproval"), count: counters.waitingApproval },
    { key: "conflicts", label: t("dispatchBoard.counterConflicts"), count: counters.conflicts },
    { key: "inProgress", label: t("dispatchBoard.counterInProgress"), count: counters.inProgress },
    { key: "completed", label: t("dispatchBoard.counterCompleted"), count: counters.completed },
  ];

  const isLegHighlighted = (leg: { id: string; tripId: string }): boolean => {
    if (!tripFilter) return false;
    return tripFilter.legId ? leg.id === tripFilter.legId : leg.tripId === tripFilter.tripId;
  };
  const busGroups = groupLegsByBus(viewMode === "day" ? visibleLegs.filter((leg) => leg.legDate === dateFrom) : visibleLegs);
  const dayGroups = groupLegsByDay(visibleLegs);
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
          const firstLeg = busLegs[0];
          const assignment = firstLeg?.assignments?.find((a: any) => a.busId === busId);
          const availability = firstLeg ? busAvailabilityFor(firstLeg, { busId, plateNumber: assignment?.plateNumber }) : undefined;
          const busInUse = busLegs.some((leg) => ACTIVE_LEG_STATUSES.has(leg.status));
          const ownLegCodes = new Set(busLegs.map((leg) => leg.legCode).filter(Boolean));
          const ownReservation = availability?.status === "busy"
            && !!availability.conflictingLeg
            && ownLegCodes.has(availability.conflictingLeg);
          const displayStatus = busInUse ? "in_use" : ownReservation ? "available" : availability?.status;
          const plate = assignment?.plateNumber || availability?.plateNumber || (busId === "unassigned" ? t("trips.dispatch.unassigned") : busId);
          return (
            <div key={busId} className={styles.timelineBus}>
              <div className={styles.timelineBusHeader}>
                <span>{plate}</span>
                <span className={styles.timelineBusMeta}>
                  {availability?.vehicleType || ""} {displayStatus ? `· ${t(busStatusKey(displayStatus))}` : ""} · {busLegs.length} {t("trips.dispatch.legsSummary")}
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
                  const highlighted = isLegHighlighted(leg);
                  return (
                    <div
                      key={leg.id}
                      className={`${styles.timelineLeg} ${highlighted ? styles.timelineLegHighlight : ""}`}
                      data-highlighted={highlighted ? "true" : undefined}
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
            {(dayGroups.get(date) || []).map((leg) => {
              const highlighted = isLegHighlighted(leg);
              return (
              <div
                key={leg.id}
                className={`${styles.monthLeg} ${highlighted ? styles.monthLegHighlight : ""}`}
                data-highlighted={highlighted ? "true" : undefined}
                style={{ borderLeft: `3px solid ${legStatusColor(leg.status)}` }}
                onClick={() => router.push(`/dashboard/trips/${leg.tripId}`)}
                title={`${leg.origin} → ${leg.destination}`}
              >
                <span className={styles.monthLegTime}>
                  {leg.departureTime?.slice(0, 5) || "—"}{leg.arrivalTime ? `–${leg.arrivalTime.slice(0, 5)}` : ""} · {leg.legCode || `S${leg.legNo}`}
                </span>
                <span className={styles.monthLegRoute}>{leg.tripNumber} · {leg.origin} → {leg.destination}</span>
              </div>
              );
            })}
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
          <button className={styles.secondaryBtn} onClick={() => { setSelectedDate(today); setDateFrom(today); setDateTo(today); setPage(1); fetchLegs(); }}>
            <Calendar size={12} /> {t("trips.dispatch.today")}
          </button>
          <button className={styles.secondaryBtn} onClick={() => { setSelectedDate(today); setDateFrom(today); setDateTo(twoDaysLater); setPage(1); fetchLegs(); }}>
            <Calendar size={12} /> {t("trips.dispatch.today")} +2
          </button>
          <button className={styles.refreshBtn} onClick={() => { void fetchLegs(); void fetchBoard(); }} disabled={loading}>
            <RefreshCw size={12} />
          </button>
          <Link
            href={`/dashboard/trips/dispatch/board?date=${encodeURIComponent(selectedDate)}`}
            className={styles.secondaryBtn}
          >
            {t("dispatchBoard.openBoard")}
          </Link>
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

      {boardStats && (
        <div className={styles.statsBar} data-testid="dispatch-stats">
          {viewMode !== "day" && (
            <span className={styles.statsNote} data-testid="stats-day-label">
              {t("dispatchBoard.statsForDay").replace(
                "{date}",
                formatDate(`${isValidIsoDate(selectedDate) ? selectedDate : dateFrom}T12:00:00Z`, lang),
              )}
            </span>
          )}
          <span className={styles.statChip}>
            {t("dispatchBoard.statsFreeVehicles")
              .replace("{free}", String(boardStats.freeVehicles))
              .replace("{total}", String(boardStats.totalVehicles))}
          </span>
          <span className={styles.statChip}>
            {t("dispatchBoard.statsFreeDrivers")
              .replace("{free}", String(boardStats.freeDrivers))
              .replace("{total}", String(boardStats.totalDrivers))}
          </span>
          {(boardStats.shortVehicles > 0 || boardStats.shortDrivers > 0) && (
            <span className={styles.statShortfall}>
              {t("dispatchBoard.statsShortfall")
                .replace("{vehicles}", String(boardStats.shortVehicles))
                .replace("{drivers}", String(boardStats.shortDrivers))}
            </span>
          )}
        </div>
      )}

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
        <div className={styles.statusWrap}>
          <label className={styles.controlLabel}>{t("dispatchBoard.filterLegType")}</label>
          <select
            aria-label={t("dispatchBoard.filterLegType")}
            value={legTypeFilter}
            onChange={(e) => { setLegTypeFilter(e.target.value); setPage(1); }}
          >
            <option value="">{t("dispatchBoard.allLegTypes")}</option>
            {legTypeOptions.map((type) => (
              <option key={type} value={type}>{type}</option>
            ))}
          </select>
        </div>
        <div className={styles.statusWrap}>
          <label className={styles.controlLabel}>{t("dispatchBoard.filterCity")}</label>
          <select
            aria-label={t("dispatchBoard.filterCity")}
            value={cityFilter}
            onChange={(e) => { setCityFilter(e.target.value); setPage(1); }}
          >
            <option value="">{t("dispatchBoard.allCities")}</option>
            {cityOptions.map((city) => (
              <option key={city} value={city}>{city}</option>
            ))}
          </select>
        </div>
        <div className={styles.statusWrap}>
          <label className={styles.controlLabel}>{t("dispatchBoard.filterAgent")}</label>
          <select
            aria-label={t("dispatchBoard.filterAgent")}
            value={agentFilter}
            onChange={(e) => { setAgentFilter(e.target.value); setPage(1); }}
          >
            <option value="">{t("dispatchBoard.allAgents")}</option>
            {agentOptions.map((agent) => (
              <option key={agent} value={agent}>{agent}</option>
            ))}
          </select>
        </div>
        <div className={styles.searchWrap}>
          <Search size={13} className={styles.searchIcon} />
          <input className={styles.searchInput} placeholder={t("dispatchBoard.searchPh")} value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }} onKeyDown={(e) => e.key === "Enter" && handleSearch()} />
          <button className={styles.searchBtn} onClick={handleSearch} disabled={loading}>
            {t("common.search") || "Search"}
          </button>
        </div>
      </div>

      <div className={styles.countersRow} role="group" aria-label={t("dispatchBoard.countersLabel")}>
        {counterDefs.map((counter) => (
          <button
            key={counter.key}
            type="button"
            className={`${styles.counterChip} ${counterFilter === counter.key ? styles.counterChipActive : ""}`}
            aria-pressed={counterFilter === counter.key}
            aria-label={`${counter.label}: ${counter.count}`}
            onClick={() => { setCounterFilter(counter.key); setPage(1); }}
          >
            <span>{counter.label}</span>
            <span className={styles.counterCount}>{counter.count}</span>
          </button>
        ))}
      </div>

      {!loading && legs.length === 0 && (prevNearest || nextNearest) && (
        <div className={styles.nearestDays} data-testid="nearest-days">
          <span className={styles.nearestLabel}>{t("dispatchBoard.emptyDayHint")}</span>
          {prevNearest && (
            <button type="button" className={styles.nearestBtn} onClick={() => jumpToDay(prevNearest)}>
              {t("dispatchBoard.nearestPrevious").replace("{date}", formatDate(`${prevNearest}T12:00:00Z`, lang))}
            </button>
          )}
          {nextNearest && (
            <button type="button" className={styles.nearestBtn} onClick={() => jumpToDay(nextNearest)}>
              {t("dispatchBoard.nearestNext").replace("{date}", formatDate(`${nextNearest}T12:00:00Z`, lang))}
            </button>
          )}
        </div>
      )}

      {tripFilter && (
        <div className={styles.filterBanner} role="status">
          <span className={styles.filterText}>
            {t("trips.dispatch.tripFilter").replace("{{trip}}", tripFilter.tripNumber || tripFilter.tripId)}
          </span>
          {tripFilter.legCode && (
            <span className={styles.filterChip}>
              {t("trips.dispatch.legFilter").replace("{{leg}}", tripFilter.legCode)}
            </span>
          )}
          {tripFilterError && <span className={styles.filterError}>{tripFilterError}</span>}
          <button type="button" className={styles.filterClearBtn} onClick={clearTripFilter}>
            {t("trips.dispatch.clearFilter")}
          </button>
        </div>
      )}

      {/* D18: pending leg change requests (old vs new values side by side) */}
      {changeRequests.length > 0 && (
        <section
          className={styles.changeRequestsCard}
          aria-label={t("assignmentChanges.pendingChangeRequests").replace("{n}", String(changeRequests.length))}
        >
          <h2 className={styles.approvalsHeader}>
            {t("assignmentChanges.pendingChangeRequests").replace("{n}", String(changeRequests.length))}
          </h2>
          <div className={styles.changeRequestsList}>
            {changeRequests.map((req) => {
              const busy = changeRequestBusyId === req.id;
              const diff = diffValues(req.oldValues, req.newValues);
              return (
                <div key={req.id} className={styles.changeRequestRow} data-change-request-id={req.id}>
                  <div className={styles.changeRequestMain}>
                    <div className={styles.changeRequestTitle}>
                      <span className={styles.approvalLeg}>{req.legCode || req.legId}</span>
                      <span>{req.tripNumber || "—"}</span>
                      <span className={styles.muted}>
                        {t("assignmentChanges.requestedBy").replace("{name}", req.requestedByName || req.requestedBy || "—")}
                        {req.createdAt ? ` · ${new Date(req.createdAt).toLocaleString()}` : ""}
                      </span>
                    </div>
                    <table className={styles.changeCompare}>
                      <thead>
                        <tr>
                          <th />
                          <th>{t("assignmentChanges.oldValue")}</th>
                          <th>{t("assignmentChanges.newValue")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {diff.map((row) => (
                          <tr key={row.key}>
                            <td>{t(row.labelKey)}</td>
                            <td>{row.oldText}</td>
                            <td>{row.newText}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {req.reason && (
                      <div className={styles.changeRequestReason}>
                        {t("assignmentChanges.reason")}: {req.reason}
                      </div>
                    )}
                  </div>
                  <div className={styles.changeRequestActions}>
                    <input
                      type="text"
                      className={styles.inlineInput}
                      aria-label={t("assignmentChanges.decisionNotePlaceholder")}
                      placeholder={t("assignmentChanges.decisionNotePlaceholder")}
                      value={changeRequestNotes[req.id] || ""}
                      onChange={(e) => setChangeRequestNotes((prev) => ({ ...prev, [req.id]: e.target.value }))}
                      disabled={busy}
                    />
                    <button
                      type="button"
                      className={styles.approveBtn}
                      disabled={busy}
                      onClick={() => decideChangeRequest(req, "accept")}
                    >
                      {t("assignmentChanges.accept")}
                    </button>
                    <button
                      type="button"
                      className={styles.rejectBtn}
                      disabled={busy}
                      onClick={() => decideChangeRequest(req, "reject")}
                    >
                      {t("assignmentChanges.reject")}
                    </button>
                  </div>
                  {changeRequestErrors[req.id] && (
                    <div className={styles.statusError} role="alert">{changeRequestErrors[req.id]}</div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* D17: pending assignment approvals (proposed assignments) */}
      {approvalsError && (
        <div className={styles.approvalsError} role="status">{approvalsError}</div>
      )}
      {approvals.length > 0 && (
        <section className={styles.approvalsCard} aria-label={t("trips.dispatch.pendingApprovals").replace("{{n}}", String(approvals.length))}>
          <h2 className={styles.approvalsHeader}>
            {t("trips.dispatch.pendingApprovals").replace("{{n}}", String(approvals.length))}
          </h2>
          <div className={styles.approvalsList}>
            {approvals.map((approval) => {
              const busy = approvalBusyId === approval.assignmentId;
              return (
                <div key={approval.assignmentId} className={styles.approvalRow} data-approval-id={approval.assignmentId}>
                  <div className={styles.approvalMain}>
                    <span className={styles.approvalLeg}>{approval.legCode || approval.legId}</span>
                    <span>{approval.tripNumber || "—"}</span>
                    <span>{approval.legDate}{approval.departureTime ? ` ${approval.departureTime}` : ""}</span>
                    <span>{approval.origin} → {approval.destination}</span>
                    <span>{approval.plateNumber || approval.busId} · {approval.driverName || "—"}</span>
                    <span className={styles.muted}>
                      {t("trips.dispatch.proposedBy").replace("{{name}}", approval.proposedByName || approval.proposedBy || "—")}
                      {approval.proposedAt ? ` · ${new Date(approval.proposedAt).toLocaleString()}` : ""}
                    </span>
                  </div>
                  {approval.conflicts && approval.conflicts.length > 0 && (
                    <ul className={styles.approvalConflicts}>
                      {approval.conflicts.map((conflict, index) => (
                        <li key={index}>{conflict}</li>
                      ))}
                    </ul>
                  )}
                  <div className={styles.approvalActions}>
                    <button
                      type="button"
                      className={styles.approveBtn}
                      disabled={busy}
                      onClick={() => approveProposal(approval)}
                    >
                      {t("trips.dispatch.approve")}
                    </button>
                    {rejectingId === approval.assignmentId ? (
                      <div className={styles.inlineEditor}>
                        <input
                          type="text"
                          className={styles.inlineInput}
                          aria-label={t("trips.dispatch.rejectReasonPh")}
                          placeholder={t("trips.dispatch.rejectReasonPh")}
                          value={rejectReason}
                          onChange={(e) => setRejectReason(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && rejectReason.trim().length >= 1) rejectProposal(approval);
                            if (e.key === "Escape") { setRejectingId(null); setRejectReason(""); }
                          }}
                          disabled={busy}
                        />
                        <button
                          type="button"
                          className={styles.rejectConfirmBtn}
                          disabled={busy || rejectReason.trim().length < 1}
                          onClick={() => rejectProposal(approval)}
                        >
                          {t("trips.dispatch.confirmReject")}
                        </button>
                        <button
                          type="button"
                          className={styles.statusBtn}
                          disabled={busy}
                          onClick={() => { setRejectingId(null); setRejectReason(""); }}
                        >
                          {t("trips.dispatch.cancelAction")}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className={styles.rejectBtn}
                        disabled={busy}
                        onClick={() => { setRejectingId(approval.assignmentId); setRejectReason(""); }}
                      >
                        {t("trips.dispatch.reject")}
                      </button>
                    )}
                  </div>
                  {approvalActionErrors[approval.assignmentId] && (
                    <div className={styles.statusError} role="alert">{approvalActionErrors[approval.assignmentId]}</div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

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
            ) : visibleLegs.length === 0 ? (
              <tr><td colSpan={14} className={styles.tableEmpty}>{t("trips.dispatch.noLegs")}</td></tr>
            ) : visibleLegs.map((leg) => {
              const step = nextStepForStatus(effectiveLegStatus(leg));
              const isHighlighted = isLegHighlighted(leg);
              const isBusy = loading || statusBusyId === leg.id;
              const canCancel = leg.status !== "completed" && leg.status !== "cancelled";
              return (
              <tr
                key={leg.id}
                className={`${styles.clickableRow} ${isHighlighted ? styles.rowHighlight : ""}`}
                data-highlighted={isHighlighted ? "true" : undefined}
                onClick={() => router.push(`/dashboard/trips/${leg.tripId}`)}
              >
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
                      leg.assignments.map((a: any) => (
                        <span key={a.id}>
                          {a.driverName || "—"}
                          {a.secondDriverName ? ` + ${a.secondDriverName}` : ""}
                        </span>
                      ))
                    )}
                  </span>
                </td>
                <td>
                  <span className={styles.statusDot} style={{ background: legStatusColor(isLegOverdue(leg) ? "delayed" : leg.status) }} />
                  <span className={styles.statusLabel}>
                    {isLegOverdue(leg) ? t("trips.dispatch.statusOverdue") : t(legStatusKey(leg.status)) || statusFallback(leg.status)}
                  </span>
                  {cancelledByLine(leg) && (
                    <div className={styles.cancelledBy} data-testid="cancelled-by">
                      {cancelledByLine(leg)}
                    </div>
                  )}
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
                    <button
                      type="button"
                      className={styles.statusBtn}
                      onClick={(e) => {
                        e.stopPropagation();
                        openHistory(leg);
                      }}
                    >
                      <History size={11} /> {t("assignmentChanges.history")}
                    </button>
                    {canCancel && (leg.assignments?.length || 0) > 0 && (
                      <button
                        type="button"
                        className={styles.statusBtn}
                        onClick={(e) => {
                          e.stopPropagation();
                          openChangeRequest(leg);
                        }}
                      >
                        <PencilLine size={11} /> {t("assignmentChanges.requestChange")}
                      </button>
                    )}
                    {step && paxEditLegId !== leg.id && (
                      <button
                        type="button"
                        className={styles.statusBtn}
                        disabled={isBusy}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (step === "picked_up") startPaxEdit(leg);
                          else setLegStatus(leg, step);
                        }}
                      >
                        {t(legStatusKey(step))}
                      </button>
                    )}
                    {canCancel && cancelLegId !== leg.id && (
                      <button
                        type="button"
                        className={styles.cancelBtn}
                        disabled={isBusy}
                        onClick={(e) => {
                          e.stopPropagation();
                          startCancelEdit(leg);
                        }}
                      >
                        {t("trips.dispatch.cancelAction")}
                      </button>
                    )}
                  </div>
                  {paxEditLegId === leg.id && (
                    <div className={styles.inlineEditor} onClick={(e) => e.stopPropagation()}>
                      <input
                        type="number"
                        min={0}
                        step={1}
                        className={styles.inlineInput}
                        aria-label={t("trips.dispatch.paxActual")}
                        placeholder={t("trips.dispatch.paxActual")}
                        value={paxValue}
                        onChange={(e) => setPaxValue(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") submitPax(leg);
                          if (e.key === "Escape") { setPaxEditLegId(null); setPaxValue(""); }
                        }}
                        disabled={statusBusyId === leg.id}
                      />
                      <button type="button" className={styles.statusBtn} disabled={isBusy} onClick={() => submitPax(leg)}>
                        {t("trips.dispatch.confirm")}
                      </button>
                      <button
                        type="button"
                        className={styles.statusBtn}
                        disabled={statusBusyId === leg.id}
                        onClick={() => { setPaxEditLegId(null); setPaxValue(""); }}
                      >
                        {t("trips.dispatch.cancelAction")}
                      </button>
                    </div>
                  )}
                  {cancelLegId === leg.id && (
                    <div className={styles.inlineEditor} onClick={(e) => e.stopPropagation()}>
                      <input
                        type="text"
                        className={styles.inlineInput}
                        aria-label={t("trips.dispatch.cancelReasonPh")}
                        placeholder={t("trips.dispatch.cancelReasonPh")}
                        value={cancelReason}
                        onChange={(e) => setCancelReason(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && cancelReason.trim().length >= 3) submitCancel(leg);
                          if (e.key === "Escape") { setCancelLegId(null); setCancelReason(""); }
                        }}
                        disabled={statusBusyId === leg.id}
                      />
                      <button
                        type="button"
                        className={styles.statusBtn}
                        disabled={isBusy || cancelReason.trim().length < 3}
                        onClick={() => submitCancel(leg)}
                      >
                        {t("trips.dispatch.confirm")}
                      </button>
                      <button
                        type="button"
                        className={styles.statusBtn}
                        disabled={statusBusyId === leg.id}
                        onClick={() => { setCancelLegId(null); setCancelReason(""); }}
                      >
                        {t("trips.dispatch.cancelAction")}
                      </button>
                    </div>
                  )}
                  {statusErrors[leg.id] && (
                    <div className={styles.statusError} role="alert" onClick={(e) => e.stopPropagation()}>
                      {statusErrors[leg.id]}
                    </div>
                  )}
                </td>
              </tr>
              );
            })}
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
          onAssigned={() => { setAssignOpen(false); setAssignLeg(null); fetchLegs(); void fetchBoard(); }}
        />
      )}

      <DispatchPlanModal
        open={planOpen}
        date={selectedDate}
        onClose={() => setPlanOpen(false)}
        onApproved={() => { setPlanOpen(false); fetchLegs(); void fetchBoard(); }}
      />

      {/* D18: per-leg assignment history timeline */}
      {historyLeg && (
        <div className={styles.modalOverlay} onClick={() => setHistoryLeg(null)}>
          <div
            className={styles.modal}
            role="dialog"
            aria-modal="true"
            aria-label={t("assignmentChanges.historyTitle")}
            onClick={(e) => e.stopPropagation()}
          >
            <div className={styles.modalHeader}>
              <h2 className={styles.modalTitle}>
                {t("assignmentChanges.historyTitle")} — {historyLeg.legCode || historyLeg.id}
              </h2>
              <button
                type="button"
                className={styles.modalCloseBtn}
                onClick={() => setHistoryLeg(null)}
                aria-label={t("common.close")}
              >
                <X size={16} />
              </button>
            </div>
            <div className={styles.modalBody}>
              {historyLoading ? (
                <div className={styles.muted}>{t("trips.dispatch.loading")}</div>
              ) : historyError ? (
                <div className={styles.statusError} role="alert">{historyError}</div>
              ) : historyEntries.length === 0 ? (
                <div className={styles.muted}>{t("assignmentChanges.historyEmpty")}</div>
              ) : (
                <ul className={styles.historyList}>
                  {historyEntries.map((h) => {
                    const summary = historyEntrySummary(h);
                    return (
                      <li key={h.id} className={styles.historyItem}>
                        <div className={styles.historyHead}>
                          <span className={styles.historyAction}>{t(historyActionLabelKey(h.action))}</span>
                          <span className={styles.muted}>
                            {(h.actorName || h.actorId || "—")}
                            {h.createdAt ? ` · ${new Date(h.createdAt).toLocaleString()}` : ""}
                          </span>
                        </div>
                        {summary && <div className={styles.historySummary}>{summary}</div>}
                        {h.reason && (
                          <div className={styles.historyReason}>
                            {t("assignmentChanges.reason")}: {h.reason}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}

      {/* D18: request a change to an assigned leg (old vs new side by side) */}
      {changeFormLeg && (() => {
        const payload = buildChangePayload(changeFormLeg, changeForm);
        const previewRows = diffValues(payload.oldValues, payload.newValues);
        const setField = (key: keyof ChangeFormState, value: string) => {
          setChangeForm((prev) => ({ ...prev, [key]: value }));
        };
        return (
          <div className={styles.modalOverlay} onClick={() => setChangeFormLeg(null)}>
            <div
              className={styles.modal}
              role="dialog"
              aria-modal="true"
              aria-label={t("assignmentChanges.requestChangeTitle")}
              onClick={(e) => e.stopPropagation()}
            >
              <div className={styles.modalHeader}>
                <h2 className={styles.modalTitle}>
                  {t("assignmentChanges.requestChangeTitle")} — {changeFormLeg.legCode || changeFormLeg.id}
                </h2>
                <button
                  type="button"
                  className={styles.modalCloseBtn}
                  onClick={() => setChangeFormLeg(null)}
                  aria-label={t("common.close")}
                >
                  <X size={16} />
                </button>
              </div>
              <form onSubmit={submitChangeRequest}>
                <div className={styles.modalBody}>
                  <p className={styles.modalHint}>{t("assignmentChanges.requestChangeHint")}</p>
                  <div className={styles.formGrid}>
                    <div className={styles.formField}>
                      <label htmlFor="change-leg-date">{t("assignmentChanges.changeLegDate")}</label>
                      <input id="change-leg-date" type="date" value={changeForm.legDate}
                        onChange={(e) => setField("legDate", e.target.value)} />
                    </div>
                    <div className={styles.formField}>
                      <label htmlFor="change-departure-time">{t("assignmentChanges.changeDepartureTime")}</label>
                      <input id="change-departure-time" type="time" value={changeForm.departureTime}
                        onChange={(e) => setField("departureTime", e.target.value)} />
                    </div>
                    <div className={styles.formField}>
                      <label htmlFor="change-arrival-time">{t("assignmentChanges.changeArrivalTime")}</label>
                      <input id="change-arrival-time" type="time" value={changeForm.arrivalTime}
                        onChange={(e) => setField("arrivalTime", e.target.value)} />
                    </div>
                    <div className={styles.formField}>
                      <label htmlFor="change-pax-planned">{t("assignmentChanges.changePaxPlanned")}</label>
                      <input id="change-pax-planned" type="number" min={1} value={changeForm.paxPlanned}
                        onChange={(e) => setField("paxPlanned", e.target.value)} />
                    </div>
                    <div className={styles.formField}>
                      <label htmlFor="change-origin">{t("assignmentChanges.changeOrigin")}</label>
                      <input id="change-origin" type="text" value={changeForm.origin}
                        onChange={(e) => setField("origin", e.target.value)} />
                    </div>
                    <div className={styles.formField}>
                      <label htmlFor="change-destination">{t("assignmentChanges.changeDestination")}</label>
                      <input id="change-destination" type="text" value={changeForm.destination}
                        onChange={(e) => setField("destination", e.target.value)} />
                    </div>
                    <div className={`${styles.formField} ${styles.formFieldWide}`}>
                      <label htmlFor="change-pickup-point">{t("assignmentChanges.changePickupPoint")}</label>
                      <input id="change-pickup-point" type="text" value={changeForm.pickupPoint}
                        onChange={(e) => setField("pickupPoint", e.target.value)} />
                    </div>
                    <div className={`${styles.formField} ${styles.formFieldWide}`}>
                      <label htmlFor="change-request-reason">{t("assignmentChanges.requestReason")}</label>
                      <input id="change-request-reason" type="text" value={changeForm.reason}
                        placeholder={t("assignmentChanges.requestReasonPlaceholder")}
                        onChange={(e) => setField("reason", e.target.value)} />
                    </div>
                  </div>

                  {previewRows.length > 0 && (
                    <div className={styles.compareWrap}>
                      <table className={styles.compareTable} aria-label="Old vs new values">
                        <thead>
                          <tr>
                            <th />
                            <th>{t("assignmentChanges.oldValue")}</th>
                            <th>{t("assignmentChanges.newValue")}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {previewRows.map((row) => (
                            <tr key={row.key}>
                              <td>{t(row.labelKey)}</td>
                              <td data-testid={`old-${row.key}`}>{row.oldText}</td>
                              <td data-testid={`new-${row.key}`}>{row.newText}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  {changeFormError && (
                    <div className={styles.statusError} role="alert">{changeFormError}</div>
                  )}
                </div>
                <div className={styles.modalFooter}>
                  <button
                    type="button"
                    className={styles.modalBtn}
                    onClick={() => setChangeFormLeg(null)}
                    disabled={changeFormBusy}
                  >
                    {t("trips.dispatch.cancelAction")}
                  </button>
                  <button
                    type="submit"
                    className={styles.modalPrimaryBtn}
                    disabled={changeFormBusy || previewRows.length === 0}
                  >
                    {t("assignmentChanges.submitChangeRequest")}
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}
    </div>
  );
}

export default function DailyDispatchPage() {
  return (
    <Suspense fallback={<div className={styles.tableEmpty} />}>
      <DailyDispatchPageContent />
    </Suspense>
  );
}
