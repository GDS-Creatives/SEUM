"use client";

import { useCallback, useEffect, useState } from "react";
import { API_URL, uploadUrl } from "@/services/api";
import styles from "./page.module.css";

/**
 * D24 — in-bus passenger screen (vehicle account).
 *
 * Full-screen, touch-free, bilingual (Arabic + English shown together). Polls
 * GET /vehicle/current every 10 s, posts the device GPS to /vehicle/position
 * every 25 s, and replaces the trip with an offline notice once no refresh has
 * succeeded for 2 minutes (so stale trips never stay on the screen).
 */

const POLL_MS = 10_000;
const GPS_INTERVAL_MS = 25_000;
const OFFLINE_AFTER_MS = 120_000;

interface VehicleBus {
  id: string;
  plateNumber: string;
  make: string | null;
  model: string | null;
  vehicleType: string | null;
}

interface VehicleCompany {
  name: string;
  logoUrl: string | null;
}

interface VehiclePosition {
  latitude: number;
  longitude: number;
  accuracy: number | null;
  recordedAt: string | null;
  ageSeconds: number | null;
  source: string | null;
}

interface VehicleTrip {
  legId: string;
  legCode: string | null;
  legNo?: number | null;
  legDate?: string | null;
  tripId: string;
  tripNumber: string | null;
  tripTitle?: string | null;
  status: string;
  groupNo: string | null;
  groupLeader?: string | null;
  flightNumber: string | null;
  flightAirline: string | null;
  origin: string;
  destination: string;
  departureTime: string | null;
  arrivalTime: string | null;
  pickupAt: string | null;
  arrivalAt: string | null;
  startedAt: string | null;
  timeLeftSeconds: number | null;
  progressPercent: number;
  drivers: string[];
  bus: VehicleBus;
  company: VehicleCompany;
  position: VehiclePosition | null;
  upcoming?: boolean;
}

interface VehicleCurrent {
  mode: "trip" | "welcome";
  now: string;
  bus?: VehicleBus;
  company?: VehicleCompany;
  trip?: VehicleTrip | null;
}

function formatTime(value: Date | number | string, withSeconds = false): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "--:--";
  try {
    return new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      ...(withSeconds ? { second: "2-digit" as const } : {}),
      hour12: false,
      timeZone: "Asia/Riyadh",
    }).format(date);
  } catch {
    const hh = String(date.getHours()).padStart(2, "0");
    const mm = String(date.getMinutes()).padStart(2, "0");
    const ss = String(date.getSeconds()).padStart(2, "0");
    return withSeconds ? `${hh}:${mm}:${ss}` : `${hh}:${mm}`;
  }
}

function formatDate(value: Date | number, locale: string): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  try {
    return new Intl.DateTimeFormat(locale, {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "Asia/Riyadh",
    }).format(date);
  } catch {
    return date.toDateString();
  }
}

function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function trimTime(value: string | null): string {
  if (!value) return "—";
  return value.slice(0, 5);
}

function departureLabel(trip: VehicleTrip): string {
  if (trip.departureTime) return trimTime(trip.departureTime);
  if (trip.pickupAt) return formatTime(trip.pickupAt);
  return "—";
}

function arrivalLabel(trip: VehicleTrip): string {
  const arrivalMs = trip.arrivalAt ? new Date(trip.arrivalAt).getTime() : NaN;
  if (Number.isFinite(arrivalMs)) return formatTime(arrivalMs);
  if (trip.arrivalTime) return trimTime(trip.arrivalTime);
  return "—";
}

function flightLabel(trip: VehicleTrip): string {
  const parts = [trip.flightNumber, trip.flightAirline].filter(
    (part): part is string => typeof part === "string" && part.trim().length > 0,
  );
  return parts.length > 0 ? parts.join(" · ") : "—";
}

