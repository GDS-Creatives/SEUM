"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, Bus, RefreshCw, UserRound, X } from "lucide-react";
import { useLanguage } from "@/lib/i18n";
import styles from "./DispatchPlanModal.module.css";

const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000/api/v1";

interface PlanSlot {
  slotIndex: number;
  overallSlotIndex: number;
  busId: string;
  plateNumber: string;
  vehicleType: string | null;
  capacitySeated: number;
  driverId: string;
  driverName: string;
  deadheadKm: number;
  keptPair: boolean;
  keptBus: boolean;
  keptDriver: boolean;
}

interface PlanExistingSlot {
  assignmentId: string | null;
  plateNumber: string | null;
  driverName: string | null;
  capacitySeated: number;
  isPartner: boolean;
}

interface PlanLegShortage {
  missingVehicles: number;
  code: string;
  availableDrivers: number;
  availableBuses: number;
  reason: string;
}

interface PlanLeg {
  legId: string;
  tripNumber: string | null;
  legCode: string | null;
  legNo: number | null;
  departureTime: string | null;
  arrivalTime: string | null;
  origin: string;
  destination: string;
  passengerCount: number;
  requiredVehicles: number;
  vehicleType: string | null;
  existingSlots: PlanExistingSlot[];
  slots: PlanSlot[];
  shortage?: PlanLegShortage | null;
  emptyKm: number;
}

interface UnassignedLeg {
  legId: string;
  tripNumber: string | null;
  legCode: string | null;
  legNo: number | null;
  departureTime: string | null;
  origin: string;
  destination: string;
  missingSlots: number;
  code: string;
  reason: string;
  availableDrivers?: number | null;
  availableBuses?: number | null;
}

interface AlreadyAssignedLeg {
  legId: string;
  tripNumber: string | null;
  legCode: string | null;
  departureTime: string | null;
  origin: string;
  destination: string;
  requiredVehicles: number;
  slots: PlanExistingSlot[];
}

interface BusOption {
  id: string;
  plateNumber: string;
  vehicleType: string | null;
  capacitySeated: number;
  blocked: boolean;
  blockedReason: string | null;
}

interface DriverOption {
  id: string;
  name: string;
  blocked: boolean;
  blockedReason: string | null;
}

interface PlanResponse {
  date: string;
  generatedAt: string;
  plan: {
    date: string;
    legs: PlanLeg[];
    unassigned: UnassignedLeg[];
    alreadyAssigned: AlreadyAssignedLeg[];
    emptyKmBefore: number;
    emptyKmAfter: number;
    totalProposedSlots: number;
  };
  options: { buses: BusOption[]; drivers: DriverOption[] };
}

type SlotEdit = { busId: string; driverId: string };
type Edits = Record<string, SlotEdit[]>;

interface Props {
  open: boolean;
  date: string;
  onClose: () => void;
  onApproved: () => void;
}

function errorText(json: any, fallback: string): string {
  const details = json?.error?.details;
  if (Array.isArray(details) && details.length > 0) {
    return details.map((detail: any) => detail?.message || "").filter(Boolean).join(" · ");
  }
  return json?.error?.message || fallback;
}

