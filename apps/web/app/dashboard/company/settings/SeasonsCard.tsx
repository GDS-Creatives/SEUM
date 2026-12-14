"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertCircle, CalendarDays, Pencil, Plus, Trash2 } from "lucide-react";
import { api } from "@/services/api";
import { useLanguage } from "@/lib/i18n";
import styles from "./PricingCards.module.css";

export interface SeasonDto {
  id: string;
  name: string;
  nameEn: string;
  nameAr: string;
  startDate: string;
  endDate: string;
  isRecurring: boolean;
  hijriStart: string | null;
  hijriEnd: string | null;
  priority: number;
  isActive: boolean;
}

const emptyForm = {
  nameEn: "",
  nameAr: "",
  startDate: "",
  endDate: "",
  priority: "0",
  isActive: true,
};

export default function SeasonsCard({
  tenantId,
  readOnly = false,
}: {
  /** Super Admin company screen: manage this company's seasons. */
  tenantId?: string;
  /** Company Settings: seasons are view-only for company users (C2). */
  readOnly?: boolean;
} = {}) {
  const { t } = useLanguage();
  const basePath = tenantId ? `/tenants/${tenantId}/seasons` : "/operations/seasons";
  const [rows, setRows] = useState<SeasonDto[]>([]);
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
      const data = await api.get<SeasonDto[]>(`${basePath}?pageSize=100`);
      setRows(Array.isArray(data) ? data : []);
    } catch (err: any) {
      setError(err?.message || t("settings.trip.seasons.loadFailed"));
    } finally {
      if (showLoading) setLoading(false);
    }
  }, [basePath, t]);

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
    if (!form.nameEn.trim() || !form.startDate || !form.endDate) {
      setError(t("settings.trip.seasons.required"));
      return;
    }
    if (form.endDate < form.startDate) {
      setError(t("settings.trip.seasons.dateOrder"));
      return;
    }
    const priority = Number(form.priority);
    if (!Number.isInteger(priority) || priority < 0) {
      setError(t("settings.trip.seasons.priorityInvalid"));
      return;
    }

    setSaving(true);
    setError("");
    setNotice("");
    try {
      const body = {
        nameEn: form.nameEn.trim(),
        nameAr: form.nameAr.trim() || undefined,
        startDate: form.startDate,
        endDate: form.endDate,
        priority,
        isActive: form.isActive,
      };
      if (editingId) await api.patch(`${basePath}/${editingId}`, body);
      else await api.post(basePath, body);
      reset();
      await load(false);
      setNotice(t("settings.trip.seasons.saved"));
    } catch (err: any) {
      setError(err?.message || t("settings.trip.seasons.saveFailed"));
    } finally {
      setSaving(false);
    }
  };

  const edit = (row: SeasonDto) => {
    setEditingId(row.id);
    setForm({
      nameEn: row.nameEn || row.name,
      nameAr: row.nameAr || "",
      startDate: row.startDate,
      endDate: row.endDate,
      priority: String(row.priority ?? 0),
      isActive: row.isActive,
    });
    setError("");
    setNotice("");
  };

  const remove = async (row: SeasonDto) => {
    if (!window.confirm(t("settings.trip.seasons.deleteConfirm"))) return;
    setDeletingId(row.id);
    setError("");
    setNotice("");
    try {
      await api.delete(`${basePath}/${row.id}`);
      setRows((current) => current.filter((item) => item.id !== row.id));
      if (editingId === row.id) reset();
      setNotice(t("settings.trip.seasons.deleted"));
    } catch (err: any) {
      setError(err?.message || t("settings.trip.seasons.deleteFailed"));
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <section className={styles.card}>
      <div className={styles.cardHeader}>
        <div className={styles.cardHeading}>
          <CalendarDays size={18} className={styles.icon} />
          <h2 className={styles.cardTitle}>{t("settings.trip.seasons.title")}</h2>
        </div>
        {notice && <span className={styles.notice} aria-live="polite">{notice}</span>}
      </div>
      <p className={styles.cardHint}>{t("settings.trip.seasons.hint")}</p>
      {readOnly && <p className={styles.cardHint}>{t("settings.trip.seasons.adminOnly")}</p>}

      {error && <div className={styles.error} role="alert"><AlertCircle size={15} /><span>{error}</span></div>}

      {!readOnly && (
      <div className={styles.seasonForm}>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="season-name-en">{t("settings.trip.seasons.nameEn")}</label>
          <input id="season-name-en" className={styles.input} value={form.nameEn} disabled={saving} onChange={(e) => setForm({ ...form, nameEn: e.target.value })} />
        </div>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="season-name-ar">{t("settings.trip.seasons.nameAr")}</label>
          <input id="season-name-ar" className={styles.input} dir="rtl" value={form.nameAr} disabled={saving} onChange={(e) => setForm({ ...form, nameAr: e.target.value })} />
        </div>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="season-start">{t("settings.trip.seasons.startDate")}</label>
          <input id="season-start" className={styles.input} type="date" value={form.startDate} disabled={saving} onChange={(e) => setForm({ ...form, startDate: e.target.value })} />
        </div>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="season-end">{t("settings.trip.seasons.endDate")}</label>
          <input id="season-end" className={styles.input} type="date" value={form.endDate} disabled={saving} onChange={(e) => setForm({ ...form, endDate: e.target.value })} />
        </div>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="season-priority">{t("settings.trip.seasons.priority")}</label>
          <input id="season-priority" className={styles.input} type="number" min={0} value={form.priority} disabled={saving} onChange={(e) => setForm({ ...form, priority: e.target.value })} />
        </div>
        <label className={styles.checkField} htmlFor="season-active">
          <input id="season-active" type="checkbox" checked={form.isActive} disabled={saving} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} />
          <span>{t("settings.trip.seasons.active")}</span>
        </label>
        <div className={styles.formActions}>
          <button type="button" className={styles.addBtn} onClick={save} disabled={saving}>
            <Plus size={15} />{saving ? t("settings.trip.seasons.saving") : editingId ? t("settings.trip.seasons.update") : t("settings.trip.seasons.add")}
          </button>
          {editingId && <button type="button" className={styles.secondaryBtn} onClick={reset} disabled={saving}>{t("settings.trip.seasons.cancel")}</button>}
        </div>
      </div>
      )}

      {loading ? <div className={styles.loading}>{t("common.loading")}</div> : rows.length === 0 ? (
        <div className={styles.empty}>{t("settings.trip.seasons.empty")}</div>
      ) : (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead><tr>
              <th>{t("settings.trip.seasons.nameEn")}</th>
              <th>{t("settings.trip.seasons.nameAr")}</th>
              <th>{t("settings.trip.seasons.dates")}</th>
              <th>{t("settings.trip.seasons.priority")}</th>
              <th>{t("settings.trip.seasons.status")}</th>
              {!readOnly && <th className={styles.actionsCol} aria-label={t("common.actions")}></th>}
            </tr></thead>
            <tbody>{rows.map((row) => (
              <tr key={row.id}>
                <td>{row.nameEn || row.name}</td>
                <td dir="rtl">{row.nameAr || "—"}</td>
                <td>{row.startDate} → {row.endDate}</td>
                <td>{row.priority ?? 0}</td>
                <td><span className={row.isActive ? styles.activeBadge : styles.inactiveBadge}>{row.isActive ? t("settings.trip.seasons.active") : t("settings.trip.seasons.inactive")}</span></td>
                {!readOnly && (
                <td className={styles.actionsCol}>
                  <button type="button" className={styles.iconBtn} onClick={() => edit(row)} aria-label={`${t("settings.trip.seasons.edit")} ${row.nameEn || row.name}`}><Pencil size={14} /></button>
                  <button type="button" className={styles.deleteBtn} onClick={() => remove(row)} disabled={deletingId === row.id} aria-label={`${t("settings.trip.seasons.delete")} ${row.nameEn || row.name}`}><Trash2 size={14} /></button>
                </td>
                )}
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </section>
  );
}
