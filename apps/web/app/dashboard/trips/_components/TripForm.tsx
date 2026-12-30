"use client";

import { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Save, Plus, Trash2, Users, Plane, Hotel, FileDown, Printer, RefreshCw, LayoutTemplate, ArrowUp, ArrowDown, MapPin, AlertTriangle } from "lucide-react";
import Link from "next/link";
import { useLanguage, localeOf, formatCurrency } from "@/lib/i18n";
import { COUNTRIES, countryLabel } from "@/lib/countries";
import { CITIES, cityLabel, SAUDI_CITIES } from "@/lib/cities";
import SearchableSelect from "@/components/SearchableSelect";
import { api } from "@/services/api";
import { storeTripScheduleWarnings } from "@/lib/tripScheduleWarnings";
import { storeTripInvoiceSync } from "@/lib/tripInvoiceSync";
import { emptyLeg, sortLegs, mergeAutoLegs, newRowKey, normalizeSource, routeTypeForLeg } from "./tripLegs";
import styles from "./TripForm.module.css";

const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000/api/v1";
const DRAFT_KEY = "seum.trips.new.draft.v1";

function esc(v: any) {
  return String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" } as Record<string, string>)[c] || c);
}

// Trip type is DERIVED from legs: 1 leg = single, 2+ legs = round (client rule).

const VEHICLE_TYPES = ["Bus", "Coaster", "Hiace", "Staria", "GMC", "Sedan"] as const;
const FLIGHT_TYPES = [
  { value: "arrival", label: "Arrival" },
  { value: "departure", label: "Departure" },
] as const;

function emptyFlight() {
  return { _key: newRowKey(), flightNo: "", airline: "", from: "", to: "", date: "", time: "", flightType: "", terminal: "", pax: "" };
}

function emptyGroup() {
  return { groupNo: "", noOfPax: "" };
}

function emptyHotel() {
  return { _key: newRowKey(), city: "", hotel: "", from: "", to: "" };
}

/** D15: full per-leg form draft (mixed vehicle requirements, stops, extras). */
function emptyLegForm(defaults?: { vehicleType?: string; vehicleCount?: string }) {
  return {
    ...emptyLeg(),
    arrivalTime: "",
    paxPlanned: "",
    luggage: "",
    specialRequests: "",
    stops: [] as Array<{ name: string; address: string; notes: string; time: string }>,
    pickupPoint: "",
    pickupMapLink: "",
    flightTerminal: "",
    vehicleRequirements: [
      {
        vehicleType: defaults?.vehicleType || "Bus",
        count: defaults?.vehicleCount ? String(defaults.vehicleCount) : "1",
      },
    ],
  } as any;
}

function stopFromApi(s: any) {
  return {
    name: s?.name || "",
    address: s?.address || "",
    notes: s?.notes || "",
    time: s?.time || "",
  };
}

function legFromApi(l: any, tripDefaults?: { vehicleType?: string; vehicleCount?: any }) {
  const reqs = Array.isArray(l.vehicleRequirements) && l.vehicleRequirements.length > 0
    ? l.vehicleRequirements.map((r: any) => ({
        vehicleType: r.vehicleType || "Bus",
        count: String(r.count ?? 1),
      }))
    : [{
        vehicleType: l.vehicleType || tripDefaults?.vehicleType || "Bus",
        count: String(l.requiredVehicleCount ?? tripDefaults?.vehicleCount ?? 1),
      }];
  return {
    id: l.id || l.legId || undefined,
    status: l.status || "",
    origin: l.origin || "",
    destination: l.destination || "",
    legDate: (l.legDate || "").slice(0, 10),
    departureTime: hhmm(l.departureTime),
    arrivalTime: hhmm(l.arrivalTime),
    overnight: !!l.overnightFlag,
    routeType: l.routeType || "",
    source: normalizeSource(l.source),
    hotel: l.hotel || "",
    srcId: l.srcId || null,
    autoKey: l.autoKey || null,
    autoSig: l.autoSig || null,
    paxPlanned: l.paxPlanned != null ? String(l.paxPlanned) : (l.passengerCount != null ? String(l.passengerCount) : ""),
    luggage: l.luggage || "",
    specialRequests: l.specialRequests || "",
    stops: (Array.isArray(l.stops) ? l.stops : []).map(stopFromApi),
    pickupPoint: l.pickupPoint || "",
    pickupMapLink: l.pickupMapLink || "",
    flightTerminal: l.flightTerminal || "",
    vehicleRequirements: reqs,
    editedManually: !!(l.editedManually || l.edited_manually),
  };
}

function reqSummary(reqs: any[]): string {
  return (reqs || [])
    .filter((r: any) => r && r.vehicleType && Number(r.count) > 0)
    .map((r: any) => `${Number(r.count)} ${r.vehicleType}`)
    .join(" + ");
}

function hhmm(t: any) {
  return typeof t === "string" ? t.slice(0, 5) : "";
}

function asArray(v: any): any[] {
  if (Array.isArray(v)) return v;
  if (typeof v === "string") {
    try { const p = JSON.parse(v); return Array.isArray(p) ? p : []; } catch { return []; }
  }
  return [];
}

/** Map an existing trip (GET /operations/trips/:id) back into the form state. */
function formFromTrip(trip: any) {
  const groups = asArray(trip.groups);
  const flights = asArray(trip.flights);
  const hotels = asArray(trip.hotels);
  const legs = asArray(trip.legs);
  const mappedGroups = groups.length
    ? groups.map((g: any) => ({ groupNo: g.groupNo || g.group_no || "", noOfPax: g.noOfPax ?? g.no_of_pax ?? "" }))
    : (trip.groupNo || trip.noOfPax != null
      ? [{ groupNo: trip.groupNo || "", noOfPax: trip.noOfPax ?? "" }]
      : [emptyGroup()]);
  const tripDefaults = { vehicleType: trip.vehicleType || "", vehicleCount: trip.vehicleCount };
  return {
    notes: trip.notes || "",
    tripTitle: trip.tripTitle || "",
    vehicleType: trip.vehicleType || "",
    vehicleCount: trip.vehicleCount != null ? String(trip.vehicleCount) : "",
    groupLeader: trip.groupLeader || "",
    groupLeaderNo: trip.groupLeaderNo || "",
    nationality: COUNTRIES.some(c => c.en === (trip.nationality || "")) ? trip.nationality : "",
    agent: trip.agent || trip.agentCompanyName || trip.agentName || "",
    agentId: trip.agentId || null,
    nusukGroupNo: trip.nusukInfo?.groupNo || trip.nusukInfo?.nusukGroupNo || "",
    sellingPrice: trip.sellingPrice != null ? String(trip.sellingPrice) : "",
    groups: mappedGroups.map((g: any) => ({ groupNo: g.groupNo, noOfPax: g.noOfPax !== "" && g.noOfPax != null ? String(g.noOfPax) : "" })),
    legs: legs.length
      ? legs.map((l: any) => legFromApi(l, tripDefaults))
      : [emptyLegForm(tripDefaults)],
    flights: flights.map((f: any) => ({
      _key: f._key || newRowKey(),
      flightNo: f.flightNo || "", airline: f.airline || "",
      from: f.from || "", to: f.to || "",
      date: (f.date || "").slice(0, 10), time: hhmm(f.time),
      flightType: f.flightType || "",
      terminal: f.terminal || "",
      pax: f.pax != null ? String(f.pax) : "",
    })),
    hotels: hotels.map((h: any) => ({
      _key: h._key || newRowKey(),
      city: h.city || "", hotel: h.hotel || "",
      from: (h.from || "").slice(0, 10), to: (h.to || "").slice(0, 10),
    })),
  };
}

