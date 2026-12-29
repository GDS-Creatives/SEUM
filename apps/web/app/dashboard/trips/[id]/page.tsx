"use client";

import { useState, useEffect } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, FileText, UserPlus, Trash2, Play, CheckCircle, XCircle, AlertTriangle, UserCheck, Route, Users, Plane, Hotel, Printer, X, Pencil, Bus, Plus, ClipboardList, Download, MessageSquare } from "lucide-react";
import TripTimeline from "@/components/TripTimeline";
import ProgressRing from "@/components/ProgressRing";
import BulkAssignModal from "@/components/BulkAssignModal";
import VehicleManifestModal from "./VehicleManifestModal";
import PartnerAssignModal from "./PartnerAssignModal";
import { useSocketEvent } from "@/components/SocketProvider";
import { useLanguage, formatDate, formatDateTime, formatNumber, formatCurrency } from "@/lib/i18n";
import { api } from "@/services/api";
import { takeTripScheduleWarnings } from "@/lib/tripScheduleWarnings";
import { takeTripInvoiceSync, type TripInvoiceSyncFlash } from "@/lib/tripInvoiceSync";
import styles from "./page.module.css";
import "./print.css";

const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000/api/v1";

const LEG_STATUS_KEY: Record<string, string> = {
  scheduled: "trips.dispatch.statusScheduled",
  assigned: "trips.dispatch.statusAssigned",
  en_route: "trips.dispatch.statusEnRoute",
  at_pickup: "trips.dispatch.statusAtPickup",
  picked_up: "trips.dispatch.statusPickedUp",
  completed: "trips.dispatch.statusCompleted",
  cancelled: "trips.dispatch.statusCancelled",
  delayed: "trips.dispatch.statusDelayed",
};

function legRouteType(leg: any): string {
  return String(leg?.routeType || leg?.legType || "").toLowerCase();
}

function dateTimeLocalValue(date: any, time: any): string {
  const d = String(date || "").slice(0, 10);
  const tm = String(time || "").slice(0, 5);
  return /^\d{4}-\d{2}-\d{2}$/.test(d) && /^\d{2}:\d{2}$/.test(tm) ? `${d}T${tm}` : "";
}

function isoToLocalInput(value: any): string {
  if (!value) return "";
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
}

function findFlightForLeg(leg: any, flights: any[]): any | null {
  const list = Array.isArray(flights) ? flights : [];
  const norm = (value: any) => String(value ?? "").trim().toLowerCase();
  const srcId = String(leg?.srcId || "");
  if (srcId.startsWith("flight:")) {
    const key = srcId.slice("flight:".length);
    const byKey = list.find((f: any) => f && f._key === key);
    if (byKey) return byKey;
  }
  const parts = String(leg?.autoKey || "").split("|");
  if (parts[0] === "flight" && parts.length >= 6) {
    const [, type, flightNo, date, from, to] = parts;
    const match = list.find((f: any) =>
      f
      && norm(f.flightNo) === norm(flightNo)
      && norm(f.date) === norm(date)
      && norm(f.from) === norm(from)
      && norm(f.to) === norm(to)
      && (!type || !f.flightType || norm(f.flightType) === norm(type))
    );
    if (match) return match;
  }
  const routeType = legRouteType(leg);
  if (leg?.flightNumber) {
    const byNo = list.find((f: any) =>
      f
      && norm(f.flightNo) === norm(leg.flightNumber)
      && (!routeType || !f.flightType || norm(f.flightType) === routeType)
    );
    if (byNo) return byNo;
  }
  const typed = list.filter((f: any) =>
    f && (!routeType || !f.flightType || norm(f.flightType) === routeType)
  );
  return typed.length === 1 ? typed[0] : null;
}

function invoiceSyncMessage(sync: TripInvoiceSyncFlash, t: (key: string) => string): string | null {
  const invoice = sync.invoiceNumber || "—";
  switch (sync.status) {
    case "updated":
      return t("trips.detail.invoiceSyncUpdated").replace("{{invoice}}", invoice);
    case "created":
      return t("trips.detail.invoiceSyncCreated").replace("{{invoice}}", invoice);
    case "credit_note_required":
      return t("trips.detail.invoiceSyncCreditNote").replace("{{invoice}}", invoice);
    case "not_updated":
    case "failed":
      return t("trips.detail.invoiceSyncFailed").replace("{{invoice}}", invoice);
    default:
      return null;
  }
}

function invoiceVatBasisKey(priceIncludesVat: boolean | null | undefined): string {
  if (priceIncludesVat === null || priceIncludesVat === undefined) {
    return "trips.detail.vatCompanyDefault";
  }
  return priceIncludesVat ? "trips.detail.vatIncluded" : "trips.detail.vatAdded";
}

// D23: labels for the per-leg automatic message log.
function legEventLabel(eventType: string | null | undefined, t: (key: string) => string): string {
  switch (eventType) {
    case "assignment_approved":
      return t("legDocuments.eventAssignmentApproved");
    case "time_changed":
      return t("legDocuments.eventTimeChanged");
    case "assignment_changed":
      return t("legDocuments.eventAssignmentChanged");
    case "leg_cancelled":
      return t("legDocuments.eventLegCancelled");
    default:
      return t("legDocuments.eventLegUpdated");
  }
}

function legChannelLabel(channel: string | null | undefined, t: (key: string) => string): string {
  switch (channel) {
    case "in_app":
      return t("legDocuments.channelInApp");
    case "email":
      return t("legDocuments.channelEmail");
    case "log":
      return t("legDocuments.channelLog");
    default:
      return channel || "—";
  }
}

function legRecipientTypeLabel(recipientType: string | null | undefined, t: (key: string) => string): string {
  switch (recipientType) {
    case "driver":
      return t("legDocuments.recipientDriver");
    case "agent":
      return t("legDocuments.recipientAgent");
    default:
      return recipientType || "—";
  }
}

function legMessageStatusLabel(
  status: string | null | undefined,
  attempts: number | null | undefined,
  t: (key: string) => string,
): string {
  if (status === "failed") return t("legDocuments.statusFailed");
  if (status === "pending") return t("legDocuments.statusPending");
  if (Number(attempts || 1) > 1) return t("legDocuments.statusResent");
  return t("legDocuments.statusSent");
}

