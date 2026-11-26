"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus, Search, Filter, MapPin, Clock, CalendarDays, Bus, UserRound } from "lucide-react";
import { useLanguage, formatDate } from "@/lib/i18n";
import { statusKey, statusColor, statusFallback } from "@/lib/tripStatus";
import styles from "./page.module.css";

const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000/api/v1";

export default function TripsPage() {
  const router = useRouter();
  const { lang, t } = useLanguage();
  const [legs, setLegs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const pageSize = 20;

  async function fetchData() {
    setLoading(true);
    try {
      const token = localStorage.getItem("seum_access_token");
      const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
      if (search) params.set("search", search);
      if (statusFilter) params.set("status", statusFilter);

      // Always render per-leg rows — trips without legs are synthesised by the
      // dispatch API, so there is no trip-level fallback branch.
      const res = await fetch(`${API}/operations/dispatch?${params}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json();
      if (json.success) {
        setLegs(Array.isArray(json.data) ? json.data : []);
        setTotal(json.meta?.total ?? 0);
      }
    } catch {} finally { setLoading(false); }
  }

  useEffect(() => { fetchData(); }, [page, search, statusFilter]);

  function handleSearch() { setPage(1); fetchData(); }

  function legProgress(status: string): number {
    switch (status) {
      case "completed": return 100;
      case "en_route": return 50;
      case "cancelled": return 0;
      default: return 0;
    }
  }

  function legProgressColor(status: string): string {
    switch (status) {
      case "completed": return "#10b981";
      case "en_route": return "#2563eb";
      case "cancelled": return "#ef4444";
      default: return "#9ca3af";
    }
  }

  function legProgressLabel(status: string): string {
    switch (status) {
      case "completed": return t("trips.detail.completed");
      case "en_route": return t("trips.detail.inProgress");
      case "cancelled": return t("trips.detail.cancelled");
      default: return t("trips.detail.scheduled");
    }
  }

  const totalPages = Math.ceil(total / pageSize);

  return (
    <div className={styles.page}>
      <div className={styles.pageHeader}>
        <div>
          <h1 className={styles.pageTitle}>{t("trips.list.title")}</h1>
          <p className={styles.pageDesc}>{t("trips.list.desc")}</p>
        </div>
        <div className={styles.headerActions}>
          <Link href="/dashboard/trips/calendar" className={styles.calendarBtn}>
            <CalendarDays size={14} /> {t("trips.list.calendar")}
          </Link>
          <Link href="/dashboard/trips/dispatch" className={styles.calendarBtn}>
            <CalendarDays size={14} /> {t("trips.dispatch.title")}
          </Link>
          <Link href="/dashboard/trips/new" className={styles.createBtn}>
            <Plus size={14} /> {t("trips.list.newTrip")}
          </Link>
        </div>
      </div>

      <div className={styles.filters}>
        <div className={styles.searchWrap}>
          <Search size={14} className={styles.searchIcon} />
          <input className={styles.searchInput} placeholder={t("trips.list.searchPh")} value={search}
            onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => e.key === "Enter" && handleSearch()} />
        </div>
        <div className={styles.filterSelect}>
          <Filter size={13} />
          <select value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}>
            <option value="">{t("trips.list.allStatus")}</option>
            <option value="scheduled">{t("trips.list.scheduled")}</option>
            <option value="en_route">{t("trips.list.enRoute")}</option>
            <option value="completed">{t("trips.list.completed")}</option>
            <option value="delayed">{t("trips.list.delayed")}</option>
            <option value="cancelled">{t("trips.list.cancelled")}</option>
          </select>
        </div>
      </div>

      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th style={{ width: 110 }}>{t("trips.dispatch.colTripSerial")}</th>
              <th style={{ width: 95 }}>{t("trips.dispatch.colSerial")}</th>
              <th style={{ width: 95 }}>{t("trips.dispatch.colDate")}</th>
              <th style={{ width: 70 }}>{t("trips.dispatch.colTime")}</th>
              <th>{t("trips.dispatch.colOrigin")}</th>
              <th>{t("trips.dispatch.colDestination")}</th>
              <th style={{ width: 110 }}>{t("trips.dispatch.colBus")}</th>
              <th style={{ width: 110 }}>{t("trips.dispatch.colDriver")}</th>
              <th style={{ width: 100 }}>{t("trips.dispatch.colStatus")}</th>
              <th style={{ width: 90 }}>{t("trips.list.colProgress")}</th>
              <th style={{ width: 60 }}></th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={10} className={styles.tableEmpty}>{t("common.loading")}</td></tr>
            ) : legs.length === 0 ? (
              <tr><td colSpan={10} className={styles.tableEmpty}>{t("trips.dispatch.noLegs")}</td></tr>
            ) : legs.map((leg) => (
              <tr key={leg.id} className={styles.clickableRow} onClick={() => router.push(`/dashboard/trips/${leg.tripId || leg.id}`)}>
                <td className={styles.serialCell}>{leg.tripNumber || "—"}</td>
                <td className={styles.serialCell}>{leg.legCode || `S${leg.legNo ?? ""}`}</td>
                <td>{formatDate(leg.legDate, lang)}</td>
                <td>
                  <span className={styles.timeCell}>
                    <Clock size={10} />
                    {leg.departureTime ? leg.departureTime.slice(0, 5) : "—"}
                  </span>
                </td>
                <td><span className={styles.routeCell}><MapPin size={11} /> {leg.origin}</span></td>
                <td><span className={styles.routeCell}>{leg.destination}</span></td>
                <td>
                  {leg.assignedBusCount === 0 ? (
                    <span className={styles.muted}>{t("trips.dispatch.unassigned")}</span>
                  ) : (
                    (leg.assignments || []).map((a: any) => <span key={a.id} className={styles.busChip}>
                      {a.plateNumber || a.busId}
                    </span>))
                  }
                </td>
                <td>
                  {leg.assignedDriverCount === 0 ? (
                    <span className={styles.muted}>{t("trips.dispatch.unassigned")}</span>
                  ) : (
                    (leg.assignments || []).map((a: any) => <span key={a.id}>{a.driverName || "—"}</span>)
                  )}
                </td>
                <td>
                  <span className={styles.statusDot} style={{ background: statusColor(leg.status) }} />
                  <span className={styles.statusLabel}>{t(statusKey(leg.status)) || statusFallback(leg.status)}</span>
                </td>
                <td className={styles.progressCell}>
                  <div className={styles.progressBar}>
                    <div
                      className={styles.progressFill}
                      style={{ width: legProgress(leg.status) + "%", background: legProgressColor(leg.status) }}
                    />
                  </div>
                  <span className={styles.progressSub}>{legProgressLabel(leg.status)}</span>
                </td>
                <td>
                  <span className={styles.arrow}>→</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {totalPages > 1 && (
        <div className={styles.pagination}>
          <button disabled={page <= 1} onClick={() => setPage(page - 1)}>{t("trips.list.prev")}</button>
          <span>{t("trips.list.page")} {page} {t("trips.list.of")} {totalPages}</span>
          <button disabled={page >= totalPages} onClick={() => setPage(page + 1)}>{t("trips.list.next")}</button>
        </div>
      )}
    </div>
  );
}
