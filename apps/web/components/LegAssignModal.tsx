"use client";

import { useState, useEffect, useCallback } from "react";
import { Bus, UserRound, AlertTriangle, X, Plus, Minus, Clock, Trash2 } from "lucide-react";
import { useLanguage } from "@/lib/i18n";

interface BusOption {
  id: string;
  plateNumber: string;
  make?: string | null;
  model?: string | null;
  vehicleType?: string | null;
  capacitySeated: number;
  isActive: boolean;
  availability?: 'available' | 'busy' | 'in_maintenance' | 'out_of_service' | 'document_expired';
  conflictingLeg?: string | null;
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
}

interface SlotState {
  busId: string | null;
  driverId: string | null;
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
  const { lang, t } = useLanguage();
  const [buses, setBuses] = useState<BusOption[]>([]);
  const [drivers, setDrivers] = useState<DriverOption[]>([]);
  const [busAvailability, setBusAvailability] = useState<Record<string, { status: string; conflictingLeg?: string | null }>>({});
  const [slots, setSlots] = useState<SlotState[]>([{ busId: null, driverId: null }]);
  const [overrideReason, setOverrideReason] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const requiredSlots = Math.max(1, Number(leg.requiredVehicleCount || 1));
  const allSlotsFilled = slots.every((s) => !!s.busId && !!s.driverId);
  const someSlotsFilled = slots.some((s) => !!s.busId || !!s.driverId);

  useEffect(() => {
    if (!open) return;
    loadBuses();
    loadDrivers();
    loadBusAvailability();
    initSlots();
  }, [open]);

  function initSlots() {
    const existing = leg.assignments || [];
    const count = Math.max(requiredSlots, existing.length);
    const newSlots: SlotState[] = [];
    for (let i = 0; i < count; i++) {
      const a = existing[i];
      newSlots.push({
        busId: a?.busId || a?.bus_id || null,
        driverId: a?.driverId || a?.driver_id || null,
      });
    }
    setSlots(newSlots);
  }

