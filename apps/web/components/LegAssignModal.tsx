"use client";

import { useState, useEffect } from "react";
import { Bus, UserRound, AlertTriangle, X, Plus, Clock, Trash2 } from "lucide-react";
import { useLanguage } from "@/lib/i18n";
import styles from "./AssignModals.module.css";

interface BusOption {
  id: string;
  plateNumber: string;
  make?: string | null;
  model?: string | null;
  vehicleType?: string | null;
  capacitySeated: number;
  isActive: boolean;
  availability?: "available" | "busy" | "in_maintenance" | "out_of_service" | "document_expired" | "retired";
  conflictingLeg?: string | null;
  // D20: bus default drivers auto-filled when the bus is chosen.
  defaultDriverId?: string | null;
  defaultSecondDriverId?: string | null;
  defaultDriverName?: string | null;
  defaultSecondDriverName?: string | null;
}

interface DriverOption {
  id: string;
  name: string;
  licenseNumber?: string | null;
  licenseCategory?: string | null;
  availability: "available" | "busy" | "on_leave" | "expired";
  conflictingLeg?: string | null;
  licenseStatus?: string;
  licenseLabel?: string | null;
  medicalFitnessExpiry?: string | null;
  medicalStatus?: string;
  medicalLabel?: string | null;
  // D21: turn order (position + reason) when the turn-order endpoint answered.
  turnPosition?: number | null;
  turnReason?: string | null;
  inPickupCity?: boolean;
  turnAvailable?: boolean;
  unavailableReason?: string | null;
}

interface PartnerSlotInfo {
  plateNumber: string;
  driverName: string | null;
  companyName: string | null;
  vehicleType: string | null;
  capacitySeated: number;
}

interface SlotState {
  busId: string | null;
  driverId: string | null;
  secondDriverId?: string | null;
  partner?: PartnerSlotInfo | null;
}

function isPartnerSlot(slot: SlotState | undefined): boolean {
  return !!slot?.partner;
}

function partnerInfoFromAssignment(a: any): PartnerSlotInfo | null {
  if (!a) return null;
  const isPartner = Boolean(
    a.isPartner ?? a.is_partner ?? a.partnerVehicleId ?? a.partner_vehicle_id
  );
  if (!isPartner) return null;
  return {
    plateNumber: a.plateNumber || a.plate_number || "",
    driverName:
      a.partnerDriverName || a.partner_driver_name || a.driverName || a.driver_name || null,
    companyName: a.partnerCompanyName || a.partner_company_name || null,
    vehicleType: a.vehicleType || a.vehicle_type || null,
    capacitySeated: Number(a.capacitySeated ?? a.capacity_seated ?? 0),
  };
}

interface LegAssignModalProps {
  open: boolean;
  onClose: () => void;
  leg: {
    id: string;
    tripId: string;
    legDate: string;
    departureTime: string | null;
    arrivalTime: string | null;
    routeType: string | null;
    vehicleType: string | null;
    requiredVehicleCount: number | null;
    vehicleRequirements?: Array<{ vehicleType: string; count: number }> | null;
    passengerCount: number;
    origin: string;
    destination: string;
    assignments: any[];
  };
  onAssigned: () => void;
}

const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000/api/v1";

function interpolate(key: string, vars: Record<string, string | number>): string {
  let out = key;
  for (const [k, v] of Object.entries(vars)) {
    out = out.replace(new RegExp(`{{${k}}}`, "g"), String(v));
  }
  return out;
}

