"use client";
import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import {
  ArrowLeft, Phone, Mail, Building2, CalendarDays, Clock, Route as RouteIcon,
  Bus, Armchair, Download, CheckCircle2, XCircle, RotateCcw, X, User, Send, MailX, MailCheck,
  ShieldCheck, FileText, History, Edit3, Save, AlertTriangle, Clock3, Check, Plane, Hotel,
} from "lucide-react";
import { bookingService, vehicleHoldService, downloadBookingTicket, type Booking, type CommunicationLogEntry, type CommunicationType, type BookingHistoryEntry, type ProgrammeAvailability, type ProgrammeLegAvailability, type VehicleHold } from "@/services/bookings";
import { useLanguage, formatDate, formatNumber, formatCurrency } from "@/lib/i18n";
import styles from "./page.module.css";

const STATUS_COLORS: Record<string, string> = {
  draft: "#8b5cf6",
  pending: "#f59e0b",
  pending_approval: "#f97316",
  approved: "#0ea5e9",
  planning: "#6366f1",
  assigned: "#0891b2",
  confirmed: "#059669",
  in_progress: "#eab308",
  completed: "#3b82f6",
  cancelled: "#dc2626",
  refunded: "#6b7280",
  rejected: "#dc2626",
};

const PAYMENT_COLORS: Record<string, string> = {
  unpaid: "#dc2626",
  partial: "#f59e0b",
  paid: "#059669",
  refunded: "#6b7280",
};

const CHANNEL_COLORS: Record<string, string> = {
  internal: "#64748b",
  excel: "#059669",
  b2b_portal: "#0ea5e9",
  b2c_website: "#8b5cf6",
  cs_employee: "#f97316",
  whatsapp: "#22c55e",
};

const COMM_TYPE_KEYS: Record<string, string> = {
  confirmation: "bookings.detail.commConfirmation",
  receipt: "bookings.detail.commReceipt",
  refund: "bookings.detail.commRefund",
  cancellation: "bookings.detail.commCancellation",
  reminder: "bookings.detail.commReminder",
  delay_alert: "bookings.detail.commDelay",
};

function statusStyle(map: Record<string, string>, status: string) {
  const hex = map[status] || "#6b7280";
  return { color: hex, background: `${hex}18` };
}