function MapPanel({ trip, nowMs }: { trip: VehicleTrip; nowMs: number }) {
  const pos = trip.position;

  if (!pos || !Number.isFinite(pos.latitude) || !Number.isFinite(pos.longitude)) {
    return (
      <div className={styles.mapPlaceholder}>
        <span className={styles.mapPlaceholderTitle}>MAP / الخريطة</span>
        <span className={styles.mapPlaceholderText}>
          Waiting for GPS position… / بانتظار إشارة تحديد الموقع…
        </span>
      </div>
    );
  }

  const recordedMs = pos.recordedAt ? new Date(pos.recordedAt).getTime() : NaN;
  const ageSeconds = Number.isFinite(recordedMs)
    ? Math.max(0, Math.round((nowMs - recordedMs) / 1000))
    : pos.ageSeconds;
  const stale = ageSeconds != null && ageSeconds > 300;

  const delta = 0.01;
  const bbox = [
    pos.longitude - delta,
    pos.latitude - delta,
    pos.longitude + delta,
    pos.latitude + delta,
  ]
    .map((n) => n.toFixed(5))
    .join(",");
  const src = `https://www.openstreetmap.org/export/embed.html?bbox=${encodeURIComponent(
    bbox,
  )}&layer=mapnik&marker=${pos.latitude}%2C${pos.longitude}`;

  return (
    <div className={styles.mapWrap}>
      <iframe
        title="Live bus map / خريطة الحافلة"
        data-testid="vehicle-map"
        className={styles.mapFrame}
        src={src}
        loading="lazy"
        referrerPolicy="no-referrer"
      />
      <div className={styles.mapMeta}>
        <span>
          {ageSeconds != null
            ? `GPS ${ageSeconds}s / آخر إشارة`
            : "GPS / الموقع"}
        </span>
        {stale ? (
          <span className={styles.mapStale}>Schedule mode / حسب الجدول</span>
        ) : null}
      </div>
    </div>
  );
}

function TripView({ trip, nowMs }: { trip: VehicleTrip; nowMs: number }) {
  const arrivalMs = trip.arrivalAt ? new Date(trip.arrivalAt).getTime() : NaN;
  let timeLeftSeconds: number | null = null;
  if (Number.isFinite(arrivalMs)) {
    timeLeftSeconds = Math.max(0, Math.round((arrivalMs - nowMs) / 1000));
  } else if (trip.timeLeftSeconds != null) {
    timeLeftSeconds = Math.max(0, trip.timeLeftSeconds);
  }

  const startMs = trip.startedAt
    ? new Date(trip.startedAt).getTime()
    : trip.pickupAt
      ? new Date(trip.pickupAt).getTime()
      : NaN;
  let progress = Number.isFinite(trip.progressPercent) ? trip.progressPercent : 0;
  if (Number.isFinite(startMs) && Number.isFinite(arrivalMs) && arrivalMs > startMs) {
    progress = ((nowMs - startMs) / (arrivalMs - startMs)) * 100;
  }
  progress = Math.max(0, Math.min(100, Math.round(progress)));
  const timeLeftText = timeLeftSeconds != null ? formatDuration(timeLeftSeconds) : "--:--";

  return (
    <div className={styles.grid}>
      <section className={`${styles.card} ${styles.routeCard}`}>
        <div className={styles.routeRow}>
          <div className={styles.routePoint}>
            <span className={styles.label}>FROM / من</span>
            <span className={styles.city}>{trip.origin}</span>
            <span className={styles.timeLine}>
              {`Departure / المغادرة ${departureLabel(trip)}`}
            </span>
          </div>
          <div className={styles.routeArrow} aria-hidden="true">
            →
          </div>
          <div className={`${styles.routePoint} ${styles.routePointEnd}`}>
            <span className={styles.label}>TO / إلى</span>
            <span className={styles.city}>{trip.destination}</span>
            <span className={styles.timeLine}>
              {`Arrival / الوصول ${arrivalLabel(trip)}`}
            </span>
          </div>
        </div>

        <div className={styles.metaGrid}>
          <div className={styles.metaItem}>
            <span className={styles.label}>TRIP / الرحلة</span>
            <span className={styles.metaValue}>
              {trip.tripNumber || trip.legCode || "—"}
            </span>
          </div>
          <div className={styles.metaItem}>
            <span className={styles.label}>GROUP / المجموعة</span>
            <span className={styles.metaValue}>{trip.groupNo || "—"}</span>
          </div>
          <div className={styles.metaItem}>
            <span className={styles.label}>FLIGHT / الطيران</span>
            <span className={styles.metaValue}>{flightLabel(trip)}</span>
          </div>
          <div className={styles.metaItem}>
            <span className={styles.label}>DRIVER / السائق</span>
            <span className={styles.metaValue}>
              {trip.drivers && trip.drivers.length > 0 ? trip.drivers.join(" · ") : "—"}
            </span>
          </div>
        </div>
      </section>

      <div className={styles.rightCol}>
        <section className={`${styles.card} ${styles.etaCard}`}>
          <div className={styles.etaHeader}>
            <span className={styles.label}>TIME LEFT / الوقت المتبقي</span>
            <span className={styles.etaValue} data-testid="time-left">
              {timeLeftText}
            </span>
          </div>
          <div
            className={styles.progressTrack}
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress}
          >
            <div className={styles.progressFill} style={{ width: `${progress}%` }} />
          </div>
          <div className={styles.etaFoot}>
            <span>{`${progress}%`}</span>
            <span className={styles.etaNote}>Live trip progress / تقدم الرحلة</span>
          </div>
        </section>

        <section className={`${styles.card} ${styles.mapCard}`}>
          <MapPanel trip={trip} nowMs={nowMs} />
        </section>
      </div>
    </div>
  );
}