export default function TripDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { lang, t } = useLanguage();
  const [trip, setTrip] = useState<any>(null);
  const [passengers, setPassengers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState("");
  const [actionError, setActionError] = useState("");
  const [actionErrorAction, setActionErrorAction] = useState("");
  const [passengerName, setPassengerName] = useState("");
  const [passengerContact, setPassengerContact] = useState("");
  const [showDelay, setShowDelay] = useState(false);
  const [delayMinutes, setDelayMinutes] = useState(15);
  const [delayReason, setDelayReason] = useState("");
  const [showCancel, setShowCancel] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [showManifest, setShowManifest] = useState(false);
  const [vehicleSplitLegId, setVehicleSplitLegId] = useState<string | null>(null);
  const [partnerAssignLegId, setPartnerAssignLegId] = useState<string | null>(null);
  const [showBulkAssign, setShowBulkAssign] = useState(false);
  const [showAddExpense, setShowAddExpense] = useState(false);
  const [showClosing, setShowClosing] = useState(false);
  const [expenseForm, setExpenseForm] = useState({
    category: "fuel",
    amount: "",
    description: "",
    date: new Date().toISOString().slice(0, 10),
    legId: "",
    busId: "",
    driverId: "",
  });
  const [expenseLoading, setExpenseLoading] = useState(false);
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [receiptUploadError, setReceiptUploadError] = useState<string | null>(null);
  const [financials, setFinancials] = useState<any>(null);
  const [finLoading, setFinLoading] = useState(false);
  const [error, setError] = useState("");
  const [flightEditLegId, setFlightEditLegId] = useState<string | null>(null);
  const [flightForm, setFlightForm] = useState({ flightNumber: "", flightAirline: "", flightDateTime: "" });
  const [flightSaving, setFlightSaving] = useState(false);
  const [flightError, setFlightError] = useState("");
  const [flightWarnings, setFlightWarnings] = useState<any[]>([]);
  const [invoiceSyncNotice, setInvoiceSyncNotice] = useState<TripInvoiceSyncFlash | null>(null);
  // D14/D16: save as template + confirm checks
  const [showSaveTemplate, setShowSaveTemplate] = useState(false);
  const [templateName, setTemplateName] = useState("");
  const [templateDescription, setTemplateDescription] = useState("");
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [templateSavedNote, setTemplateSavedNote] = useState("");
  const [templateError, setTemplateError] = useState("");
  const [confirmCheck, setConfirmCheck] = useState<null | { ok: boolean; issues: any[] }>(null);
  const [checkingConfirm, setCheckingConfirm] = useState(false);
  const [confirmCheckError, setConfirmCheckError] = useState("");
  // D23: work order / programme confirmation PDFs + per-leg automatic message log
  const [documentLoading, setDocumentLoading] = useState("");
  const [documentErrors, setDocumentErrors] = useState<Record<string, boolean>>({});
  const [programmeDownloadError, setProgrammeDownloadError] = useState(false);
  const [openMessagesLegId, setOpenMessagesLegId] = useState<string | null>(null);
  const [legMessages, setLegMessages] = useState<Record<string, any[]>>({});
  const [legMessagesLoading, setLegMessagesLoading] = useState<string | null>(null);
  const [legMessagesError, setLegMessagesError] = useState<Record<string, boolean>>({});
  const [resendingMessageId, setResendingMessageId] = useState<string | null>(null);
  const [resendError, setResendError] = useState<Record<string, boolean>>({});

  async function downloadWorkOrderPdf(leg: any) {
    const legId = String(leg?.id || "");
    if (!legId) return;
    const key = `work-order:${legId}`;
    setDocumentLoading(key);
    setDocumentErrors((prev) => ({ ...prev, [key]: false }));
    try {
      await api.download(
        `/leg-documents/legs/${legId}/work-order/pdf`,
        `work-order-${leg.legCode || legId.slice(0, 8)}.pdf`,
      );
    } catch {
      setDocumentErrors((prev) => ({ ...prev, [key]: true }));
    } finally {
      setDocumentLoading("");
    }
  }

  async function downloadProgrammeConfirmationPdf() {
    const tripId = String(trip?.id || id);
    setDocumentLoading("programme-confirmation");
    setProgrammeDownloadError(false);
    try {
      await api.download(
        `/leg-documents/trips/${tripId}/programme-confirmation/pdf`,
        `programme-confirmation-${trip?.tripNumber || tripId.slice(0, 8)}.pdf`,
      );
    } catch {
      setProgrammeDownloadError(true);
    } finally {
      setDocumentLoading("");
    }
  }

  async function fetchLegMessages(legId: string) {
    setLegMessagesLoading(legId);
    setLegMessagesError((prev) => ({ ...prev, [legId]: false }));
    try {
      const rows = await api.get<any[]>(`/leg-documents/legs/${legId}/messages`);
      setLegMessages((prev) => ({ ...prev, [legId]: Array.isArray(rows) ? rows : [] }));
    } catch {
      setLegMessagesError((prev) => ({ ...prev, [legId]: true }));
    } finally {
      setLegMessagesLoading((cur) => (cur === legId ? null : cur));
    }
  }

  function toggleLegMessages(legId: string) {
    if (openMessagesLegId === legId) {
      setOpenMessagesLegId(null);
      return;
    }
    setOpenMessagesLegId(legId);
    void fetchLegMessages(legId);
  }

  async function resendLegMessage(legId: string, logId: string) {
    setResendingMessageId(logId);
    setResendError((prev) => ({ ...prev, [logId]: false }));
    try {
      await api.post(`/leg-documents/messages/${logId}/resend`, {});
      await fetchLegMessages(legId);
    } catch {
      setResendError((prev) => ({ ...prev, [logId]: true }));
    } finally {
      setResendingMessageId((cur) => (cur === logId ? null : cur));
    }
  }

  async function runConfirmCheck() {
    setCheckingConfirm(true);
    setConfirmCheckError("");
    try {
      const token = localStorage.getItem("seum_access_token");
      const res = await fetch(`${API}/trip-planning/trips/${id}/confirm-check`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json();
      if (!json.success) {
        setConfirmCheckError(json.error?.message || json.message || t("tripDetails.confirmCheckFailed"));
        return;
      }
      const data = json.data || {};
      setConfirmCheck({ ok: !!data.ok, issues: Array.isArray(data.issues) ? data.issues : [] });
    } catch {
      setConfirmCheckError(t("tripDetails.confirmCheckFailed"));
    } finally {
      setCheckingConfirm(false);
    }
  }

  async function saveAsTemplate() {
    if (!templateName.trim()) {
      setTemplateError(t("tripDetails.templateNameRequired"));
      return;
    }
    setSavingTemplate(true);
    setTemplateError("");
    setTemplateSavedNote("");
    try {
      const token = localStorage.getItem("seum_access_token");
      const res = await fetch(`${API}/trip-templates/from-trip/${trip?.id || id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ name: templateName.trim(), description: templateDescription.trim() || undefined }),
      });
      const json = await res.json();
      if (!json.success) {
        setTemplateError(json.error?.message || json.message || t("tripDetails.saveTemplateFailed"));
        return;
      }
      setTemplateSavedNote(t("tripDetails.templateSaved").replace("{{name}}", json.data?.name || templateName.trim()));
      setShowSaveTemplate(false);
      setTemplateName("");
      setTemplateDescription("");
    } catch {
      setTemplateError(t("tripDetails.saveTemplateFailed"));
    } finally {
      setSavingTemplate(false);
    }
  }

  async function fetchTrip() {
    setLoading(true);
    try {
      const token = localStorage.getItem("seum_access_token");
      let res = await fetch(`${API}/operations/trips/${id}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      let json = await res.json();
      // If the id passed is actually a leg id (not a trip id), resolve it via the leg endpoint
      if (!json.success || !json.data) {
        const legRes = await fetch(`${API}/operations/trip-legs/${id}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const legJson = await legRes.json();
        if (legJson.success && legJson.data?.tripId) {
          router.replace(`/dashboard/trips/${legJson.data.tripId}`);
          return;
        }
      }
      if (json.success) {
        setTrip(json.data.trip || json.data);
        setPassengers(json.data.passengers || []);
        const storedWarnings = takeTripScheduleWarnings(String(id));
        if (storedWarnings.length > 0) setFlightWarnings(storedWarnings);
        const syncNotice = takeTripInvoiceSync(String(id));
        if (syncNotice) setInvoiceSyncNotice(syncNotice);
      } else { setError(json.error?.message || t("trips.detail.notFound")); }
    } catch (err) { setError(t("trips.detail.notFound")); } finally { setLoading(false); }
  }

  useEffect(() => { fetchTrip(); fetchFinancials(); }, [id]);

  // Realtime: listen for leg status changes and update the trip page live
  useSocketEvent<{ tenantId: string; tripId: string; legId?: string; legCode?: string; status: string; delayMinutes?: number; delayReason?: string }>("trip:status_changed", (payload) => {
    if (payload.tripId !== id) return;
    setTrip((prev: any) => {
      if (!prev) return prev;
      if (!prev.legs) return prev;
      return {
        ...prev,
        legs: prev.legs.map((leg: any) => {
          if (leg.id === payload.legId || leg.legCode === payload.legCode) {
            return { ...leg, status: payload.status, ...(payload.delayMinutes !== undefined ? { delayMinutes: payload.delayMinutes } : {}), ...(payload.delayReason !== undefined ? { delayReason: payload.delayReason } : {}) };
          }
          return leg;
        }),
      };
    });
  });

  async function fetchFinancials() {
    setFinLoading(true);
    try {
      const token = localStorage.getItem("seum_access_token");
      const res = await fetch(`${API}/accounting/trip-profitability/${id}/financials`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json();
      if (json.success) setFinancials(json.data);
    } catch {} finally { setFinLoading(false); }
  }

  async function performAction(action: string, body: any) {
    setActionLoading(action);
    setActionError("");
    setActionErrorAction("");
    const fallback = `${t("trips.detail.failedTo")} ${action}`;
    try {
      const token = localStorage.getItem("seum_access_token");
      const res = await fetch(`${API}/operations/trips/${id}/${action}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => null);
      if (!json?.success) {
        setActionError(json?.error?.message || json?.message || fallback);
        setActionErrorAction(action);
        return;
      }
      setShowDelay(false); setShowCancel(false);
      await fetchTrip();
      await fetchFinancials();
    } catch {
      setActionError(fallback);
      setActionErrorAction(action);
    } finally { setActionLoading(""); }
  }

  async function addPassenger() {
    if (!passengerName.trim()) return;
    setActionLoading("addPassenger");
    try {
      const token = localStorage.getItem("seum_access_token");
      const res = await fetch(`${API}/operations/trips/${id}/passengers`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ name: passengerName, contact: passengerContact || undefined }),
      });
      const json = await res.json();
      if (json.success) { setPassengerName(""); setPassengerContact(""); await fetchTrip(); }
      else alert(json.message || t("trips.detail.failedAddPassenger"));
    } catch {} finally { setActionLoading(""); }
  }

  async function removePassenger(pId: string) {
    setActionLoading("removePassenger");
    try {
      const token = localStorage.getItem("seum_access_token");
      await fetch(`${API}/operations/trips/${id}/passengers/${pId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      await fetchTrip();
    } catch {} finally { setActionLoading(""); }
  }

  function openFlightEditor(leg: any) {
    const routeType = legRouteType(leg);
    const flight = findFlightForLeg(leg, trip?.flights || []);
    const flightDateTime = routeType === "departure"
      ? dateTimeLocalValue(flight?.date, flight?.time)
      : (dateTimeLocalValue(flight?.date, flight?.time) || isoToLocalInput(leg?.landingTime));
    setFlightEditLegId(leg.id);
    setFlightError("");
    setFlightForm({
      flightNumber: leg?.flightNumber || flight?.flightNo || "",
      flightAirline: leg?.flightAirline || flight?.airline || "",
      flightDateTime,
    });
  }

  async function saveFlightTime(leg: any) {
    if (!flightForm.flightDateTime) {
      setFlightError(t("trips.detail.flightTimeRequired"));
      return;
    }
    setFlightSaving(true);
    setFlightError("");
    setFlightWarnings([]);
    try {
      const token = localStorage.getItem("seum_access_token");
      const routeType = legRouteType(leg);
      const body: any = {
        flightNumber: flightForm.flightNumber.trim() || null,
        flightAirline: flightForm.flightAirline.trim() || null,
      };
      if (routeType === "departure") body.flightTime = flightForm.flightDateTime;
      else body.landingTime = flightForm.flightDateTime;
      const res = await fetch(`${API}/operations/trip-legs/${leg.id}/flight`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!json.success) {
        setFlightError(json.error?.message || json.message || t("trips.detail.flightUpdateFailed"));
        return;
      }
      const conflicts = Array.isArray(json.data?.scheduleConflicts) ? json.data.scheduleConflicts : [];
      setFlightWarnings(conflicts);
      setFlightEditLegId(null);
      await fetchTrip();
    } catch {
      setFlightError(t("trips.detail.flightUpdateFailed"));
    } finally {
      setFlightSaving(false);
    }
  }

  function scheduleConflictText(conflict: any): string {
    const isDriver = conflict?.code === "driver_clash";
    return t(isDriver ? "trips.detail.driverClash" : "trips.detail.busClash")
      .replace("{{resource}}", String((isDriver ? conflict?.driverName : conflict?.plateNumber) || "—"))
      .replace("{{trip}}", String(conflict?.tripNumber || conflict?.tripId || "—"))
      .replace("{{leg}}", String(conflict?.legCode || conflict?.legId || "—"))
      .replace("{{date}}", String(conflict?.legDate || "—"))
      .replace("{{time}}", String(conflict?.departureTime || "—"))
      .replace("{{from}}", String(conflict?.origin || "—"))
      .replace("{{to}}", String(conflict?.destination || "—"));
  }

  function openAddExpense() {
    const firstLeg = trip?.legs?.[0];
    const firstAssignment = firstLeg?.assignments?.[0];
    setExpenseForm({
      category: "fuel",
      amount: "",
      description: "",
      date: String(trip?.scheduledDate || firstLeg?.legDate || new Date().toISOString()).slice(0, 10),
      legId: firstLeg?.id || "",
      busId: firstAssignment?.busId || "",
      driverId: firstAssignment?.driverId || "",
    });
    setReceiptFile(null);
    setShowAddExpense(true);
  }

  function onExpenseLegChange(legId: string) {
    const leg = trip?.legs?.find((l: any) => l.id === legId);
    const assignment = leg?.assignments?.[0];
    setExpenseForm({
      ...expenseForm,
      legId,
      busId: assignment?.busId || "",
      driverId: assignment?.driverId || "",
      date: leg?.legDate ? String(leg.legDate).slice(0, 10) : expenseForm.date,
    });
  }

  async function addExpense() {
    if (!expenseForm.amount || !expenseForm.description) return;
    setExpenseLoading(true);
    try {
      const token = localStorage.getItem("seum_access_token");
      const res = await fetch(`${API}/accounting/expenses`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          expense_category: expenseForm.category,
          amount: Number(expenseForm.amount),
          description: expenseForm.description,
          date: expenseForm.date,
          trip_id: id,
          leg_id: expenseForm.legId || undefined,
          bus_id: expenseForm.busId || undefined,
          driver_id: expenseForm.driverId || undefined,
        }),
      });
      const json = await res.json();
      if (json.success) {
        if (receiptFile && json.data?.id) {
          const uploadData = new FormData();
          uploadData.append("receipt", receiptFile);
          const receiptRes = await fetch(`${API}/accounting/expenses/${json.data.id}/receipt`, {
            method: "POST",
            headers: { Authorization: `Bearer ${token}` },
            body: uploadData,
          });
          const receiptJson = await receiptRes.json();
          if (!receiptJson.success) {
            setReceiptUploadError(receiptJson.error?.message || "Receipt upload failed");
            setShowAddExpense(true);
            return;
          }
        }
        setExpenseForm({ category: "fuel", amount: "", description: "", date: new Date().toISOString().slice(0, 10), legId: "", busId: "", driverId: "" });
        setReceiptFile(null);
        setReceiptUploadError(null);
        setShowAddExpense(false);
        await fetchFinancials();
      } else {
        alert(json.message || t("trips.detail.failedAddExpense"));
      }
    } catch { alert(t("trips.detail.failedAddExpense")); } finally { setExpenseLoading(false); }
  }

  if (loading) return <div className={styles.page}><p>{t("trips.detail.loading")}</p></div>;
  if (!trip) return <div className={styles.page}><p>{error || t("trips.detail.notFound")}</p></div>;

  const isScheduled = trip.status === "scheduled";
  const isEnRoute = trip.status === "en_route";
  const isCompleted = trip.status === "completed";
  const isCancelled = trip.status === "cancelled";
  const isDelayed = trip.status === "delayed";
  const isClosed = trip.closing_status === "closed";
  const canModify = !isCompleted && !isCancelled && !isClosed;
  const tripLegs = trip.legs || [];
  const allLegsFinished = tripLegs.every((leg: any) => ["completed", "cancelled"].includes(leg.status));
  const openLegs = tripLegs.filter((leg: any) => !["completed", "cancelled"].includes(leg.status));
  const actualPaxComplete = tripLegs
    .filter((leg: any) => leg.status === "completed")
    .every((leg: any) => leg.paxActual !== null && leg.paxActual !== undefined);
  const expenseAssignments = (trip.legs || []).flatMap((leg: any) => leg.assignments || []);
  const expenseBuses = Array.from(new Map(expenseAssignments.filter((a: any) => a.busId).map((a: any) => [a.busId, { id: a.busId, label: a.plateNumber || a.busId }])).values());
  const expenseDrivers = Array.from(new Map(expenseAssignments.filter((a: any) => a.driverId).map((a: any) => [a.driverId, { id: a.driverId, label: a.driverName || a.driverId }])).values());

  return (
    <div className={styles.page}>
      <Link href="/dashboard/trips" className={styles.backLink}>
        <ArrowLeft size={14} /> {t("trips.detail.back")}
      </Link>

      <div className={styles.pageHeader}>
        <h1 className={styles.pageTitle}>
          {trip.tripTitle || trip.routeName ||
t("trips.detail.titleFallback")} <span className={styles.tripId}>#{trip.tripNumber || trip.id?.slice(0, 8)}</span>
        </h1>
        <div className={styles.headerRight}>
          {trip.bookingId && (
            <Link href={`/dashboard/bookings/${trip.bookingId}`} className={styles.editBtn}>
              <FileText size={13} /> {t("bookings.detail.openBooking")}
            </Link>
          )}
          <span className={styles.typeTag}>{trip.tripType === "round" ? t("trips.detail.roundTrip") : t("trips.detail.singleTrip")}</span>
          {canModify && (
            <Link href={`/dashboard/trips/${id}/edit`} className={styles.editBtn}>
              <Pencil size={13} /> {t("trips.detail.editTrip")}
            </Link>
          )}
          <button type="button" className={styles.editBtn} onClick={runConfirmCheck} disabled={checkingConfirm}>
            <ClipboardList size={13} /> {checkingConfirm ? t("tripDetails.checking") : t("tripDetails.checkBeforeConfirm")}
          </button>
          <button
            type="button"
            className={styles.editBtn}
            onClick={downloadProgrammeConfirmationPdf}
            disabled={documentLoading === "programme-confirmation"}
          >
            <Download size={13} />{" "}
            {documentLoading === "programme-confirmation"
              ? t("legDocuments.downloading")
              : t("legDocuments.programmeConfirmationPdf")}
          </button>
          <button
            type="button"
            className={styles.manifestBtn}
            onClick={() => { setShowSaveTemplate((v) => !v); setTemplateError(""); }}
          >
            <FileText size={13} /> {t("tripDetails.saveAsTemplate")}
          </button>
          {trip.tripType === "round" && (
            <button className={styles.manifestBtn} onClick={() => setShowManifest(true)}>
              <Printer size={13} /> {t("trips.detail.printManifest")}
            </button>
          )}
          {(canModify || isCompleted) && (
            <button className={styles.profitBtn} onClick={() => router.push(`/dashboard/accounting/trip-profitability?search=${trip.tripNumber}`)} disabled={isCompleted && !canModify}>
              <FileText size={13} /> {t("trips.detail.headerProfitability")}
            </button>
          )}
          {(canModify || isCompleted) && (
            <button className={styles.expenseBtn} onClick={openAddExpense} disabled={isCompleted && !canModify}>
              <Plus size={13} /> {t("trips.detail.headerAddExpense")}
            </button>
          )}
          {(canModify || isCompleted) && (
            <button className={styles.invoiceBtn} onClick={() => router.push(`/dashboard/accounting/invoices?trip_id=${trip.id}`)} disabled={isCompleted && !canModify}>
              <FileText size={13} /> {t("trips.detail.headerInvoice")}
            </button>
          )}
          <span className={`${styles.statusBadge} ${styles[`status_${trip.status}`]}`}>
            {trip.status.replace("_", " ")}
          </span>
        </div>
      </div>

      {programmeDownloadError && (
        <div className={styles.legDocError} role="alert" style={{ marginBottom: 10 }}>
          {t("legDocuments.downloadFailed")}
        </div>
      )}

      {templateSavedNote && (
        <div className={styles.scheduleWarning} role="status">
          <div className={styles.scheduleWarningTitle}>
            <CheckCircle size={14} /> {templateSavedNote}
          </div>
        </div>
      )}

      {showSaveTemplate && (
        <div className={styles.card} style={{ marginBottom: 12 }}>
          <h3 className={styles.cardTitle}><FileText size={14} /> {t("tripDetails.saveAsTemplate")}</h3>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <input
              aria-label={t("tripDetails.templateName")}
              placeholder={t("tripDetails.templateName")}
              value={templateName}
              onChange={(e) => setTemplateName(e.target.value)}
            />
            <input
              aria-label={t("tripDetails.templateDescription")}
              placeholder={t("tripDetails.templateDescription")}
              value={templateDescription}
              onChange={(e) => setTemplateDescription(e.target.value)}
            />
            {templateError && <div role="alert" style={{ color: "#b91c1c", fontSize: 12 }}>{templateError}</div>}
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button type="button" className={styles.cancelBtn} onClick={() => setShowSaveTemplate(false)} disabled={savingTemplate}>
                {t("common.cancel")}
              </button>
              <button type="button" className={styles.actionBtn} onClick={saveAsTemplate} disabled={savingTemplate}>
                {savingTemplate ? t("common.saving") : t("common.save")}
              </button>
            </div>
          </div>
        </div>
      )}

      {(confirmCheck || confirmCheckError) && (
        <div className={styles.card} style={{ marginBottom: 12 }} role="status">
          <h3 className={styles.cardTitle}><ClipboardList size={14} /> {t("tripDetails.confirmCheckTitle")}</h3>
          {confirmCheckError && <div role="alert" style={{ color: "#b91c1c", fontSize: 12 }}>{confirmCheckError}</div>}
          {confirmCheck && confirmCheck.ok && (
            <div style={{ color: "#047857", fontSize: 12, fontWeight: 600 }}>
              <CheckCircle size={13} style={{ verticalAlign: "-2px", marginInlineEnd: 4 }} />
              {t("tripDetails.confirmCheckOk")}
            </div>
          )}
          {confirmCheck && !confirmCheck.ok && (
            <>
              <p style={{ fontSize: 12, color: "#92400e", margin: "0 0 6px" }}>{t("tripDetails.confirmCheckIssues")}</p>
              <ul style={{ margin: 0, paddingInlineStart: 18, fontSize: 12 }}>
                {confirmCheck.issues.map((issue: any, i: number) => (
                  <li key={i}>
                    {issue.legCode ? <strong>{issue.legCode}: </strong> : null}
                    {issue.message}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}

      {trip.legs && trip.legs.length > 0 && trip.progress && (
        <div className={styles.progressRow}>
          <ProgressRing
            percent={trip.progress.completionPercent || 0}
            label={t("trips.detail.completion")}
            subLabel={trip.progress.completionLabel}
            color="#10b981"
          />
          <ProgressRing
            percent={trip.progress.assignmentPercent || 0}
            label={t("trips.detail.assignment")}
            subLabel={trip.progress.assignmentLabel}
            color="#2563eb"
          />
        </div>
      )}

      <div className={styles.contentGrid}>
        <div className={styles.column}>
          {flightWarnings.length > 0 && (
            <div className={styles.scheduleWarning} role="alert">
              <div className={styles.scheduleWarningTitle}>
                <AlertTriangle size={14} /> {t("trips.detail.scheduleClashTitle")}
              </div>
              <ul className={styles.scheduleWarningList}>
                {flightWarnings.map((conflict: any, i: number) => (
                  <li key={`${conflict?.code || "clash"}-${conflict?.legId || i}-${i}`}>
                    {scheduleConflictText(conflict)}
                  </li>
                ))}
              </ul>
              <button
                type="button"
                className={styles.scheduleWarningDismiss}
                onClick={() => setFlightWarnings([])}
              >
                {t("trips.detail.dismissWarning")}
              </button>
            </div>
          )}
          {invoiceSyncNotice && invoiceSyncMessage(invoiceSyncNotice, t) && (
            <div
              className={styles.scheduleWarning}
              role={invoiceSyncNotice.status === "credit_note_required" || invoiceSyncNotice.status === "failed" || invoiceSyncNotice.status === "not_updated" ? "alert" : "status"}
            >
              <div className={styles.scheduleWarningTitle}>
                <FileText size={14} /> {invoiceSyncMessage(invoiceSyncNotice, t)}
              </div>
              <button
                type="button"
                className={styles.scheduleWarningDismiss}
                onClick={() => setInvoiceSyncNotice(null)}
              >
                {t("trips.detail.dismissWarning")}
              </button>
            </div>
          )}
          {trip.legs && trip.legs.length > 0 && (
            <div className={styles.card}>
              <div className={styles.cardTitleRow}>
                <h3 className={styles.cardTitle}><Route size={14} /> {t("trips.detail.legsTitle")}</h3>
                {canModify && (
                  <button className={styles.bulkBtn} onClick={() => setShowBulkAssign(true)}>
                    <Bus size={12} /> {t("trips.detail.bulkAssign")}
                  </button>
                )}
              </div>
              <div className={styles.legsTimeline}>
                {trip.legs.map((leg: any, idx: number) => (
                  <div key={leg.id || idx} className={styles.legItem}>
                    <div className={styles.legMarker}>
                      <span>{idx + 1}</span>
                      {idx < trip.legs.length - 1 && <div className={styles.legLine} />}
                    </div>
                    <div className={styles.legContent}>
                      <div className={styles.legPath}>
                        {leg.legCode || `${trip.tripNumber || ""}-S${leg.legNo || idx + 1}`} · {leg.origin} → {leg.destination}{leg.hotel ? ` · ${leg.hotel}` : ""}
                        {leg.status && <span className={styles.legStatus}>{t(LEG_STATUS_KEY[leg.status] || leg.status)}</span>}
                      </div>
                      <div className={styles.legMeta}>
                        {formatDate(leg.legDate, lang)}
                        {leg.departureTime && <> · {t("trips.detail.dep")} {leg.departureTime.slice(0, 5)}</>}
                        {leg.arrivalTime && <> · {t("trips.detail.arr")} {leg.arrivalTime.slice(0, 5)}</>}
                        {leg.overnightFlag && <span className={styles.overnightBadge}>{t("trips.detail.overnight")}</span>}
                      </div>
                      <div className={styles.legAssignLine}>
                        {(leg.assignments || []).length === 0 ? (
                          <span className={styles.legDispatchLink} onClick={() => router.push(`/dashboard/trips/dispatch?tripId=${trip.id}&legId=${leg.id}`)} role="button" tabIndex={0}>
                            {t("trips.detail.dispatchLink")}
                          </span>
                        ) : (
                          (leg.assignments || []).map((a: any) => (
                            <span key={a.id} className={styles.legAssignChip}>
                              {a.isPartner && (
                                <span className={styles.partnerTag}>{t("trips.detail.partnerBadge")}</span>
                              )}
                              {a.plateNumber || "—"}{a.driverName ? ` · ${a.driverName}` : ""}
                              {a.isPartner && a.partnerCost != null
                                ? ` · ${formatCurrency(Number(a.partnerCost), lang)}`
                                : ""}
                            </span>
                          ))
                        )}
                        {(leg.assignments || []).length > 0 && (
                          <button
                            type="button"
                            className={styles.splitPassengersBtn}
                            onClick={() => setVehicleSplitLegId(leg.id)}
                          >
                            <ClipboardList size={11} /> {t("trips.detail.splitPassengers")}
                          </button>
                        )}
                        {canModify && (
                          <button
                            type="button"
                            className={styles.splitPassengersBtn}
                            onClick={() => setPartnerAssignLegId(leg.id)}
                          >
                            <Bus size={11} /> {t("trips.detail.assignPartner")}
                          </button>
                        )}
                        <span className={styles.legPaxInfo}>
                          {t("trips.detail.paxPlanned")}: {leg.paxPlanned ?? leg.passengerCount ?? 0}
                          {leg.paxActual != null ? ` · ${t("trips.detail.paxActual")}: ${leg.paxActual}` : ""}
                        </span>
                      </div>
                      {(() => {
                        const reqs = Array.isArray(leg.vehicleRequirements) ? leg.vehicleRequirements : [];
                        const stops = Array.isArray(leg.stops) ? leg.stops : [];
                        const reqText = reqs.map((r: any) => `${r.count} ${r.vehicleType}`).join(" + ");
                        const hasExtras = reqText || leg.luggage || leg.specialRequests || leg.flightTerminal
                          || leg.pickupPoint || leg.pickupMapLink || stops.length > 0;
                        if (!hasExtras) return null;
                        return (
                          <div style={{ marginTop: 6, fontSize: 11, color: "var(--color-text-secondary)", display: "flex", flexDirection: "column", gap: 3 }}>
                            {reqText && (
                              <div><strong>{t("tripDetails.vehicleRequirements")}:</strong> {reqText}</div>
                            )}
                            {leg.flightTerminal && (
                              <div><strong>{t("tripDetails.flightTerminal")}:</strong> {leg.flightTerminal}</div>
                            )}
                            {leg.luggage && (
                              <div><strong>{t("tripDetails.luggage")}:</strong> {leg.luggage}</div>
                            )}
                            {leg.specialRequests && (
                              <div><strong>{t("tripDetails.specialRequests")}:</strong> {leg.specialRequests}</div>
                            )}
                            {leg.pickupPoint && (
                              <div><strong>{t("tripDetails.pickupPoint")}:</strong> {leg.pickupPoint}</div>
                            )}
                            {leg.pickupMapLink && (
                              <div>
                                <strong>{t("tripDetails.pickupMapLink")}:</strong>{" "}
                                <a href={leg.pickupMapLink} target="_blank" rel="noreferrer" style={{ color: "var(--color-primary)", textDecoration: "underline" }}>
                                  {t("tripDetails.openMap")}
                                </a>
                              </div>
                            )}
                            {stops.length > 0 && (
                              <div>
                                <strong>{t("tripDetails.stops")}:</strong>
                                <ol style={{ margin: "2px 0 0", paddingInlineStart: 18 }}>
                                  {stops.map((s: any, si: number) => (
                                    <li key={si}>
                                      {s.name}
                                      {s.time ? ` · ${s.time}` : ""}
                                      {s.address ? ` · ${s.address}` : ""}
                                      {s.notes ? ` — ${s.notes}` : ""}
                                    </li>
                                  ))}
                                </ol>
                              </div>
                            )}
                          </div>
                        );
                      })()}
                      {canModify && (legRouteType(leg) === "arrival" || legRouteType(leg) === "departure") && (
                        <div className={styles.legFlightBlock}>
                          {flightEditLegId !== leg.id ? (
                            <button
                              type="button"
                              className={styles.legFlightBtn}
                              onClick={() => openFlightEditor(leg)}
                            >
                              <Plane size={11} /> {t("trips.detail.updateFlight")}
                            </button>
                          ) : (
                            <div className={styles.legFlightForm}>
                              <label className={styles.legFlightLabel}>
                                <span>{legRouteType(leg) === "departure" ? t("trips.detail.flightDepartureTime") : t("trips.detail.flightLandingTime")}</span>
                                <input
                                  type="datetime-local"
                                  value={flightForm.flightDateTime}
                                  onChange={(e) => setFlightForm({ ...flightForm, flightDateTime: e.target.value })}
                                  aria-label={legRouteType(leg) === "departure" ? t("trips.detail.flightDepartureTime") : t("trips.detail.flightLandingTime")}
                                />
                              </label>
                              <label className={styles.legFlightLabel}>
                                <span>{t("trips.detail.flightNo")}</span>
                                <input
                                  type="text"
                                  value={flightForm.flightNumber}
                                  onChange={(e) => setFlightForm({ ...flightForm, flightNumber: e.target.value })}
                                  placeholder={t("trips.detail.flightNo")}
                                  aria-label={t("trips.detail.flightNo")}
                                />
                              </label>
                              <label className={styles.legFlightLabel}>
                                <span>{t("trips.detail.flightAirline")}</span>
                                <input
                                  type="text"
                                  value={flightForm.flightAirline}
                                  onChange={(e) => setFlightForm({ ...flightForm, flightAirline: e.target.value })}
                                  placeholder={t("trips.detail.flightAirline")}
                                  aria-label={t("trips.detail.flightAirline")}
                                />
                              </label>
                              {flightError && <div className={styles.legFlightError} role="alert">{flightError}</div>}
                              <div className={styles.legFlightActions}>
                                <button
                                  type="button"
                                  className={styles.legFlightSave}
                                  onClick={() => saveFlightTime(leg)}
                                  disabled={flightSaving}
                                >
                                  {flightSaving ? t("trips.detail.savingFlightTime") : t("trips.detail.saveFlightTime")}
                                </button>
                                <button
                                  type="button"
                                  className={styles.cancelBtn}
                                  onClick={() => { setFlightEditLegId(null); setFlightError(""); }}
                                  disabled={flightSaving}
                                >
                                  {t("common.cancel")}
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                      <div className={styles.legDocActions}>
                        <button
                          type="button"
                          className={styles.legDocBtn}
                          onClick={() => downloadWorkOrderPdf(leg)}
                          disabled={documentLoading === `work-order:${leg.id}`}
                        >
                          <Download size={11} />{" "}
                          {documentLoading === `work-order:${leg.id}`
                            ? t("legDocuments.downloading")
                            : t("legDocuments.workOrderPdf")}
                        </button>
                        <button
                          type="button"
                          className={`${styles.legDocBtn} ${openMessagesLegId === leg.id ? styles.legDocBtnActive : ""}`}
                          onClick={() => toggleLegMessages(String(leg.id))}
                          aria-expanded={openMessagesLegId === leg.id}
                        >
                          <MessageSquare size={11} />{" "}
                          {openMessagesLegId === leg.id
                            ? t("legDocuments.hideMessages")
                            : t("legDocuments.messagesButton")}
                        </button>
                        {documentErrors[`work-order:${leg.id}`] && (
                          <span className={styles.legDocError} role="alert">{t("legDocuments.downloadFailed")}</span>
                        )}
                      </div>
                      {openMessagesLegId === leg.id && (
                        <div
                          className={styles.legMessagesPanel}
                          role="region"
                          aria-label={t("legDocuments.messagesTitle")}
                          data-testid={`leg-messages-${leg.id}`}
                        >
                          <h4 className={styles.legMessagesTitle}>
                            <MessageSquare size={12} /> {t("legDocuments.messagesTitle")}
                          </h4>
                          {legMessagesLoading === leg.id ? (
                            <div className={styles.legMessagesEmpty}>{t("legDocuments.messagesLoading")}</div>
                          ) : legMessagesError[String(leg.id)] ? (
                            <div className={styles.legDocError} role="alert">{t("legDocuments.messagesLoadFailed")}</div>
                          ) : (legMessages[String(leg.id)] || []).length === 0 ? (
                            <div className={styles.legMessagesEmpty}>{t("legDocuments.noMessages")}</div>
                          ) : (
                            <div className={styles.legMessagesScroll}>
                              <table className={styles.legMessagesTable}>
                                <thead>
                                  <tr>
                                    <th>{t("legDocuments.event")}</th>
                                    <th>{t("legDocuments.recipient")}</th>
                                    <th>{t("legDocuments.channel")}</th>
                                    <th>{t("legDocuments.status")}</th>
                                    <th>{t("legDocuments.versionLabel")}</th>
                                    <th>{t("legDocuments.sentAt")}</th>
                                    <th>{t("legDocuments.error")}</th>
                                    <th>{t("common.actions")}</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {(legMessages[String(leg.id)] || []).map((msg: any) => (
                                    <tr key={msg.id} data-testid={`leg-message-row-${msg.id}`}>
                                      <td>{legEventLabel(msg.eventType, t)}</td>
                                      <td>
                                        <span className={styles.legMessageRecipientType}>
                                          {legRecipientTypeLabel(msg.recipientType, t)}
                                        </span>{" "}
                                        <span>{msg.recipientName || msg.recipientKey || "—"}</span>
                                        {msg.recipientName && msg.recipientKey && msg.recipientName !== msg.recipientKey && (
                                          <div className={styles.legMessageKey}>{msg.recipientKey}</div>
                                        )}
                                      </td>
                                      <td>{legChannelLabel(msg.channel, t)}</td>
                                      <td>
                                        <span
                                          className={`${styles.legMessageStatus} ${
                                            msg.status === "failed"
                                              ? styles.legMessageStatusFailed
                                              : styles.legMessageStatusSent
                                          }`}
                                        >
                                          {legMessageStatusLabel(msg.status, msg.attempts, t)}
                                        </span>
                                        {Number(msg.attempts || 1) > 1 && (
                                          <div className={styles.legMessageAttempts}>
                                            {t("legDocuments.attemptsCount").replace("{count}", String(msg.attempts))}
                                          </div>
                                        )}
                                      </td>
                                      <td>
                                        {msg.documentVersion != null
                                          ? t("legDocuments.version").replace("{version}", String(msg.documentVersion))
                                          : "—"}
                                      </td>
                                      <td>{msg.createdAt ? formatDateTime(msg.createdAt, lang) : "—"}</td>
                                      <td>
                                        {msg.error ? (
                                          <span className={styles.legDocError}>{msg.error}</span>
                                        ) : (
                                          "—"
                                        )}
                                      </td>
                                      <td>
                                        {msg.status === "failed" ? (
                                          <>
                                            <button
                                              type="button"
                                              className={styles.legResendBtn}
                                              onClick={() => resendLegMessage(String(leg.id), String(msg.id))}
                                              disabled={resendingMessageId === msg.id}
                                            >
                                              {resendingMessageId === msg.id
                                                ? t("legDocuments.resending")
                                                : t("legDocuments.resend")}
                                            </button>
                                            {resendError[String(msg.id)] && (
                                              <div className={styles.legDocError} role="alert">
                                                {t("legDocuments.resendFailed")}
                                              </div>
                                            )}
                                          </>
                                        ) : (
                                          "—"
                                        )}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {(trip.groupLeader || trip.groupNo || trip.noOfPax != null || trip.agent || trip.agentId) && (
            <div className={styles.card}>
              <h3 className={styles.cardTitle}><Users size={14} /> {t("trips.detail.manifest")}</h3>
              {trip.tripTitle && <div className={styles.detailRow}><span className={styles.detailLabel}>{t("trips.detail.title")}</span><span>{trip.tripTitle}</span></div>}
              {trip.groupLeader && <div className={styles.detailRow}><span className={styles.detailLabel}>{t("trips.detail.groupLeader")}</span><span>{trip.groupLeader}{trip.groupLeaderNo ? ` (${trip.groupLeaderNo})` : ""}</span></div>}
              {trip.nationality && <div className={styles.detailRow}><span className={styles.detailLabel}>{t("trips.detail.nationality")}</span><span>{trip.nationality}</span></div>}
              {(trip.agent || trip.agentId) && (
                <div className={styles.detailRow}>
                  <span className={styles.detailLabel}>{t("trips.detail.agent")}</span>
                  <span>
                    {trip.agentId ? (
                      <Link href={`/dashboard/customers/${trip.agentId}`} style={{ color: 'var(--color-primary)', fontWeight: 600, textDecoration: 'underline' }}>
                        {trip.agentCompanyName || trip.agentName || trip.agent}
                      </Link>
                    ) : (
                      trip.agent
                    )}
                    {trip.agentPhone && <span style={{ marginLeft: 6, fontSize: 11, color: 'var(--color-text-tertiary)' }}>{trip.agentPhone}</span>}
                  </span>
                </div>
              )}
              {trip.groupNo && <div className={styles.detailRow}><span className={styles.detailLabel}>{t("trips.detail.groupNo")}</span><span>{trip.groupNo}</span></div>}
              {trip.noOfPax != null && <div className={styles.detailRow}><span className={styles.detailLabel}>{t("trips.detail.noOfPax")}</span><span>{trip.noOfPax}</span></div>}
              {trip.sellingPrice != null && <div className={styles.detailRow}><span className={styles.detailLabel}>{t("trips.detail.sellingPrice")}</span><span>{formatCurrency(Number(trip.sellingPrice), lang)}</span></div>}
              {trip.vehicleType && <div className={styles.detailRow}><span className={styles.detailLabel}>{t("trips.detail.vehicleType")}</span><span>{trip.vehicleType}{trip.vehicleCount ? ` × ${trip.vehicleCount}` : ""}</span></div>}
              {trip.vehicleCount != null && !trip.vehicleType && <div className={styles.detailRow}><span className={styles.detailLabel}>{t("trips.detail.vehicleCount")}</span><span>{trip.vehicleCount}</span></div>}
              {Array.isArray(trip.groups) && trip.groups.length > 0 && (
                <div className={styles.detailRow} style={{ alignItems: "flex-start" }}>
                  <span className={styles.detailLabel}>{t("trips.detail.groupsTitle")}</span>
                  <span>
                    {trip.groups.map((g: any, i: number) => (
                      <span key={i} style={{ display: "block", marginBottom: 4 }}>
                        <strong>{t("trips.new.group")} {i + 1}</strong>
                        {g.groupNo ? ` — ${g.groupNo}` : ""}{g.groupLeader ? ` · ${g.groupLeader}` : ""}{g.nationality ? ` (${g.nationality})` : ""}{g.noOfPax != null ? ` · ${g.noOfPax} ${t("trips.detail.paxShort")}` : ""}
                        {g.nusukInfo?.reference ? <span style={{ display: "block", fontSize: 11, color: "var(--color-text-secondary)" }}>{t("trips.detail.nusukRef")}: {g.nusukInfo.reference}</span> : null}
                      </span>
                    ))}
                  </span>
                </div>
              )}
              {trip.flights?.length > 0 && (
                <div className={styles.detailRow}>
                  <Plane size={13} className={styles.detailIcon} />
                  <div className={styles.subList}>
                    {trip.flights.map((f: any, i: number) => (
                      <span key={i} className={styles.subItem}>
                        {f.flightNo || t("trips.detail.flight")}{f.airline ? ` · ${f.airline}` : ""}{f.from ? ` · ${f.from} → ${f.to || "?"}` : ""}{f.date ? ` · ${f.date}` : ""}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              {trip.hotels?.length > 0 && (
                <div className={styles.detailRow}>
                  <Hotel size={13} className={styles.detailIcon} />
                  <div className={styles.subList}>
                    {trip.hotels.map((h: any, i: number) => (
                      <span key={i} className={styles.subItem}>
                        {h.hotel || t("trips.detail.hotel")}{h.city ? ` · ${h.city}` : ""}{h.from ? ` · ${h.from}${h.to ? ` → ${h.to}` : ""}` : ""}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {trip.agentId && (
            <div className={styles.card} style={{ borderColor: 'var(--color-primary)', borderWidth: 1 }}>
              <h3 className={styles.cardTitle} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <Users size={14} /> {t("trips.detail.linkedAgent")}
                <span style={{ marginLeft: 'auto', fontSize: 10, fontWeight: 400, color: 'var(--color-text-tertiary)', textTransform: 'none', letterSpacing: 0 }}>{t("trips.detail.linkedAgentSub")}</span>
              </h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <Link href={`/dashboard/customers/${trip.agentId}`} style={{ fontSize: 14, fontWeight: 700, color: 'var(--color-primary)', textDecoration: 'underline' }}>
                    {trip.agentCompanyName || trip.agentName || trip.agent || t("trips.detail.viewAgent")}
                </Link>
                {trip.agentName && trip.agentCompanyName && trip.agentName !== trip.agentCompanyName && (
                  <span style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{t("trips.detail.contact")} {trip.agentName}</span>
                )}
                <div style={{ display: 'flex', gap: 12, fontSize: 11, color: 'var(--color-text-tertiary)' }}>
                  {trip.agentPhone && <span>📞 {trip.agentPhone}</span>}
                  {trip.agentEmail && <span>✉️ {trip.agentEmail}</span>}
                </div>
                <Link href={`/dashboard/customers/${trip.agentId}`} style={{ marginTop: 6, display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, fontWeight: 600, color: 'var(--color-primary)', border: '1px solid var(--color-primary)', borderRadius: '9999px', padding: '4px 10px', width: 'fit-content', textDecoration: 'none' }}>
                  {t("trips.detail.openInCustomers")}
                </Link>
              </div>
            </div>
          )}

          {(canModify || isDelayed) && (
            <div className={styles.card}>
              <h3 className={styles.cardTitle}>{t("trips.detail.actions")}</h3>
              <div className={styles.actionRow}>
                {isScheduled && (
                  <button className={styles.actionBtn} onClick={() => performAction("start", {})} disabled={actionLoading === "start"}>
                    <Play size={13} /> {actionLoading === "start" ? t("trips.detail.starting") : t("trips.detail.startTrip")}
                  </button>
                )}
                {isEnRoute && (
                  <button className={`${styles.actionBtn} ${styles.actionDone}`} onClick={() => performAction("complete", {})} disabled={actionLoading === "complete"}>
                    <CheckCircle size={13} /> {actionLoading === "complete" ? t("trips.detail.completing") : t("trips.detail.completeTrip")}
                  </button>
                )}
                {!showDelay && (isScheduled || isEnRoute) && (
                  <button className={`${styles.actionBtn} ${styles.actionWarn}`} onClick={() => setShowDelay(true)} disabled={actionLoading !== ""}>
                    <AlertTriangle size={13} /> {t("trips.detail.delay")}
                  </button>
                )}
                {!showCancel && canModify && (
                  <button className={`${styles.actionBtn} ${styles.actionDanger}`} onClick={() => setShowCancel(true)} disabled={actionLoading !== ""}>
                    <XCircle size={13} /> {t("common.cancel")}
                  </button>
                )}
              </div>

              {actionError && (
                <div className={styles.actionError} role="alert">
                  <div className={styles.actionErrorTitle}>
                    <AlertTriangle size={14} />
                    <span>{actionError}</span>
                  </div>
                  {actionErrorAction === "complete" && openLegs.length > 0 && (
                    <>
                      <div className={styles.actionErrorSubtitle}>{t("trips.detail.openLegsTitle")}</div>
                      <ul className={styles.actionErrorList}>
                        {openLegs.map((leg: any, idx: number) => (
                          <li key={leg.id || idx}>
                            <strong>{leg.legCode || `${trip.tripNumber || ""}-S${leg.legNo || idx + 1}`}</strong>
                            {" · "}{leg.origin} → {leg.destination}
                            {leg.legDate ? ` · ${formatDate(leg.legDate, lang)}` : ""}
                            {leg.status ? ` · ${t(LEG_STATUS_KEY[leg.status] || leg.status)}` : ""}
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                  <button
                    type="button"
                    className={styles.actionErrorDismiss}
                    onClick={() => { setActionError(""); setActionErrorAction(""); }}
                  >
                    {t("trips.detail.dismissWarning")}
                  </button>
                </div>
              )}

              {showDelay && (
                <div className={styles.inlineForm}>
                  <input type="number" min={5} value={delayMinutes} onChange={(e) => setDelayMinutes(Number(e.target.value))} placeholder={t("trips.detail.minutesPh")} />
                  <input type="text" value={delayReason} onChange={(e) => setDelayReason(e.target.value)} placeholder={t("trips.detail.reasonPh")} />
                  <button className={styles.actionBtn} onClick={() => performAction("delay", { delayMinutes, delayReason })} disabled={actionLoading === "delay"}>
                    {actionLoading === "delay" ? t("trips.detail.saving") : t("trips.detail.confirmDelay")}
                  </button>
                  <button className={styles.cancelBtn} onClick={() => setShowDelay(false)}>{t("common.cancel")}</button>
                </div>
              )}

              {showCancel && (
                <div className={styles.inlineForm}>
                  <input type="text" value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} placeholder={t("trips.detail.cancelReasonPh")} />
                  <button className={`${styles.actionBtn} ${styles.actionDanger}`} onClick={() => performAction("cancel", { rejectionReason: cancelReason })} disabled={actionLoading === "cancel"}>
                    {actionLoading === "cancel" ? t("trips.detail.cancelling") : t("trips.detail.confirmCancel")}
                  </button>
                  <button className={styles.cancelBtn} onClick={() => setShowCancel(false)}>{t("common.cancel")}</button>
                </div>
              )}
            </div>
          )}
        </div>

        <div className={styles.column}>
          <div className={styles.card}>
            <h3 className={styles.cardTitle}>{t("trips.detail.statusTimeline")}</h3>
            <TripTimeline
              status={trip.status}
              actualStartTime={trip.actualStartTime}
              actualEndTime={trip.actualEndTime}
              delayMinutes={trip.delayMinutes}
              delayReason={trip.delayReason}
              rejectionReason={trip.rejectionReason}
            />
          </div>

          {financials && (
            <div className={styles.card}>
              <h3 className={styles.cardTitle}>
                <FileText size={14} /> {t("trips.detail.financeTitle")}
              </h3>
              <div className={styles.financeSummary}>
                <div className={styles.finStat}>
                  <div className={styles.finLabel}>
                    {financials.summary.revenueBasis === "expected"
                      ? t("trips.detail.expectedRevenue")
                      : t("trips.detail.postedRevenue")}
                  </div>
                  <div className={styles.finValue}>
                    {formatCurrency(
                      financials.summary.revenueBasis === "expected"
                        ? financials.summary.expectedRevenue
                        : financials.summary.postedRevenue,
                      lang,
                    )}
                  </div>
                </div>
                <div className={styles.finStat}>
                  <div className={styles.finLabel}>
                    {t("trips.detail.vatRate").replace("{{rate}}", String(financials.summary.vatRate ?? 15))}
                  </div>
                  <div className={styles.finValue}>{formatCurrency(financials.summary.vatTotal, lang)}</div>
                </div>
                <div className={styles.finStat}>
                  <div className={styles.finLabel}>{t("trips.detail.paidAmount")}</div>
                  <div className={styles.finValue}>{formatCurrency(financials.summary.totalPaid, lang)}</div>
                </div>
                <div className={styles.finStat}>
                  <div className={styles.finLabel}>{t("trips.detail.balanceDue")}</div>
                  <div className={styles.finValue}>{formatCurrency(financials.summary.balanceDue, lang)}</div>
                </div>
                <div className={styles.finStat}>
                  <div className={styles.finLabel}>{t("trips.detail.postedExpenses")}</div>
                  <div className={styles.finValue}>{formatCurrency(financials.summary.postedExpenses, lang)}</div>
                </div>
                <div className={styles.finStat}>
                  <div className={styles.finLabel}>{t("trips.detail.driverAllowances")}</div>
                  <div className={styles.finValue}>{formatCurrency(financials.summary.totalAllowances, lang)}</div>
                </div>
                <div className={styles.finStat}>
                  <div className={styles.finLabel}>{t("trips.detail.partnerCostSummary")}</div>
                  <div className={styles.finValue}>{formatCurrency(financials.summary.partnerCosts || 0, lang)}</div>
                </div>
                <div className={`${styles.finStat} ${styles.finProfit}`}>
                  <div className={styles.finLabel}>{t("trips.detail.tripProfit")}</div>
                  <div className={styles.finValue}>{formatCurrency(financials.summary.profit, lang)}</div>
                </div>
              </div>

              <div className={styles.financeSection}>
                <h4 className={styles.financeSectionTitle}>{t("trips.detail.invoices")}</h4>
                {financials.invoices.length === 0 ? (
                  <p className={styles.emptyText}>{t("trips.detail.noInvoices")}</p>
                ) : (
                  <table className={styles.finTable}>
                    <thead>
                      <tr>
                        <th>{t("trips.detail.colInvoice")}</th>
                        <th>{t("trips.detail.colStatus")}</th>
                        <th>{t("trips.detail.colVatBasis")}</th>
                        <th>{t("trips.detail.colRevenueExVat")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {financials.invoices.map((inv: any) => {
                        const invBadge = styles.finBadge + " " + styles["finStatus_" + inv.status];
                        return (
                          <tr key={inv.id}>
                            <td>{inv.invoiceNumber}</td>
                            <td>
                              <span className={invBadge}>
                                {inv.posted ? t("trips.detail.posted") : inv.status}
                              </span>
                            </td>
                            <td className={styles.muted}>{t(invoiceVatBasisKey(inv.priceIncludesVat))}</td>
                            <td className={styles.mono}>{formatCurrency(inv.revenueExVat, lang)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>

              <div className={styles.financeSection}>
                <h4 className={styles.financeSectionTitle}>{t("trips.detail.expenses")}</h4>
                {financials.expenses.length === 0 ? (
                  <p className={styles.emptyText}>{t("trips.detail.noExpenses")}</p>
                ) : (
                  <table className={styles.finTable}>
                    <thead>
                      <tr>
                        <th>{t("trips.detail.colDate")}</th>
                        <th>{t("trips.detail.colCategory")}</th>
                        <th>{t("trips.detail.colAmount")}</th>
                        <th>{t("trips.detail.colStatus")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {financials.expenses.map((exp: any) => {
                        const expBadge = styles.finBadge + " " + styles["finStatus_" + exp.status];
                        return (
                          <tr key={exp.id}>
                            <td>{exp.date}</td>
                            <td className={styles.muted}>{exp.expenseCategory}</td>
                            <td className={styles.mono}>{formatCurrency(exp.amount, lang)}</td>
                            <td>
                              <span className={expBadge}>
                                {exp.posted ? t("trips.detail.posted") : exp.status}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
                </div>

                <div className={styles.financeSection}>
                  <h4 className={styles.financeSectionTitle}>{t("trips.detail.driverAllowances")}</h4>
                  {financials.allowances.length === 0 ? (
                    <p className={styles.emptyText}>{t("trips.detail.noAllowances")}</p>
                  ) : (
                    <table className={styles.finTable}>
                      <thead>
                        <tr>
                          <th>{t("trips.detail.colDriver")}</th>
                          <th>{t("trips.detail.colLeg")}</th>
                          <th>{t("trips.detail.colAmount")}</th>
                          <th>{t("trips.detail.colStatus")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {financials.allowances.map((a: any) => {
                          const aBadge = styles.finBadge + " " + styles["finStatus_" + a.status];
                          return (
                            <tr key={a.id}>
                              <td>{a.driverName}</td>
                              <td className={styles.muted}>{a.legCode}</td>
                              <td className={styles.mono}>{a.amount}</td>
                              <td>
                                <span className={aBadge}>{a.posted ? t("trips.detail.posted") : a.status}</span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>

                <div className={styles.financeSection}>
                  <h4 className={styles.financeSectionTitle}>{t("trips.detail.partnerCosts")}</h4>
                  {(!financials.partnerAssignments || financials.partnerAssignments.length === 0) ? (
                    <p className={styles.emptyText}>{t("trips.detail.noPartnerCosts")}</p>
                  ) : (
                    <table className={styles.finTable}>
                      <thead>
                        <tr>
                          <th>{t("trips.detail.colLeg")}</th>
                          <th>{t("trips.detail.colPartnerCompany")}</th>
                          <th>{t("trips.detail.colVehicle")}</th>
                          <th>{t("trips.detail.colDriver")}</th>
                          <th>{t("trips.detail.colAmount")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {financials.partnerAssignments.map((pa: any) => (
                          <tr key={pa.id}>
                            <td className={styles.muted}>{pa.legCode}</td>
                            <td>{pa.partnerCompanyName || "—"}</td>
                            <td>{pa.plateNumber || "—"}</td>
                            <td>{pa.driverName || "—"}</td>
                            <td className={styles.mono}>{formatCurrency(pa.cost, lang)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
          )}

          {financials && isCompleted && (
            <div className={styles.card}>
              <h3 className={styles.cardTitle}>{t("trips.detail.closingChecklist")}</h3>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <span style={{ color: allLegsFinished ? "#10b981" : "#ef4444", fontWeight: 700 }}>{allLegsFinished ? "✓" : "✗"}</span>
                  <span>{t("trips.detail.checklistAllLegsCompleted")}</span>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <span style={{ color: actualPaxComplete ? "#10b981" : "#ef4444", fontWeight: 700 }}>{actualPaxComplete ? "✓" : "✗"}</span>
                  <span>{t("trips.detail.checklistActualPax")}</span>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <span style={{ color: "#10b981", fontWeight: 700 }}>✓</span>
                  <span>{t("trips.detail.checklistNoPendingExpenses")}</span>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <span style={{ color: financials.summary.postedInvoiceCount > 0 ? "#10b981" : "#ef4444", fontWeight: 700 }}>
                    {financials.summary.postedInvoiceCount > 0 ? "✓" : "✗"}
                  </span>
                  <span>{t("trips.detail.checklistInvoiceIssued")}</span>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <span style={{ color: financials.summary.totalAllowances > 0 ? "#10b981" : "#ef4444", fontWeight: 700 }}>
                    {financials.summary.totalAllowances > 0 ? "✓" : "✗"}
                  </span>
                  <span>{t("trips.detail.checklistAllowancesCreated")}</span>
                </div>
                <div style={{ marginTop: 10, fontSize: 11, color: financials.summary.postedInvoiceCount > 0 && financials.summary.totalAllowances > 0 ? "#10b981" : "#ef4444", fontWeight: 600 }}>
                  {financials.summary.postedInvoiceCount > 0 && financials.summary.totalAllowances > 0
                    ? t("trips.detail.checklistAllPass")
                    : t("trips.detail.checklistSomeFail")}
                </div>
                <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
                  {trip.closing_status === "closed" ? (
                    <button
                      onClick={() => {
                        const reason = window.prompt(t("trips.detail.reopenReason"), "");
                        if (!reason || reason.trim().length < 3) {
                          alert(t("trips.detail.reopenReasonInvalid"));
                          return;
                        }
                        fetch(`${API}/operations/trips/${id}/reopen`, {
                          method: "POST",
                          headers: {
                            Authorization: `Bearer ${localStorage.getItem("seum_access_token")}`,
                            "Content-Type": "application/json",
                          },
                          body: JSON.stringify({ reason: reason.trim() }),
                        }).then(async (r) => {
                          if (r.ok) { await fetchTrip(); }
                          else {
                            const json = await r.json().catch(() => null);
                            alert(json?.error?.message || t("trips.detail.reopenReasonInvalid"));
                          }
                        });
                      }}
                      className={styles.actionBtn}
                    >
                      {t("trips.detail.reopenTrip")}
                    </button>
                  ) : (
                    <button
                      onClick={() => {
                        if (confirm(t("trips.detail.closeTrip"))) {
                          fetch(`${API}/operations/trips/${id}/close`, {
                            method: "POST",
                            headers: { Authorization: `Bearer ${localStorage.getItem("seum_access_token")}` },
                          }).then(async (r) => {
                            if (r.ok) { await fetchTrip(); }
                          });
                        }
                      }}
                      disabled={!allLegsFinished || !actualPaxComplete || financials.summary.postedInvoiceCount === 0 || financials.summary.totalAllowances === 0}
                      className={styles.actionBtn}
                    >
                      {t("trips.detail.closeTrip")}
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
          <div className={styles.card}>
            <h3 className={styles.cardTitle}>{t("trips.detail.passengers")} ({passengers.length})</h3>
            {canModify && (
              <div className={styles.addPassenger}>
                <input value={passengerName} onChange={(e) => setPassengerName(e.target.value)} placeholder={t("trips.detail.namePh")} className={styles.pInput} />
                <input value={passengerContact} onChange={(e) => setPassengerContact(e.target.value)} placeholder={t("trips.detail.contactPh")} className={styles.pInput2} />
                <button className={styles.actionBtn} onClick={addPassenger} disabled={actionLoading === "addPassenger" || !passengerName.trim()}>
                  <UserPlus size={13} /> {t("common.add")}
                </button>
              </div>
            )}
            {passengers.length === 0 ? (
              <p className={styles.emptyText}>{t("trips.detail.noPassengers")}</p>
            ) : (
              <table className={styles.passengerTable}>
                <thead>
                  <tr><th>{t("trips.detail.colName")}</th><th>{t("trips.detail.colContact")}</th><th style={{ width: 36 }}></th></tr>
                </thead>
                <tbody>
                  {passengers.map((p: any) => (
                    <tr key={p.id}>
                      <td>{p.name}</td>
                      <td className={styles.muted}>{p.contact || "—"}</td>
                      <td>
                        {canModify && (
                          <button className={styles.iconBtn} onClick={() => removePassenger(p.id)} disabled={actionLoading === "removePassenger"}>
                            <Trash2 size={12} />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>

      {showManifest && (
        <div className={styles.overlay} onClick={() => setShowManifest(false)}>
          <div className={styles.manifestModal} onClick={e => e.stopPropagation()}>
            <div className={styles.manifestToolbar}>
              <h2>{t("trips.detail.manifestTitle")}</h2>
              <button className={styles.manifestClose} onClick={() => setShowManifest(false)}><X size={15} /></button>
            </div>
            <div id="manifest-print" className={styles.manifestSheet}>
              <h2 className={styles.manifestBrand}>{trip.tripTitle || t("trips.detail.manifestBrand")}</h2>
              <p className={styles.manifestSub}>{t("trips.detail.tripTypeLabel")}: {trip.tripType === "round" ? t("trips.detail.roundTrip") : t("trips.detail.singleTrip")} · {t("trips.detail.busLabel")}: {trip.busPlate || "—"} · {t("roles.driver")}: {trip.driverName || "—"}</p>

              <h3 className={styles.manifestSection}>{t("trips.detail.tripInfo")}</h3>
              <table className={styles.manifestTable}>
                <tbody>
                  {[[t("trips.detail.mTripTitle"), trip.tripTitle], [t("trips.detail.mVehicleType"), trip.vehicleType], [t("trips.detail.mGroupLeader"), trip.groupLeader], [t("trips.detail.mGroupLeaderNo"), trip.groupLeaderNo], [t("trips.detail.mNationality"), trip.nationality], [t("trips.detail.mAgent"), trip.agent], [t("trips.detail.mGroupNo"), trip.groupNo], [t("trips.detail.mNoOfPax"), trip.noOfPax != null ? String(trip.noOfPax) : "—"], [t("trips.detail.mSellingPrice"), trip.sellingPrice != null ? formatCurrency(Number(trip.sellingPrice), lang) : null], [t("trips.detail.mRoute"), trip.routeName || "—"]]
                    .filter(([k, v]) => v)
                    .map(([k, v], i) => (
                      <tr key={i}><td>{k}</td><td>{v}</td></tr>
                    ))}
                </tbody>
              </table>

              {trip.legs?.length > 0 && (
                <>
                  <h3 className={styles.manifestSection}>{t("trips.detail.transportRoute")}</h3>
                  <table className={styles.manifestTable}>
                    <thead>
                      <tr><th>#</th><th>{t("common.from")}</th><th>{t("common.to")}</th><th>{t("trips.detail.mDate")}</th><th>{t("trips.detail.mTime")}</th></tr>
                    </thead>
                    <tbody>
                      {trip.legs.map((leg: any, idx: number) => (
                        <tr key={leg.id || idx}>
                          <td>{leg.legCode || `${trip.tripNumber || ""}-S${leg.legNo || idx + 1}`}</td>
                          <td>{leg.origin}</td>
                          <td>{leg.destination}{leg.hotel ? ` (${leg.hotel})` : ""}</td>
                          <td>{leg.legDate}</td>
                          <td>{leg.departureTime?.slice(0, 5) || "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              )}

              {trip.flights?.length > 0 && (
                <>
                  <h3 className={styles.manifestSection}>{t("trips.detail.flightsTitle")}</h3>
                  <table className={styles.manifestTable}>
                    <thead>
                      <tr><th>{t("trips.detail.mFlightNo")}</th><th>{t("trips.detail.mAirline")}</th><th>{t("common.from")}</th><th>{t("common.to")}</th><th>{t("trips.detail.mDate")}</th><th>{t("trips.detail.mTime")}</th></tr>
                    </thead>
                    <tbody>
                      {trip.flights.map((f: any, i: number) => (
                        <tr key={i}><td>{f.flightNo || "—"}</td><td>{f.airline || "—"}</td><td>{f.from || "—"}</td><td>{f.to || "—"}</td><td>{f.date || "—"}</td><td>{f.time?.slice(0, 5) || "—"}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </>
              )}

              {trip.hotels?.length > 0 && (
                <>
                  <h3 className={styles.manifestSection}>{t("trips.detail.hotelsTitle")}</h3>
                  <table className={styles.manifestTable}>
                    <thead>
                      <tr><th>{t("trips.detail.mCity")}</th><th>{t("trips.detail.mHotel")}</th><th>{t("trips.detail.mCheckIn")}</th><th>{t("trips.detail.mCheckOut")}</th></tr>
                    </thead>
                    <tbody>
                      {trip.hotels.map((h: any, i: number) => (
                        <tr key={i}><td>{h.city || "—"}</td><td>{h.hotel || "—"}</td><td>{h.from || "—"}</td><td>{h.to || "—"}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </>
              )}
            </div>
            <div className={styles.manifestActions}>
              <button className={styles.manifestPrintBtn} onClick={() => window.print()}>
                <Printer size={14} /> {t("common.print")}
              </button>
            </div>
          </div>
        </div>
      )}
      {vehicleSplitLegId && (
        <VehicleManifestModal
          legId={vehicleSplitLegId}
          onClose={() => setVehicleSplitLegId(null)}
        />
      )}
      {partnerAssignLegId && (
        <PartnerAssignModal
          leg={trip.legs.find((leg: any) => leg.id === partnerAssignLegId)}
          onClose={() => setPartnerAssignLegId(null)}
          onAssigned={() => {
            fetchTrip();
            fetchFinancials();
          }}
        />
      )}
      {showBulkAssign && trip.legs?.length > 0 && (
        <BulkAssignModal
          open={showBulkAssign}
          onClose={() => setShowBulkAssign(false)}
          tripId={trip.id}
          legs={trip.legs}
          onAssigned={fetchTrip}
        />
      )}

      {showAddExpense && (
        <div className={styles.overlay} onClick={() => setShowAddExpense(false)}>
          <div className={styles.manifestModal} onClick={e => e.stopPropagation()}>
            <div className={styles.manifestToolbar}>
              <h2>{t("trips.detail.headerAddExpense")}</h2>
              <button className={styles.manifestClose} onClick={() => setShowAddExpense(false)}><X size={15} /></button>
            </div>
            <div className={styles.manifestSheet}>
              <form onSubmit={(e) => { e.preventDefault(); addExpense(); }} className={styles.inlineForm}>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10, marginBottom: 12 }}>
                  <div>
                    <label className={styles.detailLabel}>{t("trips.detail.expenseCategory")}</label>
                    <select value={expenseForm.category} onChange={(e) => setExpenseForm({ ...expenseForm, category: e.target.value })} className={styles.inlineFormInput} style={{ width: "100%" }}>
                      {["fuel", "maintenance", "tolls", "parking", "permits", "accommodation", "meals", "driver_allowance", "other"].map((c) => (
                        <option key={c} value={c}>{c.charAt(0).toUpperCase() + c.slice(1).replace("_", " ")}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className={styles.detailLabel}>{t("trips.detail.expenseAmount")}</label>
                    <input type="number" value={expenseForm.amount} onChange={(e) => setExpenseForm({ ...expenseForm, amount: e.target.value })} className={styles.inlineFormInput} />
                  </div>
                  <div>
                    <label className={styles.detailLabel}>{t("trips.detail.expenseDate")}</label>
                    <input type="date" value={expenseForm.date} onChange={(e) => setExpenseForm({ ...expenseForm, date: e.target.value })} className={styles.inlineFormInput} />
                  </div>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10, marginBottom: 12 }}>
                  <div>
                    <label className={styles.detailLabel}>{t("trips.detail.legsTitle")}</label>
                    <select value={expenseForm.legId} onChange={(e) => onExpenseLegChange(e.target.value)} className={styles.inlineFormInput} style={{ width: "100%" }}>
                      <option value="">—</option>
                      {(trip.legs || []).map((leg: any) => (
                        <option key={leg.id} value={leg.id}>{leg.legCode || `S${leg.legNo}`} · {leg.origin} → {leg.destination}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className={styles.detailLabel}>{t("trips.detail.bus")}</label>
                    <select value={expenseForm.busId} onChange={(e) => setExpenseForm({ ...expenseForm, busId: e.target.value })} className={styles.inlineFormInput} style={{ width: "100%" }}>
                      <option value="">—</option>
                      {expenseBuses.map((bus: any) => <option key={bus.id} value={bus.id}>{bus.label}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className={styles.detailLabel}>{t("trips.dispatch.selectDriver")}</label>
                    <select value={expenseForm.driverId} onChange={(e) => setExpenseForm({ ...expenseForm, driverId: e.target.value })} className={styles.inlineFormInput} style={{ width: "100%" }}>
                      <option value="">—</option>
                      {expenseDrivers.map((driver: any) => <option key={driver.id} value={driver.id}>{driver.label}</option>)}
                    </select>
                  </div>
                </div>
                <div style={{ marginBottom: 12 }}>
                  <label className={styles.detailLabel}>{t("trips.detail.expenseReceipt")}</label>
                  <input type="file" accept="image/*,.pdf" onChange={(e) => setReceiptFile(e.target.files?.[0] || null)} className={styles.inlineFormInput} style={{ width: "100%" }} />
                  {receiptUploadError && (
                    <div style={{ marginTop: 4, color: "#ef4444", fontSize: 12 }}>
                      {receiptUploadError}
                    </div>
                  )}
                </div>
                <div style={{ marginBottom: 12 }}>
                  <label className={styles.detailLabel}>{t("trips.detail.expenseDescription")}</label>
                  <input type="text" value={expenseForm.description} onChange={(e) => setExpenseForm({ ...expenseForm, description: e.target.value })} className={styles.inlineFormInput} style={{ width: "100%" }} />
                </div>
                <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                  <button type="button" onClick={() => setShowAddExpense(false)} className={styles.cancelBtn}>{t("common.cancel")}</button>
                  <button type="submit" disabled={expenseLoading} className={styles.actionBtn}>{expenseLoading ? t("trips.detail.saving") : t("common.add")}</button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
