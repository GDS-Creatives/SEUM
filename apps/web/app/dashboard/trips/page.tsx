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
  const [trips, setTrips] = useState<any[]>([]);
  const [agents, setAgents] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [agentFilter, setAgentFilter] = useState("");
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
      if (typeFilter) params.set("tripType", typeFilter);
      if (startDate) params.set("startDate", startDate);
      if (endDate) params.set("endDate", endDate);
      if (agentFilter) params.set("agentId", agentFilter);

      // Trip-level list: one row per trip, not per leg, so a trip with five
      // legs appears once and can be opened directly.
      const res = await fetch(`${API}/operations/trips?${params}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json();
      if (json.success) {
        setTrips(Array.isArray(json.data) ? json.data : []);
        setTotal(json.meta?.total ?? 0);
      }
    } catch {} finally { setLoading(false); }
  }

  useEffect(() => { fetchData(); }, [page, search, statusFilter, typeFilter, startDate, endDate, agentFilter]);

  useEffect(() => {
    const token = localStorage.getItem("seum_access_token");
    fetch(`${API}/agents?pageSize=100`, { headers: { Authorization: `Bearer ${token}` } })
      .then((res) => res.json())
      .then((json) => { if (json.success) setAgents(Array.isArray(json.data) ? json.data : []); })
      .catch(() => {});
  }, []);

  function agentLabel(agent: any) {
    return agent.companyName || agent.company_name || agent.agentName || agent.name || agent.id;
  }

  function updateFilter(setter: (value: string) => void, value: string) {
    setter(value);
    setPage(1);
  }

  function handleSearch() { setPage(1); fetchData(); }

  function progressColor(percent: number): string {
    if (percent >= 100) return "#10b981";
    if (percent > 0) return "#2563eb";
    return "#9ca3af";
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
        <div className={styles.filterSelect}>
          <Filter size={13} />
          <select value={typeFilter} onChange={(e) => updateFilter(setTypeFilter, e.target.value)}>
            <option value="">{t("trips.list.allTypes")}</option>
            <option value="single">{t("trips.list.singleTrip")}</option>
            <option value="round">{t("trips.list.roundTrip")}</option>
          </select>
        </div>
        <div className={styles.filterSelect}>
          <CalendarDays size={13} />
          <input
            type="date"
            className={styles.dateInput}
            aria-label={t("trips.list.fromDate")}
            title={t("trips.list.fromDate")}
            value={startDate}
            max={endDate || undefined}
            onChange={(e) => updateFilter(setStartDate, e.target.value)}
          />
        </div>
        <div className={styles.filterSelect}>
          <CalendarDays size={13} />
          <input
            type="date"
            className={styles.dateInput}
            aria-label={t("trips.list.toDate")}
            title={t("trips.list.toDate")}
            value={endDate}
            min={startDate || undefined}
            onChange={(e) => updateFilter(setEndDate, e.target.value)}
          />
        </div>
        <div className={styles.filterSelect}>
          <Filter size={13} />
          <select
            value={agentFilter}
            aria-label={t("trips.list.agentFilter")}
            onChange={(e) => updateFilter(setAgentFilter, e.target.value)}
          >
            <option value="">{t("trips.list.allAgents")}</option>
            {agents.map((agent) => (
              <option key={agent.id} value={agent.id}>{agentLabel(agent)}</option>
            ))}
          </select>
        </div>
      </div>

      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th style={{ width: 110 }}>{t("trips.dispatch.colTripSerial")}</th>
              <th style={{ width: 95 }}>{t("trips.list.colDate")}</th>
              <th style={{ width: 70 }}>{t("trips.list.colTime")}</th>
              <th>{t("trips.list.colRoute")}</th>
              <th style={{ width: 110 }}>{t("trips.list.colBus")}</th>
              <th style={{ width: 130 }}>{t("trips.list.colDriver")}</th>
              <th style={{ width: 90 }}>{t("trips.list.colLegs")}</th>
              <th style={{ width: 100 }}>{t("trips.list.colStatus")}</th>
              <th style={{ width: 120 }}>{t("trips.list.colProgress")}</th>
              <th style={{ width: 40 }}></th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={10} className={styles.tableEmpty}>{t("common.loading")}</td></tr>
            ) : trips.length === 0 ? (
              <tr><td colSpan={10} className={styles.tableEmpty}>{t("trips.list.empty")}</td></tr>
            ) : trips.map((trip) => {
              const progress = trip.progress || {};
              const completionPercent = Number(progress.completionPercent || 0);
              const legTotal = Number(progress.totalLegs || trip.legCount || 0);
              const legCompleted = Number(progress.completedLegs || 0);
              const origin = trip.origin || trip.routeName || "—";
              const destination = trip.destination || "";
              return (
                <tr key={trip.id} className={styles.clickableRow} onClick={() => router.push(`/dashboard/trips/${trip.id}`)}>
                  <td className={styles.serialCell}>{trip.tripNumber || "—"}</td>
                  <td>{trip.scheduledDate ? formatDate(trip.scheduledDate, lang) : "—"}</td>
                  <td>
                    <span className={styles.timeCell}>
                      <Clock size={10} />
                      {trip.scheduledStartTime ? String(trip.scheduledStartTime).slice(0, 5) : "—"}
                    </span>
                  </td>
                  <td>
                    <span className={styles.routeCell}><MapPin size={11} /> {origin}</span>
                    {destination && <span className={styles.routeCell}> → {destination}</span>}
                    {!destination && trip.tripTitle && <span className={styles.routeCell}> {trip.tripTitle}</span>}
                  </td>
                  <td>
                    {trip.busPlate ? (
                      <span className={styles.busChip}><Bus size={10} /> {trip.busPlate}</span>
                    ) : (
                      <span className={styles.muted}>
                        {progress.assignedLegs ? `${progress.assignedLegs}/${progress.totalLegs}` : t("trips.dispatch.unassigned")}
                      </span>
                    )}
                  </td>
                  <td>
                    {trip.driverName ? (
                      <span><UserRound size={10} /> {trip.driverName}</span>
                    ) : (
                      <span className={styles.muted}>{t("trips.dispatch.unassigned")}</span>
                    )}
                  </td>
                  <td>
                    {legTotal > 0 ? `${legCompleted}/${legTotal}` : "—"}
                    {trip.vehicleCount ? <span className={styles.muted}> · {trip.vehicleCount} {t("trips.list.colBus")}</span> : null}
                  </td>
                  <td>
                    <span className={styles.statusDot} style={{ background: statusColor(trip.status) }} />
                    <span className={styles.statusLabel}>{t(statusKey(trip.status)) || statusFallback(trip.status)}</span>
                  </td>
                  <td className={styles.progressCell}>
                    <div className={styles.progressBar}>
                      <div
                        className={styles.progressFill}
                        style={{ width: completionPercent + "%", background: progressColor(completionPercent) }}
                      />
                    </div>
                    <span className={styles.progressSub}>{completionPercent}%</span>
                  </td>
                  <td>
                    <span className={styles.arrow}>→</span>
                  </td>
                </tr>
              );
            })}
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
