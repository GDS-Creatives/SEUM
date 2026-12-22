"use client";

import { useEffect, useState } from "react";
import { Bus, Printer, Users, X } from "lucide-react";
import { formatDate, useLanguage } from "@/lib/i18n";
import styles from "./page.module.css";

const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000/api/v1";

type ManifestPassenger = {
  id: string;
  passengerName: string;
  passengerIdNumber?: string | null;
  contactNumber?: string | null;
  seatNumber?: string | null;
  bookingReference?: string | null;
};

type ManifestVehicle = {
  assignmentId: string;
  busId: string;
  plateNumber?: string | null;
  make?: string | null;
  model?: string | null;
  vehicleType?: string | null;
  capacitySeated?: number | null;
  driverId?: string | null;
  driverName?: string | null;
  passengerCount: number;
  passengers: ManifestPassenger[];
};

type VehicleManifestData = {
  leg: {
    id: string;
    legCode?: string | null;
    legNo?: number | null;
    tripId: string;
    tripNumber?: string | null;
    tripTitle?: string | null;
    origin?: string | null;
    destination?: string | null;
    legDate?: string | null;
    departureTime?: string | null;
    arrivalTime?: string | null;
    paxPlanned?: number | null;
    passengerCount?: number | null;
    groupLeader?: string | null;
    groupLeaderNo?: string | null;
    agentName?: string | null;
  };
  passengers: ManifestPassenger[];
  vehicles: ManifestVehicle[];
  totalAllocated: number;
  totalPassengers: number;
  fullyAllocated: boolean;
};

type ManifestResponse = {
  success: boolean;
  data?: VehicleManifestData;
  message?: string;
  error?: { message?: string };
};

type AllocationMode = "count" | "name";

function interpolate(template: string, values: Record<string, string | number>) {
  return template.replace(/\{\{(\w+)\}\}/g, (_, key: string) => String(values[key] ?? ""));
}

function responseError(json: ManifestResponse | null, fallback: string) {
  return json?.error?.message || json?.message || fallback;
}

function vehicleName(vehicle: ManifestVehicle, index: number) {
  return vehicle.plateNumber || vehicle.busId || `Bus ${index + 1}`;
}

function draftState(manifest: VehicleManifestData) {
  const counts: Record<string, string> = {};
  const names: Record<string, string> = {};
  manifest.passengers.forEach((passenger) => { names[passenger.id] = ""; });
  manifest.vehicles.forEach((vehicle) => {
    counts[vehicle.assignmentId] = String(vehicle.passengerCount ?? vehicle.passengers?.length ?? 0);
    (vehicle.passengers || []).forEach((passenger) => {
      names[passenger.id] = vehicle.assignmentId;
    });
  });
  return { counts, names };
}

