"use client";

import { useEffect, useState } from "react";
import { Building2, Bus, Plus, Trash2, UserCheck } from "lucide-react";
import { useLanguage } from "@/lib/i18n";
import styles from "./page.module.css";

const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000/api/v1";

// D8 note: partner vehicle types are a fixed list (the same categories used by
// fleet vehicles, rate cards and travel times) instead of free text, so a
// partner vehicle's type stays consistent with the rest of the fleet.
const VEHICLE_TYPES = ["Bus", "Coaster", "Hiace", "Staria", "GMC", "Sedan"];

type PartnerVehicle = {
  id: string;
  plateNumber: string;
  vehicleType?: string | null;
  make?: string | null;
  model?: string | null;
  year?: number | null;
  capacitySeated: number;
  isActive: boolean;
};

type PartnerDriver = {
  id: string;
  name: string;
  phone?: string | null;
  licenseNumber?: string | null;
  licenseExpiry?: string | null;
  isActive: boolean;
};

type PartnerCompany = {
  id: string;
  name: string;
  contactName?: string | null;
  contactPhone?: string | null;
  contactEmail?: string | null;
  notes?: string | null;
  isActive: boolean;
  vehicles: PartnerVehicle[];
  drivers: PartnerDriver[];
  vehicleCount: number;
  driverCount: number;
};

function authHeaders(extra?: Record<string, string>) {
  const token = typeof window !== "undefined" ? localStorage.getItem("seum_access_token") : null;
  return { Authorization: `Bearer ${token}`, ...(extra || {}) };
}

