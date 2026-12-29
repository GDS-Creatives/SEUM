"use client";

import { useCallback, useEffect, useState } from "react";
import { Settings2, Save, AlertCircle } from "lucide-react";
import { api } from "@/services/api";
import { useLanguage } from "@/lib/i18n";
import TravelTimesCard from "./TravelTimesCard";
import SeasonsCard from "./SeasonsCard";
import RateCardsCard from "./RateCardsCard";
import AllowanceRulesCard from "./AllowanceRulesCard";
import styles from "./page.module.css";

interface TripSettings {
  exitBufferMin: Record<string, number>;
  checkInMin: { international: number; domestic: number };
  departureBufferMin: { international: number; domestic: number };
  seatCapacity: Record<string, number>;
  legStartWindowMin: number;
  maxDrivingHoursPerDay: number;
  minRestHours: number;
  breakWarningHours: number;
  drivingRestOverridePolicy: "block" | "allow_with_reason";
  licenseWarningDays: number;
  unassignedAlertHours: number;
  assignmentApprovalRequired: boolean;
  dualDriverAllowancePolicy?: "split" | "full_both" | "first_only";
  cancelledLegTurnPolicy?: "return_turn" | "keep";
  driverReceiptReminderHours: number;
  driverReceiptEscalationHours: number;
  vatRate: number;
  priceIncludesVat: boolean;
  sellerLegalName: string | null;
  sellerVatNumber: string | null;
  sellerAddress: string | null;
  sellerLogoUrl: string | null;
  fatooraApiUrl: string | null;
  fatooraClientId: string | null;
  fatooraClientSecret: string | null;
  fatooraClientSecretSet?: boolean;
  fatooraEnvironment: "sandbox" | "production";
  timezone: string;
}

const VEHICLES = [
  { key: "Bus", labelKey: "settings.trip.vehicle.bus" },
  { key: "Coaster", labelKey: "settings.trip.vehicle.coaster" },
  { key: "Hiace", labelKey: "settings.trip.vehicle.hiace" },
  { key: "Staria", labelKey: "settings.trip.vehicle.staria" },
  { key: "GMC", labelKey: "settings.trip.vehicle.gmc" },
  { key: "Sedan", labelKey: "settings.trip.vehicle.sedan" },
];

function NumberField({
  id,
  label,
  hint,
  value,
  min,
  max,
  step,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  hint?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  disabled?: boolean;
  onChange: (value: number) => void;
}) {
  return (
    <div className={styles.field}>
      <label className={styles.label} htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        className={styles.input}
        type="number"
        inputMode="numeric"
        value={Number.isFinite(value) ? value : 0}
        min={min}
        max={max}
        step={step ?? 1}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value === "" ? 0 : Number(e.target.value))}
      />
      {hint && <span className={styles.fieldHint}>{hint}</span>}
    </div>
  );
}

function TextField({
  id,
  label,
  hint,
  value,
  onChange,
  disabled,
  type = "text",
  placeholder,
}: {
  id: string;
  label: string;
  hint?: string;
  value: string | null;
  onChange: (value: string) => void;
  disabled?: boolean;
  type?: "text" | "url" | "password";
  placeholder?: string;
}) {
  return (
    <div className={styles.field}>
      <label className={styles.label} htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        className={styles.input}
        type={type}
        value={value ?? ""}
        placeholder={placeholder}
        disabled={disabled}
        autoComplete={type === "password" ? "new-password" : undefined}
        onChange={(e) => onChange(e.target.value)}
      />
      {hint && <span className={styles.fieldHint}>{hint}</span>}
    </div>
  );
}

