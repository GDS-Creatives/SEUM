"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Bus,
  Camera,
  CheckCircle2,
  Clock,
  MapPin,
  Plus,
  Save,
  Trash2,
  Upload,
  XCircle,
} from "lucide-react";
import { api, uploadUrl } from "@/services/api";
import { useLanguage } from "@/lib/i18n";
import { readStoredUser } from "@/lib/access";
import styles from "./page.module.css";

interface ChecklistItem {
  key: string;
  label: string;
  labelAr: string;
  critical: boolean;
}

interface CheckItem extends ChecklistItem {
  ok: boolean;
  note: string | null;
  photoUrl: string | null;
}

interface VehicleCheck {
  id: string;
  busId: string;
  plateNumber?: string | null;
  vehicleType?: string | null;
  driverId?: string | null;
  driverName?: string | null;
  checkDate: string;
  odometerKm: number | null;
  items: CheckItem[];
  overallStatus: "passed" | "failed";
  notes: string | null;
  maintenanceTaskId: string | null;
  clearedAt: string | null;
  clearedBy: string | null;
  clearNote: string | null;
  createdAt: string | null;
}

interface BusInfo {
  id: string;
  plateNumber: string;
  vehicleType: string | null;
}

interface LegInfo {
  legId: string;
  legCode: string | null;
  tripNumber: string | null;
  origin: string;
  destination: string;
  departureTime: string | null;
}

interface MyBusResponse {
  date: string;
  bus: BusInfo | null;
  leg: LegInfo | null;
  checklist: ChecklistItem[];
  check: VehicleCheck | null;
}

interface MaintenanceTaskCreated {
  id: string;
  taskType: string;
  priority: string;
  description: string;
  itemKey: string;
}

interface SubmitResult {
  check: VehicleCheck;
  criticalFailure: boolean;
  busBlocked: boolean;
  maintenanceTasks: MaintenanceTaskCreated[];
}

interface AnswerState {
  ok: boolean | null;
  note: string;
  photoUrl: string;
  uploading: boolean;
  error: string;
}

const EMPTY_ANSWER: AnswerState = {
  ok: null,
  note: "",
  photoUrl: "",
  uploading: false,
  error: "",
};

