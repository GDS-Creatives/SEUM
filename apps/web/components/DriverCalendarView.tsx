"use client";

import { useEffect, useState, useMemo } from "react";
import { ChevronLeft, ChevronRight, Clock, Bus, UserRound, AlertTriangle, Calendar } from "lucide-react";
import { useLanguage, formatDate } from "@/lib/i18n";

const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000/api/v1";

interface CalendarLeg {
  legId: string;
  legCode: string | null;
  legDate: string;
  departureTime: string | null;
  arrivalTime: string | null;
  origin: string;
  destination: string;
  status: string;
  tripNumber: string | null;
  busPlate: string | null;
}

interface CalendarLeave {
  leaveId: string;
  leaveType: string;
  startDate: string;
  endDate: string;
  reason: string | null;
}

interface CalendarDriver {
  id: string;
  driverId: string | null;
  employeeCode: string | null;
  name: string;
  email: string | null;
  licenseStatus: string;
  licenseLabel: string | null;
  driverStatus: string;
  legs: CalendarLeg[];
  leaves: CalendarLeave[];
  busyDateCount: number;
  totalDaysInRange: number;
}

interface DriverCalendarViewProps {
  startDate?: string;
  endDate?: string;
}

function toISODate(d: Date) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function addDays(d: Date, n: number) {
  const c = new Date(d);
  c.setDate(c.getDate() + n);
  return c;
}

function startOfWeek(d: Date) {
  const c = new Date(d);
  const dow = (c.getDay() + 6) % 7; // Monday = 0
  c.setDate(c.getDate() - dow);
  c.setHours(0, 0, 0, 0);
  return c;
}

function fmtWeekday(d: Date) {
  return d.toLocaleDateString("en-GB", { weekday: "short" });
}

function statusColor(status: string) {
  switch (status) {
    case "available": return "#10b981";
    case "busy": return "#f59e0b";
    case "on_leave": return "#3b82f6";
    default: return "#6b7280";
  }
}

function statusLabelKey(status: string, t: (key: string) => string) {
  switch (status) {
    case "available": return t("drivers.calendar.available") || "Available";
    case "busy": return t("drivers.calendar.busy") || "Busy";
    case "on_leave": return t("drivers.calendar.onLeave") || "On Leave";
    default: return status;
  }
}