export default function CompanySettingsPage() {
  const { t } = useLanguage();
  const [form, setForm] = useState<TripSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await api.get<{ trip: TripSettings }>("/settings/company");
      setForm(data.trip);
    } catch (err: any) {
      setError(err?.message || t("settings.trip.loadFailed"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!saved) return;
    const timer = setTimeout(() => setSaved(false), 3000);
    return () => clearTimeout(timer);
  }, [saved]);

  const update = (patch: Partial<TripSettings>) => {
    setSaved(false);
    setForm((current) => (current ? { ...current, ...patch } : current));
  };

  const updateBuffer = (code: string, value: number) => {
    setSaved(false);
    setForm((current) =>
      current ? { ...current, exitBufferMin: { ...current.exitBufferMin, [code]: value } } : current
    );
  };

  const updateSeats = (vehicle: string, value: number) => {
    setSaved(false);
    setForm((current) =>
      current ? { ...current, seatCapacity: { ...current.seatCapacity, [vehicle]: value } } : current
    );
  };

  const save = async () => {
    if (!form || saving) return;
    setSaving(true);
    setError("");
    setSaved(false);
    try {
      const data = await api.put<{ trip: TripSettings }>("/settings/company", { trip: form });
      setForm(data.trip);
      setSaved(true);
    } catch (err: any) {
      setError(err?.message || t("settings.trip.saveFailed"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={styles.page}>
      <div className={styles.header}>
        <Settings2 size={24} className={styles.headerIcon} />
        <div>
          <h1 className={styles.title}>{t("admin.companySettings.title")}</h1>
          <p className={styles.subtitle}>{t("settings.trip.subtitle")}</p>
        </div>
      </div>

      {error && (
        <div className={styles.error} role="alert">
          <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
          <span>{error}</span>
        </div>
      )}

      {loading && <div className={styles.loading}>{t("common.loading")}</div>}

      {!loading && !form && (
        <div className={styles.loading}>
          <div>{t("settings.trip.loadFailed")}</div>
          <button type="button" className={styles.reloadBtn} onClick={load}>
            {t("settings.trip.reload")}
          </button>
        </div>
      )}

      {!loading && form && (
        <>
          <section className={styles.card}>
            <h2 className={styles.cardTitle}>{t("settings.trip.airportBuffers.title")}</h2>
            <p className={styles.cardHint}>{t("settings.trip.airportBuffers.hint")}</p>
            <div className={styles.grid}>
              <NumberField
                id="buffer-jed"
                label={t("settings.trip.jed")}
                value={form.exitBufferMin.JED ?? 90}
                min={0}
                max={600}
                disabled={saving}
                onChange={(value) => updateBuffer("JED", value)}
              />
              <NumberField
                id="buffer-med"
                label={t("settings.trip.med")}
                value={form.exitBufferMin.MED ?? 60}
                min={0}
                max={600}
                disabled={saving}
                onChange={(value) => updateBuffer("MED", value)}
              />
              <NumberField
                id="buffer-default"
                label={t("settings.trip.otherAirports")}
                value={form.exitBufferMin.default ?? 60}
                min={0}
                max={600}
                disabled={saving}
                onChange={(value) => updateBuffer("default", value)}
              />
            </div>
          </section>

          <section className={styles.card}>
            <h2 className={styles.cardTitle}>{t("settings.trip.departureBuffers.title")}</h2>
            <p className={styles.cardHint}>{t("settings.trip.departureBuffers.hint")}</p>
            <div className={styles.grid}>
              <NumberField
                id="departure-international"
                label={t("settings.trip.international")}
                value={(form.departureBufferMin || { international: 240, domestic: 120 }).international}
                min={0}
                max={720}
                disabled={saving}
                onChange={(value) =>
                  update({
                    departureBufferMin: {
                      international: value,
                      domestic: form.departureBufferMin?.domestic ?? 120,
                    },
                  })
                }
              />
              <NumberField
                id="departure-domestic"
                label={t("settings.trip.domestic")}
                value={(form.departureBufferMin || { international: 240, domestic: 120 }).domestic}
                min={0}
                max={720}
                disabled={saving}
                onChange={(value) =>
                  update({
                    departureBufferMin: {
                      international: form.departureBufferMin?.international ?? 240,
                      domestic: value,
                    },
                  })
                }
              />
            </div>
          </section>

          <section className={styles.card}>
            <h2 className={styles.cardTitle}>{t("settings.trip.seats.title")}</h2>
            <p className={styles.cardHint}>{t("settings.trip.seats.hint")}</p>
            <div className={styles.grid}>
              {VEHICLES.map((vehicle) => (
                <NumberField
                  key={vehicle.key}
                  id={`seats-${vehicle.key}`}
                  label={t(vehicle.labelKey)}
                  value={form.seatCapacity[vehicle.key] ?? 0}
                  min={1}
                  max={200}
                  disabled={saving}
                  onChange={(value) => updateSeats(vehicle.key, value)}
                />
              ))}
            </div>
          </section>

          <section className={styles.card}>
            <h2 className={styles.cardTitle}>{t("settings.trip.limits.title")}</h2>
            <p className={styles.cardHint}>{t("settings.trip.limits.hint")}</p>
            <div className={styles.grid}>
              <NumberField
                id="leg-start-window"
                label={t("settings.trip.legStartWindow")}
                hint={t("settings.trip.legStartWindow.hint")}
                value={form.legStartWindowMin}
                min={0}
                max={1440}
                disabled={saving}
                onChange={(value) => update({ legStartWindowMin: value })}
              />
              <NumberField
                id="max-driving-hours"
                label={t("settings.trip.maxDrivingHours")}
                value={form.maxDrivingHoursPerDay}
                min={1}
                max={24}
                disabled={saving}
                onChange={(value) => update({ maxDrivingHoursPerDay: value })}
              />
              <NumberField
                id="min-rest-hours"
                label={t("settings.trip.minRestHours")}
                value={form.minRestHours}
                min={0}
                max={24}
                disabled={saving}
                onChange={(value) => update({ minRestHours: value })}
              />
              <NumberField
                id="break-warning-hours"
                label={t("settings.trip.breakWarningHours")}
                value={form.breakWarningHours}
                min={0}
                max={24}
                step={0.5}
                disabled={saving}
                onChange={(value) => update({ breakWarningHours: value })}
              />
              <div className={styles.field}>
                <label className={styles.label} htmlFor="driving-rest-policy">
                  {t("settings.trip.drivingRestPolicy")}
                </label>
                <select
                  id="driving-rest-policy"
                  className={styles.input}
                  value={form.drivingRestOverridePolicy || "allow_with_reason"}
                  disabled={saving}
                  onChange={(e) => update({ drivingRestOverridePolicy: e.target.value as "block" | "allow_with_reason" })}
                >
                  <option value="block">{t("settings.trip.drivingRestPolicy.block")}</option>
                  <option value="allow_with_reason">{t("settings.trip.drivingRestPolicy.allow")}</option>
                </select>
                <span className={styles.fieldHint}>{t("settings.trip.drivingRestPolicy.hint")}</span>
              </div>
              <NumberField
                id="license-warning-days"
                label={t("settings.trip.licenseWarningDays")}
                value={form.licenseWarningDays}
                min={0}
                max={365}
                disabled={saving}
                onChange={(value) => update({ licenseWarningDays: value })}
              />
              <NumberField
                id="unassigned-alert-hours"
                label={t("settings.trip.unassignedAlertHours")}
                hint={t("settings.trip.unassignedAlertHours.hint")}
                value={form.unassignedAlertHours}
                min={0}
                max={168}
                disabled={saving}
                onChange={(value) => update({ unassignedAlertHours: value })}
              />
              <label className={styles.checkboxField} htmlFor="assignment-approval-required">
                <span className={styles.checkboxRow}>
                  <input
                    id="assignment-approval-required"
                    type="checkbox"
                    checked={Boolean(form.assignmentApprovalRequired)}
                    disabled={saving}
                    onChange={(e) => update({ assignmentApprovalRequired: e.target.checked })}
                  />
                  <span className={styles.checkboxLabel}>{t("settings.trip.assignmentApprovalRequired")}</span>
                </span>
                <span className={styles.fieldHint}>{t("settings.trip.assignmentApprovalRequired.hint")}</span>
              </label>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="dual-driver-allowance-policy">
                  {t("assignmentChanges.dualDriverAllowancePolicy")}
                </label>
                <select
                  id="dual-driver-allowance-policy"
                  className={styles.input}
                  value={form.dualDriverAllowancePolicy || "split"}
                  disabled={saving}
                  onChange={(e) =>
                    update({
                      dualDriverAllowancePolicy: e.target.value as "split" | "full_both" | "first_only",
                    })
                  }
                >
                  <option value="split">{t("assignmentChanges.dualDriverPolicySplit")}</option>
                  <option value="full_both">{t("assignmentChanges.dualDriverPolicyFullBoth")}</option>
                  <option value="first_only">{t("assignmentChanges.dualDriverPolicyFirstOnly")}</option>
                </select>
                <span className={styles.fieldHint}>{t("assignmentChanges.dualDriverPolicyHint")}</span>
              </div>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="cancelled-leg-turn-policy">
                  {t("assignmentChanges.cancelledLegTurnPolicy")}
                </label>
                <select
                  id="cancelled-leg-turn-policy"
                  className={styles.input}
                  value={form.cancelledLegTurnPolicy || "return_turn"}
                  disabled={saving}
                  onChange={(e) =>
                    update({
                      cancelledLegTurnPolicy: e.target.value as "return_turn" | "keep",
                    })
                  }
                >
                  <option value="return_turn">{t("assignmentChanges.cancelledLegTurnReturn")}</option>
                  <option value="keep">{t("assignmentChanges.cancelledLegTurnKeep")}</option>
                </select>
                <span className={styles.fieldHint}>{t("assignmentChanges.cancelledLegTurnHint")}</span>
              </div>
              <NumberField
                id="driver-receipt-reminder-hours"
                label={t("settings.trip.driverReceiptReminderHours")}
                hint={t("settings.trip.driverReceiptReminderHours.hint")}
                value={form.driverReceiptReminderHours ?? 12}
                min={0}
                max={168}
                disabled={saving}
                onChange={(value) => update({ driverReceiptReminderHours: value })}
              />
              <NumberField
                id="driver-receipt-escalation-hours"
                label={t("settings.trip.driverReceiptEscalationHours")}
                hint={t("settings.trip.driverReceiptEscalationHours.hint")}
                value={form.driverReceiptEscalationHours ?? 4}
                min={0}
                max={168}
                disabled={saving}
                onChange={(value) => update({ driverReceiptEscalationHours: value })}
              />
            </div>
          </section>

          <section className={styles.card}>
            <h2 className={styles.cardTitle}>{t("settings.trip.vat.title")}</h2>
            <p className={styles.cardHint}>{t("settings.trip.vat.hint")}</p>
            <div className={styles.grid}>
              <NumberField
                id="vat-rate"
                label={t("settings.trip.vatRate")}
                value={form.vatRate}
                min={0}
                max={100}
                step={0.5}
                disabled={saving}
                onChange={(value) => update({ vatRate: value })}
              />
              <label className={styles.checkboxField} htmlFor="price-includes-vat">
                <span className={styles.checkboxRow}>
                  <input
                    id="price-includes-vat"
                    type="checkbox"
                    checked={form.priceIncludesVat}
                    disabled={saving}
                    onChange={(e) => update({ priceIncludesVat: e.target.checked })}
                  />
                  <span className={styles.checkboxLabel}>{t("settings.trip.priceIncludesVat")}</span>
                </span>
                <span className={styles.fieldHint}>{t("settings.trip.priceIncludesVat.hint")}</span>
              </label>
            </div>
          </section>

          <section className={styles.card}>
            <h2 className={styles.cardTitle}>{t("settings.trip.seller.title")}</h2>
            <p className={styles.cardHint}>{t("settings.trip.seller.hint")}</p>
            <p className={styles.cardHint}>{t("settings.trip.seller.adminOnly")}</p>
            <div className={styles.grid}>
              <TextField
                id="seller-legal-name"
                label={t("settings.trip.seller.legalName")}
                value={form.sellerLegalName}
                disabled
                onChange={(value) => update({ sellerLegalName: value })}
              />
              <TextField
                id="seller-vat-number"
                label={t("settings.trip.seller.vatNumber")}
                value={form.sellerVatNumber}
                disabled
                onChange={(value) => update({ sellerVatNumber: value })}
              />
              <TextField
                id="seller-logo-url"
                label={t("settings.trip.seller.logoUrl")}
                value={form.sellerLogoUrl}
                type="url"
                disabled
                onChange={(value) => update({ sellerLogoUrl: value })}
              />
              <div className={styles.fieldWide}>
                <label className={styles.label} htmlFor="seller-address">
                  {t("settings.trip.seller.address")}
                </label>
                <textarea
                  id="seller-address"
                  className={styles.input}
                  rows={2}
                  value={form.sellerAddress ?? ""}
                  disabled
                  onChange={(e) => update({ sellerAddress: e.target.value })}
                />
              </div>
            </div>
          </section>

          <section className={styles.card}>
            <h2 className={styles.cardTitle}>{t("settings.trip.fatoora.title")}</h2>
            <p className={styles.cardHint}>{t("settings.trip.fatoora.hint")}</p>
            <p className={styles.cardHint}>{t("settings.trip.fatoora.adminOnly")}</p>
            <div className={styles.grid}>
              <TextField
                id="fatoora-api-url"
                label={t("settings.trip.fatoora.apiUrl")}
                value={form.fatooraApiUrl}
                type="url"
                disabled
                onChange={(value) => update({ fatooraApiUrl: value })}
              />
              <TextField
                id="fatoora-client-id"
                label={t("settings.trip.fatoora.clientId")}
                value={form.fatooraClientId}
                disabled
                onChange={(value) => update({ fatooraClientId: value })}
              />
              <TextField
                id="fatoora-client-secret"
                label={t("settings.trip.fatoora.clientSecret")}
                value={form.fatooraClientSecretSet
                  ? t("settings.trip.fatoora.secretSet")
                  : t("settings.trip.fatoora.secretNotSet")}
                disabled
                onChange={(value) => update({ fatooraClientSecret: value })}
              />
              <div className={styles.field}>
                <label className={styles.label} htmlFor="fatoora-environment">
                  {t("settings.trip.fatoora.environment")}
                </label>
                <select
                  id="fatoora-environment"
                  className={styles.input}
                  value={form.fatooraEnvironment}
                  disabled
                  onChange={(e) =>
                    update({ fatooraEnvironment: e.target.value as "sandbox" | "production" })
                  }
                >
                  <option value="sandbox">{t("settings.trip.fatoora.sandbox")}</option>
                  <option value="production">{t("settings.trip.fatoora.production")}</option>
                </select>
              </div>
            </div>
          </section>

          <SeasonsCard readOnly />
          <RateCardsCard />
          <AllowanceRulesCard />
          <TravelTimesCard />

          <div className={styles.footer}>
            <button type="button" className={styles.saveBtn} onClick={save} disabled={saving}>
              <Save size={15} />
              {saving ? t("settings.trip.saving") : t("settings.trip.save")}
            </button>
            <span className={styles.saved} aria-live="polite">
              {saved ? t("settings.trip.saved") : ""}
            </span>
          </div>
        </>
      )}
    </div>
  );
}