function WelcomeView() {
  return (
    <div className={styles.welcomeWrap}>
      <div className={styles.welcomeCard}>
        <div className={styles.welcomeIcon} aria-hidden="true">
          ✓
        </div>
        <h1 className={styles.welcomeTitle}>
          No trip right now / لا توجد رحلة حالياً
        </h1>
        <p className={styles.welcomeSub}>
          This screen updates automatically when your trip starts. / ستتحدث هذه
          الشاشة تلقائياً عند بدء الرحلة.
        </p>
      </div>
    </div>
  );
}

export default function VehicleScreenPage() {
  const [data, setData] = useState<VehicleCurrent | null>(null);
  const [lastSuccessAt, setLastSuccessAt] = useState<number | null>(null);
  // Server clock minus device clock, so time-left / progress / GPS age follow
  // the API's clock even when the tablet's clock is off.
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [startedAt] = useState(() => Date.now());
  const [nowMs, setNowMs] = useState(() => Date.now());

  const fetchCurrent = useCallback(async () => {
    try {
      const token =
        typeof window !== "undefined"
          ? window.localStorage.getItem("seum_access_token")
          : null;
      const res = await fetch(`${API_URL}/vehicle/current`, {
        credentials: "include",
        cache: "no-store",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      const json = await res.json();
      if (!json || json.success === false || !json.data) return;
      const receivedAt = Date.now();
      const serverNow = new Date((json.data as VehicleCurrent).now).getTime();
      setServerOffsetMs(Number.isFinite(serverNow) ? serverNow - receivedAt : 0);
      setData(json.data as VehicleCurrent);
      setLastSuccessAt(receivedAt);
      setNowMs(receivedAt);
    } catch {
      // Keep the last snapshot; the staleness clock raises the offline notice
      // after 2 minutes without a successful refresh.
    }
  }, []);

  // Poll the current / next leg every 10 s.
  useEffect(() => {
    fetchCurrent();
    const poll = setInterval(fetchCurrent, POLL_MS);
    return () => clearInterval(poll);
  }, [fetchCurrent]);

  // 1-second clock (also drives time-left, progress and offline detection).
  useEffect(() => {
    const tick = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(tick);
  }, []);

  // D26: send this device's GPS to the API while the screen is open.
  const sendPosition = useCallback((coords: GeolocationCoordinates) => {
    try {
      const token = window.localStorage.getItem("seum_access_token");
      const payload: Record<string, number> = {
        latitude: coords.latitude,
        longitude: coords.longitude,
      };
      if (typeof coords.accuracy === "number" && Number.isFinite(coords.accuracy)) {
        payload.accuracy = coords.accuracy;
      }
      if (
        typeof coords.speed === "number" &&
        Number.isFinite(coords.speed) &&
        coords.speed >= 0
      ) {
        payload.speedKmh = Math.round(coords.speed * 3.6 * 10) / 10;
      }
      if (
        typeof coords.heading === "number" &&
        Number.isFinite(coords.heading) &&
        coords.heading >= 0
      ) {
        payload.heading = Math.round(coords.heading * 10) / 10;
      }
      fetch(`${API_URL}/vehicle/position`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(payload),
      }).catch(() => {});
    } catch {
      // Never let GPS reporting break the display.
    }
  }, []);

  useEffect(() => {
    if (typeof navigator === "undefined" || !navigator.geolocation) return;
    const geo = navigator.geolocation;
    const report = () => {
      try {
        geo.getCurrentPosition(
          (pos) => sendPosition(pos.coords),
          () => {},
          { enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 },
        );
      } catch {
        // Ignore geolocation errors silently.
      }
    };
    report();
    const timer = setInterval(report, GPS_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [sendPosition]);

  const staleSince = lastSuccessAt ?? startedAt;
  const isOffline = nowMs - staleSince > OFFLINE_AFTER_MS;
  const lastUpdateLabel = lastSuccessAt ? formatTime(lastSuccessAt) : "--:--";
  const serverNowMs = nowMs + serverOffsetMs;

  if (isOffline) {
    return (
      <div className={styles.screen} data-testid="vehicle-screen">
        <div className={styles.offlineWrap}>
          <div className={styles.offlineCard} role="alert">
            <div className={styles.offlineIcon} aria-hidden="true">
              !
            </div>
            <h1 className={styles.offlineTitle}>
              Connection lost / انقطع الاتصال
            </h1>
            <p className={styles.offlineText}>
              {`Last update ${lastUpdateLabel} / آخر تحديث ${lastUpdateLabel}`}
            </p>
            <p className={styles.offlineSub}>
              Waiting for connection… / بانتظار الاتصال…
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className={styles.screen} data-testid="vehicle-screen">
        <div className={styles.loadingWrap}>
          <div className={styles.loadingText}>Loading… / جارٍ التحميل…</div>
        </div>
      </div>
    );
  }

  const trip = data.mode === "trip" && data.trip ? data.trip : null;
  const bus = trip?.bus ?? data.bus ?? null;
  const company = trip?.company ?? data.company ?? null;

  return (
    <div className={styles.screen} data-testid="vehicle-screen">
      <header className={styles.topBar}>
        <div className={styles.brand}>
          {company?.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              className={styles.logo}
              src={uploadUrl(company.logoUrl)}
              alt={company.name || "Company logo"}
            />
          ) : null}
          <div>
            {company?.name ? (
              <div className={styles.companyName}>{company.name}</div>
            ) : null}
            <div className={styles.companySub}>
              Passenger screen / شاشة الركاب
            </div>
          </div>
        </div>

        {bus ? (
          <div className={styles.busBlock}>
            <span className={styles.busLabel}>BUS / الحافلة</span>
            <span className={styles.busPlate}>{bus.plateNumber}</span>
            {bus.make || bus.model ? (
              <span className={styles.busModel}>
                {[bus.make, bus.model].filter(Boolean).join(" ")}
              </span>
            ) : null}
          </div>
        ) : null}

        <div className={styles.clock} data-testid="vehicle-clock">
          <div className={styles.clockTime}>{formatTime(serverNowMs, true)}</div>
          <div className={styles.clockDate}>{formatDate(serverNowMs, "en-GB")}</div>
          <div className={styles.clockDateAr} lang="ar" dir="rtl">
            {formatDate(serverNowMs, "ar-SA-u-nu-latn")}
          </div>
        </div>
      </header>

      {trip ? <TripView trip={trip} nowMs={serverNowMs} /> : <WelcomeView />}
    </div>
  );
}
