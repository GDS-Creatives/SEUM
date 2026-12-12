"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertCircle, HandCoins, Pencil, Plus, Trash2 } from "lucide-react";
import { api } from "@/services/api";
import { useLanguage } from "@/lib/i18n";
import styles from "./PricingCards.module.css";

interface AllowanceRuleDto {
  id: string;
  legType: string;
  fromCity: string | null;
  toCity: string | null;
  amount: number;
  overnight: boolean | null;
  isActive: boolean;
}
interface LocationDto { id: string; name: string; code: string | null; city: string | null }

const LEG_TYPES = ["arrival", "departure", "intercity", "intracity", "ziyarah"];
const emptyForm = { legType: "arrival", fromCity: "", toCity: "", amount: "", overnight: "both", isActive: true };

export default function AllowanceRulesCard() {
  const { t } = useLanguage();
  const [rows, setRows] = useState<AllowanceRuleDto[]>([]);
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
      const [ruleRows, locationRows] = await Promise.all([
        api.get<AllowanceRuleDto[]>("/settings/allowance-rules?pageSize=100"),
        api.get<LocationDto[]>("/settings/locations"),
      ]);
      setRows(Array.isArray(ruleRows) ? ruleRows : []);
      setLocations(Array.isArray(locationRows) ? locationRows : []);
    } catch (err: any) {
      setError(err?.message || t("settings.trip.allowances.loadFailed"));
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

  const reset = () => { setForm(emptyForm); setEditingId(null); };

  const save = async () => {
    const amount = Number(form.amount);
    if (form.amount === "" || !Number.isFinite(amount) || amount < 0) {
      setError(t("settings.trip.allowances.amountInvalid"));
      return;
    }
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const body = {
        legType: form.legType,
        fromCity: form.fromCity.trim() || null,
        toCity: form.toCity.trim() || null,
        amount,
        overnight: form.overnight === "both" ? null : form.overnight === "true",
        isActive: form.isActive,
      };
      if (editingId) await api.patch(`/settings/allowance-rules/${editingId}`, body);
      else await api.post("/settings/allowance-rules", body);
      reset();
      await load(false);
      setNotice(t("settings.trip.allowances.saved"));
    } catch (err: any) {
      setError(err?.message || t("settings.trip.allowances.saveFailed"));
    } finally {
      setSaving(false);
    }
  };

  const edit = (row: AllowanceRuleDto) => {
    setEditingId(row.id);
    setForm({
      legType: row.legType,
      fromCity: row.fromCity || "",
      toCity: row.toCity || "",
      amount: String(row.amount),
      overnight: row.overnight === null ? "both" : String(row.overnight),
      isActive: row.isActive,
    });
    setError("");
    setNotice("");
  };

  const remove = async (row: AllowanceRuleDto) => {
    if (!window.confirm(t("settings.trip.allowances.deleteConfirm"))) return;
    setDeletingId(row.id);
    setError("");
    setNotice("");
    try {
      await api.delete(`/settings/allowance-rules/${row.id}`);
      setRows((current) => current.filter((item) => item.id !== row.id));
      if (editingId === row.id) reset();
      setNotice(t("settings.trip.allowances.deleted"));
    } catch (err: any) {
      setError(err?.message || t("settings.trip.allowances.deleteFailed"));
    } finally {
      setDeletingId(null);
    }
  };

  const overnightLabel = (value: boolean | null) => value === null
    ? t("settings.trip.allowances.overnight.both")
    : value ? t("settings.trip.allowances.overnight.only") : t("settings.trip.allowances.overnight.none");

  return (
    <section className={styles.card}>
      <div className={styles.cardHeader}>
        <div className={styles.cardHeading}>
          <HandCoins size={18} className={styles.icon} />
          <h2 className={styles.cardTitle}>{t("settings.trip.allowances.title")}</h2>
        </div>
        {notice && <span className={styles.notice} aria-live="polite">{notice}</span>}
      </div>
      <p className={styles.cardHint}>{t("settings.trip.allowances.hint")}</p>

      {error && <div className={styles.error} role="alert"><AlertCircle size={15} /><span>{error}</span></div>}

      <div className={styles.rateForm}>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="allowance-leg-type">{t("settings.trip.allowances.legType")}</label>
          <select id="allowance-leg-type" className={styles.select} value={form.legType} disabled={saving} onChange={(e) => setForm({ ...form, legType: e.target.value })}>
            {LEG_TYPES.map((type) => <option key={type} value={type}>{t(`settings.trip.rateCards.leg.${type}`)}</option>)}
          </select>
        </div>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="allowance-from-city">{t("settings.trip.allowances.fromCity")}</label>
          <input id="allowance-from-city" className={styles.input} list="allowance-locations" value={form.fromCity} disabled={saving} onChange={(e) => setForm({ ...form, fromCity: e.target.value })} />
        </div>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="allowance-to-city">{t("settings.trip.allowances.toCity")}</label>
          <input id="allowance-to-city" className={styles.input} list="allowance-locations" value={form.toCity} disabled={saving} onChange={(e) => setForm({ ...form, toCity: e.target.value })} />
        </div>
        <datalist id="allowance-locations">{locations.map((location) => <option key={location.id} value={location.city || location.name}>{location.name}</option>)}</datalist>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="allowance-amount">{t("settings.trip.allowances.amount")}</label>
          <input id="allowance-amount" className={styles.input} type="number" min={0} step="0.01" value={form.amount} disabled={saving} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
        </div>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="allowance-overnight">{t("settings.trip.allowances.overnight.label")}</label>
          <select id="allowance-overnight" className={styles.select} value={form.overnight} disabled={saving} onChange={(e) => setForm({ ...form, overnight: e.target.value })}>
            <option value="both">{t("settings.trip.allowances.overnight.both")}</option>
            <option value="false">{t("settings.trip.allowances.overnight.none")}</option>
            <option value="true">{t("settings.trip.allowances.overnight.only")}</option>
          </select>
        </div>
        <label className={styles.checkField} htmlFor="allowance-active">
          <input id="allowance-active" type="checkbox" checked={form.isActive} disabled={saving} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} />
          <span>{t("settings.trip.allowances.active")}</span>
        </label>
        <div className={styles.formActions}>
          <button type="button" className={styles.addBtn} onClick={save} disabled={saving}>
            <Plus size={15} />{saving ? t("settings.trip.allowances.saving") : editingId ? t("settings.trip.allowances.update") : t("settings.trip.allowances.add")}
          </button>
          {editingId && <button type="button" className={styles.secondaryBtn} onClick={reset} disabled={saving}>{t("settings.trip.allowances.cancel")}</button>}
        </div>
      </div>

      {loading ? <div className={styles.loading}>{t("common.loading")}</div> : rows.length === 0 ? (
        <div className={styles.empty}>{t("settings.trip.allowances.empty")}</div>
      ) : (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead><tr>
              <th>{t("settings.trip.allowances.legType")}</th>
              <th>{t("settings.trip.allowances.route")}</th>
              <th>{t("settings.trip.allowances.overnight.label")}</th>
              <th>{t("settings.trip.allowances.amount")}</th>
              <th>{t("settings.trip.allowances.status")}</th>
              <th className={styles.actionsCol} aria-label={t("common.actions")}></th>
            </tr></thead>
            <tbody>{rows.map((row) => (
              <tr key={row.id}>
                <td>{t(`settings.trip.rateCards.leg.${row.legType}`)}</td>
                <td>{row.fromCity || t("settings.trip.allowances.anyCity")} → {row.toCity || t("settings.trip.allowances.anyCity")}</td>
                <td>{overnightLabel(row.overnight)}</td>
                <td>{row.amount} SAR</td>
                <td><span className={row.isActive ? styles.activeBadge : styles.inactiveBadge}>{row.isActive ? t("settings.trip.allowances.active") : t("settings.trip.allowances.inactive")}</span></td>
                <td className={styles.actionsCol}>
                  <button type="button" className={styles.iconBtn} onClick={() => edit(row)} aria-label={`${t("settings.trip.allowances.edit")} ${row.id}`}><Pencil size={14} /></button>
                  <button type="button" className={styles.deleteBtn} onClick={() => remove(row)} disabled={deletingId === row.id} aria-label={`${t("settings.trip.allowances.delete")} ${row.id}`}><Trash2 size={14} /></button>
                </td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </section>
  );
}
