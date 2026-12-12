"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertCircle, BadgeDollarSign, Pencil, Plus, Trash2 } from "lucide-react";
import { api } from "@/services/api";
import { useLanguage } from "@/lib/i18n";
import type { SeasonDto } from "./SeasonsCard";
import styles from "./PricingCards.module.css";

interface RateCardDto {
  id: string;
  legType: string;
  fromCity: string;
  toCity: string;
  vehicleType: string;
  seasonId: string | null;
  agentId: string | null;
  pricePerVehicle: number;
  currency: string;
  isActive: boolean;
}

interface AgentDto {
  id: string;
  name?: string;
  companyName?: string;
  company_name?: string;
  agentName?: string;
}

interface LocationDto { id: string; name: string; code: string | null; city: string | null }

const LEG_TYPES = ["arrival", "departure", "intercity", "intracity", "ziyarah"] as const;
const VEHICLE_TYPES = ["Bus", "Coaster", "Hiace", "Staria", "GMC", "Sedan"];
const emptyForm = {
  legType: "arrival",
  fromCity: "",
  toCity: "",
  vehicleType: "Bus",
  seasonId: "",
  agentId: "",
  pricePerVehicle: "",
  isActive: true,
};

function agentLabel(agent: AgentDto) {
  return agent.companyName || agent.company_name || agent.agentName || agent.name || agent.id;
}