function fmtTime(t: string | null) {
  if (!t) return "—";
  const [h, m] = t.split(":");
  const date = new Date();
  date.setHours(Number(h), Number(m));
  return date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

const AVAILABILITY_LABEL_KEYS: Record<string, string> = {
  available: "bookings.detail.availAvailable",
  partly_available: "bookings.detail.availPartly",
  needs_partner: "bookings.detail.availNeedsPartner",
  not_available: "bookings.detail.availNotAvailable",
};

const AVAILABILITY_COLORS: Record<string, string> = {
  available: "#059669",
  partly_available: "#f59e0b",
  needs_partner: "#7c3aed",
  not_available: "#dc2626",
};

function formatCountdown(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

function getUserRoles(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const stored = localStorage.getItem("seum_user");
    if (!stored) return [];
    const u = JSON.parse(stored);
    return u.roles || [];
  } catch { return []; }
}

export default function BookingDetailPage({ params }: { params: { id: string } }) {
  const { lang, t } = useLanguage();
  const [booking, setBooking] = useState<Booking | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [actionMsg, setActionMsg] = useState("");
  const [acting, setActing] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState("");

  const [communications, setCommunications] = useState<CommunicationLogEntry[]>([]);
  const [commLoading, setCommLoading] = useState(false);
  const [sendingType, setSendingType] = useState<CommunicationType | null>(null);

  // Phase 7.6: approval workflow
  const [history, setHistory] = useState<BookingHistoryEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [editPrice, setEditPrice] = useState("");
  const [editInvoice, setEditInvoice] = useState("");
  const [savingPrice, setSavingPrice] = useState(false);
  const [userRoles, setUserRoles] = useState<string[]>([]);

  // D11/D12/D13 — programme booking actions
  const [availability, setAvailability] = useState<ProgrammeAvailability | null>(null);
  const [availLoading, setAvailLoading] = useState(false);
  const [holds, setHolds] = useState<VehicleHold[]>([]);
  const [holding, setHolding] = useState(false);
  const [holdError, setHoldError] = useState("");
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [shortageMessages, setShortageMessages] = useState<string[]>([]);
  const [showOverride, setShowOverride] = useState(false);
  const [overrideReason, setOverrideReason] = useState("");
  const [confirmingProgramme, setConfirmingProgramme] = useState(false);

  const isProgrammeBooking = booking?.bookingType === "programme";

  useEffect(() => {
    setUserRoles(getUserRoles());
  }, []);

  const isSupervisor = userRoles.some((r) => ["company_admin", "operations_manager", "super_admin"].includes(r));
  const isPlanning = userRoles.some((r) => ["operations_manager", "fleet_manager", "company_admin", "super_admin"].includes(r));

  // 1-second tick for active hold countdowns.
  useEffect(() => {
    if (!isProgrammeBooking) return;
    const timer = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [isProgrammeBooking]);

  // Load vehicle holds for programme bookings.
  useEffect(() => {
    if (!isProgrammeBooking) return;
    let mounted = true;
    vehicleHoldService.list(params.id)
      .then((rows) => { if (mounted) setHolds(Array.isArray(rows) ? rows : []); })
      .catch(() => {});
    return () => { mounted = false; };
  }, [params.id, isProgrammeBooking, booking?.id]);

  useEffect(() => {
    bookingService.get(params.id)
      .then((b) => {
        setBooking(b);
        setEditPrice(String(b.totalAmount ?? ""));
        setEditInvoice(b.invoiceReference || "");
      })
      .catch((err) => setError((err as Error).message))
      .finally(() => setLoading(false));
  }, [params.id]);

  const fetchCommunications = useCallback(async (bookingId: string) => {
    setCommLoading(true);
    try {
      setCommunications(await bookingService.communications(bookingId));
    } catch {}
    setCommLoading(false);
  }, []);

  const fetchHistory = useCallback(async (bookingId: string) => {
    setHistoryLoading(true);
    try {
      const h = await bookingService.history(bookingId);
      setHistory(h);
    } catch {}
    setHistoryLoading(false);
  }, []);

  useEffect(() => {
    if (params.id) {
      fetchCommunications(params.id);
      fetchHistory(params.id);
    }
  }, [params.id, fetchCommunications, fetchHistory]);

  useEffect(() => {
    if (booking) {
      setEditPrice(String(booking.totalAmount ?? ""));
      setEditInvoice(booking.invoiceReference || "");
    }
  }, [booking?.id]);

  async function sendManual(type: string) {
    setActionError(""); setActionMsg("");
    setSendingType(type as CommunicationType);
    try {
      const r = await bookingService.resendCommunication(params.id, type as CommunicationType);
      if (r.sent) {
        setActionMsg(`${t("bookings.detail.emailSentA")}${t(COMM_TYPE_KEYS[type] || type)} ${t("bookings.detail.deliveredB")}`);
      } else {
        setActionError(`${t("bookings.detail.emailFailedA")}${r.reason || t("bookings.detail.unknown")}${t("bookings.detail.emailFailedB")}`);
      }
      fetchCommunications(params.id);
    } catch (err) {
      setActionError((err as Error).message || t("bookings.detail.errSendEmail"));
    }
    setSendingType(null);
  }

  async function sendManualDelay() {
    setActionError(""); setActionMsg("");
    if (!booking?.trip?.id) {
      setActionError(t("bookings.detail.errDelayTrip"));
      return;
    }
    setSendingType("delay_alert");
    try {
      const r = await bookingService.sendTripDelayAlert(booking!.trip.id as string, {
        delay_minutes: 0,
        delay_reason: "Manual alert",
      });
      setActionMsg(`${t("bookings.detail.delaySentA")}${formatNumber(r.sent, lang)} ${r.sent === 1 ? t("bookings.detail.passenger") : t("bookings.detail.passengers")} ${t("bookings.detail.delaySentB")}`);
      fetchCommunications(booking!.id);
    } catch (err) {
      setActionError((err as Error).message || t("bookings.detail.errDelay"));
    }
    setSendingType(null);
  }

  async function runAction(action: () => Promise<Booking>, successMsg: string) {
    setActionError(""); setActionMsg(""); setActing(true);
    try {
      const updated = await action();
      setBooking(updated);
      setActionMsg(successMsg);
      fetchHistory(params.id);
    } catch (err) {
      setActionError((err as Error).message);
    }
    setActing(false);
  }

  function confirmBooking() {
    runAction(() => bookingService.confirm(params.id), t("bookings.detail.confirmedMsg"));
  }

  function submitForApproval() {
    runAction(() => bookingService.submit(params.id), t("bookings.detail.submittedMsg"));
  }

  function approveBooking() {
    runAction(() => bookingService.approve(params.id), t("bookings.detail.approvedMsg"));
  }

  function submitReject() {
    if (!rejectReason.trim()) { setActionError(t("bookings.detail.rejectReasonRequired")); return; }
    setRejectOpen(false);
    const reason = rejectReason.trim();
    setRejectReason("");
    runAction(() => bookingService.reject(params.id, reason), t("bookings.detail.rejectedMsg"));
  }

  async function savePriceInvoice() {
    setActionError(""); setActionMsg(""); setSavingPrice(true);
    try {
      const body: Record<string, unknown> = {};
      const priceNum = Number(editPrice);
      if (editPrice !== "" && !Number.isNaN(priceNum)) {
        body.total_amount = priceNum;
      }
      body.invoice_reference = editInvoice.trim() || null;
      const updated = await bookingService.update(params.id, body);
      setBooking(updated);
      setActionMsg(t("bookings.detail.priceUpdated"));
      fetchHistory(params.id);
    } catch (err) {
      setActionError((err as Error).message);
    }
    setSavingPrice(false);
  }

  function submitCancel() {
    if (!cancelReason.trim()) { setActionError(t("bookings.detail.cancelReasonRequired")); return; }
    setActionError("");
    setCancelOpen(false);
    runAction(() => bookingService.cancel(params.id, cancelReason.trim()), t("bookings.detail.cancelledMsg"));
  }

  function refundBooking() {
    if (!window.confirm(t("bookings.detail.refundConfirm"))) return;
    runAction(() => bookingService.refund(params.id), t("bookings.detail.refundedMsg"));
  }

  async function downloadTicket() {
    if (!booking) return;
    setDownloading(true);
    setActionError("");
    try {
      await downloadBookingTicket(booking.id, `${booking.bookingReference}.pdf`);
    } catch (err) {
      setActionError((err as Error).message);
    }
    setDownloading(false);
  }

  // ─── D11/D12/D13 programme actions ───

  async function checkProgrammeAvailability() {
    setAvailLoading(true);
    setActionError("");
    setActionMsg("");
    try {
      const result = await bookingService.programmeAvailability(params.id);
      setAvailability(result);
    } catch (err) {
      setActionError((err as Error).message || t("bookings.detail.availErrors"));
    }
    setAvailLoading(false);
  }

  async function holdVehicles() {
    setHolding(true);
    setHoldError("");
    setActionError("");
    setActionMsg("");
    try {
      let source = availability?.legs;
      if (!source || source.length === 0) {
        const result = await bookingService.programmeAvailability(params.id);
        setAvailability(result);
        source = result.legs;
      }
      const legs = (source || []).map((leg, idx) => ({
        leg_label: `${t("bookings.detail.legLabel")} ${leg.index != null ? leg.index + 1 : idx + 1}${leg.routeType ? ` · ${leg.routeType}` : ""}`,
        leg_date: leg.legDate,
        departure_time: leg.departureTime,
        arrival_time: leg.arrivalTime,
        vehicle_type: leg.vehicleType,
        vehicle_count: Math.max(1, Number(leg.requiredVehicles) || 1),
      }));
      if (legs.length === 0) { setHolding(false); return; }
      const created = await vehicleHoldService.create({ booking_id: params.id, legs });
      setHolds((prev) => [...created, ...prev]);
      setNowTick(Date.now());
      setActionMsg(t("bookings.detail.holdCreated"));
    } catch (err) {
      setHoldError((err as Error).message || t("bookings.detail.holdCreated"));
    }
    setHolding(false);
  }

  async function extendHold(id: string) {
    setHoldError("");
    setActionError("");
    setActionMsg("");
    try {
      const updated = await vehicleHoldService.extend(id);
      setHolds((prev) => prev.map((h) => (h.id === id ? updated : h)));
      setNowTick(Date.now());
      setActionMsg(t("bookings.detail.holdExtended"));
    } catch (err) {
      setHoldError((err as Error).message || t("bookings.detail.holdExtended"));
    }
  }

  async function releaseHold(id: string) {
    setHoldError("");
    setActionError("");
    setActionMsg("");
    try {
      const updated = await vehicleHoldService.release(id);
      setHolds((prev) => prev.map((h) => (h.id === id ? updated : h)));
      setActionMsg(t("bookings.detail.holdReleased"));
    } catch (err) {
      setHoldError((err as Error).message || t("bookings.detail.holdReleased"));
    }
  }

  async function confirmProgramme(override?: string) {
    setConfirmingProgramme(true);
    setActionError("");
    setActionMsg("");
    setShortageMessages([]);
    try {
      const updated = await bookingService.confirmProgramme(params.id, override);
      setBooking(updated);
      setShowOverride(false);
      setOverrideReason("");
      setActionMsg(t("bookings.detail.programmeConfirmed"));
      fetchHistory(params.id);
      try {
        const refreshed = await vehicleHoldService.list(params.id);
        setHolds(Array.isArray(refreshed) ? refreshed : []);
      } catch {}
    } catch (err: any) {
      const details: { field?: string; message: string }[] = Array.isArray(err?.details) ? err.details : [];
      if (err?.status === 409 && details.length > 0) {
        setShortageMessages(details.map((d) => d.message).filter(Boolean));
        setShowOverride(true);
      } else {
        setActionError(err?.message || t("bookings.detail.programmeConfirmErrors"));
      }
    }
    setConfirmingProgramme(false);
  }

  function confirmProgrammeWithOverride() {
    const reason = overrideReason.trim();
    if (!reason) {
      setActionError(t("bookings.detail.programmeOverrideRequired"));
      return;
    }
    confirmProgramme(reason);
  }

  if (loading) return <div className={styles.page}><div className={styles.loading}>{t("bookings.detail.loading")}</div></div>;
  if (error || !booking) {
    return (
      <div className={styles.page}>
        <div className={styles.errorBox}>{error || t("bookings.detail.notFound")}</div>
        <Link href="/dashboard/bookings" className={styles.backBtn}><ArrowLeft size={14} /> {t("bookings.detail.backToBookings")}</Link>
      </div>
    );
  }

  const canConfirm = ["pending", "pending_approval", "approved", "planning", "assigned"].includes(booking.status);
  const canCancel = ["pending", "confirmed", "draft", "pending_approval", "approved", "planning", "assigned", "in_progress"].includes(booking.status);
  const canRefund = ["confirmed", "cancelled", "completed"].includes(booking.status);
  const canSubmit = ["draft", "pending"].includes(booking.status);
  const canApproveReject = ["pending_approval", "pending"].includes(booking.status) && isSupervisor;
  const showSupervisorPanel = (booking.status === "pending_approval" || booking.status === "pending") && isSupervisor;
  const showPlanningHint = booking.status === "approved" && isPlanning;
  const isProgramme = booking.bookingType === "programme";
  const programmeJson = (booking.programmeJson || {}) as Record<string, any>;
  const linkedTripId = booking.tripId || booking.trip?.id || null;
  const canConfirmProgramme = isProgramme && ["draft", "pending", "pending_approval"].includes(booking.status);
  const programmeFlights = Array.isArray(booking.flights) ? booking.flights : [];
  const programmeHotels = Array.isArray(booking.hotels) ? booking.hotels : [];
  const programmeVehicleType = programmeJson.vehicleType || programmeJson.vehicle_type || "—";
  const programmeVehicleCount = programmeJson.vehicleCount ?? programmeJson.vehicle_count ?? "—";

  return (
    <div className={styles.page}>
      <Link href="/dashboard/bookings" className={styles.backLink}><ArrowLeft size={14} /> {t("bookings.detail.back")}</Link>

      <div className={styles.header}>
        <div>
          <div className={styles.titleRow}>
            <h1 className={styles.monoRef}>{booking.bookingReference}</h1>
            {isProgramme && (
              <span className={styles.statusBadge} style={{ background: "#eef2ff", color: "#3730a3" }}>
                {t("bookings.detail.programme")}
              </span>
            )}
            <span className={styles.statusBadge} style={statusStyle(STATUS_COLORS, booking.status)}>{booking.status.replace('_', ' ')}</span>
            <span className={styles.statusBadge} style={statusStyle(PAYMENT_COLORS, booking.paymentStatus)}>{t("bookings.detail.paymentPrefix")} {booking.paymentStatus}</span>
            <span className={styles.statusBadge} style={statusStyle(CHANNEL_COLORS, (booking as any).channel || 'internal')}>{t("bookings.detail.channelPrefix")} {String((booking as any).channel || 'internal').replace('_',' ')}</span>
            {booking.invoiceReference && <span className={styles.statusBadge} style={{ background: '#f0fdf4', color: '#15803d', border: '1px solid #bbf7d0' }}><FileText size={11} /> {booking.invoiceReference}</span>}
          </div>
          <p className={styles.subtitle}>{t("bookings.detail.booked")} {formatDate(booking.bookingDate, lang)} · {formatNumber(booking.numberOfPassengers, lang)} {booking.numberOfPassengers === 1 ? t("bookings.detail.passenger") : t("bookings.detail.passengers")} {booking.trip.tripType ? `· ${booking.trip.tripType}` : (booking as any).tripTypeRequested ? `· ${(booking as any).tripTypeRequested}` : ""} {booking.trip.route.origin ? `· ${booking.trip.route.origin} → ${booking.trip.route.destination}` : (booking as any).pickupLocation ? `· ${(booking as any).pickupLocation} → ${(booking as any).destinationLocation}` : ""} {(booking as any).requestedDate ? `· ${formatDate((booking as any).requestedDate, lang)} ${(booking as any).requestedTime || ''}` : ''}</p>
        </div>
        <div className={styles.actions}>
          {canSubmit && (
            <button className={styles.actionBtn} onClick={submitForApproval} disabled={acting} style={{ borderColor: '#f97316', color: '#c2410c' }}>
              <Send size={14} /> {t("bookings.detail.submitApproval")}
            </button>
          )}
          {canApproveReject && (
            <>
              <button className={styles.actionBtn} onClick={approveBooking} disabled={acting} style={{ background: '#059669', color: '#fff', borderColor: '#059669' }}>
                <ShieldCheck size={14} /> {t("bookings.detail.approve")}
              </button>
              <button className={`${styles.actionBtn} ${styles.dangerBtn}`} onClick={() => { setActionError(""); setRejectOpen(true); }} disabled={acting}>
                <XCircle size={14} /> {t("bookings.detail.reject")}
              </button>
            </>
          )}
          {canConfirm && !canApproveReject && !isProgramme && (
            <button className={styles.actionBtn} onClick={confirmBooking} disabled={acting}>
              <CheckCircle2 size={14} /> {t("bookings.detail.confirm")}
            </button>
          )}
          {canConfirmProgramme && (
            <button className={styles.actionBtn} onClick={() => confirmProgramme()} disabled={confirmingProgramme || acting} style={{ background: "#059669", color: "#fff", borderColor: "#059669" }}>
              <CheckCircle2 size={14} /> {confirmingProgramme ? t("bookings.detail.confirmingProgramme") : t("bookings.detail.confirmProgramme")}
            </button>
          )}
          {isProgramme && linkedTripId && (
            <Link href={`/dashboard/trips/${linkedTripId}`} className={styles.actionBtn} style={{ textDecoration: "none" }}>
              <RouteIcon size={14} /> {t("bookings.detail.openTripBtn")}
            </Link>
          )}
          {canCancel && (
            <button className={`${styles.actionBtn} ${styles.dangerBtn}`} onClick={() => { setActionError(""); setCancelOpen(true); }} disabled={acting}>
              <XCircle size={14} /> {t("bookings.detail.cancel")}
            </button>
          )}
          {canRefund && (
            <button className={styles.actionBtn} onClick={refundBooking} disabled={acting}>
              <RotateCcw size={14} /> {t("bookings.detail.refund")}
            </button>
          )}
          <button className={styles.actionBtn} onClick={downloadTicket} disabled={downloading}>
            <Download size={14} /> {downloading ? t("bookings.detail.downloading") : t("bookings.detail.ticketPdf")}
          </button>
        </div>
      </div>

      {showPlanningHint && (
        <div className={styles.success} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Bus size={14} /> {t("bookings.detail.planHintA")}<strong>{t("bookings.detail.approved")}</strong>{t("bookings.detail.planHintB")}<strong>{t("bookings.detail.planningQueue")}</strong>{t("bookings.detail.planHintC")}
          {booking.trip.id ? <Link href={`/dashboard/trips/${booking.trip.id}`} style={{ marginLeft: 'auto', fontWeight: 600, color: '#0369a1' }}>{t("bookings.detail.openTrip")}</Link> : <span style={{ marginLeft: 'auto', fontSize: 12, color: '#64748b' }}>{t("bookings.detail.noTrip")}</span>}
        </div>
      )}

      {actionError && <div className={styles.error}>{actionError}</div>}
      {actionMsg && <div className={styles.success}>{actionMsg}</div>}

      {/* D11/D12/D13 — Programme details, availability check, holds, confirm */}
      {isProgramme && (
        <section className={styles.card}>
          <h2 className={styles.cardTitle}><Plane size={14} /> {t("bookings.detail.programmeTitle")}</h2>
          <div className={styles.detailList}>
            <div className={styles.detailRow}>
              <span className={styles.detailLabel}>{t("bookings.detail.groupName")}</span>
              <span className={styles.detailValue}>{booking.groupName || "—"}</span>
            </div>
            <div className={styles.detailRow}>
              <span className={styles.detailLabel}>{t("bookings.detail.groupNo")}</span>
              <span className={styles.detailValue}>{booking.groupNo || "—"}</span>
            </div>
            <div className={styles.detailRow}>
              <span className={styles.detailLabel}>{t("bookings.detail.nusukGroupNo")}</span>
              <span className={styles.detailValue}>{booking.nusukGroupNo || "—"}</span>
            </div>
            <div className={styles.detailRow}>
              <span className={styles.detailLabel}>{t("bookings.detail.supervisorName")}</span>
              <span className={styles.detailValue}>{booking.supervisorName || "—"}</span>
            </div>
            <div className={styles.detailRow}>
              <span className={styles.detailLabel}>{t("bookings.detail.supervisorPhone")}</span>
              <span className={styles.detailValue}>{booking.supervisorPhone || "—"}</span>
            </div>
            <div className={styles.detailRow}>
              <span className={styles.detailLabel}>{t("bookings.detail.vehiclesLabel")}</span>
              <span className={styles.detailValue}>{programmeVehicleType} × {programmeVehicleCount} · {formatNumber(booking.numberOfPassengers, lang)} {t("bookings.detail.passengers")}</span>
            </div>
            <div className={styles.detailRow}>
              <span className={styles.detailLabel}>{t("bookings.detail.legsAssigned")}</span>
              <span className={styles.detailValue}>{booking.legsAssigned ?? 0}/{booking.legsTotal ?? 0}</span>
            </div>
            <div className={styles.detailRow}>
              <span className={styles.detailLabel}>{t("bookings.detail.arrivalDate")}</span>
              <span className={styles.detailValue}>{formatDate(booking.arrivalDate, lang)}</span>
            </div>
            <div className={styles.detailRow}>
              <span className={styles.detailLabel}>{t("bookings.detail.departureDate")}</span>
              <span className={styles.detailValue}>{formatDate(booking.departureDate, lang)}</span>
            </div>
          </div>

          <div style={{ marginTop: 14 }}>
            <h3 className={styles.cardTitle} style={{ marginBottom: 6 }}>{t("bookings.detail.flightsTitle")}</h3>
            {programmeFlights.length === 0 ? (
              <p className={styles.emptyText}>{t("bookings.detail.noFlights")}</p>
            ) : (
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>{t("bookings.new.flightNo")}</th>
                    <th>{t("bookings.new.airline")}</th>
                    <th>{t("bookings.new.from")} → {t("bookings.new.to")}</th>
                    <th>{t("bookings.new.date")}</th>
                    <th>{t("bookings.new.time")}</th>
                    <th>{t("bookings.new.flightType")}</th>
                  </tr>
                </thead>
                <tbody>
                  {programmeFlights.map((f, i) => (
                    <tr key={i}>
                      <td>{f.flightNo || "—"}</td>
                      <td>{f.airline || "—"}</td>
                      <td>{f.from || "—"} → {f.to || "—"}</td>
                      <td>{f.date || "—"}</td>
                      <td>{f.time || "—"}</td>
                      <td>{f.flightType === "departure" ? t("bookings.new.flightDeparture") : f.flightType === "arrival" ? t("bookings.new.flightArrival") : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div style={{ marginTop: 14 }}>
            <h3 className={styles.cardTitle} style={{ marginBottom: 6 }}><Hotel size={14} /> {t("bookings.detail.hotelsTitle")}</h3>
            {programmeHotels.length === 0 ? (
              <p className={styles.emptyText}>{t("bookings.detail.noHotels")}</p>
            ) : (
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>{t("bookings.new.city")}</th>
                    <th>{t("bookings.new.hotel")}</th>
                    <th>{t("bookings.new.fromDate")}</th>
                    <th>{t("bookings.new.toDate")}</th>
                  </tr>
                </thead>
                <tbody>
                  {programmeHotels.map((h, i) => (
                    <tr key={i}>
                      <td>{h.city || "—"}</td>
                      <td>{h.hotel || "—"}</td>
                      <td>{h.from || "—"}</td>
                      <td>{h.to || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 16 }}>
            <button className={styles.actionBtn} onClick={checkProgrammeAvailability} disabled={availLoading}>
              <Bus size={14} /> {availLoading ? t("bookings.detail.checkingAvailability") : t("bookings.detail.checkAvailability")}
            </button>
            <button className={styles.actionBtn} onClick={holdVehicles} disabled={holding}>
              <Clock size={14} /> {holding ? t("bookings.detail.holding") : t("bookings.detail.holdVehicles")}
            </button>
          </div>

          {availability && (
            <div style={{ marginTop: 16 }}>
              <h3 className={styles.cardTitle} style={{ marginBottom: 8 }}>{t("bookings.detail.availTitle")}</h3>
              {availability.ok && <div className={styles.success}>{t("bookings.detail.availAllOk")}</div>}
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {availability.legs.map((leg: ProgrammeLegAvailability, idx: number) => (
                  <div
                    key={idx}
                    data-testid={`availability-leg-${idx}`}
                    style={{ border: "1px solid var(--color-border)", borderRadius: 10, padding: "10px 12px" }}
                  >
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", justifyContent: "space-between" }}>
                      <strong>
                        {t("bookings.detail.legLabel")} {idx + 1} · {leg.legDate}
                        {leg.departureTime ? ` ${leg.departureTime}` : ""}
                        {leg.routeType ? ` · ${leg.routeType}` : ""}
                        {leg.vehicleType ? ` · ${leg.vehicleType}` : ""}
                      </strong>
                      <span className={styles.statusBadge} style={statusStyle(AVAILABILITY_COLORS, leg.status)}>
                        {t(AVAILABILITY_LABEL_KEYS[leg.status] || leg.status)}
                      </span>
                    </div>
                    <div style={{ marginTop: 6, fontSize: 12.5, color: "#374151", display: "flex", flexWrap: "wrap", gap: 12 }}>
                      <span>
                        {t("bookings.detail.availVehicles")}: {leg.vehiclesAvailable}/{leg.requiredVehicles}
                        {leg.vehiclesShort > 0 ? ` (${t("bookings.detail.availShort")}: ${leg.vehiclesShort})` : ""}
                      </span>
                      <span>
                        {t("bookings.detail.availDrivers")}: {leg.driversAvailable}/{leg.requiredVehicles}
                        {leg.driversShort > 0 ? ` (${t("bookings.detail.availShort")}: ${leg.driversShort})` : ""}
                      </span>
                    </div>
                    {leg.reason && <p style={{ margin: "6px 0 0", fontSize: 12.5, color: "#b45309" }}>{leg.reason}</p>}
                    {leg.alternatives.length > 0 && (
                      <div style={{ marginTop: 6 }}>
                        <span style={{ fontSize: 12, fontWeight: 600, color: "#4b5563" }}>{t("bookings.detail.availAlternatives")}:</span>
                        <ul style={{ margin: "4px 0 0", paddingLeft: 18, fontSize: 12.5, color: "#374151" }}>
                          {leg.alternatives.map((alt, ai) => <li key={ai}>{alt.label}</li>)}
                        </ul>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {showOverride && (
            <div
              role="alert"
              style={{ marginTop: 14, padding: 12, borderRadius: 10, border: "1px solid #fca5a5", background: "#fef2f2" }}
            >
              <h3 style={{ margin: "0 0 6px", fontSize: 14, color: "#991b1b", display: "flex", alignItems: "center", gap: 6 }}>
                <AlertTriangle size={14} /> {t("bookings.detail.programmeShortageTitle")}
              </h3>
              <ul style={{ margin: "0 0 8px", paddingLeft: 18, fontSize: 12.5, color: "#7f1d1d" }}>
                {shortageMessages.map((msg, i) => <li key={i}>{msg}</li>)}
              </ul>
              <p style={{ margin: "0 0 8px", fontSize: 12.5, color: "#7f1d1d" }}>{t("bookings.detail.programmeOverrideHint")}</p>
              <div className={styles.field} style={{ marginBottom: 8 }}>
                <label htmlFor="programmeOverrideReason">{t("bookings.detail.programmeOverrideLabel")}</label>
                <textarea
                  id="programmeOverrideReason"
                  rows={3}
                  value={overrideReason}
                  onChange={(e) => setOverrideReason(e.target.value)}
                  placeholder={t("bookings.detail.programmeOverridePh")}
                />
              </div>
              <button className={styles.primaryBtn} onClick={confirmProgrammeWithOverride} disabled={confirmingProgramme}>
                {confirmingProgramme ? t("bookings.detail.confirmingProgramme") : t("bookings.detail.programmeOverrideBtn")}
              </button>
            </div>
          )}

          {holds.length > 0 && (
            <div style={{ marginTop: 16 }}>
              <h3 className={styles.cardTitle} style={{ marginBottom: 8 }}><Clock size={14} /> {t("bookings.detail.holdsTitle")}</h3>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {holds.map((h) => {
                  const msLeft = h.expiresAt ? new Date(h.expiresAt).getTime() - nowTick : 0;
                  const secsLeft = Math.max(0, Math.floor(msLeft / 1000));
                  const isActive = h.status === "active" && secsLeft > 0;
                  return (
                    <div
                      key={h.id}
                      data-testid={`hold-${h.id}`}
                      style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10, border: "1px solid var(--color-border)", borderRadius: 8, padding: "8px 10px", fontSize: 12.5 }}
                    >
                      <span style={{ fontWeight: 600 }}>{h.legLabel || t("bookings.detail.legLabel")}</span>
                      <span>
                        {h.legDate}
                        {h.departureTime ? ` ${h.departureTime}` : ""}
                        {h.arrivalTime ? `–${h.arrivalTime}` : ""}
                      </span>
                      <span>{h.vehicleType || "—"} × {h.vehicleCount}</span>
                      {h.status === "active" ? (
                        isActive ? (
                          <span style={{ color: "#b45309", fontWeight: 600 }}>
                            {t("bookings.detail.holdExpiresIn")} {formatCountdown(secsLeft)}
                          </span>
                        ) : (
                          <span style={{ color: "#dc2626", fontWeight: 600 }}>{t("bookings.detail.holdExpired")}</span>
                        )
                      ) : (
                        <span style={{ color: h.status === "confirmed" ? "#059669" : "#6b7280", fontWeight: 600 }}>
                          {h.status === "confirmed" ? t("bookings.detail.holdConfirmed") : h.status}
                        </span>
                      )}
                      {isActive && (
                        <>
                          <button className={styles.actionBtn} onClick={() => extendHold(h.id)}>{t("bookings.detail.holdExtend")}</button>
                          <button className={styles.actionBtn} onClick={() => releaseHold(h.id)}>{t("bookings.detail.holdRelease")}</button>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {holdError && <div className={styles.error} style={{ marginTop: 10 }}>{holdError}</div>}
        </section>
      )}

      {/* Supervisor review panel — Phase 7.6 */}
      {showSupervisorPanel && (
        <section className={styles.card} style={{ borderColor: '#f97316', background: '#fff7ed' }}>
          <h2 className={styles.cardTitle} style={{ color: '#9a3412' }}><ShieldCheck size={14} /> {t("bookings.detail.reviewTitle")}</h2>
          <p style={{ fontSize: 12.5, color: '#7c2d12', margin: '0 0 12px' }}>{t("bookings.detail.reviewDesc")}</p>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: 12, alignItems: 'end' }}>
            <div className={styles.field} style={{ marginBottom: 0 }}>
              <label>{t("bookings.detail.quotationLabel")}</label>
              <input
                type="number"
                min={0}
                step="0.01"
                value={editPrice}
                onChange={(e) => setEditPrice(e.target.value)}
                placeholder={t("bookings.detail.pricePh")}
                style={{ padding: '8px 10px', border: '1px solid #fed7aa', borderRadius: 8, fontSize: 13 }}
              />
            </div>
            <div className={styles.field} style={{ marginBottom: 0 }}>
              <label>{t("bookings.detail.invoiceLabel")}</label>
              <input
                value={editInvoice}
                onChange={(e) => setEditInvoice(e.target.value)}
                placeholder={t("bookings.detail.invoicePh")}
                style={{ padding: '8px 10px', border: '1px solid #fed7aa', borderRadius: 8, fontSize: 13 }}
              />
            </div>
            <button className={styles.primaryBtn} onClick={savePriceInvoice} disabled={savingPrice} style={{ background: '#ea580c', height: 36 }}>
              <Save size={14} /> {savingPrice ? t("bookings.detail.saving") : t("bookings.detail.save")}
            </button>
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
            <button className={styles.primaryBtn} onClick={approveBooking} disabled={acting} style={{ background: '#059669', flex: 1 }}>
              <Check size={14} /> {t("bookings.detail.approveBooking")}
            </button>
            <button className={`${styles.primaryBtn} ${styles.dangerPrimary}`} onClick={() => setRejectOpen(true)} disabled={acting} style={{ flex: 1 }}>
              <X size={14} /> {t("bookings.detail.reject")}
            </button>
          </div>
        </section>
      )}

      <div className={styles.grid}>
        <section className={styles.card}>
          <h2 className={styles.cardTitle}><User size={14} /> {t("bookings.detail.customerCard")}</h2>
          <div className={styles.detailList}>
            <div className={styles.detailRow}>
              <span className={styles.detailLabel}>{t("bookings.detail.nameLabel")}</span>
              <span className={styles.detailValue}>
                {booking.customer.name}
                {booking.customer.isCompany && <span className={styles.companyTag}><Building2 size={11} /> {booking.customer.companyName}</span>}
              </span>
            </div>
            <div className={styles.detailRow}>
              <span className={styles.detailLabel}>{t("bookings.detail.phoneLabel")}</span>
              <span className={styles.detailValue}><Phone size={12} /> {booking.customer.phone || "—"}</span>
            </div>
            <div className={styles.detailRow}>
              <span className={styles.detailLabel}>{t("bookings.detail.emailLabel")}</span>
              <span className={styles.detailValue}><Mail size={12} /> {booking.customer.email || "—"}</span>
            </div>
            <Link href={`/dashboard/customers/${booking.customer.id}`} className={styles.customerLink}>{t("bookings.detail.viewProfile")}</Link>
          </div>
        </section>

        <section className={styles.card}>
          <h2 className={styles.cardTitle}><Bus size={14} /> {t("bookings.detail.tripCard")} {booking.trip.id ? '' : t("bookings.detail.tripRequest")}</h2>
          <div className={styles.detailList}>
            <div className={styles.detailRow}>
              <span className={styles.detailLabel}>{t("bookings.detail.channelLabel")}</span>
              <span className={styles.detailValue}><span className={styles.statusBadge} style={statusStyle(CHANNEL_COLORS, (booking as any).channel || 'internal')}>{String((booking as any).channel || 'internal').replace('_',' ')}</span></span>
            </div>
            <div className={styles.detailRow}>
              <span className={styles.detailLabel}>{t("bookings.detail.routeLabel")}</span>
              <span className={styles.detailValue}>
                <RouteIcon size={12} /> {booking.trip.route.origin || (booking as any).pickupLocation || "—"} → {booking.trip.route.destination || (booking as any).destinationLocation || "—"}
              </span>
            </div>
            {booking.trip.route.name && (
              <div className={styles.detailRow}>
                <span className={styles.detailLabel}>{t("bookings.detail.routeNameLabel")}</span>
                <span className={styles.detailValue}>{booking.trip.route.name}</span>
              </div>
            )}
            <div className={styles.detailRow}>
              <span className={styles.detailLabel}>{t("bookings.detail.pickupLabel")}</span>
              <span className={styles.detailValue}>{booking.trip.route.origin || (booking as any).pickupLocation || "—"}</span>
            </div>
            <div className={styles.detailRow}>
              <span className={styles.detailLabel}>{t("bookings.detail.destLabel")}</span>
              <span className={styles.detailValue}>{booking.trip.route.destination || (booking as any).destinationLocation || "—"}</span>
            </div>
            <div className={styles.detailRow}>
              <span className={styles.detailLabel}>{t("bookings.detail.dateLabel")}</span>
              <span className={styles.detailValue}><CalendarDays size={12} /> {(booking as any).requestedDate ? formatDate((booking as any).requestedDate, lang) : formatDate(booking.trip.scheduledDate, lang)}</span>
            </div>
            <div className={styles.detailRow}>
              <span className={styles.detailLabel}>{t("bookings.detail.timeLabel")}</span>
              <span className={styles.detailValue}><Clock size={12} /> {(booking as any).requestedTime ? (booking as any).requestedTime : fmtTime(booking.trip.scheduledStartTime)}{booking.trip.scheduledEndTime ? ` — ${fmtTime(booking.trip.scheduledEndTime)}` : ""}</span>
            </div>
            <div className={styles.detailRow}>
              <span className={styles.detailLabel}>{t("bookings.detail.tripTypeLabel")}</span>
              <span className={styles.detailValue}>{booking.trip.tripType || (booking as any).tripTypeRequested || "—"}</span>
            </div>
            <div className={styles.detailRow}>
              <span className={styles.detailLabel}>{t("bookings.detail.paxLabel")}</span>
              <span className={styles.detailValue}><Armchair size={12} /> {formatNumber(booking.numberOfPassengers, lang)} · {t("bookings.detail.seatsLabel")} {(booking.seatNumbers || []).join(", ") || "—"}</span>
            </div>
            <div className={styles.detailRow}>
              <span className={styles.detailLabel}>{t("bookings.detail.busLabel")}</span>
              <span className={styles.detailValue}>
                <Armchair size={12} /> {booking.trip.busPlate || "—"}
                {booking.trip.busMake ? ` (${booking.trip.busMake} ${booking.trip.busModel || ""})` : ""}
              </span>
            </div>
            <div className={styles.detailRow}>
              <span className={styles.detailLabel}>{t("bookings.detail.vehicleReq")}</span>
              <span className={styles.detailValue}>{booking.trip.busPlate ? `${booking.trip.busMake || ""} ${booking.trip.busModel || ""}`.trim() || booking.trip.busPlate : t("bookings.detail.toAssign")}</span>
            </div>
            <div className={styles.detailRow}>
              <span className={styles.detailLabel}>{t("bookings.detail.tripStatus")}</span>
              <span className={`${styles.detailValue} ${styles.tripStatus}`}>{booking.trip.status || (booking.trip.id ? "—" : "pending_approval")}</span>
            </div>
            <div className={styles.detailRow}>
              <span className={styles.detailLabel}>{t("bookings.detail.seatsLabel")}</span>
              <span className={styles.detailValue}>
                {booking.seatNumbers.length > 0 ? booking.seatNumbers.map((s) => <span key={s} className={styles.seatChip}>#{s}</span>) : "—"}
              </span>
            </div>
          </div>
        </section>
      </div>

      <section className={styles.card}>
        <h2 className={styles.cardTitle}>{t("bookings.detail.passengersTitle")} ({formatNumber(booking.passengers?.length || 0, lang)})</h2>
        {booking.passengers && booking.passengers.length > 0 ? (
          <table className={styles.table}>
            <thead>
              <tr>
                <th>{t("bookings.new.colSeat")}</th><th>{t("bookings.new.colName")}</th><th>{t("bookings.new.colId")}</th><th>{t("bookings.new.colAge")}</th><th>{t("bookings.new.colSpecial")}</th>
              </tr>
            </thead>
            <tbody>
              {booking.passengers.map((p) => (
                <tr key={p.id}>
                  <td className={styles.seatCell}>{p.seatNumber ? `#${p.seatNumber}` : "—"}</td>
                  <td className={styles.passengerName}>{p.passengerName}</td>
                  <td>{p.idNumber || "—"}</td>
                  <td>{p.age || "—"}</td>
                  <td>{p.specialRequirements || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className={styles.emptyText}>{t("bookings.detail.noPassengers")}</p>
        )}
      </section>

      <section className={styles.card}>
        <h2 className={styles.cardTitle}>{t("bookings.detail.paymentTitle")}</h2>
        <div className={styles.paymentGrid}>
          <div className={styles.paymentItem}>
            <span className={styles.paymentLabel}>{t("bookings.detail.quotationTotal")}</span>
            <span className={styles.paymentValue}>{formatCurrency(booking.totalAmount, lang)}</span>
            {booking.quotationAmount != null && booking.quotationAmount !== booking.totalAmount && (
              <span style={{ fontSize: 11, color: '#6b7280' }}>{t("bookings.detail.quoted")} {formatCurrency(booking.quotationAmount, lang)}</span>
            )}
          </div>
          <div className={styles.paymentItem}>
            <span className={styles.paymentLabel}>{t("bookings.detail.paidLabel")}</span>
            <span className={styles.paymentValue}>{formatCurrency(booking.paidAmount, lang)}</span>
          </div>
          <div className={`${styles.paymentItem} ${styles.paymentBalance}`}>
            <span className={styles.paymentLabel}>{t("bookings.detail.balanceLabel")}</span>
            <span className={styles.paymentValue}>{formatCurrency(booking.balance, lang)}</span>
          </div>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginTop: 12 }}>
          <div className={styles.detailRow} style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 4 }}>
            <span className={styles.detailLabel}>{t("bookings.detail.invoiceRef")}</span>
            <span className={styles.detailValue}><FileText size={12} /> {booking.invoiceReference || t("bookings.detail.noInvoice")}</span>
          </div>
          <div className={styles.detailRow} style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 4 }}>
            <span className={styles.detailLabel}>{t("bookings.detail.paymentStatus")}</span>
            <span className={styles.statusBadge} style={statusStyle(PAYMENT_COLORS, booking.paymentStatus)}>{booking.paymentStatus}</span>
          </div>
        </div>
        {booking.notes && (
          <div className={styles.notes}>
            <span className={styles.detailLabel}>{t("bookings.detail.notesLabel")}</span>
            <p className={styles.notesText}>{booking.notes}</p>
          </div>
        )}
        {booking.cancelReason && (
          <div className={`${styles.notes} ${styles.cancelNote}`}>
            <span className={styles.detailLabel}>{t("bookings.detail.cancelReasonLabel")}</span>
            <p className={styles.notesText}>{booking.cancelReason}</p>
          </div>
        )}
        {booking.rejectionReason && booking.rejectionReason !== booking.cancelReason && (
          <div className={`${styles.notes} ${styles.cancelNote}`}>
            <span className={styles.detailLabel}>{t("bookings.detail.rejectionLabel")}</span>
            <p className={styles.notesText}>{booking.rejectionReason}</p>
          </div>
        )}
      </section>

      {/* Status timeline — Phase 7.6 */}
      <section className={styles.card}>
        <h2 className={styles.cardTitle}><History size={14} /> {t("bookings.detail.timelineTitle")}</h2>
        {historyLoading ? (
          <p className={styles.emptyText}>{t("bookings.detail.loadingTimeline")}</p>
        ) : history.length === 0 ? (
          <p className={styles.emptyText}>{t("bookings.detail.noHistory")}</p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {history.map((h, idx) => (
              <div key={h.id} style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
                  <div style={{ width: 10, height: 10, borderRadius: 999, background: STATUS_COLORS[h.toStatus] || '#6b7280', marginTop: 4 }} />
                  {idx < history.length - 1 && <div style={{ width: 2, flex: 1, minHeight: 18, background: '#e5e7eb' }} />}
                </div>
                <div style={{ flex: 1, paddingBottom: 8 }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                    <span className={styles.statusBadge} style={statusStyle(STATUS_COLORS, h.fromStatus || '—')}>{h.fromStatus ? h.fromStatus.replace('_', ' ') : '—'}</span>
                    <span style={{ color: '#9ca3af' }}>→</span>
                    <span className={styles.statusBadge} style={statusStyle(STATUS_COLORS, h.toStatus)}>{h.toStatus.replace('_', ' ')}</span>
                    <span style={{ fontSize: 12, color: '#6b7280' }}>{formatDate(h.changedAt, lang)}</span>
                    {h.changedByName && <span style={{ fontSize: 12, color: '#374151', fontWeight: 600 }}>{t("bookings.detail.by")} {h.changedByName}</span>}
                  </div>
                  {h.notes && <p style={{ margin: '4px 0 0', fontSize: 12.5, color: '#4b5563', background: '#f9fafb', padding: '4px 8px', borderRadius: 6 }}>{h.notes}</p>}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className={styles.card}>
        <div className={styles.commHeader}>
          <div>
            <h2 className={styles.cardTitle}><Send size={14} /> {t("bookings.detail.commTitle")}</h2>
            <p className={styles.commSub}>{t("bookings.detail.commSubA")}{booking.customer.email || t("bookings.detail.theCustomer")} {t("bookings.detail.commSubB")} {booking.customer.email || "—"}</p>
          </div>
          <div className={styles.commActions}>
            <button className={styles.actionBtn} onClick={() => sendManual("confirmation")} disabled={!!sendingType}>
              <MailCheck size={13} /> {sendingType === "confirmation" ? t("bookings.detail.sending") : t("bookings.detail.resendConfirm")}
            </button>
            <button className={styles.actionBtn} onClick={() => sendManual("receipt")} disabled={!!sendingType}>
              <Mail size={13} /> {sendingType === "receipt" ? t("bookings.detail.sending") : t("bookings.detail.sendReceipt")}
            </button>
            <button className={styles.actionBtn} onClick={() => sendManual("reminder")} disabled={!!sendingType}>
              <Send size={13} /> {sendingType === "reminder" ? t("bookings.detail.sending") : t("bookings.detail.sendReminder")}
            </button>
            <button className={styles.actionBtn} onClick={sendManualDelay} disabled={!!sendingType}>
              <Clock size={13} /> {sendingType === "delay_alert" ? t("bookings.detail.sending") : t("bookings.detail.sendDelay")}
            </button>
          </div>
        </div>

        {commLoading ? (
          <p className={styles.emptyText}>{t("bookings.detail.loadingComm")}</p>
        ) : communications.length === 0 ? (
          <p className={styles.emptyText}>{t("bookings.detail.noComm")}</p>
        ) : (
          <table className={styles.table}>
            <thead>
              <tr>
                <th>{t("bookings.detail.colType")}</th><th>{t("bookings.detail.colTo")}</th><th>{t("bookings.detail.colSubject")}</th><th>{t("bookings.detail.colStatus")}</th><th>{t("bookings.detail.colSentAt")}</th>
              </tr>
            </thead>
            <tbody>
              {communications.map((c) => (
                <tr key={c.id}>
                  <td className={styles.commType}>{t(COMM_TYPE_KEYS[c.type] || c.type)}</td>
                  <td>{c.recipientEmail}</td>
                  <td className={styles.commSubject}>
                    {c.subject}
                    {c.status === "failed" && c.errorMessage && (
                      <span className={styles.commError}>{c.errorMessage}</span>
                    )}
                  </td>
                  <td>
                    <span className={`${styles.commStatus} ${styles[c.status]}`}>
                      {c.status === "sent" ? <MailCheck size={12} /> : <MailX size={12} />} {c.status}
                    </span>
                  </td>
                  <td className={styles.commDate}>{formatDate(c.createdAt, lang)} {new Date(c.createdAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {cancelOpen && (
        <div className={styles.modalOverlay} onClick={() => setCancelOpen(false)}>
          <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
            <div className={styles.modalHead}>
              <h2>{t("bookings.detail.cancelTitle")}</h2>
              <button className={styles.iconBtn} onClick={() => setCancelOpen(false)}><X size={16} /></button>
            </div>
            <p className={styles.modalText}>{t("bookings.detail.cancelTextA")}<span className={styles.monoInline}>{booking.bookingReference}</span>{t("bookings.detail.cancelTextB")}</p>
            <div className={styles.field}>
              <label>{t("bookings.detail.reasonLabel")}</label>
              <textarea rows={4} value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} placeholder={t("bookings.detail.cancelReasonPh")} autoFocus />
            </div>
            {actionError && <div className={styles.error}>{actionError}</div>}
            <div className={styles.formActions}>
              <button type="button" className={styles.cancelBtn} onClick={() => setCancelOpen(false)}>{t("bookings.detail.keepBooking")}</button>
              <button type="button" className={`${styles.primaryBtn} ${styles.dangerPrimary}`} onClick={submitCancel} disabled={acting}>
                {acting ? t("bookings.detail.cancelling") : t("bookings.detail.cancelTitle")}
              </button>
            </div>
          </div>
        </div>
      )}

      {rejectOpen && (
        <div className={styles.modalOverlay} onClick={() => setRejectOpen(false)}>
          <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
            <div className={styles.modalHead}>
              <h2><AlertTriangle size={16} style={{ color: '#dc2626' }} /> {t("bookings.detail.rejectTitle")}</h2>
              <button className={styles.iconBtn} onClick={() => setRejectOpen(false)}><X size={16} /></button>
            </div>
            <p className={styles.modalText}>{t("bookings.detail.rejectTextA")}<span className={styles.monoInline}>{booking.bookingReference}</span>{t("bookings.detail.rejectTextB")}<strong>{t("bookings.detail.required")}</strong>{t("bookings.detail.rejectTextC")}</p>
            <div className={styles.field}>
              <label>{t("bookings.detail.rejectReasonLabel")}</label>
              <textarea rows={4} value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder={t("bookings.detail.rejectReasonPh")} autoFocus />
            </div>
            {actionError && <div className={styles.error}>{actionError}</div>}
            <div className={styles.formActions}>
              <button type="button" className={styles.cancelBtn} onClick={() => setRejectOpen(false)}>{t("bookings.detail.keepPending")}</button>
              <button type="button" className={`${styles.primaryBtn} ${styles.dangerPrimary}`} onClick={submitReject} disabled={acting || !rejectReason.trim()}>
                {acting ? t("bookings.detail.rejecting") : t("bookings.detail.rejectTitle")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