export default function PartnersPage() {
  const { t } = useLanguage();
  const [partners, setPartners] = useState<PartnerCompany[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showNew, setShowNew] = useState(false);
  const [saving, setSaving] = useState(false);
  const [newPartner, setNewPartner] = useState({ name: "", contactName: "", contactPhone: "", contactEmail: "" });
  const [vehicleForms, setVehicleForms] = useState<Record<string, { plateNumber: string; vehicleType: string; capacitySeated: string }>>({});
  const [driverForms, setDriverForms] = useState<Record<string, { name: string; phone: string; licenseNumber: string; licenseExpiry: string }>>({});

  async function fetchPartners() {
    setLoading(true);
    try {
      const res = await fetch(`${API}/operations/partners`, { headers: authHeaders() });
      const json = await res.json();
      if (json.success) setPartners(Array.isArray(json.data) ? json.data : []);
      else setError(json.error?.message || t("partners.failed"));
    } catch {
      setError(t("partners.failed"));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { fetchPartners(); }, []);

  async function createPartner() {
    if (!newPartner.name.trim()) { setError(t("partners.nameRequired")); return; }
    setSaving(true); setError("");
    try {
      const res = await fetch(`${API}/operations/partners`, {
        method: "POST",
        headers: authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          name: newPartner.name.trim(),
          contactName: newPartner.contactName.trim() || null,
          contactPhone: newPartner.contactPhone.trim() || null,
          contactEmail: newPartner.contactEmail.trim() || null,
        }),
      });
      const json = await res.json();
      if (!json.success) { setError(json.error?.message || json.message || t("partners.failed")); return; }
      setNewPartner({ name: "", contactName: "", contactPhone: "", contactEmail: "" });
      setShowNew(false);
      await fetchPartners();
    } catch { setError(t("partners.failed")); } finally { setSaving(false); }
  }

  async function deletePartner(id: string) {
    if (!confirm(t("partners.confirmDeletePartner"))) return;
    setError("");
    try {
      const res = await fetch(`${API}/operations/partners/${id}`, { method: "DELETE", headers: authHeaders() });
      const json = await res.json();
      if (!json.success) { setError(json.error?.message || json.message || t("partners.failed")); return; }
      await fetchPartners();
    } catch { setError(t("partners.failed")); }
  }

  async function addVehicle(partnerId: string) {
    const form = vehicleForms[partnerId] || { plateNumber: "", vehicleType: "", capacitySeated: "" };
    if (!form.plateNumber.trim()) { setError(t("partners.plateRequired")); return; }
    setError("");
    try {
      const res = await fetch(`${API}/operations/partners/${partnerId}/vehicles`, {
        method: "POST",
        headers: authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          plateNumber: form.plateNumber.trim(),
          vehicleType: form.vehicleType.trim() || null,
          capacitySeated: Number(form.capacitySeated || 0),
        }),
      });
      const json = await res.json();
      if (!json.success) { setError(json.error?.message || json.message || t("partners.failed")); return; }
      setVehicleForms({ ...vehicleForms, [partnerId]: { plateNumber: "", vehicleType: "", capacitySeated: "" } });
      await fetchPartners();
    } catch { setError(t("partners.failed")); }
  }

  async function removeVehicle(vehicleId: string) {
    setError("");
    try {
      const res = await fetch(`${API}/operations/partners/vehicles/${vehicleId}`, { method: "DELETE", headers: authHeaders() });
      const json = await res.json();
      if (!json.success) { setError(json.error?.message || json.message || t("partners.failed")); return; }
      await fetchPartners();
    } catch { setError(t("partners.failed")); }
  }

  async function addDriver(partnerId: string) {
    const form = driverForms[partnerId] || { name: "", phone: "", licenseNumber: "", licenseExpiry: "" };
    if (!form.name.trim()) { setError(t("partners.driverNameRequired")); return; }
    setError("");
    try {
      const res = await fetch(`${API}/operations/partners/${partnerId}/drivers`, {
        method: "POST",
        headers: authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          name: form.name.trim(),
          phone: form.phone.trim() || null,
          licenseNumber: form.licenseNumber.trim() || null,
          licenseExpiry: form.licenseExpiry || null,
        }),
      });
      const json = await res.json();
      if (!json.success) { setError(json.error?.message || json.message || t("partners.failed")); return; }
      setDriverForms({ ...driverForms, [partnerId]: { name: "", phone: "", licenseNumber: "", licenseExpiry: "" } });
      await fetchPartners();
    } catch { setError(t("partners.failed")); }
  }

  async function removeDriver(driverId: string) {
    setError("");
    try {
      const res = await fetch(`${API}/operations/partners/drivers/${driverId}`, { method: "DELETE", headers: authHeaders() });
      const json = await res.json();
      if (!json.success) { setError(json.error?.message || json.message || t("partners.failed")); return; }
      await fetchPartners();
    } catch { setError(t("partners.failed")); }
  }

  return (
    <div className={styles.page}>
      <div className={styles.header}>
        <div>
          <h1 className={styles.title}><Building2 size={20} /> {t("partners.title")}</h1>
          <p className={styles.subtitle}>{t("partners.subtitle")}</p>
        </div>
        <button type="button" className={styles.primaryBtn} onClick={() => setShowNew(!showNew)}>
          <Plus size={14} /> {t("partners.addPartner")}
        </button>
      </div>

      {error && <div className={styles.error} role="alert">{error}</div>}

      {showNew && (
        <div className={styles.card}>
          <h2 className={styles.cardTitle}>{t("partners.newPartner")}</h2>
          <div className={styles.formGrid}>
            <label className={styles.field}>
              <span>{t("partners.name")}</span>
              <input value={newPartner.name} onChange={(e) => setNewPartner({ ...newPartner, name: e.target.value })} />
            </label>
            <label className={styles.field}>
              <span>{t("partners.contactName")}</span>
              <input value={newPartner.contactName} onChange={(e) => setNewPartner({ ...newPartner, contactName: e.target.value })} />
            </label>
            <label className={styles.field}>
              <span>{t("partners.contactPhone")}</span>
              <input value={newPartner.contactPhone} onChange={(e) => setNewPartner({ ...newPartner, contactPhone: e.target.value })} />
            </label>
            <label className={styles.field}>
              <span>{t("partners.contactEmail")}</span>
              <input type="email" value={newPartner.contactEmail} onChange={(e) => setNewPartner({ ...newPartner, contactEmail: e.target.value })} />
            </label>
          </div>
          <div className={styles.actions}>
            <button type="button" className={styles.primaryBtn} onClick={createPartner} disabled={saving}>
              {saving ? t("partners.saving") : t("partners.save")}
            </button>
            <button type="button" className={styles.secondaryBtn} onClick={() => setShowNew(false)}>
              {t("partners.cancel")}
            </button>
          </div>
        </div>
      )}

      {loading ? (
        <p className={styles.muted}>{t("partners.loading")}</p>
      ) : partners.length === 0 ? (
        <p className={styles.muted}>{t("partners.empty")}</p>
      ) : (
        <div className={styles.partnerList}>
          {partners.map((partner) => {
            const vf = vehicleForms[partner.id] || { plateNumber: "", vehicleType: "", capacitySeated: "" };
            const df = driverForms[partner.id] || { name: "", phone: "", licenseNumber: "", licenseExpiry: "" };
            return (
              <div key={partner.id} className={styles.card}>
                <div className={styles.partnerHead}>
                  <div>
                    <h2 className={styles.partnerName}>
                      {partner.name}
                      {!partner.isActive && <span className={styles.inactiveTag}>{t("partners.inactive")}</span>}
                    </h2>
                    <div className={styles.contactLine}>
                      {partner.contactName && <span>{partner.contactName}</span>}
                      {partner.contactPhone && <span>{partner.contactPhone}</span>}
                      {partner.contactEmail && <span>{partner.contactEmail}</span>}
                    </div>
                  </div>
                  <button type="button" className={styles.dangerBtn} onClick={() => deletePartner(partner.id)}>
                    <Trash2 size={13} /> {t("partners.deletePartner")}
                  </button>
                </div>

                <div className={styles.columns}>
                  <section className={styles.section}>
                    <h3 className={styles.sectionTitle}><Bus size={14} /> {t("partners.vehicles")} ({partner.vehicleCount})</h3>
                    {partner.vehicles.length === 0 ? (
                      <p className={styles.muted}>{t("partners.noVehicles")}</p>
                    ) : (
                      <ul className={styles.itemList}>
                        {partner.vehicles.map((v) => (
                          <li key={v.id} className={styles.itemRow}>
                            <span>
                              <strong>{v.plateNumber}</strong>
                              {v.vehicleType ? ` · ${v.vehicleType}` : ""}
                              {v.capacitySeated ? ` · ${v.capacitySeated}` : ""}
                            </span>
                            <button type="button" className={styles.removeBtn} onClick={() => removeVehicle(v.id)}>
                              {t("partners.deleteVehicle")}
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                    <div className={styles.inlineForm}>
                      <input
                        placeholder={t("partners.plateNumber")}
                        value={vf.plateNumber}
                        onChange={(e) => setVehicleForms({ ...vehicleForms, [partner.id]: { ...vf, plateNumber: e.target.value } })}
                      />
                      <select
                        aria-label={t("partners.vehicleType")}
                        value={vf.vehicleType}
                        onChange={(e) => setVehicleForms({ ...vehicleForms, [partner.id]: { ...vf, vehicleType: e.target.value } })}
                      >
                        <option value="">{t("partners.vehicleType")}</option>
                        {VEHICLE_TYPES.map((vt) => <option key={vt} value={vt}>{vt}</option>)}
                      </select>
                      <input
                        type="number"
                        min={0}
                        placeholder={t("partners.capacity")}
                        value={vf.capacitySeated}
                        onChange={(e) => setVehicleForms({ ...vehicleForms, [partner.id]: { ...vf, capacitySeated: e.target.value } })}
                      />
                      <button type="button" className={styles.secondaryBtn} onClick={() => addVehicle(partner.id)}>
                        <Plus size={12} /> {t("partners.addVehicle")}
                      </button>
                    </div>
                  </section>

                  <section className={styles.section}>
                    <h3 className={styles.sectionTitle}><UserCheck size={14} /> {t("partners.drivers")} ({partner.driverCount})</h3>
                    {partner.drivers.length === 0 ? (
                      <p className={styles.muted}>{t("partners.noDrivers")}</p>
                    ) : (
                      <ul className={styles.itemList}>
                        {partner.drivers.map((d) => (
                          <li key={d.id} className={styles.itemRow}>
                            <span>
                              <strong>{d.name}</strong>
                              {d.phone ? ` · ${d.phone}` : ""}
                              {d.licenseExpiry ? ` · ${d.licenseExpiry}` : ""}
                            </span>
                            <button type="button" className={styles.removeBtn} onClick={() => removeDriver(d.id)}>
                              {t("partners.deleteDriver")}
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                    <div className={styles.inlineForm}>
                      <input
                        placeholder={t("partners.driverName")}
                        value={df.name}
                        onChange={(e) => setDriverForms({ ...driverForms, [partner.id]: { ...df, name: e.target.value } })}
                      />
                      <input
                        placeholder={t("partners.driverPhone")}
                        value={df.phone}
                        onChange={(e) => setDriverForms({ ...driverForms, [partner.id]: { ...df, phone: e.target.value } })}
                      />
                      <input
                        placeholder={t("partners.licenseNumber")}
                        value={df.licenseNumber}
                        onChange={(e) => setDriverForms({ ...driverForms, [partner.id]: { ...df, licenseNumber: e.target.value } })}
                      />
                      <input
                        type="date"
                        aria-label={t("partners.licenseExpiry")}
                        value={df.licenseExpiry}
                        onChange={(e) => setDriverForms({ ...driverForms, [partner.id]: { ...df, licenseExpiry: e.target.value } })}
                      />
                      <button type="button" className={styles.secondaryBtn} onClick={() => addDriver(partner.id)}>
                        <Plus size={12} /> {t("partners.addDriver")}
                      </button>
                    </div>
                  </section>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
