"use client";

import { useState, useEffect } from "react";
import {
  Fuel,
  TrendingDown,
  DollarSign,
  BarChart3,
  AlertTriangle,
  Gauge,
} from "lucide-react";
import { API_URL } from "@/services/api";
import { useLanguage, formatDate, formatCurrency, formatNumber, localeOf } from "@/lib/i18n";
import styles from "./page.module.css";

export default function FuelAnalyticsPage() {
  const { lang, t } = useLanguage();
  const [analytics, setAnalytics] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [alert, setAlert] = useState<{ dropped: boolean; message: string | null }>({ dropped: false, message: null });

  useEffect(() => {
    (async () => {
      try {
        const [analyticsRes, alertRes] = await Promise.all([
          fetch(`${API_URL}/fleet/fuel/analytics`),
          fetch(`${API_URL}/fleet/fuel/efficiency-check`),
        ]);
        const analyticsData = await analyticsRes.json();
        const alertData = await alertRes.json();
        if (analyticsData.success) setAnalytics(analyticsData.data);
        if (alertData.success) setAlert(alertData.data);
      } catch {} finally {
        setLoading(false);
      }
    })();
  }, []);

  if (loading) {
    return (
      <div className={styles.page}>
        <div className={styles.loadingState}>
          <div className={styles.spinner} /> {t("fleet.fuelAnalytics.loading")}
        </div>
      </div>
    );
  }

  if (!analytics) {
    return (
      <div className={styles.page}>
        <div className={styles.emptyState}>
          <BarChart3 size={48} style={{ opacity: 0.3 }} />
          <p>{t("fleet.fuelAnalytics.empty")}</p>
        </div>
      </div>
    );
  }

  const { summary, avgKmPerLiter, avgCostPerKm, efficiencyTrend } = analytics;

  return (
    <div className={styles.page}>
      <div className={styles.pageHeader}>
        <div>
          <h1 className={styles.pageTitle}>{t("fleet.fuelAnalytics.title")}</h1>
          <p className={styles.pageDesc}>{t("fleet.fuelAnalytics.desc")}</p>
        </div>
      </div>

      {/* Efficiency Alert */}
      {alert.dropped && (
        <div className={styles.alertBanner}>
          <AlertTriangle size={18} />
          <span>{alert.message}</span>
        </div>
      )}

      {/* Summary Cards */}
      <div className={styles.kpiGrid}>
        <div className={styles.kpiCard}>
          <div className={styles.kpiIcon} style={{ background: "rgba(16,185,129,0.12)", color: "#10b981" }}>
            <Fuel size={20} />
          </div>
          <span className={styles.kpiLabel}>{t("fleet.fuelAnalytics.fills")}</span>
          <span className={styles.kpiValue}>{summary.totalFills}</span>
        </div>
        <div className={styles.kpiCard}>
          <div className={styles.kpiIcon} style={{ background: "rgba(59,130,246,0.12)", color: "#3b82f6" }}>
            <Fuel size={20} />
          </div>
          <span className={styles.kpiLabel}>{t("fleet.fuelAnalytics.liters")}</span>
          <span className={styles.kpiValue}>{formatNumber(summary.totalLiters, lang)} {t("fleet.fuelAnalytics.litersUnit")}</span>
        </div>
        <div className={styles.kpiCard}>
          <div className={styles.kpiIcon} style={{ background: "rgba(245,158,11,0.12)", color: "#f59e0b" }}>
            <DollarSign size={20} />
          </div>
          <span className={styles.kpiLabel}>{t("fleet.fuelAnalytics.cost")}</span>
          <span className={styles.kpiValue}>{formatCurrency(summary.totalCost, lang, 0)}</span>
        </div>
        <div className={styles.kpiCard}>
          <div className={styles.kpiIcon} style={{ background: "rgba(139,92,246,0.12)", color: "#8b5cf6" }}>
            <DollarSign size={20} />
          </div>
          <span className={styles.kpiLabel}>{t("fleet.fuelAnalytics.avgCostL")}</span>
          <span className={styles.kpiValue}>{formatCurrency(summary.avgCostPerLiter, lang)}</span>
        </div>
        <div className={styles.kpiCard}>
          <div className={styles.kpiIcon} style={{ background: "rgba(16,185,129,0.12)", color: "#10b981" }}>
            <Gauge size={20} />
          </div>
          <span className={styles.kpiLabel}>{t("fleet.fuelAnalytics.avgEff")}</span>
          <span className={styles.kpiValue}>{avgKmPerLiter ?? "—"} {t("fleet.fuelAnalytics.kmPerL")}</span>
        </div>
        <div className={styles.kpiCard}>
          <div className={styles.kpiIcon} style={{ background: "rgba(239,68,68,0.12)", color: "#ef4444" }}>
            <TrendingDown size={20} />
          </div>
          <span className={styles.kpiLabel}>{t("fleet.fuelAnalytics.avgCostKm")}</span>
          <span className={styles.kpiValue}>{t("fleet.fuelAnalytics.sar")} {avgCostPerKm ?? "—"}</span>
        </div>
      </div>

      {/* Efficiency Trend Chart */}
      {efficiencyTrend && efficiencyTrend.length > 0 && (
        <div className={styles.chartCard}>
          <div className={styles.chartHeader}>
            <h2 className={styles.chartTitle}>{t("fleet.fuelAnalytics.trend")}</h2>
          </div>
          <div className={styles.chartBody}>
            <svg viewBox={`0 0 ${Math.max(efficiencyTrend.length * 60, 300)} 200`} className={styles.chartSvg}>
              <defs>
                <linearGradient id="effGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#10b981" stopOpacity="0.15" />
                  <stop offset="100%" stopColor="#10b981" stopOpacity="0" />
                </linearGradient>
              </defs>
              {/* Grid lines */}
              {[0, 25, 50, 75, 100].map((pct) => {
                const y = 180 - (pct / 100) * 150;
                return (
                  <g key={pct}>
                    <line x1="40" y1={y} x2={Math.max(efficiencyTrend.length * 60, 300) - 10} y2={y} stroke="var(--color-border)" strokeWidth="0.5" />
                    <text x="35" y={y + 3} textAnchor="end" fill="var(--color-text-tertiary)" fontSize="9">{pct}</text>
                  </g>
                );
              })}
              {/* Area */}
              {efficiencyTrend.length > 1 && (
                <path
                  d={`M ${efficiencyTrend.map((d: any, i: number) =>
                    `${40 + i * 60} ${180 - (d.kmPerLiter / (Math.max(...efficiencyTrend.map((e: any) => e.kmPerLiter)) || 1) / 100) * 150}`
                  ).join(" L ")} L ${40 + (efficiencyTrend.length - 1) * 60} 180 L 40 180 Z`}
                  fill="url(#effGrad)"
                />
              )}
              {/* Line */}
              <path
                d={efficiencyTrend.map((d: any, i: number) =>
                  `${i === 0 ? "M" : "L"} ${40 + i * 60} ${180 - (d.kmPerLiter / (Math.max(...efficiencyTrend.map((e: any) => e.kmPerLiter)) || 1) / 100) * 150}`
                ).join(" ")}
                fill="none" stroke="#10b981" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
              />
              {/* Dots */}
              {efficiencyTrend.map((d: any, i: number) => {
                const x = 40 + i * 60;
                const y = 180 - (d.kmPerLiter / (Math.max(...efficiencyTrend.map((e: any) => e.kmPerLiter)) || 1) / 100) * 150;
                return (
                  <g key={i}>
                    <circle cx={x} cy={y} r="4" fill="#10b981" stroke="#fff" strokeWidth="2" />
                    <text x={x} y={190} textAnchor="middle" fill="var(--color-text-tertiary)" fontSize="8">
                      {new Date(d.date).toLocaleDateString(localeOf(lang), { day: "2-digit", month: "short" })}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        </div>
      )}

      {/* Efficiency Data Table */}
      {efficiencyTrend && efficiencyTrend.length > 0 && (
        <div className={styles.dataCard}>
          <div className={styles.chartHeader}>
            <h2 className={styles.chartTitle}>{t("fleet.fuelAnalytics.dataTitle")}</h2>
          </div>
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>{t("fleet.fuelAnalytics.colDate")}</th>
                  <th>{t("fleet.fuelAnalytics.colBus")}</th>
                  <th>{t("fleet.fuelAnalytics.colKmL")}</th>
                  <th>{t("fleet.fuelAnalytics.colSarKm")}</th>
                  <th>{t("fleet.fuelAnalytics.colLiters")}</th>
                </tr>
              </thead>
              <tbody>
                {efficiencyTrend.slice().reverse().map((d: any, i: number) => (
                  <tr key={i}>
                    <td>{formatDate(d.date, lang)}</td>
                    <td>{d.plateNumber || "—"}</td>
                    <td><strong>{d.kmPerLiter}</strong></td>
                    <td>{t("fleet.fuelAnalytics.sar")} {d.costPerKm}</td>
                    <td>{d.liters} {t("fleet.fuelAnalytics.litersUnit")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
