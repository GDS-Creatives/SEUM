"use client";

import { useEffect, useState, useCallback } from "react";
import { useParams, useRouter } from "next/navigation";
import { api } from "@/services/api";
import { useLanguage, formatDate, formatNumber, formatCurrency } from "@/lib/i18n";
import {
  ArrowLeft,
  Building2,
  Save,
  AlertTriangle,
  ToggleLeft,
} from "lucide-react";
import styles from "./page.module.css";

const TIERS = ["starter", "professional", "enterprise"] as const;

interface TenantData {
  id: string;
  name: string;
  domain: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  subscriptionTier: string;
  isActive: boolean;
  seller?: {
    legalName: string | null;
    vatNumber: string | null;
    address: string | null;
    logoUrl: string | null;
  };
  fatoora?: {
    apiUrl: string | null;
    clientId: string | null;
    hasClientSecret: boolean;
    environment: "sandbox" | "production";
  };
}

export default function EditCompanyPage() {
  const { lang, t } = useLanguage();
  const params = useParams();
  const router = useRouter();
  const tenantId = params.id as string;

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [fetchError, setFetchError] = useState("");
  const [submitError, setSubmitError] = useState("");

  const [form, setForm] = useState({
    name: "",
    domain: "",
    contactEmail: "",
    contactPhone: "",
    subscriptionTier: "starter",
    isActive: true,
    sellerLegalName: "",
    sellerVatNumber: "",
    sellerAddress: "",
    sellerLogoUrl: "",
    fatooraApiUrl: "",
    fatooraClientId: "",
    fatooraClientSecret: "",
    fatooraEnvironment: "sandbox",
  });

  const [errors, setErrors] = useState<Record<string, string>>({});

  const tierLabel = (tier: string) => {
    const map: Record<string, string> = {
      starter: t("companies.tierStarter"),
      professional: t("companies.tierProfessional"),
      enterprise: t("companies.tierEnterprise"),
    };
    return map[tier] || tier.charAt(0).toUpperCase() + tier.slice(1);
  };

  const validate = () => {
    const next: Record<string, string> = {};
    if (!form.name.trim()) next.name = t("companies.edit.nameRequired");
    if (!form.contactEmail.trim()) next.contactEmail = t("companies.edit.emailRequired");
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const handleChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>
  ) => {
    const { name, value, type } = e.target;
    setForm((prev) => ({
      ...prev,
      [name]:
        type === "checkbox" ? (e.target as HTMLInputElement).checked : value,
    }));
  };

  const fetchTenant = useCallback(async () => {
    try {
      const data: TenantData = await api.get(`/tenants/${tenantId}`);
      setForm({
        name: data.name || "",
        domain: data.domain || "",
        contactEmail: data.contactEmail || "",
        contactPhone: data.contactPhone || "",
        subscriptionTier: data.subscriptionTier || "starter",
        isActive: data.isActive,
        sellerLegalName: data.seller?.legalName || "",
        sellerVatNumber: data.seller?.vatNumber || "",
        sellerAddress: data.seller?.address || "",
        sellerLogoUrl: data.seller?.logoUrl || "",
        fatooraApiUrl: data.fatoora?.apiUrl || "",
        fatooraClientId: data.fatoora?.clientId || "",
        // Existing secrets are write-only: a blank field keeps the stored
        // value, while entering a new value replaces it on save.
        fatooraClientSecret: "",
        fatooraEnvironment: data.fatoora?.environment || "sandbox",
      });
    } catch (err: any) {
      setFetchError(err.message || t("companies.edit.loadFailed"));
    } finally {
      setLoading(false);
    }
  }, [tenantId, t]);

  useEffect(() => {
    fetchTenant();
  }, [fetchTenant]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validate()) return;
    setSubmitting(true);
    setSubmitError("");
    try {
      const payload: Record<string, unknown> = { ...form };
      if (!form.fatooraClientSecret) delete payload.fatooraClientSecret;
      await api.patch(`/tenants/${tenantId}`, payload);
      router.push(`/dashboard/companies/${tenantId}`);
    } catch (err: any) {
      setSubmitError(err.message || t("companies.edit.updateFailed"));
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className={styles.page}>
        <div className={styles.loading}>{t("companies.edit.loading")}</div>
      </div>
    );
  }

  if (fetchError) {
    return (
      <div className={styles.page}>
        <div className={styles.errorBanner}>
          <AlertTriangle size={20} />
          <span>{fetchError}</span>
          <button
            className={styles.backBtn}
            onClick={() => router.push("/dashboard/companies")}
          >
            {t("companies.edit.backToCompanies")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <div className={styles.header}>
        <button
          className={styles.backBtn}
          onClick={() => router.push(`/dashboard/companies/${tenantId}`)}
        >
          <ArrowLeft size={18} />
          {t("companies.edit.backToCompany")}
        </button>
        <div className={styles.headerInfo}>
          <Building2 size={20} className={styles.headerIcon} />
          <h1 className={styles.headerTitle}>{t("companies.edit.title")}</h1>
        </div>
      </div>

      {submitError && <div className={styles.error}>{submitError}</div>}

      <form className={styles.form} onSubmit={handleSubmit}>
        <div className={styles.field}>
          <label className={styles.label}>
            {t("companies.edit.name")} <span className={styles.required}>*</span>
          </label>
          <input
            className={`${styles.input} ${errors.name ? styles.inputError : ""}`}
            name="name"
            placeholder={t("companies.edit.namePh")}
            value={form.name}
            onChange={handleChange}
          />
          {errors.name && <span className={styles.fieldError}>{errors.name}</span>}
        </div>

        <div className={styles.field}>
          <label className={styles.label}>{t("companies.edit.domain")}</label>
          <input
            className={styles.input}
            name="domain"
            placeholder="example.com"
            value={form.domain}
            onChange={handleChange}
          />
        </div>

        <div className={styles.row}>
          <div className={styles.field}>
            <label className={styles.label}>
              {t("companies.edit.contactEmail")} <span className={styles.required}>*</span>
            </label>
            <input
              className={`${styles.input} ${errors.contactEmail ? styles.inputError : ""}`}
              name="contactEmail"
              type="email"
              placeholder="admin@example.com"
              value={form.contactEmail}
              onChange={handleChange}
            />
            {errors.contactEmail && (
              <span className={styles.fieldError}>{errors.contactEmail}</span>
            )}
          </div>

          <div className={styles.field}>
            <label className={styles.label}>{t("companies.edit.contactPhone")}</label>
            <input
              className={styles.input}
              name="contactPhone"
              placeholder="+1 234 567 890"
              value={form.contactPhone}
              onChange={handleChange}
            />
          </div>
        </div>

        <div className={styles.field}>
          <label className={styles.label}>{t("companies.edit.tier")}</label>
          <select
            className={styles.select}
            name="subscriptionTier"
            value={form.subscriptionTier}
            onChange={handleChange}
          >
            {TIERS.map((tier) => (
              <option key={tier} value={tier}>
                {tierLabel(tier)}
              </option>
            ))}
          </select>
        </div>

        <div className={styles.sectionTitle}>{t("companies.edit.sellerTitle")}</div>
        <p className={styles.sectionHint}>{t("companies.edit.sellerHint")}</p>

        <div className={styles.row}>
          <div className={styles.field}>
            <label className={styles.label}>{t("companies.edit.sellerLegalName")}</label>
            <input
              className={styles.input}
              name="sellerLegalName"
              value={form.sellerLegalName}
              onChange={handleChange}
              placeholder={t("companies.edit.sellerLegalNamePh")}
            />
          </div>
          <div className={styles.field}>
            <label className={styles.label}>{t("companies.edit.sellerVatNumber")}</label>
            <input
              className={styles.input}
              name="sellerVatNumber"
              value={form.sellerVatNumber}
              onChange={handleChange}
              placeholder="300000000000003"
            />
          </div>
        </div>

        <div className={styles.field}>
          <label className={styles.label}>{t("companies.edit.sellerAddress")}</label>
          <textarea
            className={styles.textarea}
            name="sellerAddress"
            value={form.sellerAddress}
            onChange={handleChange}
            rows={3}
            placeholder={t("companies.edit.sellerAddressPh")}
          />
        </div>

        <div className={styles.field}>
          <label className={styles.label}>{t("companies.edit.sellerLogoUrl")}</label>
          <input
            className={styles.input}
            name="sellerLogoUrl"
            value={form.sellerLogoUrl}
            onChange={handleChange}
            placeholder="https://…/logo.png"
          />
          <span className={styles.fieldHint}>{t("companies.edit.sellerLogoHint")}</span>
        </div>

        <div className={styles.sectionTitle}>{t("companies.edit.fatooraTitle")}</div>
        <p className={styles.sectionHint}>{t("companies.edit.fatooraHint")}</p>

        <div className={styles.row}>
          <div className={styles.field}>
            <label className={styles.label}>{t("companies.edit.fatooraApiUrl")}</label>
            <input
              className={styles.input}
              name="fatooraApiUrl"
              type="url"
              value={form.fatooraApiUrl}
              onChange={handleChange}
              placeholder="https://…"
            />
          </div>
          <div className={styles.field}>
            <label className={styles.label}>{t("companies.edit.fatooraClientId")}</label>
            <input
              className={styles.input}
              name="fatooraClientId"
              value={form.fatooraClientId}
              onChange={handleChange}
            />
          </div>
        </div>

        <div className={styles.row}>
          <div className={styles.field}>
            <label className={styles.label}>{t("companies.edit.fatooraClientSecret")}</label>
            <input
              className={styles.input}
              name="fatooraClientSecret"
              type="password"
              autoComplete="new-password"
              value={form.fatooraClientSecret}
              onChange={handleChange}
            />
            <span className={styles.fieldHint}>{t("companies.edit.fatooraClientSecretHint")}</span>
          </div>
          <div className={styles.field}>
            <label className={styles.label}>{t("companies.edit.fatooraEnvironment")}</label>
            <select
              className={styles.select}
              name="fatooraEnvironment"
              value={form.fatooraEnvironment}
              onChange={handleChange}
            >
              <option value="sandbox">{t("companies.edit.fatooraSandbox")}</option>
              <option value="production">{t("companies.edit.fatooraProduction")}</option>
            </select>
          </div>
        </div>

        <div className={styles.toggleRow}>
          <ToggleLeft size={18} className={styles.toggleIcon} />
          <label className={styles.toggleLabel}>
            {t("companies.edit.active")}
            <input
              type="checkbox"
              name="isActive"
              checked={form.isActive}
              onChange={handleChange}
              className={styles.toggleInput}
            />
            <span className={styles.toggleSwitch}>
              <span className={`${styles.toggleKnob} ${form.isActive ? styles.toggleKnobOn : ""}`} />
            </span>
          </label>
        </div>

        <div className={styles.actions}>
          <button
            type="button"
            className={styles.cancelBtn}
            onClick={() => router.push(`/dashboard/companies/${tenantId}`)}
          >
            {t("companies.edit.cancel")}
          </button>
          <button type="submit" className={styles.submitBtn} disabled={submitting}>
            <Save size={15} />
            {submitting ? t("companies.edit.saving") : t("companies.edit.save")}
          </button>
        </div>
      </form>
    </div>
  );
}