export default function RateCardsCard() {
  const { t } = useLanguage();
  const [rows, setRows] = useState<RateCardDto[]>([]);
  const [seasons, setSeasons] = useState<SeasonDto[]>([]);
  const [agents, setAgents] = useState<AgentDto[]>([]);
  const [locations, setLocations] = useState<LocationDto[]>([]);
  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async (showLoading = true) => {
    if (showLoading) setLoading(true);
    setError("");
    try {
      const [rateRows, seasonRows, agentRows, locationRows] = await Promise.all([
        api.get<RateCardDto[]>("/operations/rate-cards?pageSize=100"),
        api.get<SeasonDto[]>("/operations/seasons?pageSize=100"),
        api.get<AgentDto[]>("/agents?pageSize=100"),
        api.get<LocationDto[]>("/settings/locations"),
      ]);
      setRows(Array.isArray(rateRows) ? rateRows : []);
      setSeasons(Array.isArray(seasonRows) ? seasonRows : []);
      setAgents(Array.isArray(agentRows) ? agentRows : []);
      setLocations(Array.isArray(locationRows) ? locationRows : []);
    } catch (err: any) {
      setError(err?.message || t("settings.trip.rateCards.loadFailed"));
    } finally {
      if (showLoading) setLoading(false);
    }
  }, [t]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 3000);
    return () => clearTimeout(timer);
  }, [notice]);

  const reset = () => {
    setForm(emptyForm);
    setEditingId(null);
  };

  const save = async () => {
    const price = Number(form.pricePerVehicle);
    if (!form.fromCity.trim() || !form.toCity.trim() || form.pricePerVehicle === "") {
      setError(t("settings.trip.rateCards.required"));
      return;
    }
    if (!Number.isFinite(price) || price < 0) {
      setError(t("settings.trip.rateCards.priceInvalid"));
      return;
    }

    setSaving(true);
    setError("");
    setNotice("");
    try {
      const body = {
        legType: form.legType,
        fromCity: form.fromCity.trim(),
        toCity: form.toCity.trim(),
        vehicleType: form.vehicleType,
        seasonId: form.seasonId || null,
        agentId: form.agentId || null,
        pricePerVehicle: price,
        currency: "SAR",
        isActive: form.isActive,
      };
      if (editingId) await api.patch(`/operations/rate-cards/${editingId}`, body);
      else await api.post("/operations/rate-cards", body);
      reset();
      await load(false);
      setNotice(t("settings.trip.rateCards.saved"));
    } catch (err: any) {
      setError(err?.message || t("settings.trip.rateCards.saveFailed"));
    } finally {
      setSaving(false);
    }
  };

  const edit = (row: RateCardDto) => {
    setEditingId(row.id);
    setForm({
      legType: row.legType,
      fromCity: row.fromCity,
      toCity: row.toCity,
      vehicleType: row.vehicleType,
      seasonId: row.seasonId || "",
      agentId: row.agentId || "",
      pricePerVehicle: String(row.pricePerVehicle),
      isActive: row.isActive,
    });
    setError("");
    setNotice("");
  };

  const remove = async (row: RateCardDto) => {
    if (!window.confirm(t("settings.trip.rateCards.deleteConfirm"))) return;
    setDeletingId(row.id);
    setError("");
    setNotice("");
    try {
      await api.delete(`/operations/rate-cards/${row.id}`);
      setRows((current) => current.filter((item) => item.id !== row.id));
      if (editingId === row.id) reset();
      setNotice(t("settings.trip.rateCards.deleted"));
    } catch (err: any) {
      setError(err?.message || t("settings.trip.rateCards.deleteFailed"));
    } finally {
      setDeletingId(null);
    }
  };

  const seasonName = (id: string | null) => {
    if (!id) return t("settings.trip.rateCards.allSeasons");
    const season = seasons.find((item) => item.id === id);
    return season ? season.nameEn || season.name : id;
  };
  const agentName = (id: string | null) => {
    if (!id) return t("settings.trip.rateCards.allAgents");
    const agent = agents.find((item) => item.id === id);
    return agent ? agentLabel(agent) : id;
  };

  return (
    <section className={styles.card}>
      <div className={styles.cardHeader}>
        <div className={styles.cardHeading}>
          <BadgeDollarSign size={18} className={styles.icon} />
          <h2 className={styles.cardTitle}>{t("settings.trip.rateCards.title")}</h2>
        </div>
        {notice && <span className={styles.notice} aria-live="polite">{notice}</span>}
      </div>
      <p className={styles.cardHint}>{t("settings.trip.rateCards.hint")}</p>

      {error && <div className={styles.error} role="alert"><AlertCircle size={15} /><span>{error}</span></div>}

      <div className={styles.rateForm}>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="rate-leg-type">{t("settings.trip.rateCards.legType")}</label>
          <select id="rate-leg-type" className={styles.select} value={form.legType} disabled={saving} onChange={(e) => setForm({ ...form, legType: e.target.value })}>
            {LEG_TYPES.map((type) => <option key={type} value={type}>{t(`settings.trip.rateCards.leg.${type}`)}</option>)}
          </select>
        </div>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="rate-from-city">{t("settings.trip.rateCards.fromCity")}</label>
          <input id="rate-from-city" className={styles.input} list="rate-card-locations" value={form.fromCity} disabled={saving} onChange={(e) => setForm({ ...form, fromCity: e.target.value })} />
        </div>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="rate-to-city">{t("settings.trip.rateCards.toCity")}</label>
          <input id="rate-to-city" className={styles.input} list="rate-card-locations" value={form.toCity} disabled={saving} onChange={(e) => setForm({ ...form, toCity: e.target.value })} />
        </div>
        <datalist id="rate-card-locations">{locations.map((location) => <option key={location.id} value={location.name}>{location.code ? `${location.code} — ${location.city || location.name}` : location.city || location.name}</option>)}</datalist>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="rate-vehicle-type">{t("settings.trip.rateCards.vehicleType")}</label>
          <select id="rate-vehicle-type" className={styles.select} value={form.vehicleType} disabled={saving} onChange={(e) => setForm({ ...form, vehicleType: e.target.value })}>
            {VEHICLE_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}
          </select>
        </div>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="rate-season">{t("settings.trip.rateCards.season")}</label>
          <select id="rate-season" className={styles.select} value={form.seasonId} disabled={saving} onChange={(e) => setForm({ ...form, seasonId: e.target.value })}>
            <option value="">{t("settings.trip.rateCards.allSeasons")}</option>
            {seasons.map((season) => <option key={season.id} value={season.id}>{season.nameEn || season.name} ({season.startDate} → {season.endDate})</option>)}
          </select>
        </div>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="rate-agent">{t("settings.trip.rateCards.agent")}</label>
          <select id="rate-agent" className={styles.select} value={form.agentId} disabled={saving} onChange={(e) => setForm({ ...form, agentId: e.target.value })}>
            <option value="">{t("settings.trip.rateCards.allAgents")}</option>
            {agents.map((agent) => <option key={agent.id} value={agent.id}>{agentLabel(agent)}</option>)}
          </select>
        </div>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="rate-price">{t("settings.trip.rateCards.price")}</label>
          <input id="rate-price" className={styles.input} type="number" min={0} step="0.01" value={form.pricePerVehicle} disabled={saving} onChange={(e) => setForm({ ...form, pricePerVehicle: e.target.value })} />
        </div>
        <label className={styles.checkField} htmlFor="rate-active">
          <input id="rate-active" type="checkbox" checked={form.isActive} disabled={saving} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} />
          <span>{t("settings.trip.rateCards.active")}</span>
        </label>
        <div className={styles.formActions}>
          <button type="button" className={styles.addBtn} onClick={save} disabled={saving}>
            <Plus size={15} />{saving ? t("settings.trip.rateCards.saving") : editingId ? t("settings.trip.rateCards.update") : t("settings.trip.rateCards.add")}
          </button>
          {editingId && <button type="button" className={styles.secondaryBtn} onClick={reset} disabled={saving}>{t("settings.trip.rateCards.cancel")}</button>}
        </div>
      </div>

      {loading ? <div className={styles.loading}>{t("common.loading")}</div> : rows.length === 0 ? (
        <div className={styles.empty}>{t("settings.trip.rateCards.empty")}</div>
      ) : (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead><tr>
              <th>{t("settings.trip.rateCards.legType")}</th>
              <th>{t("settings.trip.rateCards.route")}</th>
              <th>{t("settings.trip.rateCards.vehicleType")}</th>
              <th>{t("settings.trip.rateCards.season")}</th>
              <th>{t("settings.trip.rateCards.agent")}</th>
              <th>{t("settings.trip.rateCards.price")}</th>
              <th>{t("settings.trip.rateCards.status")}</th>
              <th className={styles.actionsCol} aria-label={t("common.actions")}></th>
            </tr></thead>
            <tbody>{rows.map((row) => (
              <tr key={row.id}>
                <td>{t(`settings.trip.rateCards.leg.${row.legType}`)}</td>
                <td>{row.fromCity} → {row.toCity}</td>
                <td>{row.vehicleType}</td>
                <td>{seasonName(row.seasonId)}</td>
                <td>{agentName(row.agentId)}</td>
                <td>{row.pricePerVehicle} {row.currency}</td>
                <td><span className={row.isActive ? styles.activeBadge : styles.inactiveBadge}>{row.isActive ? t("settings.trip.rateCards.active") : t("settings.trip.rateCards.inactive")}</span></td>
                <td className={styles.actionsCol}>
                  <button type="button" className={styles.iconBtn} onClick={() => edit(row)} aria-label={`${t("settings.trip.rateCards.edit")} ${row.id}`}><Pencil size={14} /></button>
                  <button type="button" className={styles.deleteBtn} onClick={() => remove(row)} disabled={deletingId === row.id} aria-label={`${t("settings.trip.rateCards.delete")} ${row.id}`}><Trash2 size={14} /></button>
                </td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </section>
  );
}