export default function DispatchPlanModal({ open, date, onClose, onApproved }: Props) {
  const { t } = useLanguage();
  const [plan, setPlan] = useState<PlanResponse | null>(null);
  const [edits, setEdits] = useState<Edits>({});
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [approving, setApproving] = useState(false);
  const [error, setError] = useState("");
  const requestSeq = useRef(0);
  const tRef = useRef(t);
  tRef.current = t;

  const loadPlan = useCallback(async () => {
    const seq = ++requestSeq.current;
    setLoading(true);
    setError("");
    try {
      const token = localStorage.getItem("seum_access_token");
      const res = await fetch(
        `${API}/operations/dispatch-plan?date=${encodeURIComponent(date)}`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      const json = await res.json();
      if (seq !== requestSeq.current) return;
      if (!json.success) {
        setError(errorText(json, tRef.current("trips.dispatch.planFailed")));
        setPlan(null);
        return;
      }
      const data = json.data as PlanResponse;
      const nextEdits: Edits = {};
      for (const leg of data.plan.legs) {
        nextEdits[leg.legId] = leg.slots.map((slot) => ({
          busId: slot.busId,
          driverId: slot.driverId,
        }));
      }
      setPlan(data);
      setEdits(nextEdits);
      setSkipped(new Set());
    } catch {
      if (seq === requestSeq.current) {
        setError(tRef.current("trips.dispatch.networkError"));
        setPlan(null);
      }
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }, [date]);

  useEffect(() => {
    if (open) void loadPlan();
  }, [open, loadPlan]);

  useEffect(() => {
    if (!open) {
      requestSeq.current += 1;
      setPlan(null);
      setError("");
    }
  }, [open]);

  function updateSlot(legId: string, index: number, field: keyof SlotEdit, value: string) {
    setEdits((previous) => {
      const current = previous[legId] || [];
      const next = [...current];
      next[index] = { ...(next[index] || { busId: "", driverId: "" }), [field]: value };
      return { ...previous, [legId]: next };
    });
  }

  function toggleSkip(legId: string) {
    setSkipped((previous) => {
      const next = new Set(previous);
      if (next.has(legId)) next.delete(legId);
      else next.add(legId);
      return next;
    });
  }

  async function approve() {
    if (!plan) return;
    const legs = plan.plan.legs
      .filter((leg) => !skipped.has(leg.legId))
      .map((leg) => ({
        legId: leg.legId,
        slots: (edits[leg.legId] || [])
          .filter((slot) => slot.busId && slot.driverId)
          .map((slot) => ({ busId: slot.busId, driverId: slot.driverId })),
      }))
      .filter((leg) => leg.slots.length > 0);
    if (legs.length === 0) {
      setError(t("trips.dispatch.planNoChanges"));
      return;
    }

    setApproving(true);
    setError("");
    try {
      const token = localStorage.getItem("seum_access_token");
      const res = await fetch(`${API}/operations/dispatch-plan/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ date, legs }),
      });
      const json = await res.json();
      if (!json.success) {
        setError(errorText(json, t("trips.dispatch.planApproveFailed")));
        return;
      }
      onApproved();
    } catch {
      setError(t("trips.dispatch.networkError"));
    } finally {
      setApproving(false);
    }
  }

  function reasonOf(unassigned: UnassignedLeg): string {
    switch (unassigned.code) {
      case "locked": return t("trips.dispatch.planReasonLocked");
      case "existing_incomplete": return t("trips.dispatch.planReasonExistingIncomplete");
      case "no_bus": return t("trips.dispatch.planReasonNoBus");
      case "no_driver": return t("trips.dispatch.planReasonNoDriver");
      case "no_pair": return t("trips.dispatch.planReasonNoPair");
      case "capacity": return t("trips.dispatch.planReasonCapacity");
      case "over_assigned": return t("trips.dispatch.planReasonOverAssigned");
      // B23: real shortage with counts instead of the generic pair message.
      case "short_driver": return t("trips.dispatch.planReasonShortDriver")
        .replace("{{n}}", String(unassigned.availableDrivers ?? 0))
        .replace("{{needed}}", String(unassigned.missingSlots));
      case "short_bus": return t("trips.dispatch.planReasonShortBus")
        .replace("{{n}}", String(unassigned.availableBuses ?? 0))
        .replace("{{needed}}", String(unassigned.missingSlots));
      default: return unassigned.reason;
    }
  }

  function shortageReasonOf(shortage: PlanLegShortage, requiredVehicles: number): string {
    if (shortage.code === "short_driver") {
      return t("trips.dispatch.planReasonShortDriver")
        .replace("{{n}}", String(shortage.availableDrivers))
        .replace("{{needed}}", String(requiredVehicles));
    }
    if (shortage.code === "short_bus") {
      return t("trips.dispatch.planReasonShortBus")
        .replace("{{n}}", String(shortage.availableBuses))
        .replace("{{needed}}", String(requiredVehicles));
    }
    return shortage.reason;
  }

  function coveredSeats(leg: PlanLeg): number {
    const existing = leg.existingSlots.reduce((sum, slot) => sum + Number(slot.capacitySeated || 0), 0);
    const proposed = leg.slots.reduce((sum, slot) => sum + Number(slot.capacitySeated || 0), 0);
    return existing + proposed;
  }

  function legTitle(leg: { legCode: string | null; legNo?: number | null; tripNumber: string | null; departureTime: string | null; origin: string; destination: string }) {
    return `${leg.legCode || t("trips.dispatch.planLeg").replace("{{n}}", String(leg.legNo ?? ""))} · ${leg.tripNumber || ""} · ${leg.departureTime?.slice(0, 5) || "—"} · ${leg.origin} → ${leg.destination}`;
  }

  if (!open) return null;

  const buses = plan?.options.buses || [];
  const drivers = plan?.options.drivers || [];
  const proposed = plan?.plan.legs || [];
  const unassigned = plan?.plan.unassigned || [];
  const alreadyAssigned = plan?.plan.alreadyAssigned || [];
  const selectedLegs = proposed.filter((leg) => !skipped.has(leg.legId));
  const summary = plan
    ? t("trips.dispatch.planSummary")
      .replace("{{legs}}", String(proposed.length))
      .replace("{{slots}}", String(plan.plan.totalProposedSlots))
      .replace("{{km}}", String(plan.plan.emptyKmAfter))
    : "";

  return (
    <div className={styles.overlay} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className={styles.card} role="dialog" aria-modal="true" aria-label={t("trips.dispatch.planTitle")}>
        <div className={styles.header}>
          <div>
            <h2 className={styles.title}>{t("trips.dispatch.planTitle")} · {date}</h2>
            <p className={styles.subtitle}>{t("trips.dispatch.planDesc")}</p>
          </div>
          <div className={styles.headerActions}>
            <button type="button" className={styles.ghostBtn} onClick={() => void loadPlan()} disabled={loading || approving}>
              <RefreshCw size={12} /> {t("trips.dispatch.planRegenerate")}
            </button>
            <button type="button" className={styles.ghostBtn} onClick={onClose} aria-label={t("trips.dispatch.planClose")}>
              <X size={14} />
            </button>
          </div>
        </div>

        <div className={styles.body}>
          {loading && <div className={styles.notice}>{t("trips.dispatch.planGenerating")}</div>}
          {error && <div className={styles.error} role="alert"><AlertTriangle size={12} /> {error}</div>}

          {plan && !loading && (
            <>
              <div className={styles.summary}>
                <strong>{summary}</strong>
                <span>
                  {t("trips.dispatch.planEmptyKmBefore").replace("{{km}}", String(plan.plan.emptyKmBefore))}
                  {" · "}
                  {t("trips.dispatch.planEmptyKmAfter").replace("{{km}}", String(plan.plan.emptyKmAfter))}
                </span>
                <span className={styles.hint}>{t("trips.dispatch.planSwapNote")}</span>
              </div>

              {proposed.length === 0 && unassigned.length === 0 && alreadyAssigned.length === 0 && (
                <div className={styles.notice}>{t("trips.dispatch.planNoChanges")}</div>
              )}

              {proposed.length > 0 && (
                <section className={styles.section}>
                  <h3 className={styles.sectionTitle}>{t("trips.dispatch.planProposedLegs")}</h3>
                  {proposed.map((leg) => {
                    const isSkipped = skipped.has(leg.legId);
                    const legEdits = edits[leg.legId] || [];
                    return (
                      <article key={leg.legId} className={`${styles.legCard} ${isSkipped ? styles.legSkipped : ""}`}>
                        <div className={styles.legHeader}>
                          <div>
                            <strong className={styles.legTitle}>{legTitle(leg)}</strong>
                            <div className={styles.legMeta}>
                              {t("trips.dispatch.planPax").replace("{{pax}}", String(leg.passengerCount))}
                              {" · "}
                              {t("trips.dispatch.slotsRequired").replace("{{n}}", String(leg.requiredVehicles))}
                              {leg.vehicleType ? ` · ${leg.vehicleType}` : ""}
                            </div>
                          </div>
                          <button type="button" className={styles.linkBtn} onClick={() => toggleSkip(leg.legId)}>
                            {isSkipped ? t("trips.dispatch.planInclude") : t("trips.dispatch.planSkip")}
                          </button>
                        </div>

                        {leg.existingSlots.length > 0 && (
                          <div className={styles.existingRow}>
                            <span className={styles.tag}>{t("trips.dispatch.planExisting")}</span>
                            {leg.existingSlots.map((slot, index) => (
                              <span key={slot.assignmentId || `${slot.plateNumber}-${index}`} className={styles.existingChip}>
                                {slot.plateNumber || "—"}{slot.driverName ? ` · ${slot.driverName}` : ""}
                              </span>
                            ))}
                          </div>
                        )}

                        {leg.shortage && (
                          <div className={styles.partialWarning} role="alert">
                            <AlertTriangle size={12} />
                            <span>
                              {t("trips.dispatch.planPartialShortage")
                                .replace("{{covered}}", String(leg.requiredVehicles - leg.shortage.missingVehicles))
                                .replace("{{required}}", String(leg.requiredVehicles))}
                              {" — "}
                              {shortageReasonOf(leg.shortage, leg.requiredVehicles)}
                            </span>
                          </div>
                        )}
                        {leg.shortage && leg.passengerCount > 0 && coveredSeats(leg) < leg.passengerCount && (
                          <div className={styles.partialSeats} role="alert">
                            {t("trips.dispatch.planPartialSeatsShort")
                              .replace("{{covered}}", String(coveredSeats(leg)))
                              .replace("{{pax}}", String(leg.passengerCount))}
                          </div>
                        )}

                        <div className={styles.slots}>
                          {leg.slots.map((slot, index) => {
                            const choice = legEdits[index] || { busId: slot.busId, driverId: slot.driverId };
                            const selectedBus = buses.find((bus) => bus.id === choice.busId);
                            const selectedDriver = drivers.find((driver) => driver.id === choice.driverId);
                            return (
                              <div key={`${leg.legId}-${slot.overallSlotIndex}`} className={styles.slotRow}>
                                <span className={styles.slotLabel}>
                                  {t("trips.dispatch.slot").replace("{{n}}", String(slot.overallSlotIndex + 1))}
                                </span>
                                <label className={styles.field}>
                                  <span><Bus size={11} /> {t("trips.dispatch.colBus")}</span>
                                  <select
                                    value={choice.busId}
                                    aria-label={`${t("trips.dispatch.colBus")} ${leg.legCode || leg.legNo || ""} ${index + 1}`}
                                    onChange={(event) => updateSlot(leg.legId, index, "busId", event.target.value)}
                                    disabled={isSkipped || approving}
                                  >
                                    {buses.map((bus) => (
                                      <option key={bus.id} value={bus.id} disabled={bus.blocked}>
                                        {bus.plateNumber}{bus.vehicleType ? ` · ${bus.vehicleType}` : ""} · {bus.capacitySeated}
                                        {bus.blockedReason ? ` — ${t("trips.dispatch.planUnavailable").replace("{{reason}}", bus.blockedReason)}` : ""}
                                      </option>
                                    ))}
                                    {selectedBus && !buses.some((bus) => bus.id === selectedBus.id) && (
                                      <option value={selectedBus.id}>{selectedBus.plateNumber}</option>
                                    )}
                                  </select>
                                </label>
                                <label className={styles.field}>
                                  <span><UserRound size={11} /> {t("trips.dispatch.colDriver")}</span>
                                  <select
                                    value={choice.driverId}
                                    aria-label={`${t("trips.dispatch.colDriver")} ${leg.legCode || leg.legNo || ""} ${index + 1}`}
                                    onChange={(event) => updateSlot(leg.legId, index, "driverId", event.target.value)}
                                    disabled={isSkipped || approving}
                                  >
                                    {drivers.map((driver) => (
                                      <option key={driver.id} value={driver.id} disabled={driver.blocked}>
                                        {driver.name}
                                        {driver.blockedReason ? ` — ${t("trips.dispatch.planUnavailable").replace("{{reason}}", driver.blockedReason)}` : ""}
                                      </option>
                                    ))}
                                    {selectedDriver && !drivers.some((driver) => driver.id === selectedDriver.id) && (
                                      <option value={selectedDriver.id}>{selectedDriver.name}</option>
                                    )}
                                  </select>
                                </label>
                                <div className={styles.slotFlags}>
                                  {slot.keptPair && <span className={styles.keptChip}>{t("trips.dispatch.planKeptPair")}</span>}
                                  {slot.deadheadKm > 0 && (
                                    <span className={styles.kmChip}>{t("trips.dispatch.planEmptyKm").replace("{{km}}", String(slot.deadheadKm))}</span>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </article>
                    );
                  })}
                </section>
              )}

              {unassigned.length > 0 && (
                <section className={styles.section}>
                  <h3 className={styles.sectionTitle}>{t("trips.dispatch.planUnassignedLegs")}</h3>
                  <div className={styles.unassignedList}>
                    {unassigned.map((leg) => (
                      <div key={leg.legId} className={styles.unassignedItem}>
                        <AlertTriangle size={12} />
                        <span><strong>{legTitle(leg)}</strong> — {reasonOf(leg)}</span>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {alreadyAssigned.length > 0 && (
                <section className={styles.section}>
                  <h3 className={styles.sectionTitle}>{t("trips.dispatch.planAlreadyAssigned")}</h3>
                  <div className={styles.alreadyList}>
                    {alreadyAssigned.map((leg) => (
                      <span key={leg.legId} className={styles.alreadyChip}>
                        {legTitle(leg)} · {leg.slots.length}/{leg.requiredVehicles}
                      </span>
                    ))}
                  </div>
                </section>
              )}
            </>
          )}
        </div>

        <div className={styles.footer}>
          <span className={styles.footerHint}>
            {selectedLegs.length} {t("trips.dispatch.planLegsSelected")}
          </span>
          <div className={styles.footerActions}>
            <button type="button" className={styles.ghostBtn} onClick={onClose} disabled={approving}>
              {t("trips.dispatch.planClose")}
            </button>
            <button
              type="button"
              className={styles.approveBtn}
              onClick={() => void approve()}
              disabled={!plan || approving || selectedLegs.length === 0}
            >
              {approving ? t("trips.dispatch.planApproving") : t("trips.dispatch.planApprove")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