export default function DriverCalendarView({ startDate, endDate }: DriverCalendarViewProps) {
  const { lang, t } = useLanguage();
  const [drivers, setDrivers] = useState<CalendarDriver[]>([]);
  const [range, setRange] = useState<{ start: string; end: string }>({
    start: startDate || toISODate(startOfWeek(new Date())),
    end: endDate || toISODate(addDays(startOfWeek(new Date()), 6)),
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const weekDays = useMemo(() => {
    const days: Date[] = [];
    let d = new Date(range.start);
    const end = new Date(range.end);
    while (d <= end) {
      days.push(new Date(d));
      d = addDays(d, 1);
    }
    return days;
  }, [range.start, range.end]);

  const fetchCalendar = async () => {
    setLoading(true);
    setError("");
    try {
      const token = localStorage.getItem("seum_access_token");
      const params = new URLSearchParams({
        startDate: range.start,
        endDate: range.end,
      });
      const res = await fetch(`${API}/operations/drivers/calendar?${params}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error?.message || "Failed to load driver calendar");
      setDrivers(json.data.drivers || []);
    } catch (err: any) {
      setError(err.message || "Failed to load driver calendar");
      setDrivers([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchCalendar(); }, [range.start, range.end, t]);

  function navigate(dir: number) {
    const start = new Date(range.start);
    setRange({
      start: toISODate(addDays(start, dir * 7)),
      end: toISODate(addDays(new Date(range.end), dir * 7)),
    });
  }

  function goToday() {
    const s = toISODate(startOfWeek(new Date()));
    setRange({ start: s, end: toISODate(addDays(startOfWeek(new Date()), 6)) });
  }

  function dayStatus(driver: CalendarDriver, day: Date): {
    status: "available" | "busy" | "on_leave";
    label: string;
    leg: CalendarLeg | null;
    leave: CalendarLeave | null;
  } {
    const iso = toISODate(day);
    const leg = driver.legs.find((l) => l.legDate === iso);
    const leave = driver.leaves.find((lv) => {
      return iso >= lv.startDate && iso <= lv.endDate;
    });
    if (leave) {
      return { status: "on_leave", label: statusLabelKey("on_leave", t), leg: null, leave };
    }
    if (leg) {
      return { status: "busy", label: statusLabelKey("busy", t), leg, leave: null };
    }
    return { status: "available", label: statusLabelKey("available", t), leg: null, leave: null };
  }

  if (loading) return (
    <div className="flex items-center justify-center h-64">
      <Clock size={20} className="animate-spin text-primary" /> <span className="ml-2 text-text-secondary">{t("drivers.calendar.loading") || "Loading driver calendar…"}</span>
    </div>
  );

  if (error) return (
    <div className="p-6 text-text-destructive text-sm text-center">{error}</div>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Calendar size={14} className="text-primary" />
            <h2 className="text-lg font-bold text-text">{t("drivers.calendar.title") || "Driver Availability Calendar"}</h2>
          </div>
          <p className="text-sm text-text-secondary">
            {formatDate(range.start, lang)} → {formatDate(range.end, lang)}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => navigate(-1)}
            className="px-3 py-2 bg-border border border-border rounded text-text hover:bg-hover disabled:opacity-50"
          >
            <ChevronLeft size={14} />
          </button>
          <button
            onClick={goToday}
            className="px-3 py-2 bg-primary border border-primary rounded text-white text-sm font-semibold hover:bg-primary-hover"
          >
            {t("drivers.calendar.today") || "Today"}
          </button>
          <button
            onClick={() => navigate(1)}
            className="px-3 py-2 bg-border border border-border rounded text-text hover:bg-hover disabled:opacity-50"
          >
            <ChevronRight size={14} />
          </button>
        </div>
      </div>

      {error && <div className="p-3 rounded bg-red-50 border border-red-200 text-red-800 text-sm">{error}</div>}

      <div className="overflow-x-auto border border-border rounded-lg">
        <table className="w-full text-left border-collapse text-sm">
          <thead>
            <tr className="bg-bg">
              <th className="px-4 py-3 text-text-secondary font-semibold text-[11px] uppercase tracking-wider w-32">
                {t("drivers.calendar.driver") || "Driver"}
              </th>
              {weekDays.map((d) => (
                <th key={toISODate(d)} className="px-2 py-3 text-text-secondary font-semibold text-[11px] uppercase tracking-wider text-center w-16">
                  <div className="text-[10px] text-text-tertiary">{fmtWeekday(d)}</div>
                  <div className="text-text font-medium">{d.getDate()}</div>
                </th>
              ))}
              <th className="px-4 py-3 text-text-secondary font-semibold text-[11px] uppercase tracking-wider w-20">
                {t("drivers.calendar.busyDays") || "Busy days"}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {drivers.length === 0 ? (
              <tr>
                <td colSpan={weekDays.length + 2} className="px-4 py-8 text-center text-text-secondary">
                  {t("drivers.calendar.noDrivers") || "No drivers found"}
                </td>
              </tr>
            ) : (
              drivers.map((driver) => (
                <tr key={driver.id} className="group hover:bg-hover">
                  <td className="px-4 py-3">
                    <div className="text-sm text-text font-medium">{driver.name}</div>
                    {driver.employeeCode && (
                      <div className="text-[10px] text-text-tertiary">{driver.employeeCode}</div>
                    )}
                    {driver.licenseStatus === "expired" && (
                      <div className="flex items-center gap-1 mt-1">
                        <AlertTriangle size={12} className="text-red-600" />
                        <span className="text-[10px] text-red-700 font-medium">
                          {driver.licenseLabel || t("drivers.calendar.licenseExpired") || "License expired"}
                        </span>
                      </div>
                    )}
                  </td>
                  {weekDays.map((d) => {
                    const cell = dayStatus(driver, d);
                    return (
                      <td key={toISODate(d)} className="px-2 py-2 text-center" title={`${cell.label}${cell.leg ? ` · ${cell.leg.origin} → ${cell.leg.destination}` : ""}${cell.leave ? ` · ${cell.leave.leaveType}` : ""}`}>
                        <span
                          className={`inline-flex items-center justify-center gap-1 px-2 py-1 rounded-full text-[10px] font-semibold border ${
                            cell.status === "available"
                              ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                              : cell.status === "busy"
                                ? "border-amber-200 bg-amber-50 text-amber-700"
                                : "border-blue-200 bg-blue-50 text-blue-700"
                          }`}
                        >
                          {cell.status === "available" ? (
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-700" />
                          ) : cell.status === "busy" ? (
                            <Bus size={10} />
                          ) : (
                            <AlertTriangle size={10} />
                          )}
                          <span>{cell.label}</span>
                        </span>
                        {cell.leg && (
                          <div className="mt-1 text-[10px] text-text-truncate line-clamp-1 text-text-secondary" title={`${cell.leg.origin} → ${cell.leg.destination}`}>
                            {cell.leg.legCode} {cell.leg.departureTime ? cell.leg.departureTime.slice(0, 5) : ""}
                          </div>
                        )}
                      </td>
                    );
                  })}
                  <td className="px-4 py-3">
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                        driver.busyDateCount === 0
                          ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                          : driver.busyDateCount === driver.totalDaysInRange
                            ? "border-red-200 bg-red-50 text-red-700"
                            : "border-amber-200 bg-amber-50 text-amber-700"
                      }`}
                    >
                      {driver.busyDateCount}/{driver.totalDaysInRange}
                    </span>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <p className="text-[10px] text-text-tertiary">
        {t("drivers.calendar.legend") || "● Available · Bus icon: Busy (assigned leg) · Triangle: On leave"}
      </p>
    </div>
  );
}
