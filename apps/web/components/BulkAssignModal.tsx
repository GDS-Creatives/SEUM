"use client";

import { useEffect, useMemo, useState } from "react";
import { X, CheckCircle2, SkipForward, HelpCircle, RefreshCw } from "lucide-react";
import { useLanguage } from "@/lib/i18n";

interface BulkLeg {
  id: string;
  legCode: string | null;
  legDate: string;
  departureTime: string | null;
  origin: string;
  destination: string;
  passengerCount: number;
  requiredVehicleCount: number | null;
  assignments: any[];
  status: string;
}

interface BusOption {
  id: string;
  plateNumber: string;
  vehicleType?: string | null;
  capacitySeated: number;
}

interface DriverOption {
  id: string;
  name: string;
}

interface BulkResult {
  legId: string;
  legCode: string | null;
  status: "assigned" | "skipped" | "needs_decision";
  reason?: string;
}

interface BulkAssignModalProps {
  open: boolean;
  onClose: () => void;
  tripId: string;
  legs: BulkLeg[];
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

export default function BulkAssignModal({ open, onClose, tripId, legs, onAssigned }: BulkAssignModalProps) {
  const { t } = useLanguage();
  const [buses, setBuses] = useState<BusOption[]>([]);
  const [drivers, setDrivers] = useState<DriverOption[]>([]);
  const [busesLoading, setBusesLoading] = useState(false);
  const [driversLoading, setDriversLoading] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [busId, setBusId] = useState("");
  const [driverId, setDriverId] = useState("");
  const [overrideReason, setOverrideReason] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [results, setResults] = useState<BulkResult[] | null>(null);

  const assignableLegs = useMemo(
    () => legs.filter((l) => l.status !== "completed" && l.status !== "cancelled"),
    [legs]
  );

  useEffect(() => {
    if (!open) return;
    setResults(null);
    setError("");
    setBusId("");
    setDriverId("");
    setOverrideReason("");
    setSelected(
      assignableLegs
        .filter((l) => (l.assignments || []).length === 0)
        .map((l) => l.id)
    );
    loadBuses();
    loadDrivers();
  }, [open, assignableLegs.length]);

  async function loadBuses() {
    setBusesLoading(true);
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
              vehicleType: b.vehicle_type || b.vehicleType || null,
              capacitySeated: Number(b.capacity_seated || b.capacitySeated || 0),
            }))
        );
      }
    } catch {
      setBuses([]);
    } finally {
      setBusesLoading(false);
    }
  }

  async function loadDrivers() {
    setDriversLoading(true);
    try {
      const token = localStorage.getItem("seum_access_token");
      const res = await fetch(`${API}/drivers?page=1&pageSize=100`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json();
      const driverList = Array.isArray(json.data) ? json.data : json.data?.drivers || [];
      setDrivers(
        driverList.map((d: any) => ({
          id: d.id,
          name: d.name || d.full_name || d.fullName || "",
        }))
      );
    } catch {
      setDrivers([]);
    } finally {
      setDriversLoading(false);
    }
  }

  function toggleLeg(id: string) {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function selectAll() {
    setSelected(assignableLegs.map((l) => l.id));
  }

  function selectNone() {
    setSelected([]);
  }

  async function handleSubmit() {
    setError("");
    if (selected.length === 0) {
      setError(t("trips.dispatch.bulkNoLegs"));
      return;
    }
    if (!busId || !driverId) {
      setError(t("trips.dispatch.fillAllSlots"));
      return;
    }
    setLoading(true);
    try {
      const token = localStorage.getItem("seum_access_token");
      const res = await fetch(`${API}/operations/trips/${tripId}/assign-legs-bulk`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          busId,
          driverId,
          legIds: selected,
          overrideReason: overrideReason.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!json.success) {
        setError(json.error?.message || json.message || t("trips.dispatch.assignFailed"));
        setLoading(false);
        return;
      }
      setResults(json.data.results || []);
      onAssigned();
    } catch {
      setError(t("trips.dispatch.networkError"));
    } finally {
      setLoading(false);
    }
  }

  if (!open) return null;

  const resultCounts = results
    ? {
        assigned: results.filter((r) => r.status === "assigned").length,
        skipped: results.filter((r) => r.status === "skipped").length,
        decision: results.filter((r) => r.status === "needs_decision").length,
      }
    : null;

  const hasResults = results !== null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center" role="dialog" aria-modal="true">
      <div className="fixed inset-0 bg-black/40 backdrop-blur-sm" onClick={onClose} aria-hidden="true" />
      <div className="relative w-full max-w-3xl mx-4 bg-surface border border-border rounded-xl shadow-2xl max-h-[90vh] flex flex-col">
        <div className="px-6 py-4 border-b border-border flex items-center justify-between">
          <div>
            <h3 className="text-base font-semibold text-text">{t("trips.dispatch.bulkAssignTitle")}</h3>
            <p className="text-xs text-text-secondary mt-1">{t("trips.dispatch.bulkAssignHint")}</p>
          </div>
          <button type="button" onClick={onClose} className="text-text-tertiary hover:text-text">
            <X size={18} />
          </button>
        </div>

        <div className="px-6 py-4 overflow-y-auto">
          {/* Bus + Driver row */}
          <div className="grid grid-cols-2 gap-4 mb-6">
            <div className="space-y-2">
              <label className="text-xs font-semibold uppercase tracking-wider text-text-secondary">
                {t("trips.dispatch.colBus")}
              </label>
              <select
                value={busId}
                onChange={(e) => setBusId(e.target.value)}
                disabled={loading || busesLoading}
                className="w-full px-3 py-2 bg-bg border border-border rounded text-text text-sm outline-none focus:border-primary cursor-not-allowed"
              >
                <option value="" disabled>
                  {busesLoading ? t("common.loading") : t("trips.dispatch.selectBus")}
                </option>
                {buses.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.plateNumber}
                    {b.vehicleType ? ` · ${b.vehicleType}` : ""}
                    {b.capacitySeated > 0 ? ` · ${b.capacitySeated} seats` : ""}
                  </option>
                ))}
              </select>
              {busesLoading && (
                <p className="text-[10px] text-text-tertiary">{t("common.loading")}</p>
              )}
            </div>
            <div className="space-y-2">
              <label className="text-xs font-semibold uppercase tracking-wider text-text-secondary">
                {t("trips.dispatch.colDriver")}
              </label>
              <select
                value={driverId}
                onChange={(e) => setDriverId(e.target.value)}
                disabled={loading || driversLoading}
                className="w-full px-3 py-2 bg-bg border border-border rounded text-text text-sm outline-none focus:border-primary cursor-not-allowed"
              >
                <option value="" disabled>
                  {driversLoading ? t("common.loading") : t("trips.dispatch.selectDriver")}
                </option>
                {drivers.map((d) => (
                  <option key={d.id} value={d.id}>{d.name}</option>
                ))}
              </select>
              {driversLoading && (
                <p className="text-[10px] text-text-tertiary">{t("common.loading")}</p>
              )}
            </div>
          </div>

          {/* Legs list */}
          <div className="border border-border rounded-lg mb-6">
            <div className="px-4 py-3 border-b border-border flex items-center justify-between bg-bg">
              <span className="text-xs font-semibold uppercase tracking-wider text-text-secondary">
                {t("trips.dispatch.bulkLegs")}
              </span>
              <span className="text-xs text-text-secondary">
                ({selected.length}/{assignableLegs.length})
              </span>
            </div>
            <div className="px-2 pb-2 flex items-center justify-between gap-2 text-xs">
              <button
                type="button"
                onClick={selectAll}
                disabled={loading || selected.length === assignableLegs.length}
                className="px-2 py-1 text-text-secondary hover:text-text underline-offset-4 hover:underline disabled:opacity-50"
              >
                {t("trips.dispatch.bulkSelectAll")}
              </button>
              <button
                type="button"
                onClick={selectNone}
                disabled={loading || selected.length === 0}
                className="px-2 py-1 text-text-secondary hover:text-text underline-offset-4 hover:underline disabled:opacity-50"
              >
                {t("trips.dispatch.bulkClear")}
              </button>
            </div>
            <div className="divide-y divide-border max-h-64 overflow-y-auto">
              {assignableLegs.length === 0 ? (
                <div className="px-4 py-4 text-center text-text-secondary text-sm">
                  {t("trips.dispatch.bulkNoLegs")}
                </div>
              ) : (
                assignableLegs.map((leg) => {
                  const assignedCount = (leg.assignments || []).length;
                  const required = Math.max(1, Number(leg.requiredVehicleCount || 1));
                  const alreadyAssigned = assignedCount > 0;
                  const isSelected = selected.includes(leg.id);
                  return (
                    <label
                      key={leg.id}
                      className={`flex items-start gap-3 px-3 py-3 cursor-pointer ${
                        isSelected ? "bg-blue-50 border-l-2 border-l-blue-600" : "hover:bg-hover border-l-2 border-l-transparent"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleLeg(leg.id)}
                        disabled={loading || alreadyAssigned}
                        className="mt-0.5 shrink-0 text-blue-600 border-gray-300 focus:ring-blue-500 disabled:opacity-50"
                      />
                      <span className="flex-1">
                        <span className="block text-sm text-text font-medium">
                          {leg.legCode || leg.id.slice(0, 8)}
                        </span>
                        <span className="block text-xs text-text-secondary">
                          {leg.origin} → {leg.destination}
                          {leg.legDate && ` · ${leg.legDate}`}
                          {leg.departureTime && ` · ${leg.departureTime.slice(0, 5)}`}
                          {leg.passengerCount > 0 && ` · ${leg.passengerCount} pax`}
                        </span>
                        <span className="block text-xs text-text-secondary">
                          {assignedCount}/{required} assigned
                        </span>
                      </span>
                      {alreadyAssigned && (
                        <span className="text-xs text-text-tertiary">Already assigned</span>
                      )}
                      {required > 1 && !alreadyAssigned && (
                        <span className="text-xs text-amber-600 font-semibold">
                          {required} vehicles
                        </span>
                      )}
                    </label>
                  );
                })
              )}
            </div>
          </div>

          {/* Override reason */}
          {!hasResults && (
            <div className="mt-6">
              <label className="block text-xs font-semibold uppercase tracking-wider text-text-secondary mb-2">
                {t("trips.dispatch.overrideReason")}
              </label>
              <textarea
                value={overrideReason}
                onChange={(e) => setOverrideReason(e.target.value)}
                rows={2}
                disabled={loading}
                placeholder={t("trips.dispatch.overrideReasonPlaceholder")}
                className="w-full px-3 py-2 bg-bg border border-border rounded text-text text-sm outline-none focus:border-primary disabled:opacity-50"
              />
              <p className="text-[10px] text-text-tertiary mt-1">
                {t("trips.dispatch.overrideReasonHelper")}
              </p>
            </div>
          )}

          {/* Results */}
          {hasResults && resultCounts && (
            <div className="mt-6 rounded-lg border border-border overflow-hidden">
              <div className="px-4 py-3 border-b border-border bg-bg flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-text-secondary">
                  {t("trips.dispatch.bulkResults")}
                </span>
                <span className="text-sm font-medium text-text">
                  {interpolate(t("trips.dispatch.bulkSuccess"), {
                    assigned: resultCounts.assigned,
                    skipped: resultCounts.skipped,
                    decision: resultCounts.decision,
                  })}
                </span>
              </div>
              <div className="divide-y divide-border max-h-60 overflow-y-auto">
                {results.map((r) => (
                  <div key={r.legId} className="flex items-start gap-3 px-4 py-3 text-sm">
                    {r.status === "assigned" && (
                      <CheckCircle2 size={14} className="text-emerald-600 mt-0.5 shrink-0" />
                    )}
                    {r.status === "skipped" && (
                      <SkipForward size={14} className="text-red-600 mt-0.5 shrink-0" />
                    )}
                    {r.status === "needs_decision" && (
                      <HelpCircle size={14} className="text-amber-600 mt-0.5 shrink-0" />
                    )}
                    <span className="flex-1 min-w-0">
                      <span className="block text-sm text-text font-medium truncate">
                        {r.legCode || r.legId.slice(0, 8)}
                      </span>
                      <span className="block text-xs text-text-secondary">
                        {r.status === "assigned"
                          ? t("trips.dispatch.bulkAssigned")
                          : r.status === "skipped"
                            ? t("trips.dispatch.bulkSkipped")
                            : t("trips.dispatch.bulkNeedsDecision")}
                        {r.reason && ` — ${r.reason}`}
                      </span>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {error && (
            <div className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
              {error}
            </div>
          )}
        </div>

        <div className="px-6 py-4 border-t border-border flex gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={loading}
            className="flex-1 px-4 py-2 bg-surface border border-border rounded text-text text-sm font-semibold hover:bg-hover disabled:opacity-50"
          >
            {results ? t("common.close") : t("common.cancel")}
          </button>
          {!results && (
            <button
              type="button"
              onClick={handleSubmit}
              disabled={
                loading ||
                selected.length === 0 ||
                !busId ||
                !driverId ||
                busesLoading ||
                driversLoading
              }
              className="flex-1 px-4 py-2 bg-primary border border-primary rounded text-white text-sm font-semibold hover:bg-primary-hover disabled:opacity-50"
            >
              {loading ? (
                <span className="flex items-center gap-2">
                  <RefreshCw size={14} className="animate-spin" />
                  {t("common.saving")}
                </span>
              ) : (
                t("trips.dispatch.bulkAssign")
              )}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