  async function loadBuses() {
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
            }))
        );
      }
    } catch {}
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
          }))
        );
      }
    } catch {}
  }

  async function loadBusAvailability() {
    try {
      const token = localStorage.getItem("seum_access_token");
      const params = new URLSearchParams({
        date: leg.legDate,
        startTime: leg.departureTime || "",
        endTime: leg.arrivalTime || leg.departureTime || "",
        excludeLegId: leg.id,
      });
      const res = await fetch(`${API}/buses/availability?${params}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json();
      if (json.success && Array.isArray(json.data)) {
        const byBus: Record<string, { status: string; conflictingLeg?: string | null }> = {};
        json.data.forEach((b: any) => {
          byBus[b.id] = { status: b.status, conflictingLeg: b.conflictingLeg || null };
        });
        // Merge availability into existing bus options
        setBuses((prev) => prev.map((b) => ({ ...b, ...byBus[b.id] })));
        setBusAvailability(byBus);
      }
    } catch {}
  }

  function computeSlotWarnings(slotIndex: number): string[] {
    const w: string[] = [];
    const s = slots[slotIndex];
    if (!s?.busId || !s?.driverId) return w;
    const bus = buses.find((b) => b.id === s.busId);
    const driver = drivers.find((d) => d.id === s.driverId);
    if (!bus || !driver) return w;

    const pax = Number(leg.passengerCount || 0);
    const cap = Number(bus.capacitySeated || 0);
    if (pax > 0 && cap < pax) {
      w.push(
        interpolate(t("trips.dispatch.warnCapacityShortfall"), { cap, pax }) ||
          `Capacity ${cap} below ${pax} passengers`
      );
    }
    const reqType = leg.vehicleType || bus.vehicleType;
    if (reqType && bus.vehicleType && !typesMatch(reqType, bus.vehicleType)) {
      w.push(
        interpolate(t("trips.dispatch.warnVehicleTypeMismatch"), {
          req: reqType,
          actual: bus.vehicleType,
        }) ||
          `Vehicle type mismatch: requires ${reqType}, bus is ${bus.vehicleType}`
      );
    }
    if (driver.availability === "busy") {
      w.push(driver.conflictingLeg || t("trips.dispatch.driverBusy"));
    }
    if (driver.availability === "on_leave") {
      w.push(driver.conflictingLeg || t("trips.dispatch.driverOnLeave"));
    }
    if (driver.licenseStatus === "expired") {
      w.push(driver.licenseLabel || t("trips.dispatch.driverLicenseExpired"));
    }
    return w;
  }

  function typesMatch(a: string, b: string): boolean {
    const A = String(a).toLowerCase().replace(/[^a-z0-9]/g, "");
    const B = String(b).toLowerCase().replace(/[^a-z0-9]/g, "");
    if (!A || !B) return true;
    return A === B || A.includes(B) || B.includes(A);
  }

  function addSlot() {
    setSlots([...slots, { busId: null, driverId: null }]);
  }

  function removeSlot(index: number) {
    if (slots.length <= 1) return;
    setSlots(slots.filter((_, i) => i !== index));
  }

  function allWarnings(): string[] {
    const w: string[] = [];
    slots.forEach((_, i) => {
      computeSlotWarnings(i).forEach((msg) => w.push(`Slot ${i + 1}: ${msg}`));
    });
    return w;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");

    const filledSlots = slots.filter((s) => s.busId && s.driverId);
    if (filledSlots.length < requiredSlots && !overrideReason.trim()) {
      setError(t("trips.dispatch.fillAllSlots"));
      return;
    }

    // Check for duplicate buses or drivers across slots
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

    setLoading(true);
    try {
      const token = localStorage.getItem("seum_access_token");
      const res = await fetch(`${API}/trip-legs/${leg.id}/assign-slots`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          slots: filledSlots.map((s, i) => ({
            slotIndex: i,
            busId: s.busId!,
            driverId: s.driverId!,
          })),
          overrideReason: overrideReason.trim() || undefined,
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

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center" role="dialog" aria-modal="true">
      <div
        className="fixed inset-0 bg-black/40 backdrop-blur-sm"
        onClick={onClose}
        aria-hidden="true"
      />
      <div className="relative w-full max-w-2xl mx-4 bg-surface border border-border rounded-xl shadow-2xl animate-in fade-in slide-in-from-bottom-2 duration-200">
        <div className="px-6 py-4 border-b border-border flex items-center justify-between">
          <h3 className="text-base font-semibold text-text">
            {leg.assignments.length > 0
              ? t("trips.dispatch.editAssignment")
              : t("trips.dispatch.assignLeg")}
          </h3>
          <button type="button" onClick={onClose} className="text-text-tertiary hover:text-text">
            <X size={18} />
          </button>
        </div>
        <div className="px-6 py-4">
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <Clock size={14} />
              <span className="text-sm text-text-secondary">
                {t("trips.dispatch.pickupAt")}:{" "}
                {leg.departureTime ? leg.departureTime.slice(0, 5) : "—"}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <Bus size={14} />
              <span className="text-sm text-text-secondary">
                {t("trips.dispatch.route")}:{" "}
                {leg.origin} → {leg.destination}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <UserRound size={14} />
              <span className="text-sm text-text-secondary">
                {t("trips.dispatch.pax")}: {leg.passengerCount}
              </span>
            </div>
          </div>

          <div className="border border-border rounded-lg p-4 mt-4">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-text-secondary">
                {t("trips.dispatch.slots")}
              </span>
              <span className="text-xs text-text-secondary">
                {interpolate(t("trips.dispatch.slotsRequired"), { n: requiredSlots })}
              </span>
            </div>
            <div className="space-y-2">
              {slots.map((slot, i) => (
                <div key={i} className="border border-border rounded p-3">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xs font-semibold text-text-secondary">
                      {interpolate(t("trips.dispatch.slot"), { n: i + 1 })}
                    </span>
                    {slots.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removeSlot(i)}
                        className="text-text-tertiary hover:text-text-destructive"
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-2">
                      <label className="text-xs font-semibold uppercase tracking-wider text-text-secondary">
                        {t("trips.dispatch.colBus")}
                      </label>
                      <select
                        value={slot.busId || ""}
                        onChange={(e) => {
                          const next = [...slots];
                          next[i].busId = e.target.value || null;
                          setSlots(next);
                        }}
                        disabled={loading}
                        className="w-full px-3 py-2 bg-bg border border-border rounded text-text text-sm outline-none focus:border-primary"
                      >
                        <option value="">{t("trips.dispatch.selectBus")}</option>
                        {buses.map((b) => {
                          const avail = b.availability;
                          const statusLabel =
                            avail === 'busy' ? t("trips.dispatch.busy") :
                            avail === 'in_maintenance' ? t("trips.dispatch.inMaintenance") :
                            avail === 'out_of_service' ? t("trips.dispatch.outOfService") :
                            avail === 'document_expired' ? t("trips.dispatch.documentExpired") :
                            t("trips.dispatch.available");
                          const statusColor =
                            avail === 'available' ? 'text-emerald-600' :
                            avail === 'busy' || avail === 'document_expired' ? 'text-red-600' :
                            'text-amber-600';
                          return (
                            <option
                              key={b.id}
                              value={b.id}
                              disabled={avail && avail !== 'available'}
                              className={statusColor}
                            >
                              {b.plateNumber}
                              {b.vehicleType ? ` · ${b.vehicleType}` : ""}
                              {b.capacitySeated > 0 ? ` · ${b.capacitySeated} seats` : ""}
                              {avail && avail !== 'available' ? ` · ${statusLabel}` : ""}
                            </option>
                          );
                        })}
                      </select>
                    </div>
                    <div className="space-y-2">
                      <label className="text-xs font-semibold uppercase tracking-wider text-text-secondary">
                        {t("trips.dispatch.colDriver")}
                      </label>
                      <select
                        value={slot.driverId || ""}
                        onChange={(e) => {
                          const next = [...slots];
                          next[i].driverId = e.target.value || null;
                          setSlots(next);
                        }}
                        disabled={loading}
                        className="w-full px-3 py-2 bg-bg border border-border rounded text-text text-sm outline-none focus:border-primary"
                      >
                        <option value="">{t("trips.dispatch.selectDriver")}</option>
                        {drivers.map((d) => {
                          const badge =
                            d.availability === "busy"
                              ? "· busy"
                              : d.availability === "on_leave"
                                ? "· on leave"
                                : d.licenseStatus === "expired"
                                  ? "· license expired"
                                  : "· available";
                          const badgeClass =
                            d.availability === "available" && d.licenseStatus !== "expired"
                              ? "text-emerald-600"
                              : "text-text-secondary";
                          return (
                            <option
                              key={d.id}
                              value={d.id}
                              disabled={
                                d.availability === "busy" ||
                                d.availability === "on_leave" ||
                                d.licenseStatus === "expired"
                              }
                              className={badgeClass}
                            >
                              {d.name} {badge}
                            </option>
                          );
                        })}
                      </select>
                    </div>
                  </div>
                  {computeSlotWarnings(i).length > 0 && (
                    <div className="mt-1 rounded border border-red-200 bg-red-50 p-2">
                      <div className="flex items-start gap-1">
                        <AlertTriangle size={12} className="text-red-600 mt-0.5" />
                        <div className="text-xs text-red-800">
                          {computeSlotWarnings(i).map((msg, j) => (
                            <div key={j} className="flex items-start gap-1 mt-0.5">
                              <span className="mt-0.5 text-red-600">⚠</span>
                              <span>{msg}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              ))}
              <button
                type="button"
                onClick={addSlot}
                disabled={loading}
                className="w-full px-3 py-2 bg-surface border border-border border-dashed rounded text-text text-sm hover:bg-hover disabled:opacity-50"
              >
                <Plus size={14} /> {t("trips.dispatch.addSlot")}
              </button>
            </div>
          </div>

          {!allSlotsFilled && (
            <div className="mt-3">
              <label className="block text-xs font-semibold uppercase tracking-wider text-text-secondary mb-1">
                {t("trips.dispatch.overrideReason")}
              </label>
              <textarea
                value={overrideReason}
                onChange={(e) => setOverrideReason(e.target.value)}
                rows={2}
                className="w-full px-3 py-2 bg-bg border border-border rounded text-text text-sm outline-none focus:border-primary"
                placeholder={t("trips.dispatch.overrideReasonPlaceholder")}
              />
            </div>
          )}

          {slotWarnings.length > 0 && (
            <div className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3">
              <div className="flex items-start gap-2">
                <AlertTriangle size={14} className="text-red-600 mt-0.5" />
                <div className="text-sm text-red-800 space-y-1">
                  {slotWarnings.map((msg, i) => (
                    <div key={i} className="flex items-start gap-2">
                      <span className="mt-0.5 text-red-600">⚠</span>
                      <span>{msg}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {error && (
            <div className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
              {error}
            </div>
          )}

          <div className="flex gap-3 pt-4 border-t border-border">
            <button
              type="button"
              onClick={onClose}
              disabled={loading}
              className="flex-1 px-4 py-2 bg-surface border border-border rounded text-text text-sm font-semibold hover:bg-hover disabled:opacity-50"
            >
              {t("common.cancel")}
            </button>
            <button
              type="submit"
              onClick={handleSubmit}
              disabled={
                loading ||
                (!allSlotsFilled && !overrideReason.trim()) ||
                slotWarnings.some(
                  (w) => w.includes("expired") || w.includes("busy") || w.includes("leave")
                )
              }
              className="flex-1 px-4 py-2 bg-primary border border-primary rounded text-white text-sm font-semibold hover:bg-primary-hover disabled:opacity-50"
            >
              {loading ? t("common.saving") : t("trips.dispatch.assign")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
