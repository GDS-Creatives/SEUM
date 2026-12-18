"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  X,
  CheckCircle2,
  SkipForward,
  HelpCircle,
  RefreshCw,
  AlertTriangle,
  Bus,
  UserRound,
} from "lucide-react";
import { useLanguage } from "@/lib/i18n";
import styles from "./AssignModals.module.css";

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

type BusStatus = "available" | "busy" | "in_maintenance" | "out_of_service" | "document_expired";
type DriverStatus = "available" | "busy" | "on_leave" | "expired";

interface BusOption {
  id: string;
  plateNumber: string;
  vehicleType?: string | null;
  capacitySeated: number;
  status: BusStatus;
  conflictingLeg?: string | null;
}

interface DriverOption {
  id: string;
  name: string;
  availability: DriverStatus;
  conflictingLeg?: string | null;
  licenseStatus?: string;
  licenseLabel?: string | null;
  medicalFitnessExpiry?: string | null;
  medicalStatus?: string;
  medicalLabel?: string | null;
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

/** Worst status wins when a bus/driver is checked across several leg dates. */
function worstBusStatus(a: BusStatus, b: BusStatus): BusStatus {
  const rank: Record<BusStatus, number> = {
    available: 0,
    busy: 1,
    in_maintenance: 2,
    document_expired: 3,
    out_of_service: 4,
  };
  return rank[b] > rank[a] ? b : a;
}

function worstDriverStatus(a: DriverStatus, b: DriverStatus): DriverStatus {
  const rank: Record<DriverStatus, number> = {
    available: 0,
    busy: 1,
    on_leave: 2,
    expired: 3,
  };
  return rank[b] > rank[a] ? b : a;
}

export default function BulkAssignModal({ open, onClose, tripId, legs, onAssigned }: BulkAssignModalProps) {
  const { t } = useLanguage();
  const [buses, setBuses] = useState<BusOption[]>([]);
  const [drivers, setDrivers] = useState<DriverOption[]>([]);
  const [availabilityLoading, setAvailabilityLoading] = useState(false);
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const selectedDates = useMemo(() => {
    const list = selected.length > 0 ? assignableLegs.filter((l) => selected.includes(l.id)) : assignableLegs;
    return Array.from(new Set(list.map((l) => l.legDate))).filter(Boolean);
  }, [assignableLegs, selected]);

  const loadAvailability = useCallback(async () => {
    if (selectedDates.length === 0) {
      setBuses([]);
      setDrivers([]);
      return;
    }
    setAvailabilityLoading(true);
    try {
      const token = localStorage.getItem("seum_access_token");
      const headers = { Authorization: `Bearer ${token}` };
      const busByDate = await Promise.all(
        selectedDates.map(async (date) => {
          const params = new URLSearchParams({ date });
          const res = await fetch(`${API}/operations/buses/availability?${params}`, { headers });
          const json = await res.json();
          return json.success && Array.isArray(json.data) ? json.data : [];
        })
      );
      const driverByDate = await Promise.all(
        selectedDates.map(async (date) => {
          const params = new URLSearchParams({ date });
          const res = await fetch(`${API}/operations/drivers/availability?${params}`, { headers });
          const json = await res.json();
          return json.success && json.data?.drivers ? json.data.drivers : [];
        })
      );

      const busMap = new Map<string, BusOption>();
      busByDate.flat().forEach((b: any) => {
        const next: BusOption = {
          id: b.id,
          plateNumber: b.plateNumber || b.plate_number || "",
          vehicleType: b.vehicleType || b.vehicle_type || null,
          capacitySeated: Number(b.capacitySeated || b.capacity_seated || 0),
          status: (b.status || "available") as BusStatus,
          conflictingLeg: b.conflictingLeg || null,
        };
        const prev = busMap.get(next.id);
        busMap.set(next.id, prev ? { ...next, status: worstBusStatus(prev.status, next.status) } : next);
      });
      setBuses(Array.from(busMap.values()).sort((a, b) => a.plateNumber.localeCompare(b.plateNumber)));

      const driverMap = new Map<string, DriverOption>();
      driverByDate.flat().forEach((d: any) => {
        const next: DriverOption = {
          id: d.id,
          name: d.name,
          availability: (d.availability || "available") as DriverStatus,
          conflictingLeg: d.conflictingLeg || null,
          licenseStatus: d.licenseStatus,
          licenseLabel: d.licenseLabel || null,
          medicalFitnessExpiry: d.medicalFitnessExpiry || null,
          medicalStatus: d.medicalStatus,
          medicalLabel: d.medicalLabel || null,
        };
        const prev = driverMap.get(next.id);
        driverMap.set(next.id, prev ? {
          ...next,
          availability: worstDriverStatus(prev.availability, next.availability),
          licenseStatus: prev.licenseStatus === "expired" ? prev.licenseStatus : (next.licenseStatus || prev.licenseStatus),
          licenseLabel: prev.licenseStatus === "expired" ? prev.licenseLabel : (next.licenseLabel || prev.licenseLabel),
          medicalStatus: prev.medicalStatus === "expired" ? prev.medicalStatus : (next.medicalStatus || prev.medicalStatus),
          medicalLabel: prev.medicalStatus === "expired" ? prev.medicalLabel : (next.medicalLabel || prev.medicalLabel),
        } : next);
      });
      setDrivers(Array.from(driverMap.values()).sort((a, b) => a.name.localeCompare(b.name)));
    } catch {
      setBuses([]);
      setDrivers([]);
    } finally {
      setAvailabilityLoading(false);
    }
  }, [selectedDates]);

  useEffect(() => {
    if (!open) return;
    loadAvailability();
  }, [open, loadAvailability]);

  function busBlocked(bus: BusOption): boolean {
    return bus.status !== "available";
  }

  function driverBlocked(driver: DriverOption): boolean {
    return (
      driver.availability !== "available" ||
      driver.licenseStatus === "expired" ||
      driver.medicalStatus === "expired"
    );
  }

  function isExpiringSoon(status?: string): boolean {
    return status === "expiring" || status === "expiring_soon";
  }

  function busStatusLabel(bus: BusOption): string | null {
    switch (bus.status) {
      case "busy":
        return `${t("trips.dispatch.busy")}${bus.conflictingLeg ? `: ${bus.conflictingLeg}` : ""}`;
      case "in_maintenance":
        return t("trips.dispatch.inMaintenance");
      case "out_of_service":
        return t("trips.dispatch.outOfService");
      case "document_expired":
        return t("trips.dispatch.documentExpired");
      default:
        return null;
    }
  }

  function driverStatusLabel(driver: DriverOption): string {
    if (driver.availability === "busy") {
      return `${t("trips.dispatch.busy")}${driver.conflictingLeg ? `: ${driver.conflictingLeg}` : ""}`;
    }
    if (driver.availability === "on_leave") {
      return t("trips.dispatch.driverOnLeave");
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

  function toggleLeg(id: string) {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function selectAll() {
    setSelected(assignableLegs.map((l) => l.id));
  }

  function selectNone() {
    setSelected([]);
  }

  const selectedBus = buses.find((b) => b.id === busId);
  const selectedDriver = drivers.find((d) => d.id === driverId);
  const capacityWarning = (() => {
    if (!selectedBus) return "";
    const maxPax = Math.max(
      0,
      ...assignableLegs.filter((l) => selected.includes(l.id)).map((l) => Number(l.passengerCount || 0))
    );
    if (maxPax > 0 && selectedBus.capacitySeated > 0 && selectedBus.capacitySeated < maxPax) {
      return interpolate(t("trips.dispatch.warnCapacityShortfall"), {
        cap: selectedBus.capacitySeated,
        pax: maxPax,
      });
    }
    return "";
  })();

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
    if ((selectedBus && busBlocked(selectedBus)) || (selectedDriver && driverBlocked(selectedDriver))) {
      setError(t("trips.dispatch.assignFailed"));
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
    <div className={styles.overlay} role="dialog" aria-modal="true" aria-labelledby="bulk-assign-title">
      <div className={`${styles.modal} ${styles.modalWide}`}>
        <div className={styles.header}>
          <div className={styles.headerText}>
            <h3 id="bulk-assign-title" className={styles.title}>
              {t("trips.dispatch.bulkAssignTitle")}
            </h3>
            <p className={styles.subtitle}>{t("trips.dispatch.bulkAssignHint")}</p>
          </div>
          <button type="button" onClick={onClose} className={styles.closeBtn} aria-label={t("common.close")}>
            <X size={16} />
          </button>
        </div>

        <div className={styles.body}>
          <div className={styles.summary}>
            <div className={styles.summaryItem}>
              <span className={styles.summaryLabel}>{t("trips.dispatch.colBus")}</span>
              <span className={styles.summaryValue}>
                <Bus size={12} />
                <select
                  value={busId}
                  onChange={(e) => setBusId(e.target.value)}
                  disabled={loading || availabilityLoading}
                  className={styles.select}
                >
                  <option value="">
                    {availabilityLoading ? t("common.loading") : t("trips.dispatch.selectBus")}
                  </option>
                  {buses.map((b) => {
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
              </span>
            </div>

            <div className={styles.summaryItem}>
              <span className={styles.summaryLabel}>{t("trips.dispatch.colDriver")}</span>
              <span className={styles.summaryValue}>
                <UserRound size={12} />
                <select
                  value={driverId}
                  onChange={(e) => setDriverId(e.target.value)}
                  disabled={loading || availabilityLoading}
                  className={styles.select}
                >
                  <option value="">
                    {availabilityLoading ? t("common.loading") : t("trips.dispatch.selectDriver")}
                  </option>
                  {drivers.map((d) => (
                    <option key={d.id} value={d.id} disabled={driverBlocked(d)}>
                      {d.name} · {driverStatusLabel(d)}
                    </option>
                  ))}
                </select>
              </span>
            </div>
          </div>

          <div className={styles.section}>
            <div className={styles.toolbar}>
              <span className={styles.sectionTitle}>{t("trips.dispatch.bulkLegs")}</span>
              <span className={styles.sectionMeta}>
                {selected.length}/{assignableLegs.length}
              </span>
            </div>
            <div className={styles.toolbar}>
              <button
                type="button"
                onClick={selectAll}
                disabled={loading || selected.length === assignableLegs.length}
                className={styles.linkBtn}
              >
                {t("trips.dispatch.bulkSelectAll")}
              </button>
              <button
                type="button"
                onClick={selectNone}
                disabled={loading || selected.length === 0}
                className={styles.linkBtn}
              >
                {t("trips.dispatch.bulkClear")}
              </button>
            </div>

            <div className={styles.legList}>
              {assignableLegs.length === 0 ? (
                <div className={styles.legRow}>
                  <span className={styles.legMeta}>{t("trips.dispatch.bulkNoLegs")}</span>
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
                      className={[
                        styles.legRow,
                        isSelected ? styles.legRowSelected : "",
                        alreadyAssigned ? styles.legRowDisabled : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                    >
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleLeg(leg.id)}
                        disabled={loading || alreadyAssigned}
                        className={styles.legCheck}
                      />
                      <span className={styles.legMain}>
                        <span className={styles.legTitle}>
                          {leg.legCode || leg.id.slice(0, 8)}
                        </span>
                        <span className={styles.legMeta}>
                          {leg.origin} → {leg.destination}
                          {leg.legDate ? ` · ${leg.legDate}` : ""}
                          {leg.departureTime ? ` · ${leg.departureTime.slice(0, 5)}` : ""}
                          {leg.passengerCount > 0 ? ` · ${leg.passengerCount} pax` : ""}
                        </span>
                        <span className={styles.legMeta}>
                          {assignedCount}/{required} assigned
                        </span>
                      </span>
                      {alreadyAssigned && (
                        <span className={styles.legAssigned}>{t("trips.dispatch.bulkAlreadyAssigned")}</span>
                      )}
                      {required > 1 && !alreadyAssigned && (
                        <span className={styles.legNeeded}>{required} vehicles</span>
                      )}
                    </label>
                  );
                })
              )}
            </div>
          </div>

          {!hasResults && (
            <div className={styles.section}>
              <div className={styles.field}>
                <label className={styles.fieldLabel}>{t("trips.dispatch.overrideReason")}</label>
                <textarea
                  value={overrideReason}
                  onChange={(e) => setOverrideReason(e.target.value)}
                  rows={2}
                  disabled={loading}
                  placeholder={t("trips.dispatch.overrideReasonPlaceholder")}
                  className={styles.textarea}
                />
                <span className={styles.fieldHint}>{t("trips.dispatch.overrideReasonHelper")}</span>
              </div>
            </div>
          )}

          {capacityWarning && (
            <div className={`${styles.alert} ${styles.warn}`}>
              <AlertTriangle size={14} className={styles.alertIcon} />
              <span>{capacityWarning}</span>
            </div>
          )}

          {hasResults && resultCounts && (
            <div className={styles.section}>
              <div className={styles.sectionHeader}>
                <span className={styles.sectionTitle}>{t("trips.dispatch.bulkResults")}</span>
                <span className={styles.sectionMeta}>
                  {interpolate(t("trips.dispatch.bulkSuccess"), {
                    assigned: resultCounts.assigned,
                    skipped: resultCounts.skipped,
                    decision: resultCounts.decision,
                  })}
                </span>
              </div>
              <div className={styles.results}>
                {results.map((r) => (
                  <div key={r.legId} className={styles.resultRow}>
                    {r.status === "assigned" && (
                      <CheckCircle2 size={14} className={styles.resultIconOk} />
                    )}
                    {r.status === "skipped" && (
                      <SkipForward size={14} className={styles.resultIconSkip} />
                    )}
                    {r.status === "needs_decision" && (
                      <HelpCircle size={14} className={styles.resultIconDecision} />
                    )}
                    <span className={styles.legMain}>
                      <span className={styles.legTitle}>{r.legCode || r.legId.slice(0, 8)}</span>
                      <span className={styles.legMeta}>
                        {r.status === "assigned"
                          ? t("trips.dispatch.bulkAssigned")
                          : r.status === "skipped"
                            ? t("trips.dispatch.bulkSkipped")
                            : t("trips.dispatch.bulkNeedsDecision")}
                        {r.reason ? ` — ${r.reason}` : ""}
                      </span>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {error && (
            <div className={styles.alert}>
              <AlertTriangle size={14} className={styles.alertIcon} />
              <span>{error}</span>
            </div>
          )}
        </div>

        <div className={styles.footer}>
          <button type="button" onClick={onClose} disabled={loading} className={styles.btn}>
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
                availabilityLoading ||
                (selectedBus ? busBlocked(selectedBus) : true) ||
                (selectedDriver ? driverBlocked(selectedDriver) : true)
              }
              className={`${styles.btn} ${styles.primaryBtn}`}
            >
              {loading ? (
                <>
                  <RefreshCw size={13} className={styles.spinner} />
                  {t("common.saving")}
                </>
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