export default function TripForm({ mode = "create", tripId }: { mode?: "create" | "edit"; tripId?: string }) {
  const router = useRouter();
  const { lang, t } = useLanguage();
  const isEdit = mode === "edit";
  const [agents, setAgents] = useState<any[]>([]);
  const [agentSearch, setAgentSearch] = useState("");
  const [showAgentDropdown, setShowAgentDropdown] = useState(false);
  const [loadingAgents, setLoadingAgents] = useState(false);
  const [loadingData, setLoadingData] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [locked, setLocked] = useState(false);
  const [error, setError] = useState("");
  const [draftNote, setDraftNote] = useState<"" | "saved" | "restored" | "regenerated">("");
  const [arrivalBuffers, setArrivalBuffers] = useState<Record<string, number> | undefined>(undefined);
  const [departureBuffers, setDepartureBuffers] = useState<{ international?: number; domestic?: number } | undefined>(undefined);
  const [departureTravelMin, setDepartureTravelMin] = useState<number | undefined>(undefined);
  const [departureTravelEstimated, setDepartureTravelEstimated] = useState(false);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [priceError, setPriceError] = useState("");
  // D14/D15/D16: templates, mixed requirements, duplicate warning, edit conflict
  const [templates, setTemplates] = useState<any[]>([]);
  const [selectedTemplate, setSelectedTemplate] = useState("");
  const [templateStartDate, setTemplateStartDate] = useState(() => {
    try { return new Date().toISOString().slice(0, 10); } catch { return "2026-12-20"; }
  });
  const [templateNote, setTemplateNote] = useState("");
  const [templateError, setTemplateError] = useState("");
  const [buildingTemplate, setBuildingTemplate] = useState(false);
  const [duplicateWarning, setDuplicateWarning] = useState<null | { duplicates: any[] }>(null);
  const [pendingBody, setPendingBody] = useState<any>(null);
  const [loadedUpdatedAt, setLoadedUpdatedAt] = useState<string | null>(null);
  const [conflictError, setConflictError] = useState("");
  // B17(1): server-previewed leg time changes awaiting user confirmation.
  const [timeChangePrompt, setTimeChangePrompt] = useState<null | { body: any; changes: any[] }>(null);
  const [priceSuggestion, setPriceSuggestion] = useState<
    null | {
      total: number;
      subtotal: number;
      vatAmount: number;
      suggestedPrice: number;
      vatRate: number;
      priceIncludesVat: boolean;
      unpriced: boolean;
      pricedLegCount: number;
      legCount: number;
      legs: Array<{
        origin: string;
        destination: string;
        fromCity?: string;
        toCity?: string;
        legType?: string;
        priced: boolean;
        lineTotal?: number | null;
        message?: string | null;
      }>;
    }
  >(null);
  const [form, setForm] = useState<any>({
    notes: "",
    tripTitle: "", vehicleType: "", vehicleCount: "",
    groupLeader: "", groupLeaderNo: "",
    nationality: "",
    agent: "", agentId: null,
    nusukGroupNo: "",
    sellingPrice: "",
    groups: [emptyGroup()],
    legs: [],
    flights: [emptyFlight()], hotels: [emptyHotel()],
  });

  useEffect(() => {
    if (isEdit) return;
    try {
      const raw = localStorage.getItem(DRAFT_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed?.form && typeof parsed.form === "object") {
        const restored = parsed.form;
        const withKeys = (rows: any[]) => (Array.isArray(rows) ? rows : []).map((r: any) => ({ ...r, _key: r._key || newRowKey() }));
        setForm((f: any) => ({
          ...f,
          ...restored,
          flights: withKeys(restored.flights),
          hotels: withKeys(restored.hotels),
        }));
        setDraftNote("restored");
      }
    } catch {}
  }, [isEdit]);

  useEffect(() => {
    async function load() {
      const token = localStorage.getItem("seum_access_token");
      const agentsPromise = fetch(`${API}/agents?pageSize=100`, { headers: { Authorization: `Bearer ${token}` } }).then(async r => {
        const j = await r.json();
        if (j.success) return j;
        // fallback to legacy customers endpoint if /agents not yet available (e.g. before migration)
        const fb = await fetch(`${API}/bookings/customers?is_company=true&pageSize=100`, { headers: { Authorization: `Bearer ${token}` } }).then(x => x.json());
        if (fb.success) return { success: true, data: fb.data };
        return j;
      }).catch(async () => {
        try {
          const fb = await fetch(`${API}/bookings/customers?is_company=true&pageSize=100`, { headers: { Authorization: `Bearer ${token}` } }).then(x => x.json());
          if (fb.success) return { success: true, data: fb.data };
        } catch {}
        return { success: false, data: [] };
      });

      const tripPromise = isEdit && tripId
        ? fetch(`${API}/operations/trips/${tripId}`, { headers: { Authorization: `Bearer ${token}` } })
            .then(r => r.json())
            .catch(() => ({ success: false }))
        : Promise.resolve(null);

      const settingsPromise = fetch(`${API}/settings/company`, { headers: { Authorization: `Bearer ${token}` } })
        .then(r => r.json())
        .catch(() => ({ success: false }));

      const templatesPromise = fetch(`${API}/trip-templates`, { headers: { Authorization: `Bearer ${token}` } })
        .then(r => r.json())
        .catch(() => ({ success: false }));

      try {
        const [agentsRes, tripRes, settingsRes, templatesRes] = await Promise.all([agentsPromise, tripPromise, settingsPromise, templatesPromise]);
        if (templatesRes?.success && Array.isArray(templatesRes.data)) {
          setTemplates(templatesRes.data);
        }
        if (settingsRes?.success && settingsRes.data?.trip?.exitBufferMin) {
          setArrivalBuffers(settingsRes.data.trip.exitBufferMin);
        }
        if (settingsRes?.success && settingsRes.data?.trip?.departureBufferMin) {
          setDepartureBuffers(settingsRes.data.trip.departureBufferMin);
        }
        if (agentsRes.success) {
          const list = Array.isArray(agentsRes.data) ? agentsRes.data : [];
          // normalize fallback customer shape to agent shape
          setAgents(list.map((a: any) => ({
            id: a.id,
            companyName: a.companyName || a.company_name || null,
            name: a.name,
            displayName: a.displayName || a.companyName || a.company_name || a.name,
            phone: a.phone,
            email: a.email,
            nationality: a.nationality || null,
          })));
        }
        if (tripRes) {
          if (tripRes.success) {
            const trip = tripRes.data?.trip || tripRes.data;
            const mapped = formFromTrip(trip);
            setForm(mapped);
            setAgentSearch(mapped.agent);
            setLoadedUpdatedAt(trip.updatedAt || null);
            setLocked(trip.status === "completed" || trip.status === "cancelled");
          } else {
            setError(t("trips.edit.loadFailed"));
          }
        }
      } catch {} finally { setSettingsLoaded(true); setLoadingData(false); }
    }
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- t changes with language; reloading would reset unsaved edits
  }, [isEdit, tripId]);

  async function searchAgents(q: string) {
    if (!q.trim()) {
      // reload all
      return;
    }
    setLoadingAgents(true);
    try {
      const token = localStorage.getItem("seum_access_token");
      let res = await fetch(`${API}/agents?search=${encodeURIComponent(q)}&pageSize=20`, { headers: { Authorization: `Bearer ${token}` } });
      let json = await res.json().catch(() => ({ success: false }));
      if (!json.success || !json.data) {
        res = await fetch(`${API}/bookings/customers?is_company=true&search=${encodeURIComponent(q)}&pageSize=20`, { headers: { Authorization: `Bearer ${token}` } });
        json = await res.json().catch(() => ({ success: false }));
      }
      if (json.success) {
        const list = Array.isArray(json.data) ? json.data : [];
        setAgents(list.map((a: any) => ({
          id: a.id,
          companyName: a.companyName || a.company_name || null,
          name: a.name,
          displayName: a.displayName || a.companyName || a.company_name || a.name,
          phone: a.phone,
          email: a.email,
          nationality: a.nationality || null,
        })));
      }
    } catch {} finally { setLoadingAgents(false); }
  }

  function setLeg(idx: number, key: string, value: any) {
    setForm((f: any) => ({
      ...f,
      legs: f.legs.map((l: any, i: number) => i === idx ? { ...l, [key]: value, source: "manual", editedManually: true } : l),
    }));
  }

  function updateLegRaw(idx: number, updater: (leg: any) => any) {
    setForm((f: any) => ({
      ...f,
      legs: f.legs.map((l: any, i: number) => i === idx ? { ...updater(l), source: "manual", editedManually: true } : l),
    }));
  }

  function addLegStop(legIdx: number) {
    updateLegRaw(legIdx, (l) => ({
      ...l,
      stops: [...(l.stops || []), { name: "", address: "", notes: "", time: "" }],
    }));
  }

  function setLegStop(legIdx: number, stopIdx: number, key: string, value: string) {
    updateLegRaw(legIdx, (l) => ({
      ...l,
      stops: (l.stops || []).map((s: any, i: number) => i === stopIdx ? { ...s, [key]: value } : s),
    }));
  }

  function removeLegStop(legIdx: number, stopIdx: number) {
    updateLegRaw(legIdx, (l) => ({
      ...l,
      stops: (l.stops || []).filter((_: any, i: number) => i !== stopIdx),
    }));
  }

  function moveLegStop(legIdx: number, stopIdx: number, dir: -1 | 1) {
    updateLegRaw(legIdx, (l) => {
      const stops = [...(l.stops || [])];
      const target = stopIdx + dir;
      if (target < 0 || target >= stops.length) return l;
      const tmp = stops[stopIdx];
      stops[stopIdx] = stops[target];
      stops[target] = tmp;
      return { ...l, stops };
    });
  }

  function addLegRequirement(legIdx: number) {
    updateLegRaw(legIdx, (l) => ({
      ...l,
      vehicleRequirements: [...(l.vehicleRequirements || []), { vehicleType: "Bus", count: "1" }],
    }));
  }

  function setLegRequirement(legIdx: number, reqIdx: number, key: string, value: string) {
    updateLegRaw(legIdx, (l) => ({
      ...l,
      vehicleRequirements: (l.vehicleRequirements || []).map((r: any, i: number) => i === reqIdx ? { ...r, [key]: value } : r),
    }));
  }

  function removeLegRequirement(legIdx: number, reqIdx: number) {
    updateLegRaw(legIdx, (l) => ({
      ...l,
      vehicleRequirements: (l.vehicleRequirements || []).filter((_: any, i: number) => i !== reqIdx),
    }));
  }

  function payloadFlights() {
    return (form.flights || [])
      .filter((x: any) => x.flightNo || x.airline || x.from || x.to)
      .map((x: any) => ({
        _key: x._key || undefined,
        flightNo: x.flightNo || "",
        airline: x.airline || "",
        from: x.from || "",
        to: x.to || "",
        date: x.date || "",
        time: x.time || "",
        flightType: x.flightType || undefined,
        terminal: x.terminal || undefined,
        pax: x.pax !== "" && x.pax != null ? Number(x.pax) : undefined,
      }));
  }

  function payloadHotels() {
    return (form.hotels || [])
      .filter((x: any) => x.hotel || x.city)
      .map((x: any) => ({ _key: x._key || undefined, city: x.city, hotel: x.hotel, from: x.from, to: x.to }));
  }

  async function buildFromTemplate() {
    if (!selectedTemplate) {
      setTemplateError(t("tripDetails.templateChoose"));
      return;
    }
    setBuildingTemplate(true);
    setTemplateError("");
    setTemplateNote("");
    try {
      const token = localStorage.getItem("seum_access_token");
      const groupPax = (form.groups || []).reduce(
        (sum: number, g: any) => sum + (Number(g.noOfPax) || 0),
        0,
      );
      const res = await fetch(`${API}/trip-templates/${encodeURIComponent(selectedTemplate)}/build`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          startDate: templateStartDate || new Date().toISOString().slice(0, 10),
          flights: payloadFlights().filter((f: any) => f.date),
          hotels: payloadHotels().filter((h: any) => h.from),
          noOfPax: groupPax > 0 ? groupPax : undefined,
          vehicleType: form.vehicleType || undefined,
          vehicleCount: form.vehicleCount ? Number(form.vehicleCount) : undefined,
          currentLegs: form.legs || [],
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setTemplateError(json.error?.message || json.message || t("tripDetails.templateBuildFailed"));
        return;
      }
      const data = json.data || {};
      const defaults = { vehicleType: form.vehicleType, vehicleCount: form.vehicleCount };
      const nextLegs = (Array.isArray(data.legs) ? data.legs : []).map((l: any) => legFromApi(l, defaults));
      setForm((f: any) => ({ ...f, legs: nextLegs }));
      const kept = Number(data.keptManualCount) || 0;
      setTemplateNote(
        kept > 0
          ? t("tripDetails.templateBuiltKept").replace("{{count}}", String(nextLegs.length)).replace("{{kept}}", String(kept))
          : t("tripDetails.templateBuilt").replace("{{count}}", String(nextLegs.length)),
      );
    } catch {
      setTemplateError(t("tripDetails.templateBuildFailed"));
    } finally {
      setBuildingTemplate(false);
    }
  }

  async function checkDuplicatesBeforeCreate(body: any): Promise<boolean> {
    if (isEdit) return false;
    if (!body.agentId) return false;
    const groupNo = body.groupNo || "";
    const nusukGroupNo = String(form.nusukGroupNo || "").trim();
    const arrival = (form.flights || []).find((f: any) => f.flightType === "arrival" && f.flightNo && f.date);
    const arrivalFlight = arrival?.flightNo || "";
    const arrivalDate = arrival?.date || "";
    if (!groupNo && !nusukGroupNo && !(arrivalFlight && arrivalDate)) return false;
    try {
      const token = localStorage.getItem("seum_access_token");
      const params = new URLSearchParams();
      params.set("agentId", String(body.agentId));
      if (groupNo) params.set("groupNo", groupNo);
      if (nusukGroupNo) params.set("nusukGroupNo", nusukGroupNo);
      if (arrivalFlight) params.set("arrivalFlight", arrivalFlight);
      if (arrivalDate) params.set("arrivalDate", arrivalDate);
      const res = await fetch(`${API}/trip-planning/duplicate-check?${params}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json();
      const duplicates = json?.success ? (json.data?.duplicates || []) : [];
      if (Array.isArray(duplicates) && duplicates.length > 0) {
        setDuplicateWarning({ duplicates });
        setPendingBody(body);
        return true;
      }
    } catch {
      // Duplicate check is advisory; never block saving on a network hiccup.
    }
    return false;
  }

  async function continueDespiteDuplicates() {
    if (!pendingBody) return;
    const body = pendingBody;
    setDuplicateWarning(null);
    setPendingBody(null);
    setSubmitting(true);
    setError("");
    try {
      await sendTripBody(body);
    } catch {
      setError(t("trips.new.networkError"));
    } finally {
      setSubmitting(false);
    }
  }

  /** Ask the API what the rate cards say for the legs currently on screen. */
  async function suggestPrice() {
    const groupPax = (form.groups || []).reduce(
      (sum: number, g: any) => sum + (Number(g.noOfPax) || 0),
      0,
    );
    const legs = (form.legs || [])
      .filter((l: any) => l.origin && l.destination)
      .map((l: any) => ({
        origin: l.origin,
        destination: l.destination,
        legDate: l.legDate || undefined,
        routeType: l.routeType || routeTypeForLeg(l.origin, l.destination),
        vehicleType: form.vehicleType || undefined,
        requiredVehicleCount: form.vehicleCount ? Number(form.vehicleCount) : undefined,
        paxPlanned: groupPax || undefined,
      }));
    if (!legs.length) {
      setPriceError(t("trips.new.priceNoLegs"));
      return;
    }
    // B6: send the trip's hotel list so the API can resolve hotel names
    // ("Makkah Hotel") to cities before matching rate cards.
    const hotels = (form.hotels || [])
      .filter((h: any) => h.hotel || h.name || h.city)
      .map((h: any) => ({
        hotel: h.hotel || h.name || undefined,
        city: h.city || undefined,
      }));

    setSuggesting(true);
    setError("");
    setPriceError("");
    try {
      const token = localStorage.getItem("seum_access_token");
      const res = await fetch(`${API}/operations/trips/price-preview`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          legs,
          hotels,
          vehicleType: form.vehicleType || null,
          vehicleCount: form.vehicleCount ? Number(form.vehicleCount) : null,
          agentId: form.agentId || null,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setPriceError(json.error?.message || json.message || t("trips.new.priceFailed"));
        return;
      }
      const data = json.data;
      // B19: the selling price stays on the company's VAT basis (gross when
      // prices include VAT, net otherwise). `total` is the VAT-inclusive total.
      const suggestedPrice = Number(data.suggestedPrice ?? data.subtotal ?? data.total) || 0;
      setPriceSuggestion({
        total: Number(data.total) || 0,
        subtotal: Number(data.subtotal) || 0,
        vatAmount: Number(data.vatAmount) || 0,
        suggestedPrice,
        vatRate: Number(data.vatRate ?? 15) || 15,
        priceIncludesVat: !!data.priceIncludesVat,
        unpriced: !!data.unpriced,
        pricedLegCount: Number(data.pricedLegCount) || 0,
        legCount: Number(data.legCount) || legs.length,
        legs: Array.isArray(data.legs) ? data.legs : [],
      });
      if (suggestedPrice > 0) {
        setForm((f: any) => ({ ...f, sellingPrice: String(suggestedPrice) }));
      }
    } catch {
      setPriceError(t("trips.new.priceFailed"));
    } finally {
      setSuggesting(false);
    }
  }

  function setFlight(idx: number, key: string, value: any) {
    setForm((f: any) => ({ ...f, flights: f.flights.map((x: any, i: number) => i === idx ? { ...x, [key]: value } : x) }));
  }

  function setFlightType(idx: number, value: string) {
    // Arrival = lands in home country (pick Saudi city in To),
    // Departure = leaves home country (pick Saudi city in From).
    // Clear the home-side field so a stale value can't linger.
    setForm((f: any) => ({
      ...f,
      flights: f.flights.map((x: any, i: number) => {
        if (i !== idx) return x;
        const next: any = { ...x, flightType: value };
        if (value === "arrival") next.to = "";
        else if (value === "departure") next.from = "";
        return next;
      }),
    }));
  }

  function setGroup(idx: number, key: string, value: any) {
    setForm((f: any) => ({ ...f, groups: f.groups.map((g: any, i: number) => i === idx ? { ...g, [key]: value } : g) }));
  }

  function setHotel(idx: number, key: string, value: any) {
    setForm((f: any) => ({ ...f, hotels: f.hotels.map((x: any, i: number) => i === idx ? { ...x, [key]: value } : x) }));
  }

  // Resolve hotel-to-airport drive time from the company-managed travel-time table.
  useEffect(() => {
    const departure = (form.flights || []).find((flight: any) => flight.flightType === "departure");
    const lastHotel = (form.hotels || []).filter((hotel: any) => hotel.city || hotel.hotel).slice(-1)[0];
    if (!departure?.from || !lastHotel?.city) {
      setDepartureTravelMin(undefined);
      setDepartureTravelEstimated(false);
      return;
    }

    let cancelled = false;
    const params = new URLSearchParams({ from: lastHotel.city, to: departure.from });
    // C3: a saved bus/GMC/sedan row — and the estimated speed — must follow the
    // vehicle selected on the trip, not just the generic travel-time row.
    if (form.vehicleType) params.set("vehicleType", form.vehicleType);
    api
      .get<{ from: string; to: string; minutes: number | null; estimated?: boolean }>(`/settings/travel-times/lookup?${params}`)
      .then((result) => {
        if (!cancelled) {
          setDepartureTravelMin(result.minutes != null ? Number(result.minutes) : undefined);
          setDepartureTravelEstimated(!!result.estimated);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setDepartureTravelMin(undefined);
          setDepartureTravelEstimated(false);
        }
      });

    return () => { cancelled = true; };
  }, [form.flights, form.hotels, form.vehicleType]);

  // Track if this is the initial mount to avoid re-running mergeAutoLegs on load.
  // mergeAutoLegs only runs when flights/hotels change after mount.
  const isInitialMount = useRef(true);

  // Auto-populate legs whenever flights/hotels change, keeping manual legs.
  // Edit mode regenerates too so edits to flights/hotels refresh the legs,
  // while user-made manual edits are preserved via mergeAutoLegs.
  // Wait for the tenant buffers so a generated pickup uses the configured value.
  useEffect(() => {
    if (!settingsLoaded) return;
    // Skip on initial mount — legs are already loaded from the API via formFromTrip.
    // Only regenerate when flights/hotels change after mount.
    if (isInitialMount.current) {
      isInitialMount.current = false;
      return;
    }
    setForm((f: any) => ({ ...f, legs: mergeAutoLegs(f.legs || [], f.flights || [], f.hotels || [], arrivalBuffers, { departureTravelMin, departureBufferMin: departureBuffers }) }));
  }, [form.flights, form.hotels, settingsLoaded, arrivalBuffers, departureTravelMin, departureBuffers]);

  function regenerateLegs() {
    setForm((f: any) => ({
      ...f,
      legs: mergeAutoLegs(f.legs || [], f.flights || [], f.hotels || [], arrivalBuffers, { departureTravelMin, departureBufferMin: departureBuffers }),
    }));
    setDraftNote("regenerated");
  }

  function saveDraft() {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ form, savedAt: new Date().toISOString() }));
      setDraftNote("saved");
      setError("");
    } catch {
      setError(t("trips.new.pdfBlocked"));
    }
  }

  function discardDraft() {
    try { localStorage.removeItem(DRAFT_KEY); } catch {}
    setForm({
      notes: "", tripTitle: "", vehicleType: "", vehicleCount: "",
      groupLeader: "", groupLeaderNo: "", nationality: "",
      agent: "", agentId: null, nusukGroupNo: "", sellingPrice: "",
      groups: [emptyGroup()], legs: [], flights: [emptyFlight()], hotels: [emptyHotel()],
    });
    setDraftNote("");
    setError("");
    setTemplateNote("");
  }

  function handlePdf() {
    setError("");
    const w = window.open("", "_blank");
    if (!w) { setError(t("trips.new.pdfBlocked")); return; }
    const dir = lang === "ar" ? "rtl" : "ltr";
    const money = form.sellingPrice !== "" && form.sellingPrice != null
      ? `${Number(form.sellingPrice).toLocaleString(localeOf(lang), { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${lang === "ar" ? "ر.س" : "SAR"}`
      : "";
    const rows = ([
      [t("trips.new.agent"), form.agent],
      [t("trips.new.nationality"), form.nationality],
      [t("trips.new.vehicleType"), form.vehicleType],
      [t("trips.new.vehicleCount"), form.vehicleCount],
      [t("trips.new.groupLeader"), form.groupLeader],
      [t("trips.new.groupLeaderNo"), form.groupLeaderNo],
      [t("trips.new.totalPassengers"), totalPax > 0 ? totalPax : ""],
    ] as [string, any][]).filter(([, v]) => v !== "" && v != null);
    const groups = (form.groups || []).filter((g: any) => g.groupNo || g.noOfPax);
    const flights = (form.flights || []).filter((x: any) => x.flightNo || x.airline || x.from || x.to);
    const hotels = (form.hotels || []).filter((x: any) => x.city || x.hotel);
    const legs = (form.legs || []).filter((l: any) => l.origin || l.destination || l.legDate);
    const tableHead = (...cells: string[]) => `<tr>${cells.map(c => `<th>${esc(c)}</th>`).join("")}</tr>`;
    const html = `<!doctype html><html dir="${dir}" lang="${lang}"><head><meta charset="utf-8"><title>${esc(t("trips.new.pdfTitle"))}</title>
<style>
  *{box-sizing:border-box} body{font-family:"Segoe UI",Tahoma,Arial,sans-serif;margin:32px;color:#111}
  .head{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #1e40af;padding-bottom:10px;margin-bottom:18px}
  .brand{font-size:22px;font-weight:800;letter-spacing:1px;color:#1e40af}.sub{font-size:11px;color:#555;margin-top:2px}
  .meta{font-size:10px;color:#666;text-align:${dir === "rtl" ? "left" : "right"}}
  h1{font-size:16px;margin:0 0 14px} h2{font-size:12px;margin:18px 0 6px;color:#1e40af;border-bottom:1px solid #dbeafe;padding-bottom:3px}
  table{width:100%;border-collapse:collapse;font-size:11px} th,td{border:1px solid #ddd;padding:5px 8px;text-align:${dir === "rtl" ? "right" : "left"};vertical-align:top}
  th{background:#f3f6fb;font-weight:600;color:#333;width:34%}
  table.data th{width:auto} .notes{font-size:11px;line-height:1.5;white-space:pre-wrap;border:1px solid #ddd;border-radius:4px;padding:8px;background:#fafafa}
  .price{display:flex;justify-content:space-between;align-items:center;margin-top:18px;border:1.5px solid #1e40af;border-radius:6px;padding:10px 14px;font-size:13px}
  .price strong{font-size:15px;color:#1e40af}
  .foot{margin-top:24px;font-size:9px;color:#888;border-top:1px solid #eee;padding-top:8px;text-align:center}
  @media print{body{margin:10mm}}
</style></head><body>
  <div class="head"><div><div class="brand">SEUM</div><div class="sub">${esc(t("trips.new.pdfTitle"))}</div></div><div class="meta">${esc(new Date().toLocaleString(localeOf(lang)))}</div></div>
  <h1>${esc(form.tripTitle || t("trips.new.pdfUntitled"))}</h1>
  ${rows.length ? `<table>${rows.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join("")}</table>` : ""}
  ${groups.length ? `<h2>${esc(t("trips.new.groupsTitle"))}</h2><table class="data">${tableHead(t("trips.new.group"), t("trips.new.groupNo"), t("trips.new.noOfPax"))}${groups.map((g: any, i: number) => `<tr><td>${i + 1}</td><td>${esc(g.groupNo)}</td><td>${esc(g.noOfPax)}</td></tr>`).join("")}</table>` : ""}
  ${flights.length ? `<h2>${esc(t("trips.new.flightInfo"))}</h2><table class="data">${tableHead(t("trips.new.flightNo"), t("trips.new.airline"), `${t("common.from")} → ${t("common.to")}`, t("trips.new.ttDate"), t("trips.new.ttDeparture"))}${flights.map((x: any) => `<tr><td>${esc(x.flightNo)}</td><td>${esc(x.airline)}</td><td>${esc(x.from)}${x.from || x.to ? " → " : ""}${esc(x.to)}</td><td>${esc(x.date)}</td><td>${esc(x.time)}</td></tr>`).join("")}</table>` : ""}
  ${hotels.length ? `<h2>${esc(t("trips.new.hotelInfo"))}</h2><table class="data">${tableHead(t("trips.new.city"), t("trips.new.hotel"), t("common.from"), t("common.to"))}${hotels.map((x: any) => `<tr><td>${esc(x.city)}</td><td>${esc(x.hotel)}</td><td>${esc(x.from)}</td><td>${esc(x.to)}</td></tr>`).join("")}</table>` : ""}
  ${legs.length ? `<h2>${esc(t("trips.new.legsTitle"))}</h2><table class="data">${tableHead("#", `${t("common.from")} → ${t("common.to")}`, t("trips.new.ttDate"), t("trips.new.ttDeparture"))}${legs.map((l: any, i: number) => `<tr><td>${i + 1}</td><td>${esc(l.origin)}${l.origin || l.destination ? " → " : ""}${esc(l.destination)}</td><td>${esc(l.legDate)}</td><td>${esc(l.departureTime)}</td></tr>`).join("")}</table>` : ""}
  ${form.notes ? `<h2>${esc(t("common.notes"))}</h2><div class="notes">${esc(form.notes)}</div>` : ""}
  ${money ? `<div class="price"><span>${esc(t("trips.new.sellingPrice"))}</span><strong>${esc(money)}</strong></div>` : ""}
  <div class="foot">${esc(t("trips.new.pdfFooter"))}</div>
</body></html>`;
    w.document.open();
    w.document.write(html);
    w.document.close();
    w.focus();
    setTimeout(() => { try { w.print(); } catch {} }, 350);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (isEdit && locked) { setError(t("trips.edit.locked")); return; }
    // Trip type is DERIVED from legs: 1 leg = single, 2+ legs = round (client rule)
    const filled = form.legs.filter((l: any) => l.origin && l.destination && l.legDate);
    if (filled.length < 1) { setError(t("trips.new.needOneLeg")); return; }
    const ordered = sortLegs(filled);
    const derivedType = ordered.length > 1 ? "round" : "single";
    // B32: a cancelled early leg must not drive the trip's cached start.
    const openLegs = ordered.filter((l: any) => l.status !== "cancelled");
    const firstLeg = (openLegs.length > 0 ? openLegs : ordered)[0];
    setSubmitting(true);
    try {
      const legs = ordered.map((l: any) => {
        const reqs = (l.vehicleRequirements || [])
          .map((r: any) => ({ vehicleType: String(r.vehicleType || "").trim(), count: Number(r.count) || 0 }))
          .filter((r: any) => r.vehicleType && r.count > 0);
        const stops = (l.stops || [])
          .filter((s: any) => String(s.name || "").trim())
          .map((s: any) => ({
            name: String(s.name || "").trim(),
            ...(String(s.address || "").trim() ? { address: String(s.address).trim() } : {}),
            ...(String(s.notes || "").trim() ? { notes: String(s.notes).trim() } : {}),
            ...(String(s.time || "").trim() ? { time: String(s.time).trim() } : {}),
          }));
        return {
          ...(l.id ? { id: l.id } : {}),
          origin: l.origin, destination: l.destination, legDate: l.legDate,
          departureTime: l.departureTime || undefined,
          arrivalTime: l.arrivalTime || undefined,
          overnightFlag: l.overnight, routeType: l.routeType || undefined,
          source: normalizeSource(l.source),
          srcId: l.srcId || undefined,
          autoKey: l.autoKey || undefined,
          autoSig: l.autoSig || undefined,
          paxPlanned: l.paxPlanned !== "" && l.paxPlanned != null ? Number(l.paxPlanned) : undefined,
          luggage: l.luggage || "",
          specialRequests: l.specialRequests || "",
          stops,
          pickupPoint: l.pickupPoint || "",
          pickupMapLink: l.pickupMapLink || "",
          flightTerminal: l.flightTerminal || "",
          vehicleRequirements: reqs,
          vehicleType: reqs.length > 0 ? reqs[0].vehicleType : (form.vehicleType || undefined),
          requiredVehicleCount: reqs.length > 0
            ? reqs.reduce((sum: number, r: any) => sum + r.count, 0)
            : undefined,
          editedManually: !!(l.editedManually || l.source === "manual"),
        };
      });
      const body: any = {
        tripType: derivedType,
        scheduledDate: firstLeg.legDate,
        scheduledStartTime: firstLeg.departureTime || "08:00",
        notes: form.notes || undefined,
        legs,
      };
      ["tripTitle", "vehicleType", "groupLeader", "groupLeaderNo"].forEach(k => {
        if (form[k]) body[k] = form[k];
      });
      if (validNationality) body.nationality = validNationality;
      if (form.agent) body.agent = form.agent;
      if (form.vehicleCount) body.vehicleCount = Number(form.vehicleCount);
      if (form.agentId) body.agentId = form.agentId;
      // Groups (group no + pax each) + flat fields from first group for legacy readers
      const filledGroups = (form.groups || []).filter((g: any) => g.groupNo || g.noOfPax).map((g: any) => ({
        groupNo: g.groupNo || undefined,
        noOfPax: g.noOfPax ? Number(g.noOfPax) : undefined,
      }));
      const groupTotal = filledGroups.reduce((s: number, g: any) => s + (g.noOfPax || 0), 0);
      if (filledGroups.length > 0) {
        body.groups = filledGroups;
        const first = filledGroups[0];
        if (first.groupNo) body.groupNo = first.groupNo;
        if (groupTotal > 0) body.noOfPax = groupTotal;
      }
      if (String(form.nusukGroupNo || "").trim()) {
        body.nusukInfo = { groupNo: String(form.nusukGroupNo).trim() };
      }
      const flights = form.flights.filter((x: any) => x.flightNo || x.airline || x.from).map((x: any) => ({
        _key: x._key || undefined,
        flightNo: x.flightNo, airline: x.airline, from: x.from, to: x.to,
        date: x.date || undefined, time: x.time || undefined,
        flightType: x.flightType || undefined,
        terminal: x.terminal || undefined,
        pax: x.pax !== "" && x.pax != null ? Number(x.pax) : undefined,
      }));
      const hotels = form.hotels
        .filter((x: any) => x.hotel || x.city)
        .map((x: any) => ({ _key: x._key || undefined, city: x.city, hotel: x.hotel, from: x.from || undefined, to: x.to || undefined }));
      if (form.flights.length > 0) body.flights = flights;
      if (form.hotels.length > 0) body.hotels = hotels;
      if (form.sellingPrice !== "" && form.sellingPrice != null) body.sellingPrice = Number(form.sellingPrice);

      if (isEdit) {
        // Edit sends every editable field, including empty ones, so clearing a field persists.
        ["tripTitle", "vehicleType", "groupLeader", "groupLeaderNo"].forEach(k => {
          body[k] = form[k] || "";
        });
        body.nationality = validNationality || "";
        body.notes = form.notes || "";
        // Always send the agent link so clearing it also clears the cached display name.
        body.agentId = form.agentId || null;
        body.agent = form.agent || "";
        body.groups = filledGroups;
        body.groupNo = filledGroups[0]?.groupNo || "";
        body.noOfPax = groupTotal;
        body.flights = flights;
        body.hotels = hotels;
        body.vehicleCount = form.vehicleCount ? Number(form.vehicleCount) : null;
        body.sellingPrice = form.sellingPrice !== "" && form.sellingPrice != null ? Number(form.sellingPrice) : null;
        body.nusukInfo = String(form.nusukGroupNo || "").trim()
          ? { groupNo: String(form.nusukGroupNo).trim() }
          : null;
      }

      if (await checkDuplicatesBeforeCreate(body)) return;
      await sendTripBody(body);
    } catch { setError(t("trips.new.networkError")); } finally { setSubmitting(false); }
  }

  async function sendTripBody(body: any) {
    const token = localStorage.getItem("seum_access_token");
    setConflictError("");
    const payload = isEdit && loadedUpdatedAt
      ? { ...body, expectedUpdatedAt: loadedUpdatedAt }
      : body;
    const res = await fetch(isEdit ? `${API}/operations/trips/${tripId}` : `${API}/operations/trips`, {
      method: isEdit ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(payload),
    });
    const json = await res.json();
    if (!json.success) {
      // B17(1): never move leg times silently — show what will change and ask.
      if (isEdit && json.error?.code === "LEG_TIME_CHANGES_CONFIRMATION_REQUIRED") {
        const changes = json.error?.details?.changes;
        setTimeChangePrompt({ body, changes: Array.isArray(changes) ? changes : [] });
        return;
      }
      const message = json.error?.message || json.message || t(isEdit ? "trips.edit.failedUpdate" : "trips.new.failedCreate");
      if (isEdit && (res.status === 409 || json.error?.statusCode === 409 || /was changed by/i.test(message))) {
        setConflictError(message);
      }
      setError(message);
      return;
    }
    setTimeChangePrompt(null);
    try { localStorage.removeItem(DRAFT_KEY); } catch {}
    if (isEdit) {
      // D5: show any pickup/schedule clashes found after flight recalculation
      // on the trip detail page we are about to open.
      if (tripId) {
        storeTripScheduleWarnings(tripId, json.data?.scheduleWarnings);
        // B2: tell the user whether the draft invoice followed the new price.
        storeTripInvoiceSync(tripId, json.data?.invoiceSync);
      }
      router.push(`/dashboard/trips/${tripId}`);
    } else {
      router.push(`/dashboard/trips/${json.data.id}`);
    }
  }

  async function confirmTimeChanges() {
    if (!timeChangePrompt) return;
    setSubmitting(true);
    setError("");
    try {
      await sendTripBody({ ...timeChangePrompt.body, confirmLegTimeChanges: true });
    } catch {
      setError(t("trips.new.networkError"));
    } finally {
      setSubmitting(false);
    }
  }

  if (loadingData) return <div className={styles.page}><p>{t("common.loading")}</p></div>;

  const linkedAgent = form.agentId ? agents.find((a: any) => a.id === form.agentId) : null;
  const nationalityIsListed = COUNTRIES.some(c => c.en === form.nationality);
  const validNationality = nationalityIsListed ? form.nationality : "";
  const totalPax = (form.groups || []).reduce((sum: number, g: any) => sum + (parseInt(g.noOfPax, 10) || 0), 0);

  return (
    <div className={styles.page}>
      <Link href={isEdit ? `/dashboard/trips/${tripId}` : "/dashboard/trips"} className={styles.backLink}>
        <ArrowLeft size={14} /> {t(isEdit ? "trips.edit.back" : "trips.new.back")}
      </Link>
      <h1 className={styles.pageTitle}>{t(isEdit ? "trips.edit.title" : "trips.new.title")}</h1>

      <form className={styles.form} onSubmit={handleSubmit}>
        {locked && <div className={styles.error}>{t("trips.edit.locked")}</div>}
        {error && (
          <div className={styles.error} role={conflictError ? "alert" : undefined}>
            <span>{error}</span>
            {conflictError && (
              <div className={styles.conflictRow}>
                <span>{t("tripDetails.conflictReloadHint")}</span>
                <button type="button" onClick={() => { if (typeof window !== "undefined") window.location.reload(); }}>
                  {t("tripDetails.reloadTrip")}
                </button>
              </div>
            )}
          </div>
        )}

        {/* D14: programme template picker — builds legs from flights + hotels */}
        <div className={styles.section} data-testid="template-section">
          <h3 className={styles.sectionTitle}><LayoutTemplate size={14} /> {t("tripDetails.templateTitle")}</h3>
          <div className={styles.templateRow}>
            <select
              aria-label={t("tripDetails.templateSelect")}
              value={selectedTemplate}
              onChange={(e) => { setSelectedTemplate(e.target.value); setTemplateError(""); setTemplateNote(""); }}
            >
              <option value="">{t("tripDetails.templatePlaceholder")}</option>
              {templates.map((tpl: any) => (
                <option key={tpl.id} value={tpl.id}>
                  {tpl.name}{tpl.isBuiltIn ? ` — ${t("tripDetails.builtIn")}` : ""}
                </option>
              ))}
            </select>
            <input
              type="date"
              aria-label={t("tripDetails.templateStartDate")}
              title={t("tripDetails.templateStartDate")}
              value={templateStartDate}
              onChange={(e) => setTemplateStartDate(e.target.value)}
            />
            <button type="button" className={styles.addBtn} onClick={buildFromTemplate} disabled={buildingTemplate}>
              <LayoutTemplate size={13} /> {buildingTemplate
                ? t("tripDetails.templateBuilding")
                : form.legs.length > 0
                  ? t("tripDetails.rebuildLegs")
                  : t("tripDetails.buildLegs")}
            </button>
          </div>
          {templateError && <div className={styles.inlineError} role="alert">{templateError}</div>}
          {templateNote && <div className={styles.templateNote}>{templateNote}</div>}
        </div>

        {/* 0. AGENT (before trip type) + NATIONALITY (linked to the agent's nationality) */}
        <div className={styles.formGrid} style={{ marginBottom: 16 }}>
          <div className={styles.field} style={{ position: 'relative' }}>
            <label className={styles.label}>{t("trips.new.agent")} <span style={{ fontWeight: 400, textTransform: 'none', letterSpacing: 0, color: 'var(--color-text-tertiary)' }}>{t("trips.new.agentSub")}</span></label>
            {form.agentId ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px', border: '1px solid var(--color-primary)', borderRadius: 'var(--radius-sm)', background: 'var(--color-primary-light, #eff6ff)' }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--color-primary)' }}>{form.agent || '—'}</span>
                {linkedAgent?.phone ? <span style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{linkedAgent.phone}</span> : null}
                <span style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
                  <Link href={`/dashboard/customers/${form.agentId}`} style={{ fontSize: 11, color: 'var(--color-primary)', textDecoration: 'underline' }} target="_blank">{t("trips.new.view")}</Link>
                  <button type="button" onClick={() => setForm((f: any) => ({ ...f, agentId: null, agent: '' }))} style={{ border: 'none', background: 'transparent', color: 'var(--color-danger, #dc2626)', cursor: 'pointer', fontSize: 11 }}>{t("trips.new.clear")}</button>
                </span>
              </div>
            ) : (
              <>
                <input
                  value={agentSearch}
                  onChange={(e) => {
                    const v = e.target.value;
                    setAgentSearch(v);
                    setShowAgentDropdown(true);
                    if (v.trim().length >= 1) searchAgents(v);
                    // also keep legacy free-text fallback in form.agent when no link selected
                    setForm((f: any) => ({ ...f, agent: v }));
                  }}
                  onFocus={() => setShowAgentDropdown(true)}
                  onBlur={() => setTimeout(() => setShowAgentDropdown(false), 180)}
                  placeholder={t("trips.new.agentSearchPh")}
                />
                {showAgentDropdown && (
                  <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 20, background: 'var(--color-surface, #fff)', border: '1px solid var(--color-border)', borderTop: 'none', borderRadius: '0 0 var(--radius-sm) var(--radius-sm)', maxHeight: 180, overflowY: 'auto', boxShadow: 'var(--shadow-md, 0 4px 12px rgba(0,0,0,0.08))' }}>
                    {loadingAgents ? (
                      <div style={{ padding: '8px 10px', fontSize: 11, color: 'var(--color-text-tertiary)' }}>{t("trips.new.searching")}</div>
                    ) : (
                      <>
                        {agents
                          .filter((a: any) => {
                            if (!agentSearch.trim()) return true;
                            const q = agentSearch.toLowerCase();
                            return (a.displayName || '').toLowerCase().includes(q) || (a.name || '').toLowerCase().includes(q) || (a.phone || '').includes(q);
                          })
                          .slice(0, 20)
                          .map((a: any) => (
                            <button
                              key={a.id}
                              type="button"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                setForm((f: any) => ({ ...f, agentId: a.id, agent: a.displayName }));
                                setAgentSearch(a.displayName);
                                setShowAgentDropdown(false);
                              }}
                              style={{ width: '100%', textAlign: 'left', padding: '7px 10px', border: 'none', background: 'transparent', cursor: 'pointer', display: 'flex', flexDirection: 'column', gap: 1 }}
                              onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--color-hover, #f8fafc)')}
                              onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
                            >
                              <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--color-text)' }}>{a.displayName}{a.companyName && a.name !== a.displayName ? ` · ${a.name}` : ''}</span>
                              <span style={{ fontSize: 11, color: 'var(--color-text-tertiary)' }}>{a.phone || '—'}{a.email ? ` · ${a.email}` : ''}</span>
                            </button>
                          ))}
                        {agents.filter((a: any) => {
                          if (!agentSearch.trim()) return true;
                          const q = agentSearch.toLowerCase();
                          return (a.displayName || '').toLowerCase().includes(q) || (a.name || '').toLowerCase().includes(q) || (a.phone || '').includes(q);
                        }).length === 0 && (
                          <div style={{ padding: '8px 10px', fontSize: 11, color: 'var(--color-text-tertiary)' }}>
                            {t("trips.new.noAgentsFound")} {agentSearch.trim() ? t("trips.new.freeTextHint") : t("trips.new.createInCustomers")}
                          </div>
                        )}
                        {agents.length === 0 && !agentSearch.trim() && (
                          <div style={{ padding: '8px 10px', fontSize: 11, color: 'var(--color-text-tertiary)' }}>
                            {t("trips.new.noAgentsYet")} <Link href="/dashboard/customers" style={{ color: 'var(--color-primary)' }}>{t("trips.new.addCompanyCustomer")}</Link> {t("trips.new.toLink")}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}
                {form.agent && !form.agentId && (
                  <span style={{ fontSize: 10, color: 'var(--color-text-tertiary)', marginTop: 3 }}>{t("trips.new.freeTextNote")}</span>
                )}
              </>
            )}
          </div>
          <div className={styles.field}>
            <label className={styles.label}>{t("trips.new.nationality")}</label>
            <select value={validNationality} onChange={(e) => setForm((f: any) => ({ ...f, nationality: e.target.value }))}>
              <option value="">{t("trips.new.selectNationality")}</option>
              {COUNTRIES.map(c => <option key={c.code} value={c.en}>{countryLabel(c, lang)}</option>)}
            </select>
          </div>
        </div>

        {/* 1. PROGRAM INFORMATION (client: near agent + nationality) */}
        <div className={styles.section}>
          <h3 className={styles.sectionTitle}><Users size={14} /> {t("trips.new.programInfo")}</h3>
          <div className={styles.formGrid}>
            <div className={styles.field} style={{ gridColumn: "1 / -1" }}>
              <label className={styles.label}>{t("trips.new.tripTitle")}</label>
              <input value={form.tripTitle} onChange={(e) => setForm((f: any) => ({ ...f, tripTitle: e.target.value }))} placeholder={t("trips.new.tripTitlePh")} />
            </div>
            <div className={styles.field}>
              <label className={styles.label}>{t("tripDetails.nusukNo")}</label>
              <input
                value={form.nusukGroupNo || ""}
                onChange={(e) => setForm((f: any) => ({ ...f, nusukGroupNo: e.target.value }))}
                placeholder={t("tripDetails.nusukNoPh")}
              />
            </div>
            <div className={styles.field} style={{ gridColumn: "1 / -1" }}>
              <label className={styles.label}>
                {t("trips.new.groupsTitle")}
                <span style={{ marginInlineStart: 10, fontWeight: 600, textTransform: "none", letterSpacing: 0, color: "var(--color-primary)" }}>
                  {t("trips.new.totalPassengers")}: {totalPax}
                </span>
              </label>
              <span style={{ fontSize: 11, color: 'var(--color-text-tertiary)' }}>{t("trips.new.groupsHint")}</span>
            </div>
            {form.groups.map((g: any, idx: number) => (
              <div key={idx} className={styles.section} style={{ gridColumn: "1 / -1", marginBottom: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                  <strong style={{ fontSize: 12 }}>{t("trips.new.group")} {idx + 1}{g.groupNo ? ` — ${g.groupNo}` : ''}</strong>
                  {form.groups.length > 1 && (
                    <button type="button" className={styles.removeBtn} onClick={() => setForm((f: any) => ({ ...f, groups: f.groups.filter((_: any, i: number) => i !== idx) }))}>
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
                <div className={styles.formGrid}>
                  <div className={styles.field}>
                    <label className={styles.label}>{t("trips.new.groupNo")}</label>
                    <input value={g.groupNo} onChange={(e) => setGroup(idx, "groupNo", e.target.value)} />
                  </div>
                  <div className={styles.field}>
                    <label className={styles.label}>{t("trips.new.noOfPax")}</label>
                    <input type="number" min="0" value={g.noOfPax} onChange={(e) => setGroup(idx, "noOfPax", e.target.value)} />
                  </div>
                </div>
              </div>
            ))}
            <div className={styles.field} style={{ gridColumn: "1 / -1" }}>
              <button type="button" className={styles.addBtn} onClick={() => setForm((f: any) => ({ ...f, groups: [...f.groups, emptyGroup()] }))}>
                <Plus size={13} /> {t("trips.new.addGroup")}
              </button>
            </div>
          </div>
        </div>

        {/* 2. VEHICLE + GROUP LEADER */}
        <div className={styles.formGrid} style={{ marginBottom: 16 }}>
          <div className={styles.field}>
            <label className={styles.label}>{t("trips.new.vehicleType")}</label>
            <select value={form.vehicleType} onChange={(e) => setForm((f: any) => ({ ...f, vehicleType: e.target.value }))}>
              <option value="">{t("trips.new.selectVehicleType")}</option>
              {VEHICLE_TYPES.map(v => <option key={v} value={v}>{v === "Bus" ? t("trips.new.vtBus") : v}</option>)}
            </select>
          </div>
          <div className={styles.field}>
            <label className={styles.label}>{t("trips.new.vehicleCount")}</label>
            <input type="number" min="1" max="100" value={form.vehicleCount} onChange={(e) => setForm((f: any) => ({ ...f, vehicleCount: e.target.value }))} placeholder={t("trips.new.vehicleCountPh")} />
          </div>
          <div className={styles.field}>
            <label className={styles.label}>{t("trips.new.groupLeader")}</label>
            <input value={form.groupLeader} onChange={(e) => setForm((f: any) => ({ ...f, groupLeader: e.target.value }))} placeholder={t("trips.new.groupLeaderPh")} />
          </div>
          <div className={styles.field}>
            <label className={styles.label}>{t("trips.new.groupLeaderNo")}</label>
            <input value={form.groupLeaderNo} onChange={(e) => setForm((f: any) => ({ ...f, groupLeaderNo: e.target.value }))} placeholder={t("trips.new.groupLeaderNoPh")} />
          </div>
        </div>

        {/* 3. FLIGHT INFORMATION */}
        <div className={styles.section}>
          <h3 className={styles.sectionTitle}><Plane size={14} /> {t("trips.new.flightInfo")}</h3>
          {form.flights.map((fl: any, idx: number) => (
            <div key={idx} className={styles.legRow}>
              <div className={styles.legNo}>{idx + 1}</div>
              <div className={styles.legFields}>
                <div className={styles.fldType}>
                  <select value={fl.flightType || ""} onChange={(e) => setFlightType(idx, e.target.value)} title={t("trips.new.flightType")}>
                    <option value="">{t("trips.new.flightType")}</option>
                    {FLIGHT_TYPES.map(o => <option key={o.value} value={o.value}>{o.value === "arrival" ? t("trips.new.rtArrival") : t("trips.new.rtDeparture")}</option>)}
                  </select>
                </div>
                <div className={styles.fldNo}>
                  <input placeholder={t("trips.new.flightNo")} value={fl.flightNo} onChange={(e) => setFlight(idx, "flightNo", e.target.value)} />
                </div>
                <div className={styles.fldAirline}>
                  <input placeholder={t("trips.new.airline")} value={fl.airline} onChange={(e) => setFlight(idx, "airline", e.target.value)} />
                </div>
                <div className={styles.fldCity}>
                  <SearchableSelect
                    value={fl.from} onChange={(v) => setFlight(idx, "from", v)}
                    options={CITIES.map(c => ({ value: c.en, label: cityLabel(c, lang) }))}
                    placeholder={t("common.from")} title={`${t("common.from")} — ${t("trips.new.flightCityHint")}`}
                    allowCustom customLabel={t("trips.new.otherCity")}
                  />
                </div>
                <div className={styles.fldCity}>
                  <SearchableSelect
                    value={fl.to} onChange={(v) => setFlight(idx, "to", v)}
                    options={CITIES.map(c => ({ value: c.en, label: cityLabel(c, lang) }))}
                    placeholder={t("common.to")} title={`${t("common.to")} — ${t("trips.new.flightCityHint")}`}
                    allowCustom customLabel={t("trips.new.otherCity")}
                  />
                </div>
                <div className={styles.fldDate}>
                  <input type="date" title={t("trips.new.ttDate")} value={fl.date} onChange={(e) => setFlight(idx, "date", e.target.value)} />
                </div>
                <div className={styles.fldTime}>
                  <input type="time" title={t("trips.new.ttTime")} value={fl.time} onChange={(e) => setFlight(idx, "time", e.target.value)} />
                </div>
                <div className={styles.fldTerminal}>
                  <input
                    placeholder={t("tripDetails.terminal")}
                    aria-label={`${t("tripDetails.terminal")} ${idx + 1}`}
                    value={fl.terminal || ""}
                    onChange={(e) => setFlight(idx, "terminal", e.target.value)}
                  />
                </div>
                <div className={styles.fldPax}>
                  <input
                    type="number"
                    min="0"
                    placeholder={t("tripDetails.flightPax")}
                    aria-label={`${t("tripDetails.flightPax")} ${idx + 1}`}
                    value={fl.pax || ""}
                    onChange={(e) => setFlight(idx, "pax", e.target.value)}
                  />
                </div>
              </div>
              {fl.flightType && (
                <div style={{ fontSize: 11, color: 'var(--color-text-tertiary)', marginTop: 2 }}>
                  {fl.flightType === "arrival" ? t("trips.new.arrivalHint") : t("trips.new.departureHint")}
                </div>
              )}
              {fl.flightType === "departure" && departureTravelMin != null && (
                <div style={{ fontSize: 11, color: 'var(--color-text-tertiary)', marginTop: 2 }}>
                  {t("trips.new.driveTime")}: {departureTravelMin} {t("trips.reports.min")}
                  {departureTravelEstimated ? ` — ${t("trips.new.driveTimeEstimated")}` : ""}
                </div>
              )}
              <button type="button" className={styles.removeBtn} onClick={() => setForm((f: any) => ({ ...f, flights: f.flights.filter((_: any, i: number) => i !== idx) }))}>
                <Trash2 size={13} />
              </button>
            </div>
          ))}
          <button type="button" className={styles.addBtn} onClick={() => setForm((f: any) => ({ ...f, flights: [...f.flights, emptyFlight()] }))}>
            <Plus size={13} /> {t("trips.new.addFlight")}
          </button>
        </div>

        {/* 4. HOTEL INFORMATION */}
        <div className={styles.section}>
          <h3 className={styles.sectionTitle}><Hotel size={14} /> {t("trips.new.hotelInfo")}</h3>
          {form.hotels.map((ht: any, idx: number) => (
            <div key={idx} className={styles.legRow}>
              <div className={styles.legNo}>{idx + 1}</div>
              <div className={styles.legFields}>
                <div className={styles.fldCity}>
                  <SearchableSelect
                    value={ht.city} onChange={(v) => setHotel(idx, "city", v)}
                    options={SAUDI_CITIES.map(c => ({ value: c.en, label: lang === "ar" ? c.ar : c.en }))}
                    placeholder={t("trips.new.city")} title={`${t("trips.new.city")} — ${t("trips.new.flightCityHint")}`}
                    allowCustom customLabel={t("trips.new.otherCity")}
                  />
                </div>
                <div className={styles.fldHotel}>
                  <input placeholder={t("trips.new.hotel")} value={ht.hotel} onChange={(e) => setHotel(idx, "hotel", e.target.value)} />
                </div>
                <div className={styles.fldDate}>
                  <input type="date" title={t("trips.new.ttCheckIn")} value={ht.from} onChange={(e) => setHotel(idx, "from", e.target.value)} />
                </div>
                <div className={styles.fldDate}>
                  <input type="date" title={t("trips.new.ttCheckOut")} value={ht.to} onChange={(e) => setHotel(idx, "to", e.target.value)} />
                </div>
              </div>
              <button type="button" className={styles.removeBtn} onClick={() => setForm((f: any) => ({ ...f, hotels: f.hotels.filter((_: any, i: number) => i !== idx) }))}>
                <Trash2 size={13} />
              </button>
            </div>
          ))}
          <button type="button" className={styles.addBtn} onClick={() => setForm((f: any) => ({ ...f, hotels: [...f.hotels, emptyHotel()] }))}>
            <Plus size={13} /> {t("trips.new.addHotel")}
          </button>
        </div>

        {/* 5. TRIP LEGS — auto-populated from flights + hotels in create mode; manual legs are kept */}
        <div className={styles.section}>
          <h3 className={styles.sectionTitle}>{t("trips.new.legsTitle")}</h3>
          <span style={{ fontSize: 11, color: "var(--color-text-tertiary)", marginBottom: 8, display: "block" }}>
            {t(isEdit ? "trips.edit.legsHint" : "trips.new.legsAutoHint")}
          </span>
          {form.legs.map((leg: any, idx: number) => (
            <div key={leg.id || idx} className={styles.legCard}>
              <div className={styles.legRow}>
                <div className={styles.legNo}>{idx + 1}</div>
                <div className={styles.legFields}>
                  <div className={styles.fldCity}>
                    <SearchableSelect
                      value={leg.origin} onChange={(v) => setLeg(idx, "origin", v)}
                      options={CITIES.map(c => ({ value: c.en, label: cityLabel(c, lang) }))}
                      placeholder={t("common.from")} title={t("common.from")}
                      allowCustom customLabel={t("trips.new.otherCity")}
                    />
                  </div>
                  <div className={styles.fldCity}>
                    <SearchableSelect
                      value={leg.destination} onChange={(v) => setLeg(idx, "destination", v)}
                      options={CITIES.map(c => ({ value: c.en, label: cityLabel(c, lang) }))}
                      placeholder={t("common.to")} title={t("common.to")}
                      allowCustom customLabel={t("trips.new.otherCity")}
                    />
                  </div>
                  <div className={styles.fldDate}>
                    <input type="date" title={t("trips.new.ttDate")} value={leg.legDate} onChange={(e) => setLeg(idx, "legDate", e.target.value)} />
                  </div>
                  <div className={styles.fldTime}>
                    <input type="time" title={t("trips.new.ttDeparture")} value={leg.departureTime} onChange={(e) => setLeg(idx, "departureTime", e.target.value)} />
                  </div>
                  <div className={styles.fldTime}>
                    <input type="time" title={t("tripDetails.arrivalTime")} aria-label={`${t("tripDetails.arrivalTime")} ${idx + 1}`} value={leg.arrivalTime || ""} onChange={(e) => setLeg(idx, "arrivalTime", e.target.value)} />
                  </div>
                  <div className={styles.fldPax}>
                    <input
                      type="number" min="0"
                      placeholder={t("tripDetails.paxPlanned")}
                      aria-label={`${t("tripDetails.paxPlanned")} ${idx + 1}`}
                      value={leg.paxPlanned ?? ""}
                      onChange={(e) => setLeg(idx, "paxPlanned", e.target.value)}
                    />
                  </div>
                  {leg.source === "manual" && (
                    <span style={{ fontSize: 9, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em", padding: "1px 6px", borderRadius: 9999, background: "var(--color-primary-light, #eff6ff)", color: "var(--color-primary)" }}>
                      {t("trips.new.manualLeg")}
                    </span>
                  )}
                  {leg.routeType === "ziyarah" && <span style={{ fontSize: 10, color: "var(--color-text-secondary)" }}>{t("trips.new.ziyarah")}</span>}
                  {leg.hotel ? <span style={{ fontSize: 10, color: "var(--color-text-tertiary)" }}>{leg.hotel}</span> : null}
                  {reqSummary(leg.vehicleRequirements) && (
                    <span className={styles.reqBadge}>{reqSummary(leg.vehicleRequirements)}</span>
                  )}
                </div>
                <button type="button" className={styles.removeBtn} onClick={() => setForm((f: any) => ({ ...f, legs: f.legs.filter((_: any, i: number) => i !== idx) }))}>
                  <Trash2 size={13} />
                </button>
              </div>

              <div className={styles.legDetails}>
                <div className={styles.legDetailGrid}>
                  <div className={styles.field}>
                    <label className={styles.label}>{t("tripDetails.luggage")}</label>
                    <input value={leg.luggage || ""} onChange={(e) => setLeg(idx, "luggage", e.target.value)} placeholder={t("tripDetails.luggagePh")} />
                  </div>
                  <div className={styles.field}>
                    <label className={styles.label}>{t("tripDetails.flightTerminal")}</label>
                    <input value={leg.flightTerminal || ""} onChange={(e) => setLeg(idx, "flightTerminal", e.target.value)} placeholder={t("tripDetails.terminal")} />
                  </div>
                  <div className={styles.field}>
                    <label className={styles.label}>{t("tripDetails.pickupPoint")}</label>
                    <input value={leg.pickupPoint || ""} onChange={(e) => setLeg(idx, "pickupPoint", e.target.value)} placeholder={t("tripDetails.pickupPointPh")} />
                  </div>
                  <div className={styles.field}>
                    <label className={styles.label}>{t("tripDetails.pickupMapLink")}</label>
                    <input value={leg.pickupMapLink || ""} onChange={(e) => setLeg(idx, "pickupMapLink", e.target.value)} placeholder={t("tripDetails.pickupMapLinkPh")} />
                  </div>
                  <div className={styles.field} style={{ gridColumn: "1 / -1" }}>
                    <label className={styles.label}>{t("tripDetails.specialRequests")}</label>
                    <textarea rows={2} value={leg.specialRequests || ""} onChange={(e) => setLeg(idx, "specialRequests", e.target.value)} placeholder={t("tripDetails.specialRequestsPh")} />
                  </div>
                </div>

                <div className={styles.subBlock}>
                  <div className={styles.subHead}>
                    <strong><MapPin size={12} /> {t("tripDetails.stops")}</strong>
                    <button type="button" className={styles.addBtn} onClick={() => addLegStop(idx)}>
                      <Plus size={12} /> {t("tripDetails.addStop")}
                    </button>
                  </div>
                  {(leg.stops || []).map((stop: any, sIdx: number) => (
                    <div key={sIdx} className={styles.stopRow}>
                      <input placeholder={t("tripDetails.stopName")} aria-label={`${t("tripDetails.stopName")} ${sIdx + 1}`} value={stop.name || ""} onChange={(e) => setLegStop(idx, sIdx, "name", e.target.value)} />
                      <input placeholder={t("tripDetails.stopAddress")} value={stop.address || ""} onChange={(e) => setLegStop(idx, sIdx, "address", e.target.value)} />
                      <input placeholder={t("tripDetails.stopTime")} value={stop.time || ""} onChange={(e) => setLegStop(idx, sIdx, "time", e.target.value)} />
                      <input placeholder={t("tripDetails.stopNotes")} value={stop.notes || ""} onChange={(e) => setLegStop(idx, sIdx, "notes", e.target.value)} />
                      <button type="button" className={styles.iconBtn} aria-label={t("tripDetails.moveStopUp")} disabled={sIdx === 0} onClick={() => moveLegStop(idx, sIdx, -1)}><ArrowUp size={12} /></button>
                      <button type="button" className={styles.iconBtn} aria-label={t("tripDetails.moveStopDown")} disabled={sIdx === (leg.stops || []).length - 1} onClick={() => moveLegStop(idx, sIdx, 1)}><ArrowDown size={12} /></button>
                      <button type="button" className={styles.removeBtn} aria-label={t("tripDetails.removeStop")} onClick={() => removeLegStop(idx, sIdx)}><Trash2 size={12} /></button>
                    </div>
                  ))}
                </div>

                <div className={styles.subBlock}>
                  <div className={styles.subHead}>
                    <strong><Users size={12} /> {t("tripDetails.vehicleRequirements")}{reqSummary(leg.vehicleRequirements) ? ` — ${reqSummary(leg.vehicleRequirements)}` : ""}</strong>
                    <button type="button" className={styles.addBtn} onClick={() => addLegRequirement(idx)}>
                      <Plus size={12} /> {t("tripDetails.addVehicle")}
                    </button>
                  </div>
                  {(leg.vehicleRequirements || []).map((req: any, rIdx: number) => (
                    <div key={rIdx} className={styles.reqRow}>
                      <select aria-label={`${t("tripDetails.vehicleType")} ${rIdx + 1}`} value={req.vehicleType} onChange={(e) => setLegRequirement(idx, rIdx, "vehicleType", e.target.value)}>
                        {VEHICLE_TYPES.map(v => <option key={v} value={v}>{v}</option>)}
                      </select>
                      <input type="number" min="1" max="50" aria-label={`${t("tripDetails.vehicleCount")} ${rIdx + 1}`} value={req.count} onChange={(e) => setLegRequirement(idx, rIdx, "count", e.target.value)} />
                      <button type="button" className={styles.removeBtn} aria-label={t("tripDetails.removeVehicle")} onClick={() => removeLegRequirement(idx, rIdx)}><Trash2 size={12} /></button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ))}
          <div className={styles.field} style={{ gridColumn: "1 / -1", marginTop: 8 }}>
            <button type="button" className={styles.secondaryBtn} onClick={regenerateLegs}>
              <RefreshCw size={13} /> {t("trips.new.regenerateLegs")}
            </button>
          </div>
          <button
            type="button"
            className={styles.addBtn}
            onClick={() => setForm((f: any) => ({ ...f, legs: [...f.legs, emptyLegForm({ vehicleType: f.vehicleType, vehicleCount: f.vehicleCount })] }))}
          >
            <Plus size={13} /> {t("trips.new.addLeg")}
          </button>
        </div>

        <div className={styles.field}>
          <label className={styles.label}>{t("common.notes")}</label>
          <textarea value={form.notes} onChange={(e) => setForm((f: any) => ({ ...f, notes: e.target.value }))} rows={3} />
        </div>

        <div className={styles.field}>
          <label className={styles.label}>{t("trips.new.sellingPrice")}</label>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <input
              type="number" min="0" step="0.01"
              value={form.sellingPrice}
              onChange={(e) => setForm((f: any) => ({ ...f, sellingPrice: e.target.value }))}
              placeholder={t("trips.new.sellingPricePh")}
              style={{ flex: 1 }}
            />
            <button type="button" className={styles.secondaryBtn} onClick={suggestPrice} disabled={suggesting}>
              <RefreshCw size={13} /> {suggesting ? t("trips.new.suggesting") : t("trips.new.suggestPrice")}
            </button>
          </div>
          {priceError && (
            <div role="alert" style={{ marginTop: 6, fontSize: 11, color: "#b91c1c" }}>
              {priceError}
            </div>
          )}
          {priceSuggestion && (
            <div style={{
              marginTop: 6, fontSize: 11,
              color: priceSuggestion.unpriced ? "#b45309" : "var(--color-text-secondary)",
            }}>
              <div>
                {priceSuggestion.unpriced
                  ? t("trips.new.pricePartial")
                      .replace("{{priced}}", String(priceSuggestion.pricedLegCount))
                      .replace("{{total}}", String(priceSuggestion.legCount))
                  : t("trips.new.priceFromCards").replace(
                      "{{total}}",
                      formatCurrency(priceSuggestion.suggestedPrice, lang),
                    )}
              </div>
              {priceSuggestion.suggestedPrice > 0 && (
                <div style={{ marginTop: 2 }}>
                  {priceSuggestion.priceIncludesVat
                    ? t("trips.new.priceVatIncluded").replace("{{vat}}", formatCurrency(priceSuggestion.vatAmount, lang))
                    : t("trips.new.priceVatAdded")
                        .replace("{{vat}}", formatCurrency(priceSuggestion.vatAmount, lang))
                        .replace("{{total}}", formatCurrency(priceSuggestion.total, lang))}
                </div>
              )}
              {priceSuggestion.unpriced && priceSuggestion.legs.some((l) => !l.priced) && (
                <ul style={{ margin: "4px 0 0", paddingInlineStart: 18 }}>
                  {priceSuggestion.legs.map((leg, i) =>
                    leg.priced ? null : (
                      <li key={i}>
                        {t("trips.new.priceUnpricedLeg")
                          .replace("{{leg}}", String(i + 1))
                          .replace("{{route}}", `${leg.origin} → ${leg.destination}`)}
                      </li>
                    ),
                  )}
                </ul>
              )}
            </div>
          )}
        </div>

        {timeChangePrompt && (
          <div
            role="alert"
            style={{
              border: "1px solid #f59e0b", background: "#fffbeb", borderRadius: 8,
              padding: 12, marginTop: 12, fontSize: 12,
            }}
          >
            <strong style={{ display: "block", marginBottom: 4 }}>{t("trips.edit.timeChangesTitle")}</strong>
            <p style={{ margin: "0 0 8px" }}>{t("trips.edit.timeChangesDesc")}</p>
            <ul style={{ margin: "0 0 10px", paddingInlineStart: 18 }}>
              {timeChangePrompt.changes.map((c: any, i: number) => (
                <li key={c.legId || i} style={{ marginBottom: 2 }}>
                  <strong>{c.legCode || `${c.origin} → ${c.destination}`}</strong>
                  {c.legCode ? ` ${c.origin} → ${c.destination}: ` : ": "}
                  {`${c.before?.legDate || "—"} ${c.before?.departureTime || "—"} → ${c.after?.legDate || "—"} ${c.after?.departureTime || "—"}`}
                  {c.assigned ? ` (${t("trips.edit.timeChangeAssigned")})` : ""}
                </li>
              ))}
            </ul>
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button
                type="button"
                className={styles.secondaryBtn}
                onClick={() => setTimeChangePrompt(null)}
                disabled={submitting}
              >
                {t("trips.edit.timeChangesCancel")}
              </button>
              <button
                type="button"
                className={styles.submitBtn}
                onClick={confirmTimeChanges}
                disabled={submitting}
              >
                {t("trips.edit.timeChangesConfirm")}
              </button>
            </div>
          </div>
        )}

        {duplicateWarning && (
          <div className={styles.duplicateWarning} role="alert">
            <div className={styles.duplicateHead}>
              <AlertTriangle size={14} /> {t("tripDetails.duplicateTitle")}
            </div>
            <p className={styles.duplicateText}>{t("tripDetails.duplicateDesc")}</p>
            <ul className={styles.duplicateList}>
              {duplicateWarning.duplicates.map((d: any, i: number) => (
                <li key={d.tripId || i}>
                  <Link href={`/dashboard/trips/${d.tripId}`} className={styles.duplicateLink}>
                    {d.tripNumber || d.tripId}
                  </Link>
                  {d.tripTitle ? ` · ${d.tripTitle}` : ""}
                  {d.agentName ? ` · ${d.agentName}` : ""}
                  {(d.reasons || []).length > 0 ? ` — ${(d.reasons || []).join("; ")}` : ""}
                </li>
              ))}
            </ul>
            <div className={styles.duplicateActions}>
              <button type="button" className={styles.secondaryBtn} onClick={() => { setDuplicateWarning(null); setPendingBody(null); }} disabled={submitting}>
                {t("common.cancel")}
              </button>
              <button type="button" className={styles.submitBtn} onClick={continueDespiteDuplicates} disabled={submitting}>
                {t("tripDetails.continueAnyway")}
              </button>
            </div>
          </div>
        )}

        {draftNote && !isEdit && (
          <div className={styles.draftNote}>
            <span>{draftNote === "saved" ? t("trips.new.draftSaved") : t("trips.new.draftRestored")}</span>
            <button type="button" onClick={discardDraft}>{t("trips.new.discardDraft")}</button>
          </div>
        )}

        <div className={styles.formActions}>
          {!isEdit && (
            <button type="button" className={styles.secondaryBtn} onClick={saveDraft} disabled={submitting}>
              <FileDown size={14} /> {t("trips.new.saveDraft")}
            </button>
          )}
          <button type="button" className={styles.secondaryBtn} onClick={handlePdf} disabled={submitting}>
            <Printer size={14} /> {t("trips.new.pdf")}
          </button>
          <button type="submit" className={styles.submitBtn} disabled={submitting || locked}>
            <Save size={14} /> {isEdit
              ? (submitting ? t("trips.edit.saving") : t("trips.edit.save"))
              : (submitting ? t("trips.new.generating") : t("trips.new.generateEstimate"))}
          </button>
        </div>
      </form>
    </div>
  );
}