export default function LegAssignModal({ open, onClose, leg, onAssigned }: LegAssignModalProps) {
  const { t } = useLanguage();
  const [buses, setBuses] = useState<BusOption[]>([]);
  const [drivers, setDrivers] = useState<DriverOption[]>([]);
  const [turnOrder, setTurnOrder] = useState<any[] | null>(null);
  const [slots, setSlots] = useState<SlotState[]>([{ busId: null, driverId: null, secondDriverId: null }]);
  const [overrideReason, setOverrideReason] = useState("");
  const [changeReasonCategory, setChangeReasonCategory] = useState("");
  const [changeReasonOther, setChangeReasonOther] = useState("");
  const [skipReason, setSkipReason] = useState("");
  const [loading, setLoading] = useState(false);
  const [suggestLoading, setSuggestLoading] = useState(false);
  const [suggestionText, setSuggestionText] = useState("");
  const [error, setError] = useState("");

  const requirements = (leg.vehicleRequirements || [])
    .filter((r) => r && r.vehicleType && Number(r.count) > 0)
    .map((r) => ({ vehicleType: r.vehicleType, count: Number(r.count) }));
  const hasRequirements = requirements.length > 0;
  const requiredSlots = hasRequirements
    ? requirements.reduce((sum, r) => sum + r.count, 0)
    : Math.max(1, Number(leg.requiredVehicleCount || 1));
  // Align required types with existing assignments (e.g. a preserved B30
  // partner Hiace occupies the Hiace slot, leaving the Bus slot for own fleet).
  const slotTypes: string[] = (() => {
    if (!hasRequirements) return [];
    const remaining = requirements.flatMap((r) => Array.from({ length: r.count }, () => r.vehicleType));
    const existing = leg.assignments || [];
    const count = Math.max(requiredSlots, existing.length);
    const result: string[] = new Array(count).fill("");
    for (let i = 0; i < count; i++) {
      const a: any = existing[i];
      if (!a) continue;
      const type = a.vehicleType || a.vehicle_type || null;
      if (!type) continue;
      const idx = remaining.findIndex((r) => typesMatch(r, type));
      if (idx >= 0) result[i] = remaining.splice(idx, 1)[0] || "";
    }
    for (let i = 0; i < count; i++) {
      if (!result[i]) result[i] = remaining.shift() || "";
    }
    return result;
  })();
  // B13/B30: partial assignments (fewer filled slots than required vehicles)
  // need an override reason, whether the missing slot is empty or was removed.
  // B30: partner (rented) vehicle rows count as filled slots.
  const filledSlotsCount = slots.filter(
    (s) => isPartnerSlot(s) || (!!s.busId && !!s.driverId)
  ).length;
  const needsOverride = filledSlotsCount < requiredSlots;

  // D18: replacing an existing active own-fleet assignment requires a reason.
  const existingOwnActive = (leg.assignments || [])
    .filter((a: any) => {
      const isPartner = Boolean(a?.isPartner ?? a?.is_partner ?? a?.partnerVehicleId ?? a?.partner_vehicle_id);
      if (isPartner) return false;
      const status = a?.approvalStatus ?? a?.approval_status ?? "approved";
      return status !== "rejected" && status !== "withdrawn" && !!(a?.busId || a?.bus_id);
    })
    .map((a: any) => ({
      busId: a.busId || a.bus_id || null,
      driverId: a.driverId || a.driver_id || null,
      secondDriverId: a.secondDriverId || a.second_driver_id || null,
    }));
  const currentOwnFilled = slots
    .filter((s) => !isPartnerSlot(s) && s.busId && s.driverId)
    .map((s) => ({
      busId: s.busId,
      driverId: s.driverId,
      secondDriverId: s.secondDriverId || null,
    }));
  const isReplacement = existingOwnActive.length > 0 && !(
    existingOwnActive.length === currentOwnFilled.length
    && existingOwnActive.every((oldA: any) => currentOwnFilled.some((s) =>
      s.busId === oldA.busId
      && s.driverId === oldA.driverId
      && (s.secondDriverId || null) === (oldA.secondDriverId || null)
    ))
  );
  const changeReasonText = changeReasonCategory === "other"
    ? changeReasonOther.trim()
    : changeReasonCategory === "driver_apology"
      ? t("assignmentChanges.reasonDriverApology")
      : changeReasonCategory === "breakdown"
        ? t("assignmentChanges.reasonBreakdown")
        : changeReasonCategory === "office_decision"
          ? t("assignmentChanges.reasonOfficeDecision")
          : "";

  // D21: when a chosen primary driver is free but not #1 in turn order, an
  // optional skip reason can be recorded with the assignment.
  const hasSkippedTurn = !!turnOrder && slots.some((s) => {
    if (isPartnerSlot(s) || !s.driverId) return false;
    const info = turnOrder.find((d: any) => d.driverId === s.driverId);
    return Boolean(info && info.available && typeof info.turnPosition === "number" && info.turnPosition > 1);
  });

  useEffect(() => {
    if (!open) return;
    setError("");
    setOverrideReason("");
    setChangeReasonCategory("");
    setChangeReasonOther("");
    setSkipReason("");
    setTurnOrder(null);
    initSlots();
    loadBuses();
    loadDrivers();
    loadTurnOrder();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, leg.id]);

  // B13: stale submit errors must disappear as soon as the form changes.
  useEffect(() => {
    setError("");
  }, [slots, overrideReason, changeReasonCategory, changeReasonOther, skipReason]);

  function initSlots() {
    const existing = leg.assignments || [];
    const count = Math.max(requiredSlots, existing.length);
    const newSlots: SlotState[] = [];
    for (let i = 0; i < count; i++) {
      const a = existing[i];
      const partner = partnerInfoFromAssignment(a);
      if (partner) {
        newSlots.push({ busId: null, driverId: null, secondDriverId: null, partner });
      } else {
        newSlots.push({
          busId: a?.busId || a?.bus_id || null,
          driverId: a?.driverId || a?.driver_id || null,
          secondDriverId: a?.secondDriverId || a?.second_driver_id || null,
        });
      }
    }
    setSlots(newSlots);
  }

  async function loadTurnOrder() {
    try {
      const token = localStorage.getItem("seum_access_token");
      const res = await fetch(`${API}/operations/legs/${leg.id}/driver-turn-order`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json().catch(() => null);
      if (json?.success && json.data && Array.isArray(json.data.drivers)) {
        setTurnOrder(json.data.drivers);
      } else {
        setTurnOrder(null);
      }
    } catch {
      // Turn order is supplementary; fall back to the plain driver list.
      setTurnOrder(null);
    }
  }

  // D21: drivers ordered by turn when available, else the availability order.
  const orderedDrivers: DriverOption[] = (() => {
    if (!turnOrder) return drivers;
    const list: DriverOption[] = [];
    for (const td of turnOrder) {
      const base = drivers.find((d) => d.id === td.driverId);
      const available = td.available !== false;
      list.push({
        ...(base || {}),
        id: td.driverId,
        name: base?.name || td.name || "Driver",
        availability: available
          ? (base?.availability && base.availability !== "available" ? base.availability : "available")
          : "busy",
        conflictingLeg: available
          ? (base?.conflictingLeg || null)
          : (td.unavailableReason || td.reason || base?.conflictingLeg || null),
        turnPosition: typeof td.turnPosition === "number" ? td.turnPosition : null,
        turnReason: td.reason || null,
        inPickupCity: Boolean(td.inPickupCity),
        turnAvailable: available,
        unavailableReason: td.unavailableReason || (available ? null : td.reason || null),
      });
    }
    for (const d of drivers) {
      if (!list.some((x) => x.id === d.id)) list.push(d);
    }
    return list;
  })();

  async function loadBuses() {
    try {
      const token = localStorage.getItem("seum_access_token");
      const params = new URLSearchParams({
        date: leg.legDate,
        startTime: leg.departureTime || "",
        endTime: leg.arrivalTime || leg.departureTime || "",
        excludeLegId: leg.id,
      });
      const res = await fetch(`${API}/operations/buses/availability?${params}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json();
      if (json.success && Array.isArray(json.data)) {
        setBuses(
          json.data
            .filter((b: any) => b.is_active !== false)
            .map((b: any) => ({
              id: b.id,
              plateNumber: b.plateNumber || b.plate_number || "",
              make: b.make || null,
              model: b.model || null,
              vehicleType: b.vehicleType || b.vehicle_type || null,
              capacitySeated: Number(b.capacitySeated || b.capacity_seated || 0),
              isActive: b.is_active !== false,
              availability: b.status || "available",
              conflictingLeg: b.conflictingLeg || null,
              defaultDriverId: b.defaultDriverId ?? b.default_driver_id ?? null,
              defaultSecondDriverId: b.defaultSecondDriverId ?? b.default_second_driver_id ?? null,
              defaultDriverName: b.defaultDriverName ?? b.default_driver_name ?? null,
              defaultSecondDriverName: b.defaultSecondDriverName ?? b.default_second_driver_name ?? null,
            }))
        );
      }
    } catch {
      /* availability falls back to the plain fleet list below */
      loadFleetFallback();
    }
  }

  async function loadFleetFallback() {
    try {
      const token = localStorage.getItem("seum_access_token");
      const res = await fetch(`${API}/fleet/buses?pageSize=100`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json();
      if (json.success && Array.isArray(json.data)) {
        setBuses(
          json.data
            .filter((b: any) => b.is_active !== false)
            .map((b: any) => ({
              id: b.id,
              plateNumber: b.plate_number || b.plateNumber || "",
              make: b.make || null,
              model: b.model || null,
              vehicleType: b.vehicle_type || b.vehicleType || null,
              capacitySeated: Number(b.capacity_seated || b.capacitySeated || 0),
              isActive: b.is_active !== false,
              defaultDriverId: b.defaultDriverId ?? b.default_driver_id ?? null,
              defaultSecondDriverId: b.defaultSecondDriverId ?? b.default_second_driver_id ?? null,
              defaultDriverName: b.defaultDriverName ?? b.default_driver_name ?? null,
              defaultSecondDriverName: b.defaultSecondDriverName ?? b.default_second_driver_name ?? null,
            }))
        );
      }
    } catch {
      /* ignore */
    }
  }

  async function loadDrivers() {
    try {
      const token = localStorage.getItem("seum_access_token");
      const params = new URLSearchParams({
        date: leg.legDate,
        startTime: leg.departureTime || "",
        endTime: leg.arrivalTime || leg.departureTime || "",
        legId: leg.id,
      });
      const res = await fetch(`${API}/operations/drivers/availability?${params}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json();
      if (json.success && json.data?.drivers) {
        setDrivers(
          json.data.drivers.map((d: any) => ({
            id: d.id,
            name: d.name,
            licenseNumber: d.licenseNumber || null,
            licenseCategory: d.licenseCategory || null,
            availability: d.availability,
            conflictingLeg: d.conflictingLeg || null,
            licenseStatus: d.licenseStatus,
            licenseLabel: d.licenseLabel || null,
            medicalFitnessExpiry: d.medicalFitnessExpiry || null,
            medicalStatus: d.medicalStatus,
            medicalLabel: d.medicalLabel || null,
          }))
        );
      }
    } catch {
      /* ignore */
    }
  }

  function busBlocked(bus?: BusOption): boolean {
    return !!bus?.availability && bus.availability !== "available";
  }

  function driverBlocked(driver?: DriverOption): boolean {
    if (!driver) return false;
    if (driver.turnAvailable === false) return true;
    return (
      driver.availability === "busy" ||
      driver.availability === "on_leave" ||
      driver.availability === "expired" ||
      driver.licenseStatus === "expired" ||
      driver.medicalStatus === "expired"
    );
  }

  function isExpiringSoon(status?: string): boolean {
    return status === "expiring" || status === "expiring_soon";
  }

  function busStatusLabel(bus: BusOption): string | null {
    switch (bus.availability) {
      case "busy":
        return `${t("trips.dispatch.busy")}${bus.conflictingLeg ? `: ${bus.conflictingLeg}` : ""}`;
      case "in_maintenance":
        return t("trips.dispatch.inMaintenance");
      case "out_of_service":
        return t("trips.dispatch.outOfService");
      case "document_expired":
        return t("trips.dispatch.documentExpired");
      case "retired":
        return t("trips.dispatch.retired");
      default:
        return null;
    }
  }

  function driverStatusLabel(driver: DriverOption): string {
    if (driver.turnAvailable === false) {
      return driver.unavailableReason || driver.turnReason || t("trips.dispatch.busy");
    }
    if (driver.availability === "busy") {
      return `${t("trips.dispatch.busy")}${driver.conflictingLeg ? `: ${driver.conflictingLeg}` : ""}`;
    }
    if (driver.availability === "on_leave") {
      return `${t("trips.dispatch.driverOnLeave")}${driver.conflictingLeg ? ` (${driver.conflictingLeg})` : ""}`;
    }
    if (driver.availability === "expired" || driver.licenseStatus === "expired") {
      return driver.licenseLabel || t("trips.dispatch.driverLicenseExpired");
    }
    if (driver.medicalStatus === "expired") {
      return driver.medicalLabel || t("trips.dispatch.driverMedicalExpired");
    }
    if (isExpiringSoon(driver.licenseStatus) && driver.licenseLabel) {
      return driver.licenseLabel;
    }
    if (isExpiringSoon(driver.medicalStatus) && driver.medicalLabel) {
      return driver.medicalLabel;
    }
    return t("trips.dispatch.available");
  }

  /** D21: turn position + reason next to the name when turn order is known. */
  function driverOptionLabel(driver: DriverOption): string {
    if (driver.turnAvailable === false) {
      return `${driver.name} · ${driver.unavailableReason || driver.turnReason || driverStatusLabel(driver)}`;
    }
    if (typeof driver.turnPosition === "number") {
      return `${driver.name} — #${driver.turnPosition} ${driver.turnReason || ""}`.trim();
    }
    return `${driver.name} · ${driverStatusLabel(driver)}`;
  }

  function handleBusChange(index: number, value: string) {
    const next = slots.map((s) => ({ ...s }));
    const slot: SlotState = { ...next[index], busId: value || null };
    const bus = buses.find((b) => b.id === value);
    if (bus) {
      const freeDriver = (id?: string | null): DriverOption | null => {
        if (!id) return null;
        const d = orderedDrivers.find((x) => x.id === id);
        if (!d || driverBlocked(d)) return null;
        return d;
      };
      // D20: fill the bus's default driver(s) when they are free.
      if (bus.defaultDriverId) {
        const def = freeDriver(bus.defaultDriverId);
        if (def) {
          slot.driverId = def.id;
          if (slot.secondDriverId === def.id) slot.secondDriverId = null;
        }
      }
      if (bus.defaultSecondDriverId && bus.defaultSecondDriverId !== slot.driverId) {
        const def2 = freeDriver(bus.defaultSecondDriverId);
        if (def2) slot.secondDriverId = def2.id;
      }
    }
    next[index] = slot;
    setSlots(next);
  }

  function computeSlotWarnings(slotIndex: number): string[] {
    const w: string[] = [];
    const s = slots[slotIndex];
    if (isPartnerSlot(s) && s.partner) {
      const reqType = slotTypes[slotIndex] || leg.vehicleType || s.partner.vehicleType;
      if (reqType && s.partner.vehicleType && !typesMatch(reqType, s.partner.vehicleType)) {
        w.push(
          interpolate(t("trips.dispatch.warnVehicleTypeMismatch"), {
            req: reqType,
            actual: s.partner.vehicleType,
          }) ||
            `Vehicle type mismatch: requires ${reqType}, bus is ${s.partner.vehicleType}`
        );
      }
      return w;
    }
    if (!s?.busId && !s?.driverId) return w;

    const bus = buses.find((b) => b.id === s.busId);
    const driver = drivers.find((d) => d.id === s.driverId);

    if (bus && busBlocked(bus)) {
      w.push(busStatusLabel(bus) || t("trips.dispatch.busy"));
    }
    if (driver && driverBlocked(driver)) {
      w.push(driverStatusLabel(driver));
    }
    if (driver && !driverBlocked(driver)) {
      if (isExpiringSoon(driver.licenseStatus) && driver.licenseLabel) w.push(driver.licenseLabel);
      if (isExpiringSoon(driver.medicalStatus) && driver.medicalLabel) w.push(driver.medicalLabel);
    }

    if (bus && driver) {
      const reqType = slotTypes[slotIndex] || leg.vehicleType || bus.vehicleType;
      if (reqType && bus.vehicleType && !typesMatch(reqType, bus.vehicleType)) {
        w.push(
          interpolate(t("trips.dispatch.warnVehicleTypeMismatch"), {
            req: reqType,
            actual: bus.vehicleType,
          }) ||
            `Vehicle type mismatch: requires ${reqType}, bus is ${bus.vehicleType}`
        );
      }
    }
    return w;
  }

  /** B13/B30: capacity is checked against the combined seats of all selected vehicles. */
  function totalSelectedCapacity(): number {
    const selectedIds = new Set(
      slots.filter((s) => !isPartnerSlot(s)).map((s) => s.busId).filter(Boolean) as string[]
    );
    let total = 0;
    for (const id of selectedIds) {
      const bus = buses.find((b) => b.id === id);
      total += Number(bus?.capacitySeated || 0);
    }
    for (const s of slots) {
      if (s.partner) total += Number(s.partner.capacitySeated || 0);
    }
    return total;
  }

  function capacityWarning(): string | null {
    const pax = Number(leg.passengerCount || 0);
    if (pax <= 0 || !slots.some((s) => isPartnerSlot(s) || !!s.busId)) return null;
    const cap = totalSelectedCapacity();
    if (cap >= pax) return null;
    return interpolate(t("trips.dispatch.warnCapacityShortfall"), { cap, pax });
  }

  function typesMatch(a: string, b: string): boolean {
    const A = String(a).toLowerCase().replace(/[^a-z0-9]/g, "");
    const B = String(b).toLowerCase().replace(/[^a-z0-9]/g, "");
    if (!A || !B) return true;
    return A === B || A.includes(B) || B.includes(A);
  }

  function addSlot() {
    setSlots([...slots, { busId: null, driverId: null, secondDriverId: null }]);
  }

  function removeSlot(index: number) {
    if (slots.length <= 1 || isPartnerSlot(slots[index])) return;
    setSlots(slots.filter((_, i) => i !== index));
  }

  function allWarnings(): string[] {
    const w: string[] = [];
    slots.forEach((_, i) => {
      computeSlotWarnings(i).forEach((msg) => w.push(`Slot ${i + 1}: ${msg}`));
    });
    return w;
  }

  const hardBlocked = slots.some((s) => {
    if (isPartnerSlot(s)) return false;
    const bus = buses.find((b) => b.id === s.busId);
    const driver = drivers.find((d) => d.id === s.driverId);
    return busBlocked(bus) || driverBlocked(driver);
  });

  async function handleSuggestMixed() {
    setSuggestLoading(true);
    setSuggestionText("");
    try {
      const token = localStorage.getItem("seum_access_token");
      const chosen: Array<{ id: string; vehicleType: string }> = [];
      for (const req of requirements) {
        const params = new URLSearchParams({
          pax: String(leg.passengerCount || 0),
          legDate: leg.legDate,
          excludeLegId: leg.id,
          vehicleType: req.vehicleType,
        });
        if (leg.departureTime) params.set("departureTime", leg.departureTime);
        if (leg.arrivalTime) params.set("arrivalTime", leg.arrivalTime);
        const res = await fetch(`${API}/operations/trips/suggest-vehicles?${params}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const json = await res.json().catch(() => ({ success: false }));
        const data = json?.success ? (json.data || {}) : {};
        const pickedIds = new Set(chosen.map((c) => c.id));
        const candidates: any[] = [
          ...(Array.isArray(data.suggestedSet) ? data.suggestedSet : []),
          ...(Array.isArray(data.suggestedVehicles) ? data.suggestedVehicles : []),
        ];
        const matching = candidates.filter((b: any) => {
          const type = b?.vehicleType || b?.vehicle_type || "";
          return b?.id && !pickedIds.has(b.id) && type && typesMatch(req.vehicleType, type);
        });
        // Fallback to the available fleet list when suggestions are thin.
        for (const b of buses) {
          if (matching.length >= req.count) break;
          if (!b.id || pickedIds.has(b.id) || busBlocked(b) || matching.some((m: any) => m.id === b.id)) continue;
          if (typesMatch(req.vehicleType, b.vehicleType || "")) {
            matching.push({ id: b.id, vehicleType: b.vehicleType });
          }
        }
        for (let c = 0; c < req.count; c++) {
          const pick = matching[c];
          if (pick) chosen.push({ id: pick.id, vehicleType: req.vehicleType });
        }
      }

      if (chosen.length === 0) {
        setSuggestionText(t("trips.dispatch.noVehicleSuggestion"));
        return;
      }

      const next = slots.map((s) => ({ ...s }));
      for (const pick of chosen) {
        if (next.some((s) => !isPartnerSlot(s) && s.busId === pick.id)) continue;
        let idx = next.findIndex((s, i) => !isPartnerSlot(s) && !s.busId && (!slotTypes[i] || typesMatch(slotTypes[i], pick.vehicleType)));
        if (idx < 0) idx = next.findIndex((s) => !isPartnerSlot(s) && !s.busId);
        if (idx < 0) {
          next.push({ busId: null, driverId: null, secondDriverId: null });
          idx = next.length - 1;
        }
        next[idx] = { ...next[idx], busId: pick.id };
      }
      setSlots(next);
      const filled = next.filter((s) => isPartnerSlot(s) || !!s.busId).length;
      const summary = requirements.map((r) => `${r.count} ${r.vehicleType}`).join(" + ");
      if (filled < requiredSlots) {
        setSuggestionText(
          interpolate(t("trips.dispatch.suggestedShortfall"), {
            required: requiredSlots,
            filled,
            pax: Number(leg.passengerCount || 0),
          }),
        );
      } else {
        setSuggestionText(t("tripDetails.suggestedMixed").replace("{{summary}}", summary));
      }
    } catch {
      setSuggestionText(t("trips.dispatch.networkError"));
    } finally {
      setSuggestLoading(false);
    }
  }

  async function handleSuggestVehicles() {
    if (hasRequirements) {
      await handleSuggestMixed();
      return;
    }
    setSuggestLoading(true);
    setSuggestionText("");
    try {
      const token = localStorage.getItem("seum_access_token");
      const params = new URLSearchParams({
        pax: String(leg.passengerCount || 0),
        legDate: leg.legDate,
        excludeLegId: leg.id,
      });
      if (leg.vehicleType) params.set("vehicleType", leg.vehicleType);
      if (leg.departureTime) params.set("departureTime", leg.departureTime);
      if (leg.arrivalTime) params.set("arrivalTime", leg.arrivalTime);

      const res = await fetch(`${API}/operations/trips/suggest-vehicles?${params}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json();
      if (!json.success) {
        setSuggestionText(json.error?.message || t("trips.dispatch.noVehicleSuggestion"));
        return;
      }

      const data = json.data || {};
      const picks: any[] = (Array.isArray(data.suggestedSet) && data.suggestedSet.length
        ? data.suggestedSet
        : data.best ? [data.best] : []
      ).filter((b: any) => b?.id);

      if (!picks.length) {
        setSuggestionText(data.message || t("trips.dispatch.noVehicleSuggestion"));
        return;
      }

      // B12 note: a leg can require more vehicles than the passenger count
      // needs (e.g. 2 vehicles for 40 pax when a 53-seat bus is free). The
      // suggested set only covers the pax, so extend it with the other free
      // buses to fill every required slot; when not enough are free the
      // shortfall is explained below instead of leaving a silent empty slot.
      let fullPicks: any[] = picks;
      if (picks.length < requiredSlots) {
        const pickIds = new Set(picks.map((p: any) => p.id));
        const freePool: any[] = (Array.isArray(data.suggestedVehicles) ? data.suggestedVehicles : [])
          .filter((b: any) => b?.id && !pickIds.has(b.id));
        fullPicks = [...picks];
        let poolIdx = 0;
        while (fullPicks.length < requiredSlots && poolIdx < freePool.length) {
          fullPicks.push(freePool[poolIdx++]);
        }
      }

      // B12: a leg may need several buses (e.g. 50 pax on 45-seat buses).
      // Fill empty slots (adding slots up to the suggested set size when needed).
      // B30: partner slots are read-only and already count as filled.
      const next = slots.map((s) => ({ ...s }));
      let assigned = 0;
      for (const bus of fullPicks) {
        if (next.some((s) => !isPartnerSlot(s) && s.busId === bus.id)) continue;
        let idx = next.findIndex((s) => !isPartnerSlot(s) && !s.busId);
        if (idx < 0) {
          if (next.length >= Math.max(requiredSlots, fullPicks.length)) break;
          next.push({ busId: null, driverId: null, secondDriverId: null });
          idx = next.length - 1;
        }
        next[idx] = { ...next[idx], busId: bus.id };
        assigned++;
      }

      const busFilled = next.filter((s) => isPartnerSlot(s) || !!s.busId).length;
      if (assigned > 0 || busFilled > 0) {
        setSlots(next);
        if (busFilled < requiredSlots) {
          setSuggestionText(
            interpolate(t("trips.dispatch.suggestedShortfall"), {
              required: requiredSlots,
              filled: busFilled,
              pax: Number(data.pax ?? leg.passengerCount ?? 0),
            }),
          );
        } else if (fullPicks.length > 1) {
          const seats = fullPicks.reduce((sum: number, b: any) => sum + Number(b.seats || 0), 0);
          setSuggestionText(
            interpolate(t("trips.dispatch.suggestedSet"), {
              n: fullPicks.length,
              seats,
              pax: Number(data.pax ?? leg.passengerCount ?? 0),
            }),
          );
        } else {
          const best = fullPicks[0];
          setSuggestionText(`${best.plateNumber} · ${best.vehicleType} · ${best.seats} seats`);
        }
      } else {
        setSuggestionText(data.message || t("trips.dispatch.noVehicleSuggestion"));
      }
    } catch {
      setSuggestionText(t("trips.dispatch.networkError"));
    } finally {
      setSuggestLoading(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");

    // B30: partner rows are read-only and preserved by the backend; submit only
    // regular bus + driver slots. Partner rows count as filled vehicles.
    const filledSlots: Array<{ slotIndex: number; busId: string; driverId: string; secondDriverId: string | null }> = [];
    slots.forEach((s, index) => {
      if (isPartnerSlot(s)) return;
      if (s.busId && s.driverId) {
        filledSlots.push({
          slotIndex: index,
          busId: s.busId,
          driverId: s.driverId,
          secondDriverId: s.secondDriverId || null,
        });
      }
    });
    const totalFilledCount = filledSlots.length + slots.filter(isPartnerSlot).length;
    if (totalFilledCount < requiredSlots && !overrideReason.trim()) {
      setError(t("trips.dispatch.fillAllSlots"));
      return;
    }
    // B30: submit even when there are zero own-fleet slots (e.g. the own-fleet
    // bus was removed from a leg covered by partner vehicles). The backend
    // deletes the leg's own-fleet rows and preserves the partner rows.

    // Check for duplicate buses or drivers across regular slots
    const busIds = filledSlots.map((s) => s.busId);
    const driverIds = filledSlots.map((s) => s.driverId);
    if (new Set(busIds).size !== busIds.length) {
      setError(t("trips.dispatch.duplicateBus"));
      return;
    }
    if (new Set(driverIds).size !== driverIds.length) {
      setError(t("trips.dispatch.duplicateDriver"));
      return;
    }
    // D20: the second driver cannot repeat any primary/second driver.
    const allDriverIds = filledSlots.flatMap((s) => [
      s.driverId,
      ...(s.secondDriverId ? [s.secondDriverId] : []),
    ]);
    if (new Set(allDriverIds).size !== allDriverIds.length) {
      setError(t("trips.dispatch.duplicateDriver"));
      return;
    }
    // D18: replacing an existing active assignment requires a reason.
    if (isReplacement && !changeReasonText) {
      setError(t("assignmentChanges.reasonRequired"));
      return;
    }

    setLoading(true);
    try {
      const token = localStorage.getItem("seum_access_token");
      const res = await fetch(`${API}/operations/trip-legs/${leg.id}/assign-slots`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          slots: filledSlots.map((s) => ({
            slotIndex: s.slotIndex,
            busId: s.busId,
            driverId: s.driverId,
            secondDriverId: s.secondDriverId,
          })),
          overrideReason: overrideReason.trim() || undefined,
          changeReason: isReplacement ? changeReasonText : undefined,
          turnSkipReason: hasSkippedTurn ? (skipReason.trim() || undefined) : undefined,
        }),
      });
      const json = await res.json();
      if (!json.success) {
        setError(json.error?.message || json.message || t("trips.dispatch.assignFailed"));
        return;
      }
      onAssigned();
      onClose();
    } catch {
      setError(t("trips.dispatch.networkError"));
    } finally {
      setLoading(false);
    }
  }

  if (!open) return null;

  const slotWarnings = allWarnings();
  const capacityMsg = capacityWarning();

  return (
    <div className={styles.overlay} role="dialog" aria-modal="true" aria-labelledby="leg-assign-title">
      <div className={styles.modal}>
        <div className={styles.header}>
          <div className={styles.headerText}>
            <h3 id="leg-assign-title" className={styles.title}>
              {leg.assignments.length > 0
                ? t("trips.dispatch.editAssignment")
                : t("trips.dispatch.assignLeg")}
            </h3>
            <p className={styles.subtitle}>{leg.origin} → {leg.destination}</p>
          </div>
          <button type="button" onClick={onClose} className={styles.closeBtn} aria-label={t("common.close")}>
            <X size={16} />
          </button>
        </div>

        <div className={styles.body}>
          <div className={styles.summary}>
            <div className={styles.summaryItem}>
              <span className={styles.summaryLabel}>{t("trips.dispatch.pickupAt")}</span>
              <span className={styles.summaryValue}>
                <Clock size={12} />
                {leg.departureTime ? leg.departureTime.slice(0, 5) : "—"}
              </span>
            </div>
            <div className={styles.summaryItem}>
              <span className={styles.summaryLabel}>{t("trips.dispatch.route")}</span>
              <span className={styles.summaryValue}>
                <Bus size={12} />
                {leg.origin} → {leg.destination}
              </span>
            </div>
            <div className={styles.summaryItem}>
              <span className={styles.summaryLabel}>{t("trips.dispatch.pax")}</span>
              <span className={styles.summaryValue}>
                <UserRound size={12} />
                {leg.passengerCount}
              </span>
            </div>
          </div>

          <div className={styles.section}>
            <div className={styles.sectionHeader}>
              <span className={styles.sectionTitle}>{t("trips.dispatch.slots")}</span>
              <span className={styles.sectionMeta}>
                <button
                  type="button"
                  onClick={handleSuggestVehicles}
                  disabled={suggestLoading || loading}
                  className={styles.addSlotBtn}
                >
                  {suggestLoading ? t("trips.dispatch.loading") : t("trips.dispatch.suggestVehicles")}
                </button>
                {interpolate(t("trips.dispatch.slotsRequired"), { n: requiredSlots })}
              </span>
            </div>
            {suggestionText && <div className={styles.fieldHint}>{suggestionText}</div>}

            <div className={styles.slotList}>
              {slots.map((slot, i) => (
                <div key={i} className={styles.slot}>
                  <div className={styles.slotHeader}>
                    <span className={styles.slotTitle}>
                      {interpolate(t("trips.dispatch.slot"), { n: i + 1 })}
                      {slotTypes[i] ? ` — ${slotTypes[i]}` : ""}
                      {slot.partner && (
                        <span
                          style={{
                            marginInlineStart: 6,
                            padding: "2px 6px",
                            borderRadius: 999,
                            fontSize: 10,
                            fontWeight: 700,
                            letterSpacing: 0,
                            textTransform: "none",
                            background: "var(--color-primary-light, #eef2ff)",
                            color: "var(--color-primary, #4f46e5)",
                          }}
                        >
                          {t("trips.detail.partnerBadge")}
                        </span>
                      )}
                    </span>
                    {slots.length > 1 && !slot.partner && (
                      <button
                        type="button"
                        onClick={() => removeSlot(i)}
                        className={styles.iconBtn}
                        aria-label={t("common.delete")}
                      >
                        <Trash2 size={12} />
                      </button>
                    )}
                  </div>

                  {slot.partner ? (
                    <div className={styles.slotGrid}>
                      <div className={styles.field}>
                        <label className={styles.fieldLabel}>{t("trips.dispatch.colBus")}</label>
                        <div
                          className={styles.select}
                          aria-readonly="true"
                          style={{ opacity: 1, background: "var(--color-bg-subtle)", cursor: "default" }}
                        >
                          {slot.partner.plateNumber}
                        </div>
                        {slot.partner.companyName && (
                          <span className={styles.fieldHint}>{slot.partner.companyName}</span>
                        )}
                      </div>
                      <div className={styles.field}>
                        <label className={styles.fieldLabel}>{t("trips.dispatch.colDriver")}</label>
                        <div
                          className={styles.select}
                          aria-readonly="true"
                          style={{ opacity: 1, background: "var(--color-bg-subtle)", cursor: "default" }}
                        >
                          {slot.partner.driverName || "—"}
                        </div>
                      </div>
                    </div>
                  ) : (
                  <div className={styles.slotGrid}>
                    <div className={styles.field}>
                      <label className={styles.fieldLabel}>{t("trips.dispatch.colBus")}</label>
                      <select
                        value={slot.busId || ""}
                        onChange={(e) => {
                          handleBusChange(i, e.target.value);
                        }}
                        disabled={loading}
                        className={styles.select}
                      >
                        <option value="">{t("trips.dispatch.selectBus")}</option>
                        {[...buses]
                          .sort((a, b) => {
                            const wanted = slotTypes[i] || leg.vehicleType || "";
                            if (!wanted) return 0;
                            const am = typesMatch(wanted, a.vehicleType || "") && !!a.vehicleType ? 1 : 0;
                            const bm = typesMatch(wanted, b.vehicleType || "") && !!b.vehicleType ? 1 : 0;
                            return bm - am;
                          })
                          .map((b) => {
                          const label = busStatusLabel(b);
                          return (
                            <option key={b.id} value={b.id} disabled={busBlocked(b)}>
                              {b.plateNumber}
                              {b.vehicleType ? ` · ${b.vehicleType}` : ""}
                              {b.capacitySeated > 0 ? ` · ${b.capacitySeated} seats` : ""}
                              {label ? ` · ${label}` : ""}
                            </option>
                          );
                        })}
                      </select>
                    </div>

                    <div className={styles.field}>
                      <label className={styles.fieldLabel}>{t("trips.dispatch.colDriver")}</label>
                      <select
                        value={slot.driverId || ""}
                        onChange={(e) => {
                          const next = slots.map((s) => ({ ...s }));
                          const value = e.target.value || null;
                          next[i].driverId = value;
                          if (!value) next[i].secondDriverId = null;
                          else if (next[i].secondDriverId === value) next[i].secondDriverId = null;
                          setSlots(next);
                        }}
                        disabled={loading}
                        className={styles.select}
                      >
                        <option value="">{t("trips.dispatch.selectDriver")}</option>
                        {orderedDrivers.map((d) => (
                          <option key={d.id} value={d.id} disabled={driverBlocked(d)}>
                            {driverOptionLabel(d)}
                          </option>
                        ))}
                      </select>
                    </div>

                    {slot.driverId && (
                      <div className={`${styles.field} ${styles.secondDriverField}`}>
                        <label className={styles.fieldLabel}>{t("assignmentChanges.secondDriver")}</label>
                        <select
                          value={slot.secondDriverId || ""}
                          onChange={(e) => {
                            const next = slots.map((s) => ({ ...s }));
                            next[i].secondDriverId = e.target.value || null;
                            setSlots(next);
                          }}
                          disabled={loading}
                          className={styles.select}
                          aria-label={`${t("assignmentChanges.secondDriver")} ${i + 1}`}
                        >
                          <option value="">{t("assignmentChanges.noSecondDriver")}</option>
                          {orderedDrivers
                            .filter((d) => d.id !== slot.driverId)
                            .map((d) => (
                              <option key={d.id} value={d.id} disabled={driverBlocked(d)}>
                                {driverOptionLabel(d)}
                              </option>
                            ))}
                        </select>
                      </div>
                    )}
                  </div>
                  )}

                  {computeSlotWarnings(i).length > 0 && (
                    <div className={`${styles.alert} ${styles.warn}`}>
                      <AlertTriangle size={12} className={styles.alertIcon} />
                      <div className={styles.alertList}>
                        {computeSlotWarnings(i).map((msg, j) => (
                          <span key={j}>{msg}</span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ))}

              <button
                type="button"
                onClick={addSlot}
                disabled={loading}
                className={styles.addSlotBtn}
              >
                <Plus size={13} /> {t("trips.dispatch.addSlot")}
              </button>
            </div>
          </div>

          {hasSkippedTurn && (
            <div className={styles.section}>
              <div className={styles.field}>
                <label className={styles.fieldLabel}>{t("assignmentChanges.skipReason")}</label>
                <input
                  type="text"
                  value={skipReason}
                  onChange={(e) => setSkipReason(e.target.value)}
                  className={styles.select}
                  placeholder={t("assignmentChanges.skipReasonPlaceholder")}
                />
              </div>
            </div>
          )}

          {isReplacement && (
            <div className={styles.section} data-testid="change-reason-section">
              <div className={styles.field}>
                <label className={styles.fieldLabel} htmlFor="leg-assign-change-reason">
                  {t("assignmentChanges.changeReason")}
                </label>
                <select
                  id="leg-assign-change-reason"
                  value={changeReasonCategory}
                  onChange={(e) => setChangeReasonCategory(e.target.value)}
                  disabled={loading}
                  className={styles.select}
                >
                  <option value="">{t("assignmentChanges.changeReasonPlaceholder")}</option>
                  <option value="driver_apology">{t("assignmentChanges.reasonDriverApology")}</option>
                  <option value="breakdown">{t("assignmentChanges.reasonBreakdown")}</option>
                  <option value="office_decision">{t("assignmentChanges.reasonOfficeDecision")}</option>
                  <option value="other">{t("assignmentChanges.reasonOther")}</option>
                </select>
                {changeReasonCategory === "other" && (
                  <input
                    type="text"
                    value={changeReasonOther}
                    onChange={(e) => setChangeReasonOther(e.target.value)}
                    className={styles.select}
                    placeholder={t("assignmentChanges.otherReasonPlaceholder")}
                    aria-label={t("assignmentChanges.otherReasonPlaceholder")}
                  />
                )}
                <span className={styles.fieldHint}>{t("assignmentChanges.reasonHelper")}</span>
              </div>
            </div>
          )}

          {needsOverride && (
            <div className={styles.section}>
              <div className={styles.field}>
                <label className={styles.fieldLabel}>{t("trips.dispatch.overrideReason")}</label>
                <textarea
                  value={overrideReason}
                  onChange={(e) => setOverrideReason(e.target.value)}
                  rows={2}
                  className={styles.textarea}
                  placeholder={t("trips.dispatch.overrideReasonPlaceholder")}
                />
                <span className={styles.fieldHint}>{t("trips.dispatch.overrideReasonHelper")}</span>
              </div>
            </div>
          )}

          {(slotWarnings.length > 0 || capacityMsg) && (
            <div className={styles.alert}>
              <AlertTriangle size={14} className={styles.alertIcon} />
              <div className={styles.alertList}>
                {slotWarnings.map((msg, i) => (
                  <span key={i}>{msg}</span>
                ))}
                {capacityMsg && <span>{capacityMsg}</span>}
              </div>
            </div>
          )}
        </div>

        <div className={`${styles.footer} ${styles.footerColumn}`}>
          {error && (
            <div role="alert" className={`${styles.alert} ${styles.footerAlert}`}>
              <AlertTriangle size={14} className={styles.alertIcon} />
              <span>{error}</span>
            </div>
          )}
          <div className={styles.footerActionsRow}>
            <button type="button" onClick={onClose} disabled={loading} className={styles.btn}>
              {t("common.cancel")}
            </button>
            <button
              type="button"
              onClick={handleSubmit}
              disabled={
                loading ||
                hardBlocked ||
                (needsOverride && !overrideReason.trim()) ||
                (isReplacement && !changeReasonText)
              }
              className={`${styles.btn} ${styles.primaryBtn}`}
            >
              {loading ? t("common.saving") : t("trips.dispatch.assign")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
