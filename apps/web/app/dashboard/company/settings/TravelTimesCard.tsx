"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertCircle, Plus, Route, Trash2 } from "lucide-react";
import { api } from "@/services/api";
import { useLanguage } from "@/lib/i18n";
import styles from "./TravelTimesCard.module.css";

interface ApiLocation {
  id: string;
  code: string | null;
  name: string;
  city: string | null;
  type: string;
}

interface TravelTimeDto {
  id: string;
  minutes: number;
  vehicleType?: string | null;
  fromLocation: { id: string; code: string | null; name: string; city?: string | null };
  toLocation: { id: string; code: string | null; name: string; city?: string | null };
}

const VEHICLE_TYPES = ["Bus", "Coaster", "Hiace", "Staria", "GMC", "Sedan"];

function locationLabel(location: ApiLocation | TravelTimeDto["fromLocation"]) {
  const code = location.code ? `[${location.code}] ` : "";
  const city = location.city && location.city !== location.name ? ` — ${location.city}` : "";
  return `${code}${location.name}${city}`;
}

export default function TravelTimesCard() {
  const { t } = useLanguage();
  const [locations, setLocations] = useState<ApiLocation[]>([]);
  const [rows, setRows] = useState<TravelTimeDto[]>([]);
  const [fromId, setFromId] = useState("");
  const [toId, setToId] = useState("");
  const [vehicleType, setVehicleType] = useState("");
  const [minutes, setMinutes] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [locationRows, travelRows] = await Promise.all([
        api.get<ApiLocation[]>("/settings/locations"),
        api.get<TravelTimeDto[]>("/settings/travel-times?pageSize=200"),
      ]);
      setLocations(locationRows);
      setRows(travelRows);
    } catch (err: any) {
      setError(err?.message || t("settings.trip.travelTimes.loadFailed"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 3000);
    return () => clearTimeout(timer);
  }, [notice]);

  const minutesNumber = Number(minutes);

  const add = async () => {
    if (!fromId || !toId) {
      setError(t("settings.trip.travelTimes.selectBoth"));
      return;
    }
    if (fromId === toId) {
      setError(t("settings.trip.travelTimes.sameLocation"));
      return;
    }
    if (!Number.isInteger(minutesNumber) || minutesNumber < 1 || minutesNumber > 1440) {
      setError(t("settings.trip.travelTimes.minutesInvalid"));
      return;
    }

    setSaving(true);
    setError("");
    setNotice("");
    try {
      await api.post("/settings/travel-times", {
        fromLocationId: fromId,
        toLocationId: toId,
        minutes: minutesNumber,
        vehicleType: vehicleType || undefined,
      });
      const travelRows = await api.get<TravelTimeDto[]>("/settings/travel-times?pageSize=200");
      setRows(travelRows);
      setMinutes("");
      setVehicleType("");
      setNotice(t("settings.trip.travelTimes.added"));
    } catch (err: any) {
      setError(err?.message || t("settings.trip.travelTimes.saveFailed"));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (id: string) => {
    setDeletingId(id);
    setError("");
    setNotice("");
    try {
      await api.delete(`/settings/travel-times/${id}`);
      setRows((current) => current.filter((row) => row.id !== id));
      setNotice(t("settings.trip.travelTimes.deleted"));
    } catch (err: any) {
      setError(err?.message || t("settings.trip.travelTimes.deleteFailed"));
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <section className={styles.card}>
      <div className={styles.cardHeader}>
        <div className={styles.cardHeading}>
          <Route size={18} className={styles.icon} />
          <h2 className={styles.cardTitle}>{t("settings.trip.travelTimes.title")}</h2>
        </div>
        {notice && (
          <span className={styles.notice} aria-live="polite">
            {notice}
          </span>
        )}
      </div>
      <p className={styles.cardHint}>{t("settings.trip.travelTimes.hint")}</p>

      {error && (
        <div className={styles.error} role="alert">
          <AlertCircle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className={styles.loading}>{t("common.loading")}</div>
      ) : (
        <>
          <div className={styles.formRow}>
            <div className={styles.field}>
              <label className={styles.label} htmlFor="travel-time-from">
                {t("settings.trip.travelTimes.from")}
              </label>
              <select
                id="travel-time-from"
                className={styles.select}
                value={fromId}
                onChange={(event) => setFromId(event.target.value)}
                disabled={saving}
              >
                <option value="">{t("settings.trip.travelTimes.selectFrom")}</option>
                {locations.map((location) => (
                  <option key={location.id} value={location.id}>
                    {locationLabel(location)}
                  </option>
                ))}
              </select>
            </div>

            <div className={styles.field}>
              <label className={styles.label} htmlFor="travel-time-to">
                {t("settings.trip.travelTimes.to")}
              </label>
              <select
                id="travel-time-to"
                className={styles.select}
                value={toId}
                onChange={(event) => setToId(event.target.value)}
                disabled={saving}
              >
                <option value="">{t("settings.trip.travelTimes.selectTo")}</option>
                {locations.map((location) => (
                  <option key={location.id} value={location.id}>
                    {locationLabel(location)}
                  </option>
                ))}
              </select>
            </div>

            <div className={styles.field}>
              <label className={styles.label} htmlFor="travel-time-vehicle">
                {t("settings.trip.travelTimes.vehicleType")}
              </label>
              <select
                id="travel-time-vehicle"
                className={styles.select}
                value={vehicleType}
                onChange={(event) => setVehicleType(event.target.value)}
                disabled={saving}
              >
                <option value="">{t("settings.trip.travelTimes.allVehicles")}</option>
                {VEHICLE_TYPES.map((type) => (
                  <option key={type} value={type}>{type}</option>
                ))}
              </select>
            </div>

            <div className={styles.field}>
              <label className={styles.label} htmlFor="travel-time-minutes">
                {t("settings.trip.travelTimes.minutes")}
              </label>
              <input
                id="travel-time-minutes"
                className={styles.input}
                type="number"
                inputMode="numeric"
                min={1}
                max={1440}
                value={minutes}
                placeholder="60"
                onChange={(event) => setMinutes(event.target.value)}
                disabled={saving}
              />
            </div>

            <button
              type="button"
              className={styles.addBtn}
              onClick={add}
              disabled={saving}
            >
              <Plus size={15} />
              {saving ? t("settings.trip.travelTimes.adding") : t("settings.trip.travelTimes.add")}
            </button>
          </div>

          {rows.length === 0 ? (
            <div className={styles.empty}>{t("settings.trip.travelTimes.empty")}</div>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>{t("settings.trip.travelTimes.from")}</th>
                    <th>{t("settings.trip.travelTimes.to")}</th>
                    <th>{t("settings.trip.travelTimes.vehicleType")}</th>
                    <th className={styles.minutesCol}>{t("settings.trip.travelTimes.minutes")}</th>
                    <th className={styles.actionsCol} aria-label={t("common.actions")}></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id}>
                      <td>{locationLabel(row.fromLocation)}</td>
                      <td>{locationLabel(row.toLocation)}</td>
                      <td>{row.vehicleType || t("settings.trip.travelTimes.vehicleGeneric")}</td>
                      <td className={styles.minutesCol}>{row.minutes}</td>
                      <td className={styles.actionsCol}>
                        <button
                          type="button"
                          className={styles.deleteBtn}
                          onClick={() => remove(row.id)}
                          disabled={deletingId === row.id}
                          aria-label={t("settings.trip.travelTimes.deleteLabel")}
                          title={t("settings.trip.travelTimes.deleteLabel")}
                        >
                          <Trash2 size={14} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}