function todayLocal(): string {
  const d = new Date();
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatClock(value: string | null | undefined): string {
  if (!value) return "";
  return String(value).slice(0, 5);
}

function formatDateTime(value: string | null | undefined, lang: "en" | "ar"): string {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  try {
    return d.toLocaleString(lang === "ar" ? "ar-SA" : "en-GB", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return d.toISOString().slice(0, 16).replace("T", " ");
  }
}

function slugifyKey(label: string, index: number, used: Set<string>): string {
  const base =
    label
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 40) || `item_${index + 1}`;
  let key = base;
  let suffix = 2;
  while (used.has(key)) {
    key = `${base}_${suffix}`;
    suffix += 1;
  }
  used.add(key);
  return key;
}

export default function VehicleCheckPage() {
  const { lang, t } = useLanguage();

  const [selectedDate, setSelectedDate] = useState<string>(() => todayLocal());
  const [data, setData] = useState<MyBusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [reloadTick, setReloadTick] = useState(0);

  // Driver form state.
  const [showForm, setShowForm] = useState(false);
  const [answers, setAnswers] = useState<Record<string, AnswerState>>({});
  const [odometer, setOdometer] = useState("");
  const [generalNotes, setGeneralNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [result, setResult] = useState<SubmitResult | null>(null);

  // Capabilities are read from localStorage after mount (safe for SSR).
  const [capabilities, setCapabilities] = useState<string[]>([]);

  // Manager / workshop section.
  const [recent, setRecent] = useState<VehicleCheck[]>([]);
  const [recentLoading, setRecentLoading] = useState(false);
  const [recentError, setRecentError] = useState("");
  const [clearNotes, setClearNotes] = useState<Record<string, string>>({});
  const [clearingId, setClearingId] = useState<string | null>(null);
  const [clearErrors, setClearErrors] = useState<Record<string, string>>({});

  // Admin checklist settings section.
  const [settingsRows, setSettingsRows] = useState<ChecklistItem[]>([]);
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsError, setSettingsError] = useState("");
  const [settingsSaved, setSettingsSaved] = useState("");

  useEffect(() => {
    setCapabilities(readStoredUser()?.capabilities ?? []);
  }, []);

  const canManage =
    capabilities.includes("maintenanceWrite") || capabilities.includes("operationsRead");
  const canAdmin = capabilities.includes("userAdmin");

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    setResult(null);
    setSubmitError("");
    setAnswers({});
    setOdometer("");
    setGeneralNotes("");
    try {
      const res = await api.get<MyBusResponse>(
        `/vehicle-checks/my-bus?date=${encodeURIComponent(selectedDate)}`,
      );
      setData(res);
      setShowForm(Boolean(res.bus) && !res.check);
      setSettingsRows(
        (res.checklist || []).map((item) => ({
          key: item.key,
          label: item.label,
          labelAr: item.labelAr,
          critical: Boolean(item.critical),
        })),
      );
    } catch (err: any) {
      setData(null);
      setShowForm(false);
      setLoadError(err?.message || t("vehicleCheck.loadFailed"));
    } finally {
      setLoading(false);
    }
  }, [selectedDate, t, reloadTick]);

  useEffect(() => {
    load();
  }, [load]);

  const loadRecent = useCallback(async () => {
    setRecentLoading(true);
    setRecentError("");
    try {
      const rows = await api.get<VehicleCheck[]>("/vehicle-checks");
      setRecent(Array.isArray(rows) ? rows : []);
    } catch (err: any) {
      setRecentError(err?.message || t("vehicleCheck.recentLoadFailed"));
    } finally {
      setRecentLoading(false);
    }
  }, [t]);

  useEffect(() => {
    if (!canManage) return;
    loadRecent();
  }, [canManage, loadRecent]);

  const setAnswer = (key: string, patch: Partial<AnswerState>) => {
    setAnswers((prev) => {
      const base = prev[key] ?? EMPTY_ANSWER;
      return { ...prev, [key]: { ...base, ...patch } };
    });
  };

  const handlePhotoSelected = async (key: string, file: File | null | undefined) => {
    if (!file) return;
    setAnswer(key, { uploading: true, error: "" });
    const formData = new FormData();
    formData.append("photo", file);
    try {
      const uploaded = await api.upload<{ url: string }>("/vehicle-checks/photo", formData);
      setAnswer(key, { uploading: false, photoUrl: uploaded.url, error: "" });
    } catch (err: any) {
      setAnswer(key, {
        uploading: false,
        error: err?.message || t("vehicleCheck.photoUploadFailed"),
      });
    }
  };

  const checklist = data?.checklist ?? [];

  const { allAnswered, failedReady, anyUploading } = useMemo(() => {
    let answered = checklist.length > 0;
    let failedOk = true;
    let uploading = false;
    for (const item of checklist) {
      const ans = answers[item.key];
      if (!ans || (ans.ok !== true && ans.ok !== false)) {
        answered = false;
        continue;
      }
      if (ans.uploading) uploading = true;
      if (ans.ok === false) {
        if (!ans.note.trim() || !ans.photoUrl || ans.uploading) failedOk = false;
      }
    }
    return { allAnswered: answered, failedReady: failedOk, anyUploading: uploading };
  }, [checklist, answers]);

  const canSubmit = allAnswered && failedReady && !anyUploading && !submitting;

  const openNewCheck = () => {
    setAnswers({});
    setOdometer("");
    setGeneralNotes("");
    setSubmitError("");
    setResult(null);
    setShowForm(true);
  };

  const submitCheck = async () => {
    if (!data?.bus || !canSubmit) return;
    const parsedOdometer = odometer.trim() === "" ? null : Number(odometer);
    if (parsedOdometer !== null && (!Number.isFinite(parsedOdometer) || parsedOdometer < 0)) {
      setSubmitError(t("vehicleCheck.odometerInvalid"));
      return;
    }

    const items = checklist.map((item) => {
      const ans = answers[item.key] ?? EMPTY_ANSWER;
      if (ans.ok === true) return { key: item.key, ok: true };
      return {
        key: item.key,
        ok: false,
        note: ans.note.trim(),
        photoUrl: ans.photoUrl,
      };
    });

    const payload: {
      busId: string;
      checkDate: string;
      odometerKm?: number;
      notes?: string;
      items: Array<{ key: string; ok: boolean; note?: string; photoUrl?: string }>;
    } = {
      busId: data.bus.id,
      checkDate: data.date,
      items,
    };
    if (parsedOdometer !== null) payload.odometerKm = Math.round(parsedOdometer);
    if (generalNotes.trim() !== "") payload.notes = generalNotes.trim();

    setSubmitting(true);
    setSubmitError("");
    try {
      const res = await api.post<SubmitResult>("/vehicle-checks", payload);
      setResult(res);
      setData((prev) => (prev ? { ...prev, check: res.check } : prev));
      setShowForm(false);
      if (canManage) loadRecent();
    } catch (err: any) {
      setSubmitError(err?.message || t("vehicleCheck.submitFailed"));
    } finally {
      setSubmitting(false);
    }
  };

  const handleClear = async (id: string) => {
    setClearingId(id);
    setClearErrors((prev) => ({ ...prev, [id]: "" }));
    try {
      const note = (clearNotes[id] || "").trim();
      const cleared = await api.post<VehicleCheck>(
        `/vehicle-checks/${id}/clear`,
        note ? { note } : {},
      );
      setRecent((prev) =>
        prev.map((row) => (row.id === id ? { ...row, ...cleared } : row)),
      );
      setClearNotes((prev) => ({ ...prev, [id]: "" }));
    } catch (err: any) {
      setClearErrors((prev) => ({
        ...prev,
        [id]: err?.message || t("vehicleCheck.clearFailed"),
      }));
    } finally {
      setClearingId(null);
    }
  };

  const updateSettingsRow = (index: number, patch: Partial<ChecklistItem>) => {
    setSettingsSaved("");
    setSettingsError("");
    setSettingsRows((prev) =>
      prev.map((row, i) => (i === index ? { ...row, ...patch } : row)),
    );
  };

  const addSettingsRow = () => {
    setSettingsSaved("");
    setSettingsError("");
    setSettingsRows((prev) =>
      prev.length >= 30 ? prev : [...prev, { key: "", label: "", labelAr: "", critical: false }],
    );
  };

  const removeSettingsRow = (index: number) => {
    setSettingsSaved("");
    setSettingsError("");
    setSettingsRows((prev) => prev.filter((_, i) => i !== index));
  };

  const saveSettings = async () => {
    if (savingSettings) return;
    setSettingsSaved("");
    setSettingsError("");
    if (settingsRows.length === 0) {
      setSettingsError(t("vehicleCheck.settingsEmpty"));
      return;
    }
    const used = new Set<string>();
    const items: ChecklistItem[] = [];
    for (let i = 0; i < settingsRows.length; i++) {
      const row = settingsRows[i];
      const label = row.label.trim();
      const labelAr = row.labelAr.trim();
      if (!label || !labelAr) {
        setSettingsError(t("vehicleCheck.settingsRequired"));
        return;
      }
      let key = row.key.trim();
      if (!key) key = slugifyKey(label, i, used);
      else if (used.has(key)) key = slugifyKey(key, i, used);
      else used.add(key);
      items.push({ key, label, labelAr, critical: Boolean(row.critical) });
    }

    setSavingSettings(true);
    try {
      await api.put("/settings/company", { trip: { vehicleChecklist: items } });
      setSettingsRows(items.map((item) => ({ ...item })));
      setData((prev) => (prev ? { ...prev, checklist: items } : prev));
      setAnswers({});
      setSettingsSaved(t("vehicleCheck.settingsSaved"));
    } catch (err: any) {
      setSettingsError(err?.message || t("vehicleCheck.settingsSaveFailed"));
    } finally {
      setSavingSettings(false);
    }
  };

  const check = data?.check ?? null;
  const passed = check?.overallStatus === "passed";

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <h1 className={styles.title}>{t("vehicleCheck.title")}</h1>
          <p className={styles.subtitle}>{t("vehicleCheck.subtitle")}</p>
        </div>
        <div className={styles.dateField}>
          <label htmlFor="vc-date" className={styles.dateLabel}>
            {t("vehicleCheck.date")}
          </label>
          <input
            id="vc-date"
            type="date"
            className={styles.input}
            value={selectedDate}
            onChange={(e) => {
              if (e.target.value) setSelectedDate(e.target.value);
            }}
          />
        </div>
      </header>

      {loading && (
        <div className={styles.card}>
          <p className={styles.muted}>{t("vehicleCheck.loading")}</p>
        </div>
      )}

      {!loading && loadError && (
        <div className={styles.card}>
          <div className={styles.errorBanner} role="alert">
            <AlertTriangle size={16} />
            <span>{loadError}</span>
          </div>
          <button
            type="button"
            className={styles.secondaryBtn}
            onClick={() => setReloadTick((n) => n + 1)}
          >
            {t("vehicleCheck.retry")}
          </button>
        </div>
      )}

      {!loading && !loadError && data && (
        <>
          {data.bus ? (
            <section className={styles.busCard}>
              <div className={styles.busMain}>
                <div className={styles.busIcon}>
                  <Bus size={22} />
                </div>
                <div>
                  <h2 className={styles.busPlate}>{data.bus.plateNumber}</h2>
                  {data.bus.vehicleType && (
                    <span className={styles.busType}>{data.bus.vehicleType}</span>
                  )}
                </div>
              </div>
              {data.leg && (
                <div className={styles.legInfo}>
                  <span className={styles.legRow}>
                    <MapPin size={14} />
                    {t("vehicleCheck.route")}: {data.leg.origin} → {data.leg.destination}
                  </span>
                  {data.leg.legCode && (
                    <span className={styles.legRow}>
                      {t("vehicleCheck.leg")}: {data.leg.legCode}
                    </span>
                  )}
                  {data.leg.tripNumber && (
                    <span className={styles.legRow}>
                      {t("vehicleCheck.trip")}: {data.leg.tripNumber}
                    </span>
                  )}
                  {data.leg.departureTime && (
                    <span className={styles.legRow}>
                      <Clock size={14} />
                      {t("vehicleCheck.departure")}: {formatClock(data.leg.departureTime)}
                    </span>
                  )}
                </div>
              )}
            </section>
          ) : (
            <section className={styles.emptyCard}>
              <Bus size={40} className={styles.emptyIcon} />
              <h2 className={styles.emptyTitle}>{t("vehicleCheck.noBus")}</h2>
              <p className={styles.muted}>{t("vehicleCheck.noBusHint")}</p>
            </section>
          )}

          {result && (
            <section
              className={`${styles.resultBanner} ${
                result.check.overallStatus === "passed"
                  ? styles.resultPassed
                  : styles.resultFailed
              }`}
              role="status"
            >
              <div className={styles.resultHead}>
                {result.check.overallStatus === "passed" ? (
                  <CheckCircle2 size={18} />
                ) : (
                  <XCircle size={18} />
                )}
                <strong>
                  {result.check.overallStatus === "passed"
                    ? t("vehicleCheck.resultPassed")
                    : t("vehicleCheck.resultFailed")}
                </strong>
              </div>
              {result.maintenanceTasks.length > 0 && (
                <div className={styles.resultTasks}>
                  <span>{t("vehicleCheck.maintenanceCreated")}:</span>
                  <ul>
                    {result.maintenanceTasks.map((task) => (
                      <li key={task.id}>
                        <code>{task.id}</code>
                        <span className={styles.taskMeta}>{task.taskType}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {result.criticalFailure && (
                <div className={styles.criticalBanner} role="alert">
                  <AlertTriangle size={18} />
                  <span>{t("vehicleCheck.criticalBanner")}</span>
                </div>
              )}
            </section>
          )}

          {data.bus && check && !showForm && (
            <section className={styles.card} data-testid="check-summary">
              <div className={styles.summaryHead}>
                <h2 className={styles.cardTitle}>{t("vehicleCheck.todayCheck")}</h2>
                <span
                  className={`${styles.badge} ${
                    passed ? styles.badgePassed : styles.badgeFailed
                  }`}
                >
                  {passed ? <CheckCircle2 size={13} /> : <XCircle size={13} />}
                  {passed ? t("vehicleCheck.statusPassed") : t("vehicleCheck.statusFailed")}
                </span>
              </div>

              <div className={styles.summaryMeta}>
                {check.createdAt && (
                  <span>
                    {t("vehicleCheck.submittedAt")}: {formatDateTime(check.createdAt, lang)}
                  </span>
                )}
                {check.odometerKm !== null && check.odometerKm !== undefined && (
                  <span>
                    {t("vehicleCheck.odometer")}: {check.odometerKm}
                  </span>
                )}
                {check.overallStatus === "failed" &&
                  (check.clearedAt ? (
                    <span className={styles.clearedChip}>{t("vehicleCheck.cleared")}</span>
                  ) : (
                    <span className={styles.notClearedChip}>{t("vehicleCheck.notCleared")}</span>
                  ))}
              </div>

              {check.clearedAt && (
                <div className={styles.clearedBox}>
                  <strong>{t("vehicleCheck.cleared")}</strong> ·{" "}
                  {formatDateTime(check.clearedAt, lang)}
                  {check.clearNote && (
                    <div>
                      {t("vehicleCheck.clearNote")}: {check.clearNote}
                    </div>
                  )}
                </div>
              )}

              <ul className={styles.summaryItems}>
                {(check.items || []).map((item, index) => (
                  <li key={`${item.key}-${index}`} className={styles.summaryItem}>
                    <div className={styles.summaryItemHead}>
                      {item.ok ? (
                        <CheckCircle2 size={16} className={styles.passIcon} />
                      ) : (
                        <XCircle size={16} className={styles.failIcon} />
                      )}
                      <span className={styles.itemLabel}>
                        {lang === "ar" ? item.labelAr || item.label : item.label || item.labelAr}
                      </span>
                      {item.critical && (
                        <span className={styles.criticalBadge}>{t("vehicleCheck.critical")}</span>
                      )}
                      <span className={item.ok ? styles.passText : styles.failText}>
                        {item.ok ? t("vehicleCheck.pass") : t("vehicleCheck.fail")}
                      </span>
                    </div>
                    {!item.ok && item.note && (
                      <div className={styles.itemNote}>{item.note}</div>
                    )}
                    {!item.ok && item.photoUrl && (
                      <a
                        className={styles.photoLink}
                        href={uploadUrl(item.photoUrl)}
                        target="_blank"
                        rel="noreferrer"
                      >
                        <Camera size={14} /> {t("vehicleCheck.viewPhoto")}
                      </a>
                    )}
                  </li>
                ))}
              </ul>

              {check.notes && (
                <div className={styles.generalNotes}>
                  <strong>{t("vehicleCheck.generalNotes")}:</strong> {check.notes}
                </div>
              )}

              <div className={styles.summaryActions}>
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  onClick={openNewCheck}
                >
                  {t("vehicleCheck.submitAnother")}
                </button>
              </div>
            </section>
          )}

          {data.bus && showForm && (
            <section className={styles.card} data-testid="check-form">
              <div className={styles.formHead}>
                <h2 className={styles.cardTitle}>{t("vehicleCheck.formTitle")}</h2>
                {check && (
                  <button
                    type="button"
                    className={styles.linkBtn}
                    onClick={() => {
                      setShowForm(false);
                      setSubmitError("");
                    }}
                  >
                    {t("vehicleCheck.backToSummary")}
                  </button>
                )}
              </div>
              <p className={styles.formHint}>{t("vehicleCheck.formHint")}</p>

              <div className={styles.itemsList}>
                {checklist.map((item) => {
                  const label =
                    lang === "ar" ? item.labelAr || item.label : item.label || item.labelAr;
                  const ans = answers[item.key] ?? EMPTY_ANSWER;
                  const selected = ans.ok;
                  return (
                    <div
                      key={item.key}
                      className={styles.itemRow}
                      data-testid={`check-item-${item.key}`}
                    >
                      <div className={styles.itemHead}>
                        <div className={styles.itemTitle}>
                          <span className={styles.itemLabel}>{label}</span>
                          {item.critical && (
                            <span className={styles.criticalBadge}>
                              {t("vehicleCheck.critical")}
                            </span>
                          )}
                        </div>
                        <div className={styles.toggleGroup}>
                          <button
                            type="button"
                            className={`${styles.toggleBtn} ${
                              selected === true ? styles.passActive : ""
                            }`}
                            aria-pressed={selected === true}
                            onClick={() => setAnswer(item.key, { ok: true, error: "" })}
                            disabled={submitting}
                          >
                            {t("vehicleCheck.pass")}
                          </button>
                          <button
                            type="button"
                            className={`${styles.toggleBtn} ${
                              selected === false ? styles.failActive : ""
                            }`}
                            aria-pressed={selected === false}
                            onClick={() => setAnswer(item.key, { ok: false, error: "" })}
                            disabled={submitting}
                          >
                            {t("vehicleCheck.fail")}
                          </button>
                        </div>
                      </div>

                      {selected === false && (
                        <div className={styles.failFields}>
                          <label
                            htmlFor={`vc-note-${item.key}`}
                            className={styles.fieldLabel}
                          >
                            {t("vehicleCheck.noteLabel")}
                          </label>
                          <textarea
                            id={`vc-note-${item.key}`}
                            className={styles.textarea}
                            rows={2}
                            placeholder={t("vehicleCheck.notePlaceholder")}
                            value={ans.note}
                            onChange={(e) => setAnswer(item.key, { note: e.target.value })}
                            disabled={submitting}
                          />
                          {!ans.note.trim() && (
                            <span className={styles.hintWarn}>
                              {t("vehicleCheck.noteRequiredHint")}
                            </span>
                          )}

                          <label
                            htmlFor={`vc-photo-${item.key}`}
                            className={styles.fieldLabel}
                          >
                            {t("vehicleCheck.photoLabel")}
                          </label>
                          <input
                            id={`vc-photo-${item.key}`}
                            type="file"
                            accept="image/*"
                            capture="environment"
                            className={styles.fileInput}
                            onChange={(e) => handlePhotoSelected(item.key, e.target.files?.[0])}
                            disabled={submitting || ans.uploading}
                          />
                          {ans.uploading && (
                            <span className={styles.uploading}>
                              <Upload size={14} /> {t("vehicleCheck.uploading")}
                            </span>
                          )}
                          {ans.error && (
                            <span className={styles.inlineError} role="alert">
                              {ans.error}
                            </span>
                          )}
                          {!ans.uploading && !ans.photoUrl && (
                            <span className={styles.hintWarn}>
                              {t("vehicleCheck.photoRequiredHint")}
                            </span>
                          )}
                          {!ans.uploading && ans.photoUrl && (
                            <img
                              src={uploadUrl(ans.photoUrl)}
                              alt={t("vehicleCheck.photoPreview")}
                              className={styles.photoThumb}
                            />
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className={styles.extraFields}>
                <div className={styles.field}>
                  <label htmlFor="vc-odometer" className={styles.fieldLabel}>
                    {t("vehicleCheck.odometer")}
                  </label>
                  <input
                    id="vc-odometer"
                    type="number"
                    min={0}
                    step={1}
                    inputMode="numeric"
                    placeholder={t("vehicleCheck.odometerPlaceholder")}
                    className={styles.input}
                    value={odometer}
                    onChange={(e) => setOdometer(e.target.value)}
                    disabled={submitting}
                  />
                </div>
                <div className={styles.field}>
                  <label htmlFor="vc-notes" className={styles.fieldLabel}>
                    {t("vehicleCheck.generalNotes")}
                  </label>
                  <textarea
                    id="vc-notes"
                    className={styles.textarea}
                    rows={2}
                    placeholder={t("vehicleCheck.notesPlaceholder")}
                    value={generalNotes}
                    onChange={(e) => setGeneralNotes(e.target.value)}
                    disabled={submitting}
                  />
                </div>
              </div>

              {submitError && (
                <div className={styles.errorBanner} role="alert">
                  <AlertTriangle size={16} />
                  <span>{submitError}</span>
                </div>
              )}

              {!canSubmit && !submitting && (
                <p className={styles.submitHint}>{t("vehicleCheck.submitHint")}</p>
              )}

              <div className={styles.formActions}>
                <button
                  type="button"
                  className={styles.primaryBtn}
                  disabled={!canSubmit}
                  onClick={submitCheck}
                >
                  {submitting ? t("vehicleCheck.submitting") : t("vehicleCheck.submit")}
                </button>
              </div>
            </section>
          )}

          {canManage && (
            <section className={styles.card} data-testid="recent-checks">
              <h2 className={styles.cardTitle}>{t("vehicleCheck.recentTitle")}</h2>
              <p className={styles.formHint}>{t("vehicleCheck.recentHint")}</p>

              {recentError && (
                <div className={styles.errorBanner} role="alert">
                  <AlertTriangle size={16} />
                  <span>{recentError}</span>
                </div>
              )}

              {recentLoading ? (
                <p className={styles.muted}>{t("vehicleCheck.recentLoading")}</p>
              ) : recent.length === 0 ? (
                <p className={styles.muted}>{t("vehicleCheck.recentEmpty")}</p>
              ) : (
                <div className={styles.recentList}>
                  {recent.map((row) => {
                    const rowPassed = row.overallStatus === "passed";
                    const needsClear = !rowPassed && !row.clearedAt;
                    return (
                      <div
                        key={row.id}
                        className={styles.recentRow}
                        data-testid={`recent-check-${row.id}`}
                      >
                        <div className={styles.recentMain}>
                          <span className={styles.recentPlate}>
                            {row.plateNumber || row.busId}
                          </span>
                          <span className={styles.recentMeta}>
                            {row.driverName || "—"} · {row.checkDate}
                          </span>
                          {row.maintenanceTaskId && (
                            <span className={styles.recentMeta}>
                              {t("vehicleCheck.maintenanceTask")}: {row.maintenanceTaskId}
                            </span>
                          )}
                        </div>
                        <div className={styles.recentBadges}>
                          <span
                            className={`${styles.badge} ${
                              rowPassed ? styles.badgePassed : styles.badgeFailed
                            }`}
                          >
                            {rowPassed
                              ? t("vehicleCheck.statusPassed")
                              : t("vehicleCheck.statusFailed")}
                          </span>
                          {!rowPassed &&
                            (row.clearedAt ? (
                              <span className={styles.clearedChip}>
                                {t("vehicleCheck.cleared")}
                              </span>
                            ) : (
                              <span className={styles.notClearedChip}>
                                {t("vehicleCheck.notCleared")}
                              </span>
                            ))}
                        </div>
                        {needsClear && (
                          <div className={styles.clearRow}>
                            <input
                              type="text"
                              className={styles.input}
                              aria-label={t("vehicleCheck.clearNotePlaceholder")}
                              placeholder={t("vehicleCheck.clearNotePlaceholder")}
                              value={clearNotes[row.id] ?? ""}
                              onChange={(e) =>
                                setClearNotes((prev) => ({
                                  ...prev,
                                  [row.id]: e.target.value,
                                }))
                              }
                              disabled={clearingId === row.id}
                            />
                            <button
                              type="button"
                              className={styles.primaryBtnSmall}
                              onClick={() => handleClear(row.id)}
                              disabled={clearingId === row.id}
                            >
                              {clearingId === row.id
                                ? t("vehicleCheck.clearing")
                                : t("vehicleCheck.clear")}
                            </button>
                          </div>
                        )}
                        {clearErrors[row.id] && (
                          <div className={styles.inlineError} role="alert">
                            {clearErrors[row.id]}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {canAdmin && (
            <section className={styles.card} data-testid="checklist-settings">
              <h2 className={styles.cardTitle}>{t("vehicleCheck.settingsTitle")}</h2>
              <p className={styles.formHint}>{t("vehicleCheck.settingsHint")}</p>

              <div className={styles.settingsList}>
                {settingsRows.map((row, index) => (
                  <div
                    key={index}
                    className={styles.settingsRow}
                    data-testid={`settings-row-${index}`}
                  >
                    <input
                      type="text"
                      className={styles.input}
                      aria-label={t("vehicleCheck.settingsLabelEn")}
                      placeholder={t("vehicleCheck.settingsLabelEn")}
                      value={row.label}
                      onChange={(e) => updateSettingsRow(index, { label: e.target.value })}
                      disabled={savingSettings}
                    />
                    <input
                      type="text"
                      className={styles.input}
                      aria-label={t("vehicleCheck.settingsLabelAr")}
                      placeholder={t("vehicleCheck.settingsLabelAr")}
                      value={row.labelAr}
                      dir="rtl"
                      onChange={(e) => updateSettingsRow(index, { labelAr: e.target.value })}
                      disabled={savingSettings}
                    />
                    <label className={styles.criticalToggle}>
                      <input
                        type="checkbox"
                        checked={row.critical}
                        onChange={(e) =>
                          updateSettingsRow(index, { critical: e.target.checked })
                        }
                        disabled={savingSettings}
                      />
                      <span>{t("vehicleCheck.settingsCritical")}</span>
                    </label>
                    <span className={styles.keyTag}>
                      {row.key || t("vehicleCheck.settingsAutoKey")}
                    </span>
                    <button
                      type="button"
                      className={styles.removeBtn}
                      onClick={() => removeSettingsRow(index)}
                      disabled={savingSettings}
                      aria-label={t("vehicleCheck.settingsRemove")}
                    >
                      <Trash2 size={14} />
                      <span>{t("vehicleCheck.settingsRemove")}</span>
                    </button>
                  </div>
                ))}
              </div>

              {settingsError && (
                <div className={styles.errorBanner} role="alert">
                  <AlertTriangle size={16} />
                  <span>{settingsError}</span>
                </div>
              )}
              {settingsSaved && (
                <div className={styles.successText} role="status">
                  <CheckCircle2 size={15} /> {settingsSaved}
                </div>
              )}

              <div className={styles.settingsActions}>
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  onClick={addSettingsRow}
                  disabled={savingSettings || settingsRows.length >= 30}
                >
                  <Plus size={15} /> {t("vehicleCheck.settingsAdd")}
                </button>
                <button
                  type="button"
                  className={styles.primaryBtn}
                  onClick={saveSettings}
                  disabled={savingSettings}
                >
                  <Save size={15} />{" "}
                  {savingSettings
                    ? t("vehicleCheck.settingsSaving")
                    : t("vehicleCheck.settingsSave")}
                </button>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
