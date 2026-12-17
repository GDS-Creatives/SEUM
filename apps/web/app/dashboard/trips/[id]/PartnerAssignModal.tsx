"use client";

import { useEffect, useMemo, useState } from "react";
import { X } from "lucide-react";
import { useLanguage, formatCurrency } from "@/lib/i18n";
import styles from "./page.module.css";

const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000/api/v1";

type PartnerVehicle = {
  id: string;
  plateNumber: string;
  vehicleType?: string | null;
  capacitySeated?: number;
};

type PartnerDriver = {
  id: string;
  name: string;
  phone?: string | null;
};

type PartnerCompany = {
  id: string;
  name: string;
  vehicles: PartnerVehicle[];
  drivers: PartnerDriver[];
};

interface PartnerAssignModalProps {
  leg: any;
  onClose: () => void;
  onAssigned: () => void;
}

export default function PartnerAssignModal({ leg, onClose, onAssigned }: PartnerAssignModalProps) {
  const { lang, t } = useLanguage();
  const [partners, setPartners] = useState<PartnerCompany[]>([]);
  const [loading, setLoading] = useState(true);
  const [companyId, setCompanyId] = useState("");
  const [vehicleId, setVehicleId] = useState("");
  const [driverId, setDriverId] = useState("");
  const [cost, setCost] = useState("");
  const [currency, setCurrency] = useState("SAR");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [editCosts, setEditCosts] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState("");

  useEffect(() => {
    let active = true;
    (async () => {
      setLoading(true);
      try {
        const token = localStorage.getItem("seum_access_token");
        const res = await fetch(`${API}/operations/partners`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const json = await res.json();
        if (!active) return;
        if (json.success) {
          const list: PartnerCompany[] = Array.isArray(json.data) ? json.data : [];
          setPartners(list);
          if (list.length > 0) setCompanyId(list[0].id);
        } else {
          setError(json.error?.message || t("partners.failed"));
        }
      } catch {
        if (active) setError(t("partners.failed"));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [t]);

  const company = useMemo(() => partners.find((p) => p.id === companyId) || null, [partners, companyId]);
  const vehicles = company?.vehicles || [];
  const drivers = company?.drivers || [];

  useEffect(() => {
    setVehicleId(vehicles[0]?.id || "");
    setDriverId(drivers[0]?.id || "");
  }, [companyId, vehicles[0]?.id, drivers[0]?.id]);

  const existingPartnerAssignments = (leg?.assignments || []).filter((a: any) => a.isPartner);

  async function assignPartner() {
    const costValue = Number(cost);
    if (!companyId || !vehicleId || !driverId) {
      setError(t("partners.failed"));
      return;
    }
    if (!Number.isFinite(costValue) || costValue < 0 || cost === "") {
      setError(t("trips.detail.partnerCostRequired"));
      return;
    }
    setSaving(true);
    setError("");
    try {
      const token = localStorage.getItem("seum_access_token");
      const res = await fetch(`${API}/operations/trip-legs/${leg.id}/partner-assignments`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          partnerVehicleId: vehicleId,
          partnerDriverId: driverId,
          costPerLeg: costValue,
          currency,
          notes: notes.trim() || null,
        }),
      });
      const json = await res.json();
      if (!json.success) {
        setError(json.error?.message || json.message || t("partners.failed"));
        return;
      }
      onAssigned();
      onClose();
    } catch {
      setError(t("partners.failed"));
    } finally {
      setSaving(false);
    }
  }

  async function removeAssignment(assignmentId: string) {
    setBusyId(assignmentId);
    setError("");
    try {
      const token = localStorage.getItem("seum_access_token");
      const res = await fetch(`${API}/operations/trip-legs/${leg.id}/assignments/${assignmentId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json();
      if (!json.success) {
        setError(json.error?.message || json.message || t("partners.failed"));
        return;
      }
      onAssigned();
    } catch {
      setError(t("partners.failed"));
    } finally {
      setBusyId("");
    }
  }

  async function saveCost(assignment: any) {
    const raw = editCosts[assignment.id] ?? String(assignment.partnerCost ?? "");
    const value = Number(raw);
    if (raw === "" || !Number.isFinite(value) || value < 0) {
      setError(t("trips.detail.partnerCostRequired"));
      return;
    }
    setBusyId(assignment.id);
    setError("");
    try {
      const token = localStorage.getItem("seum_access_token");
      const res = await fetch(`${API}/operations/trip-legs/${leg.id}/partner-assignments/${assignment.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ costPerLeg: value }),
      });
      const json = await res.json();
      if (!json.success) {
        setError(json.error?.message || json.message || t("partners.failed"));
        return;
      }
      onAssigned();
    } catch {
      setError(t("partners.failed"));
    } finally {
      setBusyId("");
    }
  }

  return (
    <div className={styles.overlay} onClick={() => { if (!saving) onClose(); }}>
      <div
        className={`${styles.manifestModal} ${styles.vehicleSplitModal}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="partner-assign-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className={styles.manifestToolbar}>
          <h2 id="partner-assign-title">{t("trips.detail.partnerModalTitle")}</h2>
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
        <div className={styles.manifestSheet}>
          {loading ? (
            <p>{t("partners.loading")}</p>
          ) : partners.length === 0 ? (
            <p>{t("trips.detail.partnerNoPartners")}</p>
          ) : (
            <form onSubmit={(e) => { e.preventDefault(); assignPartner(); }} className={styles.inlineForm} style={{ flexDirection: "column", alignItems: "stretch", gap: 10 }}>
              <label className={styles.detailLabel}>
                {t("trips.detail.partnerCompany")}
                <select
                  value={companyId}
                  onChange={(e) => setCompanyId(e.target.value)}
                  className={styles.inlineFormInput}
                  style={{ width: "100%" }}
                  aria-label={t("trips.detail.partnerCompany")}
                >
                  {partners.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
              </label>
              <label className={styles.detailLabel}>
                {t("trips.detail.partnerVehicle")}
                <select
                  value={vehicleId}
                  onChange={(e) => setVehicleId(e.target.value)}
                  className={styles.inlineFormInput}
                  style={{ width: "100%" }}
                  aria-label={t("trips.detail.partnerVehicle")}
                >
                  {vehicles.length === 0 && <option value="">{t("trips.detail.partnerNoVehicles")}</option>}
                  {vehicles.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.plateNumber}{v.vehicleType ? ` · ${v.vehicleType}` : ""}{v.capacitySeated ? ` · ${v.capacitySeated}` : ""}
                    </option>
                  ))}
                </select>
              </label>
              <label className={styles.detailLabel}>
                {t("trips.detail.partnerDriver")}
                <select
                  value={driverId}
                  onChange={(e) => setDriverId(e.target.value)}
                  className={styles.inlineFormInput}
                  style={{ width: "100%" }}
                  aria-label={t("trips.detail.partnerDriver")}
                >
                  {drivers.length === 0 && <option value="">{t("trips.detail.partnerNoDrivers")}</option>}
                  {drivers.map((d) => (
                    <option key={d.id} value={d.id}>{d.name}</option>
                  ))}
                </select>
              </label>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 100px", gap: 8 }}>
                <label className={styles.detailLabel}>
                  {t("trips.detail.partnerCost")}
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={cost}
                    onChange={(e) => setCost(e.target.value)}
                    className={styles.inlineFormInput}
                    style={{ width: "100%" }}
                    aria-label={t("trips.detail.partnerCost")}
                  />
                </label>
                <label className={styles.detailLabel}>
                  {t("trips.detail.partnerCurrency")}
                  <input
                    type="text"
                    value={currency}
                    maxLength={3}
                    onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                    className={styles.inlineFormInput}
                    style={{ width: "100%" }}
                    aria-label={t("trips.detail.partnerCurrency")}
                  />
                </label>
              </div>
              <label className={styles.detailLabel}>
                {t("trips.detail.partnerNotes")}
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className={styles.inlineFormInput}
                  style={{ width: "100%" }}
                  aria-label={t("trips.detail.partnerNotes")}
                />
              </label>
              {error && <div role="alert" style={{ color: "#ef4444", fontSize: 12 }}>{error}</div>}
              <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                <button type="button" onClick={onClose} className={styles.cancelBtn} disabled={saving}>
                  {t("common.cancel")}
                </button>
                <button type="submit" className={styles.actionBtn} disabled={saving}>
                  {saving ? t("trips.detail.partnerAssigning") : t("trips.detail.partnerAssign")}
                </button>
              </div>
            </form>
          )}

          {existingPartnerAssignments.length > 0 && (
            <div style={{ marginTop: 16 }}>
              <h3 className={styles.manifestSection}>{t("trips.detail.partnerCosts")}</h3>
              <table className={styles.manifestTable}>
                <thead>
                  <tr>
                    <th>{t("trips.detail.colPartnerCompany")}</th>
                    <th>{t("trips.detail.colVehicle")}</th>
                    <th>{t("trips.detail.colDriver")}</th>
                    <th>{t("trips.detail.partnerCost")}</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {existingPartnerAssignments.map((a: any) => (
                    <tr key={a.id}>
                      <td>{a.partnerCompanyName || "—"}</td>
                      <td>{a.plateNumber || "—"}</td>
                      <td>{a.driverName || "—"}</td>
                      <td>
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          value={editCosts[a.id] ?? String(a.partnerCost ?? "")}
                          onChange={(e) => setEditCosts({ ...editCosts, [a.id]: e.target.value })}
                          className={styles.inlineFormInput}
                          style={{ width: 90 }}
                          aria-label={t("trips.detail.partnerCost")}
                        />
                        <span style={{ marginLeft: 4, fontSize: 11 }}>
                          {formatCurrency(Number(a.partnerCost || 0), lang)}
                        </span>
                      </td>
                      <td style={{ display: "flex", gap: 6 }}>
                        <button
                          type="button"
                          className={styles.actionBtn}
                          onClick={() => saveCost(a)}
                          disabled={busyId === a.id}
                        >
                          {t("common.save")}
                        </button>
                        <button
                          type="button"
                          className={styles.cancelBtn}
                          onClick={() => removeAssignment(a.id)}
                          disabled={busyId === a.id}
                        >
                          {t("trips.detail.partnerRemove")}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