export default function VehicleManifestModal({ legId, onClose }: { legId: string; onClose: () => void }) {
  const { lang, t } = useLanguage();
  const [manifest, setManifest] = useState<VehicleManifestData | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  // D6 note: confirm a successful split-passenger save instead of silently
  // updating the form. Cleared on the next load and hidden again as soon as
  // the dispatcher edits (dirty) so it never lingers over stale data.
  const [saved, setSaved] = useState(false);
  const [mode, setMode] = useState<AllocationMode>("count");
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [nameAssignments, setNameAssignments] = useState<Record<string, string>>({});
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    setSaved(false);
    setManifest(null);

    async function loadManifest() {
      try {
        const token = localStorage.getItem("seum_access_token");
        const res = await fetch(`${API}/operations/trip-legs/${legId}/vehicle-manifest`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const json: ManifestResponse = await res.json();
        if (!json.success || !json.data) {
          if (active) setError(responseError(json, t("trips.detail.manifestLoadFailed")));
          return;
        }
        if (!active) return;
        const drafts = draftState(json.data);
        setManifest(json.data);
        setCounts(drafts.counts);
        setNameAssignments(drafts.names);
        setMode("count");
        setDirty(false);
      } catch {
        if (active) setError(t("trips.detail.manifestLoadFailed"));
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadManifest();
    return () => { active = false; };
  }, [legId, t]);

  const vehicles = manifest?.vehicles || [];
  const vehicleIds = new Set(vehicles.map((vehicle) => vehicle.assignmentId));
  const expectedCount = Number(
    manifest?.totalPassengers
      ?? manifest?.leg.paxPlanned
      ?? manifest?.leg.passengerCount
      ?? manifest?.passengers.length
      ?? 0,
  );
  const countTotal = vehicles.reduce((total, vehicle) => {
    const raw = counts[vehicle.assignmentId] ?? "";
    const value = Number(raw);
    return total + (raw.trim() !== "" && Number.isFinite(value) ? value : 0);
  }, 0);
  const namedTotal = manifest?.passengers.filter((passenger) => vehicleIds.has(nameAssignments[passenger.id])).length || 0;
  const allocatedAcrossVehicles = manifest
    ? manifest.totalAllocated ?? vehicles.reduce((total, vehicle) => total + Number(vehicle.passengerCount || 0), 0)
    : 0;

  function changeMode(nextMode: AllocationMode) {
    setMode(nextMode);
    setError("");
  }

  function updateCount(assignmentId: string, value: string) {
    setCounts((current) => ({ ...current, [assignmentId]: value }));
    setDirty(true);
    setError("");
  }

  function splitEvenly() {
    if (!manifest || vehicles.length === 0) return;
    const base = Math.floor(expectedCount / vehicles.length);
    const remainder = expectedCount % vehicles.length;
    const next: Record<string, string> = {};
    vehicles.forEach((vehicle, index) => {
      next[vehicle.assignmentId] = String(base + (index < remainder ? 1 : 0));
    });
    setCounts(next);
    setDirty(true);
    setError("");
  }

  function updatePassengerVehicle(passengerId: string, assignmentId: string) {
    setNameAssignments((current) => ({ ...current, [passengerId]: assignmentId }));
    setDirty(true);
    setError("");
  }

  async function saveAllocation(event?: React.FormEvent) {
    event?.preventDefault();
    if (!manifest || saving) return;

    let allocations: Array<{ assignmentId: string; passengerCount?: number; passengerIds?: string[] }>;
    if (mode === "count") {
      const invalidCount = vehicles.some((vehicle) => !/^\d+$/.test((counts[vehicle.assignmentId] ?? "").trim()));
      if (invalidCount) {
        setError(t("trips.detail.allocationWholeNumbers"));
        return;
      }
      if (countTotal !== expectedCount) {
        setError(interpolate(t("trips.detail.allocationTotalMismatch"), {
          allocated: countTotal,
          total: expectedCount,
        }));
        return;
      }
      allocations = vehicles.map((vehicle) => ({
        assignmentId: vehicle.assignmentId,
        passengerCount: Number(counts[vehicle.assignmentId]),
      }));
    } else {
      const everyPassengerAssigned = manifest.passengers.length > 0 && manifest.passengers.every(
        (passenger) => vehicleIds.has(nameAssignments[passenger.id]),
      );
      if (!everyPassengerAssigned || namedTotal !== manifest.passengers.length) {
        setError(t("trips.detail.assignEveryPassenger"));
        return;
      }
      if (namedTotal !== expectedCount) {
        setError(interpolate(t("trips.detail.allocationTotalMismatch"), {
          allocated: namedTotal,
          total: expectedCount,
        }));
        return;
      }
      allocations = vehicles.map((vehicle) => ({
        assignmentId: vehicle.assignmentId,
        passengerIds: manifest.passengers
          .filter((passenger) => nameAssignments[passenger.id] === vehicle.assignmentId)
          .map((passenger) => passenger.id),
      }));
    }

    setSaving(true);
    setError("");
    setSaved(false);
    try {
      const token = localStorage.getItem("seum_access_token");
      const res = await fetch(`${API}/operations/trip-legs/${legId}/vehicle-manifest`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ allocations }),
      });
      const json: ManifestResponse = await res.json();
      if (!json.success || !json.data) {
        setError(responseError(json, t("trips.detail.allocationSaveFailed")));
        return;
      }
      const drafts = draftState(json.data);
      setManifest(json.data);
      setCounts(drafts.counts);
      setNameAssignments(drafts.names);
      setDirty(false);
      setSaved(true);
    } catch {
      setError(t("trips.detail.allocationSaveFailed"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className={styles.overlay} onClick={() => { if (!saving) onClose(); }}>
      <div
        className={`${styles.manifestModal} ${styles.vehicleSplitModal}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="vehicle-split-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className={styles.manifestToolbar}>
          <h2 id="vehicle-split-title">{t("trips.detail.splitPassengersTitle")}</h2>
          <button
            type="button"
            className={styles.manifestClose}
            aria-label={t("common.close")}
            onClick={onClose}
            disabled={saving}
          >
            <X size={15} />
          </button>
        </div>

        {loading && <p className={styles.vehicleSplitLoading}>{t("trips.detail.loadingVehicleManifest")}</p>}
        {!loading && error && !manifest && <div className={styles.vehicleSplitError} role="alert">{error}</div>}

        {!loading && manifest && (
          <form className={styles.vehicleSplitForm} onSubmit={saveAllocation}>
            <div className={styles.vehicleSplitScroll}>
              <div className={styles.vehicleSplitEditor}>
                <div className={styles.vehicleSplitLeg}>
                  <strong>{manifest.leg.legCode || `${manifest.leg.tripNumber || ""}-S${manifest.leg.legNo || ""}`}</strong>
                  <span>{manifest.leg.origin || "—"} → {manifest.leg.destination || "—"}</span>
                  <span>{t("trips.detail.noOfPax")}: {expectedCount}</span>
                </div>

                <div className={styles.vehicleSplitModes} aria-label={t("trips.detail.splitPassengersTitle")}>
                  <button
                    type="button"
                    className={styles.vehicleSplitMode}
                    data-active={mode === "count"}
                    aria-pressed={mode === "count"}
                    onClick={() => changeMode("count")}
                  >
                    <Bus size={14} /> {t("trips.detail.splitByCount")}
                  </button>
                  <button
                    type="button"
                    className={styles.vehicleSplitMode}
                    data-active={mode === "name"}
                    aria-pressed={mode === "name"}
                    onClick={() => changeMode("name")}
                  >
                    <Users size={14} /> {t("trips.detail.splitByName")}
                  </button>
                </div>

                {error && <div className={styles.vehicleSplitError} role="alert">{error}</div>}

                {saved && !dirty && !error && (
                  <div className={styles.vehicleSplitSaved} role="status">
                    {t("trips.detail.allocationSaved")}
                  </div>
                )}

                {mode === "count" ? (
                  <>
                    <div className={styles.vehicleSplitCountHeading}>
                      <span className={styles.vehicleSplitHint}>{t("trips.detail.countModeHint")}</span>
                      <button type="button" className={styles.evenSplitBtn} onClick={splitEvenly}>
                        {t("trips.detail.evenSplit")}
                      </button>
                    </div>
                    <div className={styles.vehicleCountGrid}>
                      {vehicles.map((vehicle, index) => {
                        const label = vehicleName(vehicle, index);
                        return (
                          <label className={styles.vehicleCountCard} key={vehicle.assignmentId}>
                            <span className={styles.vehicleCountName}>
                              <strong>{label}</strong>
                              <span>{[vehicle.make, vehicle.model].filter(Boolean).join(" ") || vehicle.vehicleType || "—"}</span>
                            </span>
                            <input
                              type="number"
                              min="0"
                              step="1"
                              inputMode="numeric"
                              className={styles.vehicleCountInput}
                              aria-label={interpolate(t("trips.detail.passengerCountFor"), { vehicle: label })}
                              value={counts[vehicle.assignmentId] ?? ""}
                              onChange={(event) => updateCount(vehicle.assignmentId, event.target.value)}
                            />
                          </label>
                        );
                      })}
                    </div>
                    <div className={styles.vehicleSplitTotal} data-valid={countTotal === expectedCount}>
                      {interpolate(t("trips.detail.allocationTotal"), { allocated: countTotal, total: expectedCount })}
                    </div>
                  </>
                ) : (
                  <>
                    <p className={styles.vehicleSplitHint}>{t("trips.detail.nameModeHint")}</p>
                    {manifest.passengers.length === 0 ? (
                      <p className={styles.emptyText}>{t("trips.detail.noNamedPassengers")}</p>
                    ) : (
                      <div className={styles.vehicleNameTableWrap}>
                        <table className={styles.vehicleNameTable}>
                          <thead>
                            <tr>
                              <th>{t("trips.detail.colName")}</th>
                              <th>{t("trips.detail.colContact")}</th>
                              <th>{t("trips.detail.busLabel")}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {manifest.passengers.map((passenger) => (
                              <tr key={passenger.id}>
                                <td>{passenger.passengerName}</td>
                                <td>{passenger.contactNumber || "—"}</td>
                                <td>
                                  <select
                                    aria-label={interpolate(t("trips.detail.vehicleFor"), { passenger: passenger.passengerName })}
                                    value={nameAssignments[passenger.id] ?? ""}
                                    onChange={(event) => updatePassengerVehicle(passenger.id, event.target.value)}
                                  >
                                    <option value="">{t("trips.detail.selectVehicle")}</option>
                                    {vehicles.map((vehicle, index) => (
                                      <option key={vehicle.assignmentId} value={vehicle.assignmentId}>
                                        {vehicleName(vehicle, index)}
                                      </option>
                                    ))}
                                  </select>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                    <div
                      className={styles.vehicleSplitTotal}
                      data-valid={namedTotal === manifest.passengers.length && namedTotal === expectedCount && namedTotal > 0}
                    >
                      {interpolate(t("trips.detail.allocationTotal"), { allocated: namedTotal, total: expectedCount })}
                    </div>
                  </>
                )}
              </div>

              <div className={styles.vehicleManifestPreview}>
                <div className={styles.vehicleManifestPreviewHeading}>
                  <h3>{t("trips.detail.savedVehicleManifests")}</h3>
                  {dirty && <span>{t("trips.detail.saveToUpdateManifests")}</span>}
                </div>
                <div id="vehicle-manifest-print" className={styles.vehicleManifestSheet}>
                  {vehicles.map((vehicle, index) => {
                    const count = vehicle.passengerCount ?? vehicle.passengers?.length ?? 0;
                    const selectedPassengers = vehicle.passengers || [];
                    const label = vehicleName(vehicle, index);
                    return (
                      <section
                        className={styles.vehicleManifestPage}
                        data-vehicle-manifest-page
                        data-testid={`vehicle-manifest-${vehicle.assignmentId}`}
                        key={vehicle.assignmentId}
                      >
                        <h2 className={styles.vehicleManifestTitle}>
                          {t("trips.detail.vehicleManifest")} — {label}
                        </h2>
                        <p className={styles.vehicleManifestSub}>
                          {interpolate(t("trips.detail.vehicleOfTotal"), { number: index + 1, total: vehicles.length })}
                          {manifest.leg.tripNumber ? ` · ${manifest.leg.tripNumber}` : ""}
                          {manifest.leg.tripTitle ? ` · ${manifest.leg.tripTitle}` : ""}
                        </p>

                        <h3 className={styles.manifestSection}>{t("trips.detail.legDetails")}</h3>
                        <table className={styles.manifestTable}>
                          <tbody>
                            <tr><td>{t("trips.detail.colLeg")}</td><td>{manifest.leg.legCode || manifest.leg.legNo || "—"}</td></tr>
                            <tr><td>{t("trips.detail.route")}</td><td>{manifest.leg.origin || "—"} → {manifest.leg.destination || "—"}</td></tr>
                            <tr><td>{t("trips.detail.mDate")}</td><td>{formatDate(manifest.leg.legDate, lang)}</td></tr>
                            <tr><td>{t("trips.detail.dep")}</td><td>{manifest.leg.departureTime?.slice(0, 5) || "—"}</td></tr>
                            <tr><td>{t("trips.detail.arr")}</td><td>{manifest.leg.arrivalTime?.slice(0, 5) || "—"}</td></tr>
                            <tr><td>{t("trips.detail.mGroupLeader")}</td><td>{manifest.leg.groupLeader || "—"}{manifest.leg.groupLeaderNo ? ` · ${manifest.leg.groupLeaderNo}` : ""}</td></tr>
                            <tr><td>{t("trips.detail.mAgent")}</td><td>{manifest.leg.agentName || "—"}</td></tr>
                          </tbody>
                        </table>

                        <h3 className={styles.manifestSection}>{t("trips.detail.vehicleAndDriver")}</h3>
                        <table className={styles.manifestTable}>
                          <tbody>
                            <tr><td>{t("trips.detail.busLabel")}</td><td>{label}</td></tr>
                            <tr><td>{t("trips.reports.colMakeModel")}</td><td>{[vehicle.make, vehicle.model].filter(Boolean).join(" ") || "—"}</td></tr>
                            <tr><td>{t("trips.detail.mVehicleType")}</td><td>{vehicle.vehicleType || "—"}{vehicle.capacitySeated != null ? ` · ${vehicle.capacitySeated}` : ""}</td></tr>
                            <tr><td>{t("roles.driver")}</td><td>{vehicle.driverName || "—"}</td></tr>
                          </tbody>
                        </table>

                        <p className={styles.vehicleManifestCount}>
                          {t("trips.detail.vehiclePassengerCount")}: {count}
                        </p>
                        {selectedPassengers.length > 0 ? (
                          <table className={styles.manifestTable}>
                            <thead>
                              <tr>
                                <th>{t("trips.detail.colName")}</th>
                                <th>{t("trips.detail.colPassengerId")}</th>
                                <th>{t("trips.detail.colContact")}</th>
                                <th>{t("trips.detail.colSeat")}</th>
                                <th>{t("trips.detail.colBookingRef")}</th>
                              </tr>
                            </thead>
                            <tbody>
                              {selectedPassengers.map((passenger) => (
                                <tr key={passenger.id}>
                                  <td>{passenger.passengerName}</td>
                                  <td>{passenger.passengerIdNumber || "—"}</td>
                                  <td>{passenger.contactNumber || "—"}</td>
                                  <td>{passenger.seatNumber || "—"}</td>
                                  <td>{passenger.bookingReference || "—"}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        ) : (
                          <p className={styles.vehicleManifestUnnamed}>
                            {interpolate(t("trips.detail.unnamedPassengerCount"), { count })}
                          </p>
                        )}
                        <p className={styles.vehicleManifestTotal}>
                          <strong>{t("trips.detail.totalAcrossBuses")}: {allocatedAcrossVehicles}</strong>
                        </p>
                      </section>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className={styles.vehicleSplitActions}>
              <button type="button" className={styles.cancelBtn} onClick={onClose} disabled={saving}>
                {t("common.cancel")}
              </button>
              <button
                type="button"
                className={styles.manifestPrintBtn}
                onClick={() => window.print()}
                disabled={dirty || saving}
                title={dirty ? t("trips.detail.saveToUpdateManifests") : undefined}
              >
                <Printer size={14} /> {t("trips.detail.printVehicleManifests")}
              </button>
              <button
                type="submit"
                className={styles.vehicleSplitSave}
                disabled={saving || (mode === "name" && manifest.passengers.length === 0)}
              >
                {saving ? t("trips.detail.savingAllocation") : t("trips.detail.saveAllocation")}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
