"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertTriangle, Bus, Calendar, MapPin, RefreshCw, UserRound } from "lucide-react";
import { formatDate, useLanguage } from "@/lib/i18n";
import { api } from "@/services/api";
import {
  addDaysIso,
  blockPosition,
  isValidIsoDate,
  nowLinePct,
  riyadhToday,
  type DispatchBoardAssignment,
  type DispatchBoardBlock,
  type DispatchBoardBus,
  type DispatchBoardData,
  type DispatchBoardDriver,
  type DispatchBoardLeg,
  type DriverTurnOrder,
  type TurnOrderDriver,
} from "@/services/dispatchBoard";
import styles from "./page.module.css";

const HOURS = Array.from({ length: 24 }, (_, hour) => hour);

type DragPayload =
  | { kind: "leg"; legId: string }
  | { kind: "proposal"; legId: string; assignmentId: string; fromBusId: string };

interface AssignSlotsResponse {
  leg?: {
    assignments?: any[];
    requiredVehicles?: number;
    requiredVehicleCount?: number;
  } | null;
  warnings?: any[];
  slots?: number;
}

function assignmentIsActive(a: any): boolean {
  const status = a?.approvalStatus || a?.approval_status || "approved";
  return status !== "rejected" && status !== "withdrawn";
}

const STATUS_BLOCK_CLASS: Record<string, string> = {
  scheduled: styles.statusScheduled,
  assigned: styles.statusAssigned,
  en_route: styles.statusEnRoute,
  at_pickup: styles.statusAtPickup,
  picked_up: styles.statusPickedUp,
  delayed: styles.statusDelayed,
  completed: styles.statusCompleted,
};

function typesMatch(a?: string | null, b?: string | null): boolean {
  const A = String(a || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const B = String(b || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!A || !B) return true;
  return A === B || A.includes(B) || B.includes(A);
}

function legActiveAssignments(leg: DispatchBoardLeg): DispatchBoardAssignment[] {
  return (leg.assignments || []).filter(assignmentIsActive);
}

function TimelineBoardContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { lang, t } = useLanguage();

  const [date, setDate] = useState<string>(() => {
    const param = searchParams?.get("date") || "";
    return isValidIsoDate(param) ? param : riyadhToday();
  });
  const [board, setBoard] = useState<DispatchBoardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [banner, setBanner] = useState<{ kind: "success" | "error" | "info"; text: string } | null>(null);
  const [drag, setDrag] = useState<DragPayload | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const requestSeq = useRef(0);
  const turnOrderCache = useRef<Map<string, TurnOrderDriver[]>>(new Map());

  const loadBoard = useCallback(async (targetDate: string, showSpinner = true) => {
    const seq = ++requestSeq.current;
    turnOrderCache.current.clear();
    if (showSpinner) setLoading(true);
    try {
      const data = await api.get<DispatchBoardData>(`/dispatch-board?date=${encodeURIComponent(targetDate)}`);
      if (seq !== requestSeq.current) return;
      if (
        data
        && typeof data === "object"
        && Array.isArray(data.legs)
        && Array.isArray(data.buses)
        && Array.isArray(data.drivers)
        && Array.isArray(data.unassignedLegs)
      ) {
        setBoard(data);
        setLoadError("");
      } else {
        setLoadError("");
        setBoard((prev) => (prev && prev.date === targetDate ? prev : null));
      }
    } catch (err) {
      if (seq !== requestSeq.current) return;
      setLoadError(err instanceof Error && err.message ? err.message : "");
      setBoard((prev) => (prev && prev.date === targetDate ? prev : null));
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    setBanner(null);
    void loadBoard(date);
  }, [date, loadBoard]);

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  const buses = board?.buses || [];
  const drivers = board?.drivers || [];
  const unassigned = board?.unassignedLegs || [];
  const prevNear = board?.nearestDays?.previous || null;
  const nextNear = board?.nearestDays?.next || null;
  const nowPct = useMemo(() => nowLinePct(nowMs, date), [nowMs, date]);

  function goToDate(next: string) {
    if (!isValidIsoDate(next) || next === date) return;
    setBoard(null);
    setBanner(null);
    setLoadError("");
    setDate(next);
    router.replace(`/dashboard/trips/dispatch/board?date=${next}`);
  }

  function refresh() {
    setBanner(null);
    void loadBoard(date, false);
  }

  // ─── drag state helpers ───

  function startLegDrag(e: React.DragEvent, legId: string) {
    setDrag({ kind: "leg", legId });
    try {
      if (e.dataTransfer) {
        e.dataTransfer.setData("text/plain", legId);
        e.dataTransfer.effectAllowed = "move";
      }
    } catch {
      /* jsdom / older browsers without dataTransfer */
    }
  }

  function startProposalDrag(e: React.DragEvent, block: DispatchBoardBlock) {
    if (!block.legId || !block.assignmentId || !block.busId) return;
    setDrag({ kind: "proposal", legId: block.legId, assignmentId: block.assignmentId, fromBusId: block.busId });
    try {
      if (e.dataTransfer) {
        e.dataTransfer.setData("text/plain", `proposal:${block.legId}:${block.assignmentId}:${block.busId}`);
        e.dataTransfer.effectAllowed = "move";
      }
    } catch {
      /* ignore */
    }
  }

  function endDrag() {
    setDrag(null);
    setDragOver(null);
  }

  function resolveDrag(e?: React.DragEvent): DragPayload | null {
    if (drag) return drag;
    let raw = "";
    try {
      raw = e?.dataTransfer?.getData("text/plain") || "";
    } catch {
      raw = "";
    }
    if (!raw) return null;
    if (raw.startsWith("proposal:")) {
      const [, legId, assignmentId, fromBusId] = raw.split(":");
      if (legId && assignmentId && fromBusId) {
        return { kind: "proposal", legId, assignmentId, fromBusId };
      }
      return null;
    }
    return { kind: "leg", legId: raw };
  }

  function handleRowDragOver(e: React.DragEvent, key: string) {
    e.preventDefault();
    try {
      if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
    } catch {
      /* ignore */
    }
    if (dragOver !== key) setDragOver(key);
  }

  function handleRowDragLeave(key: string) {
    setDragOver((prev) => (prev === key ? null : prev));
  }

  // ─── messages ───

  function refuse(reason: string) {
    setBanner({ kind: "error", text: t("dispatchBoard.dropRefused").replace("{reason}", reason) });
  }

  function succeed(text: string) {
    setBanner({ kind: "success", text });
  }

  function info(text: string) {
    setBanner({ kind: "info", text });
  }

  // ─── board lookups ───

  function getLeg(legId: string): DispatchBoardLeg | null {
    return board?.legs.find((l) => l.legId === legId)
      || board?.unassignedLegs.find((l) => l.legId === legId)
      || null;
  }

  function busUnavailableReason(bus: DispatchBoardBus): string {
    const legBlock = bus.blocks.find((b) => b.kind === "leg" || b.kind === "conflict");
    if (legBlock) {
      return t("dispatchBoard.refusedBusBusy")
        .replace("{bus}", bus.plateNumber)
        .replace("{leg}", legBlock.label);
    }
    const maintenanceBlock = bus.blocks.find((b) => b.kind === "maintenance");
    if (maintenanceBlock || bus.readinessStatus === "in_maintenance" || bus.status === "maintenance") {
      return t("dispatchBoard.refusedBusMaintenance").replace("{bus}", bus.plateNumber);
    }
    if (bus.hasExpiredDocs) {
      return t("dispatchBoard.refusedBusExpiredDocs").replace("{bus}", bus.plateNumber);
    }
    return t("dispatchBoard.refusedBusNotReady")
      .replace("{bus}", bus.plateNumber)
      .replace("{status}", bus.readinessStatus || bus.status || "—");
  }

  function driverUnavailableReason(driver: DispatchBoardDriver): string {
    if (driver.onLeave) {
      return t("dispatchBoard.refusedDriverOnLeave").replace("{driver}", driver.name);
    }
    if (driver.unavailableReason && driver.unavailableReason.trim()) {
      return t("dispatchBoard.refusedDriverUnavailable")
        .replace("{driver}", driver.name)
        .replace("{reason}", driver.unavailableReason);
    }
    const block = driver.blocks.find((b) => b.kind === "leg" || b.kind === "conflict");
    return t("dispatchBoard.refusedDriverBusy")
      .replace("{driver}", driver.name)
      .replace("{leg}", block?.label || "—");
  }

  function usedDriverIds(leg: DispatchBoardLeg): Set<string> {
    const ids = new Set<string>();
    for (const a of legActiveAssignments(leg)) {
      if (a.driverId) ids.add(a.driverId);
      if (a.secondDriverId) ids.add(a.secondDriverId);
    }
    return ids;
  }

  async function fetchTurnOrderDrivers(legId: string): Promise<TurnOrderDriver[] | null> {
    const cached = turnOrderCache.current.get(legId);
    if (cached) return cached;
    try {
      const data = await api.get<DriverTurnOrder>(
        `/operations/legs/${encodeURIComponent(legId)}/driver-turn-order`,
      );
      if (data && Array.isArray(data.drivers)) {
        turnOrderCache.current.set(legId, data.drivers);
        return data.drivers;
      }
      return null;
    } catch {
      // Turn order is authoritative when available; fall back to board drivers otherwise.
      return null;
    }
  }

  async function pickDriverForBus(
    leg: DispatchBoardLeg,
    exclude: Set<string>,
  ): Promise<{ id: string; name: string } | null> {
    const order = await fetchTurnOrderDrivers(leg.legId);
    if (order) {
      const candidate = order
        .filter((d) => d && d.available === true && typeof d.driverId === "string" && d.driverId.length > 0)
        .slice()
        .sort((a, b) => (a.turnPosition ?? Number.MAX_SAFE_INTEGER) - (b.turnPosition ?? Number.MAX_SAFE_INTEGER))
        .find((d) => !exclude.has(d.driverId));
      return candidate ? { id: candidate.driverId, name: candidate.name || "Driver" } : null;
    }
    const fallback = drivers.find(
      (d) => d.available && !d.onLeave && !d.unavailableReason && !exclude.has(d.id),
    );
    return fallback ? { id: fallback.id, name: fallback.name } : null;
  }

  function pickFreeBusForLeg(leg: DispatchBoardLeg, driverId: string, excludeBusIds: Set<string>): DispatchBoardBus | null {
    const pool = buses.filter((bus) => bus.available && !excludeBusIds.has(bus.id) && typesMatch(leg.vehicleType, bus.vehicleType));
    return pool.find((bus) => bus.defaultDriverId === driverId) || pool[0] || null;
  }

  function buildSlots(
    leg: DispatchBoardLeg,
    newSlot: { busId: string; driverId: string },
  ): { slots: Array<{ slotIndex: number; busId: string; driverId: string }> | null; error?: string } {
    const own = legActiveAssignments(leg).filter((a) => !!a.busId);
    const slots: Array<{ slotIndex: number; busId: string; driverId: string }> = [];
    for (let i = 0; i < own.length; i++) {
      const a = own[i];
      if (!a.driverId) return { slots: null, error: t("dispatchBoard.refusedExistingSlotNoDriver") };
      slots.push({ slotIndex: i, busId: a.busId as string, driverId: a.driverId });
    }
    slots.push({ slotIndex: own.length, busId: newSlot.busId, driverId: newSlot.driverId });
    return { slots };
  }

  function newAssignmentsFromResponse(res: AssignSlotsResponse | null | undefined): any[] {
    return Array.isArray(res?.leg?.assignments) ? (res!.leg!.assignments as any[]) : [];
  }

  function summarizeAssignResponse(
    leg: DispatchBoardLeg,
    res: AssignSlotsResponse | null | undefined,
  ): { returned: any[]; assigned: number; required: number; partial: boolean } {
    const returned = newAssignmentsFromResponse(res);
    const active = returned.filter(assignmentIsActive);
    const responseLeg = res?.leg;
    const hasResponseAssignments = Array.isArray(responseLeg?.assignments);
    const rawRequired = Number(
      responseLeg?.requiredVehicles ?? responseLeg?.requiredVehicleCount ?? leg.requiredVehicles ?? 1,
    );
    const required = Number.isFinite(rawRequired) && rawRequired >= 1 ? Math.floor(rawRequired) : 1;
    const assigned = hasResponseAssignments ? active.length : returned.length;
    return { returned, assigned, required, partial: hasResponseAssignments && assigned < required };
  }

  function isProposedAssignment(a: any): boolean {
    return (a?.approvalStatus || a?.approval_status) === "proposed";
  }

  // ─── drop handlers ───

  async function assignLegToBus(legId: string, bus: DispatchBoardBus) {
    setBusy(true);
    try {
      const leg = getLeg(legId);
      if (!leg) {
        refuse(t("dispatchBoard.refusedLegNotFound"));
        return;
      }
      if (!bus.available) {
        refuse(busUnavailableReason(bus));
        return;
      }
      if (!typesMatch(leg.vehicleType, bus.vehicleType)) {
        refuse(
          t("dispatchBoard.refusedBusType")
            .replace("{bus}", bus.plateNumber)
            .replace("{busType}", bus.vehicleType || "—")
            .replace("{required}", leg.vehicleType || "—"),
        );
        return;
      }
      const active = legActiveAssignments(leg);
      if (active.some((a) => a.busId === bus.id)) {
        refuse(t("dispatchBoard.refusedDuplicateBus").replace("{bus}", bus.plateNumber));
        return;
      }
      const driver = await pickDriverForBus(leg, usedDriverIds(leg));
      if (!driver) {
        refuse(t("dispatchBoard.refusedNoFreeDriver").replace("{bus}", bus.plateNumber));
        return;
      }
      const built = buildSlots(leg, { busId: bus.id, driverId: driver.id });
      if (!built.slots) {
        refuse(built.error || t("dispatchBoard.assignFailed"));
        return;
      }
      const res = await api.post<AssignSlotsResponse>(
        `/operations/trip-legs/${encodeURIComponent(legId)}/assign-slots`,
        { slots: built.slots, allowPartial: true },
      );
      const summary = summarizeAssignResponse(leg, res);
      const created = summary.returned.find((a) => a.busId === bus.id) || summary.returned[summary.returned.length - 1];
      const code = leg.legCode || leg.legId;
      if (summary.partial) {
        info(
          t("dispatchBoard.partialSaved")
            .replace("{assigned}", String(summary.assigned))
            .replace("{required}", String(summary.required)),
        );
      } else {
        succeed(
          isProposedAssignment(created)
            ? t("dispatchBoard.proposedResult").replace("{leg}", code).replace("{bus}", bus.plateNumber)
            : t("dispatchBoard.assignedResult").replace("{leg}", code).replace("{bus}", bus.plateNumber),
        );
      }
    } catch (err) {
      refuse(err instanceof Error && err.message ? err.message : t("dispatchBoard.assignFailed"));
    } finally {
      setBusy(false);
      void loadBoard(date, false);
    }
  }

  async function assignLegToDriver(legId: string, driver: DispatchBoardDriver) {
    setBusy(true);
    try {
      const leg = getLeg(legId);
      if (!leg) {
        refuse(t("dispatchBoard.refusedLegNotFound"));
        return;
      }
      if (driver.onLeave || !driver.available) {
        refuse(driverUnavailableReason(driver));
        return;
      }
      const active = legActiveAssignments(leg);
      if (active.some((a) => a.driverId === driver.id || a.secondDriverId === driver.id)) {
        refuse(t("dispatchBoard.refusedDuplicateDriver").replace("{driver}", driver.name));
        return;
      }
      const usedBuses = new Set(active.map((a) => a.busId).filter(Boolean) as string[]);
      const bus = pickFreeBusForLeg(leg, driver.id, usedBuses);
      if (!bus) {
        refuse(t("dispatchBoard.refusedNoFreeBus").replace("{driver}", driver.name));
        return;
      }
      const built = buildSlots(leg, { busId: bus.id, driverId: driver.id });
      if (!built.slots) {
        refuse(built.error || t("dispatchBoard.assignFailed"));
        return;
      }
      const res = await api.post<AssignSlotsResponse>(
        `/operations/trip-legs/${encodeURIComponent(legId)}/assign-slots`,
        { slots: built.slots, allowPartial: true },
      );
      const summary = summarizeAssignResponse(leg, res);
      const created = summary.returned.find((a) => a.busId === bus.id && a.driverId === driver.id)
        || summary.returned.find((a) => a.busId === bus.id)
        || summary.returned[summary.returned.length - 1];
      const code = leg.legCode || leg.legId;
      if (summary.partial) {
        info(
          t("dispatchBoard.partialSaved")
            .replace("{assigned}", String(summary.assigned))
            .replace("{required}", String(summary.required)),
        );
      } else {
        succeed(
          isProposedAssignment(created)
            ? t("dispatchBoard.proposedResult").replace("{leg}", code).replace("{bus}", bus.plateNumber)
            : t("dispatchBoard.assignedResult").replace("{leg}", code).replace("{bus}", bus.plateNumber),
        );
      }
    } catch (err) {
      refuse(err instanceof Error && err.message ? err.message : t("dispatchBoard.assignFailed"));
    } finally {
      setBusy(false);
      void loadBoard(date, false);
    }
  }

  async function moveProposal(payload: Extract<DragPayload, { kind: "proposal" }>, bus: DispatchBoardBus) {
    setBusy(true);
    try {
      const leg = getLeg(payload.legId);
      if (!leg) {
        refuse(t("dispatchBoard.refusedLegNotFound"));
        return;
      }
      if (payload.fromBusId === bus.id) {
        info(t("dispatchBoard.proposalSameBus"));
        return;
      }
      if (!bus.available) {
        refuse(busUnavailableReason(bus));
        return;
      }
      if (!typesMatch(leg.vehicleType, bus.vehicleType)) {
        refuse(
          t("dispatchBoard.refusedBusType")
            .replace("{bus}", bus.plateNumber)
            .replace("{busType}", bus.vehicleType || "—")
            .replace("{required}", leg.vehicleType || "—"),
        );
        return;
      }
      if (legActiveAssignments(leg).some((a) => a.busId === bus.id)) {
        refuse(t("dispatchBoard.refusedDuplicateBus").replace("{bus}", bus.plateNumber));
        return;
      }
      const res = await api.patch<{ leg?: { assignments?: any[] } }>(
        `/operations/trip-legs/${encodeURIComponent(payload.legId)}/assignments/${encodeURIComponent(payload.assignmentId)}`,
        { busId: bus.id },
      );
      const updated = newAssignmentsFromResponse(res).find((a) => a.id === payload.assignmentId);
      const code = leg.legCode || leg.legId;
      succeed(
        isProposedAssignment(updated)
          ? t("dispatchBoard.proposalMoved").replace("{leg}", code).replace("{bus}", bus.plateNumber)
          : t("dispatchBoard.assignedResult").replace("{leg}", code).replace("{bus}", bus.plateNumber),
      );
    } catch (err) {
      refuse(err instanceof Error && err.message ? err.message : t("dispatchBoard.assignFailed"));
    } finally {
      setBusy(false);
      void loadBoard(date, false);
    }
  }

  async function handleBusDrop(e: React.DragEvent, bus: DispatchBoardBus) {
    e.preventDefault();
    const payload = resolveDrag(e);
    setDragOver(null);
    setDrag(null);
    if (!payload || busy) return;
    if (payload.kind === "proposal") {
      await moveProposal(payload, bus);
      return;
    }
    await assignLegToBus(payload.legId, bus);
  }

  async function handleDriverDrop(e: React.DragEvent, driver: DispatchBoardDriver) {
    e.preventDefault();
    const payload = resolveDrag(e);
    setDragOver(null);
    setDrag(null);
    if (!payload || busy) return;
    if (payload.kind === "proposal") {
      setBanner({ kind: "error", text: t("dispatchBoard.refusedProposalDriver") });
      return;
    }
    await assignLegToDriver(payload.legId, driver);
  }

  // ─── rendering helpers ───

  function renderBlock(block: DispatchBoardBlock, rowKey: string) {
    const pos = blockPosition(block.startAt, block.endAt, date);
    if (!pos) return null;
    const isLegBlock = block.kind === "leg" || block.kind === "conflict";
    const isConflict = block.kind === "conflict";
    const isProposal = isLegBlock && block.approvalStatus === "proposed";
    const canDrag = isProposal && !!block.legId && !!block.assignmentId && !!block.busId;
    const kindClass = isLegBlock
      ? STATUS_BLOCK_CLASS[block.status || "scheduled"] || styles.statusScheduled
      : block.kind === "maintenance"
        ? styles.blockMaintenance
        : styles.blockLeave;
    const className = [
      styles.block,
      kindClass,
      isConflict ? styles.blockConflict : "",
      canDrag ? styles.blockProposed : "",
    ].filter(Boolean).join(" ");
    const label = isLegBlock
      ? block.label
      : block.kind === "maintenance"
        ? t("dispatchBoard.maintenance")
        : t("dispatchBoard.leave");
    const tooltip = isLegBlock
      ? [
          `${block.label}${block.origin && block.destination ? ` · ${block.origin} → ${block.destination}` : ""}`,
          isConflict
            ? t("dispatchBoard.conflictWith").replace("{leg}", block.conflictWithLegCode || block.conflictWithLegId || "—")
            : "",
          isProposal ? t("dispatchBoard.proposed") : "",
        ].filter(Boolean).join(" — ")
      : block.kind === "maintenance"
        ? block.label
        : t("dispatchBoard.leave");
    return (
      <div
        key={`${rowKey}:${block.id || `${block.kind}-${block.legId || block.label}`}`}
        className={className}
        style={{ left: `${pos.leftPct}%`, width: `${pos.widthPct}%` }}
        title={tooltip}
        draggable={canDrag}
        onDragStart={canDrag ? (e) => startProposalDrag(e, block) : undefined}
        onDragEnd={canDrag ? endDrag : undefined}
        data-block-kind={block.kind}
        data-leg-id={block.legId}
        data-approval-status={block.approvalStatus || undefined}
        data-conflict-with={block.conflictWithLegId || undefined}
      >
        <span className={styles.blockLabel}>{label}</span>
        {isLegBlock && block.origin && block.destination && (
          <span className={styles.blockRoute}>{block.origin} → {block.destination}</span>
        )}
        {(isConflict || isProposal) && (
          <span className={styles.blockBadges}>
            {isConflict && <span className={styles.blockBadge}>{t("dispatchBoard.conflict")}</span>}
            {isProposal && <span className={styles.blockBadge}>{t("dispatchBoard.proposed")}</span>}
          </span>
        )}
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <Link href="/dashboard/trips/dispatch" className={styles.backLink}>
        ← {t("dispatchBoard.backToDispatch")}
      </Link>

      <div className={styles.pageHeader}>
        <div>
          <h1 className={styles.pageTitle}>{t("dispatchBoard.title")}</h1>
          <p className={styles.pageDesc}>{t("dispatchBoard.subtitle")}</p>
        </div>
        <div className={styles.headerActions}>
          <div className={styles.dateControls}>
            <button
              type="button"
              className={styles.arrowBtn}
              onClick={() => goToDate(addDaysIso(date, -1))}
              aria-label={t("dispatchBoard.prevDay")}
            >
              ‹
            </button>
            <input
              type="date"
              className={styles.dateInput}
              value={date}
              aria-label={t("dispatchBoard.dateLabel")}
              onChange={(e) => {
                const value = e.target.value;
                if (isValidIsoDate(value)) goToDate(value);
              }}
            />
            <button
              type="button"
              className={styles.arrowBtn}
              onClick={() => goToDate(addDaysIso(date, 1))}
              aria-label={t("dispatchBoard.nextDay")}
            >
              ›
            </button>
          </div>
          <button type="button" className={styles.secondaryBtn} onClick={() => goToDate(riyadhToday())}>
            <Calendar size={12} /> {t("dispatchBoard.today")}
          </button>
          <button type="button" className={styles.secondaryBtn} onClick={refresh} disabled={loading}>
            <RefreshCw size={12} /> {t("dispatchBoard.refresh")}
          </button>
        </div>
      </div>

      {banner && (
        <div
          className={
            banner.kind === "error"
              ? styles.bannerError
              : banner.kind === "success"
                ? styles.bannerSuccess
                : styles.bannerInfo
          }
          role={banner.kind === "error" ? "alert" : "status"}
        >
          {banner.text}
        </div>
      )}

      {board && board.legs.length === 0 && (
        <div className={styles.emptyDay} data-testid="empty-day">
          <p className={styles.emptyDayText}>{t("dispatchBoard.emptyDay")}</p>
          {prevNear && (
            <button type="button" className={styles.dayJumpBtn} onClick={() => goToDate(prevNear)}>
              {t("dispatchBoard.nearestPrevious").replace("{date}", formatDate(`${prevNear}T12:00:00Z`, lang))}
            </button>
          )}
          {nextNear && (
            <button type="button" className={styles.dayJumpBtn} onClick={() => goToDate(nextNear)}>
              {t("dispatchBoard.nearestNext").replace("{date}", formatDate(`${nextNear}T12:00:00Z`, lang))}
            </button>
          )}
        </div>
      )}

      {!board && loading && <div className={styles.loadingState}>{t("dispatchBoard.loading")}</div>}

      {!board && !loading && (
        <div className={styles.errorCard} role="alert">
          <AlertTriangle size={14} />
          <span>
            {t("dispatchBoard.loadFailed")}
            {loadError ? ` ${loadError}` : ""}
          </span>
          <button type="button" className={styles.secondaryBtn} onClick={refresh}>
            {t("dispatchBoard.retry")}
          </button>
        </div>
      )}

      {board && loadError && (
        <div className={styles.bannerError} role="status">
          {t("dispatchBoard.loadFailed")} {loadError}
        </div>
      )}

      {board && (
        <div className={styles.legend} aria-label={t("dispatchBoard.legend")}>
          <span className={styles.legendTitle}>{t("dispatchBoard.legend")}</span>
          <span className={styles.legendItem}><i className={`${styles.legendSwatch} ${styles.swatchLeg}`} />{t("dispatchBoard.legendLeg")}</span>
          <span className={styles.legendItem}><i className={`${styles.legendSwatch} ${styles.swatchProposed}`} />{t("dispatchBoard.legendProposed")}</span>
          <span className={styles.legendItem}><i className={`${styles.legendSwatch} ${styles.swatchConflict}`} />{t("dispatchBoard.legendConflict")}</span>
          <span className={styles.legendItem}><i className={`${styles.legendSwatch} ${styles.swatchMaintenance}`} />{t("dispatchBoard.legendMaintenance")}</span>
          <span className={styles.legendItem}><i className={`${styles.legendSwatch} ${styles.swatchLeave}`} />{t("dispatchBoard.legendLeave")}</span>
          <span className={styles.legendItem}><i className={`${styles.legendSwatch} ${styles.swatchNow}`} />{t("dispatchBoard.legendNow")}</span>
        </div>
      )}

      {board && (
        <section className={styles.unassignedPanel} aria-label={t("dispatchBoard.unassignedTitle")}>
          <div className={styles.unassignedHeader}>
            <h2 className={styles.unassignedTitle}>
              {t("dispatchBoard.unassignedTitle")} ({unassigned.length})
            </h2>
            <span className={styles.dragHint}>{t("dispatchBoard.dragHint")}</span>
          </div>
          {unassigned.length === 0 ? (
            <p className={styles.unassignedEmpty}>{t("dispatchBoard.noUnassigned")}</p>
          ) : (
            <div className={styles.unassignedList}>
              {unassigned.map((leg) => {
                const isDragging = drag?.kind === "leg" && drag.legId === leg.legId;
                const timeLabel = `${leg.departureTime ? leg.departureTime.slice(0, 5) : "—"}${leg.arrivalTime ? `–${leg.arrivalTime.slice(0, 5)}` : ""}`;
                const activeCount = legActiveAssignments(leg).length;
                const isPartial = activeCount > 0 && activeCount < leg.requiredVehicles;
                return (
                  <div
                    key={leg.legId}
                    className={`${styles.legCard} ${isDragging ? styles.cardDragging : ""}`}
                    draggable
                    onDragStart={(e) => startLegDrag(e, leg.legId)}
                    onDragEnd={endDrag}
                    data-leg-id={leg.legId}
                    data-drag-kind="leg"
                    title={leg.legCode || leg.legId}
                  >
                    <div className={styles.cardTop}>
                      <span className={styles.cardCode}>
                        {leg.legCode || (leg.legNo != null ? `S${leg.legNo}` : leg.legId)}
                      </span>
                      <span className={styles.cardTime}>{timeLabel}</span>
                    </div>
                    <div className={styles.cardRoute}>
                      <MapPin size={10} /> {leg.origin} → {leg.destination}
                    </div>
                    <div className={styles.cardMeta}>
                      {leg.tripNumber && <span>{leg.tripNumber}</span>}
                      {leg.groupNo && <span>{t("dispatchBoard.groupLabel").replace("{group}", leg.groupNo)}</span>}
                      {leg.paxPlanned != null && (
                        <span>{t("dispatchBoard.paxLabel").replace("{n}", String(leg.paxPlanned))}</span>
                      )}
                      <span>{t("dispatchBoard.vehiclesLabel").replace("{n}", String(leg.requiredVehicles))}</span>
                    </div>
                    <div className={styles.cardMeta}>
                      {leg.legType && <span className={styles.cardBadge}>{leg.legType}</span>}
                      {leg.vehicleType && <span className={styles.cardBadge}>{leg.vehicleType}</span>}
                      {leg.agentName && (
                        <span>{t("dispatchBoard.agentLabel").replace("{agent}", leg.agentName)}</span>
                      )}
                    </div>
                    {isPartial && (
                      <div
                        className={styles.cardProgress}
                        data-partial-progress={`${activeCount}/${leg.requiredVehicles}`}
                      >
                        {t("dispatchBoard.partialProgress")
                          .replace("{assigned}", String(activeCount))
                          .replace("{required}", String(leg.requiredVehicles))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {board && (
        <div className={styles.boardCard}>
          <div className={styles.gridScroll}>
            <div className={styles.grid}>
              <div className={`${styles.row} ${styles.axisRow}`}>
                <div className={`${styles.labelCell} ${styles.axisLabel}`}>{t("dispatchBoard.resourceCol")}</div>
                <div className={styles.track}>
                  <div className={styles.axisHours}>
                    {HOURS.map((hour) => (
                      <div key={hour} className={styles.hourCell}>
                        {String(hour).padStart(2, "0")}:00
                      </div>
                    ))}
                  </div>
                  {nowPct !== null && (
                    <div className={styles.nowMarker} style={{ left: `${nowPct}%` }} aria-hidden="true" />
                  )}
                </div>
              </div>

              {buses.map((bus) => {
                const key = `bus:${bus.id}`;
                const hasLegBlock = bus.blocks.some((b) => b.kind === "leg" || b.kind === "conflict");
                const hasMaintenance = bus.blocks.some((b) => b.kind === "maintenance");
                return (
                  <div
                    key={key}
                    className={`${styles.row} ${styles.busRow} ${dragOver === key ? styles.rowDropActive : ""}`}
                    data-bus-row={bus.id}
                    data-available={bus.available ? "true" : "false"}
                    onDragOver={(e) => handleRowDragOver(e, key)}
                    onDragLeave={() => handleRowDragLeave(key)}
                    onDrop={(e) => { void handleBusDrop(e, bus); }}
                  >
                    <div className={styles.labelCell}>
                      <div className={styles.labelTitle}>
                        <span className={styles.resourceIcon}><Bus size={12} /></span>
                        {bus.plateNumber}
                      </div>
                      <div className={styles.labelMeta}>
                        {bus.vehicleType && <span className={styles.cardBadge}>{bus.vehicleType}</span>}
                        {hasLegBlock && <span className={styles.cardBadge}>{t("dispatchBoard.busy")}</span>}
                        {hasMaintenance && <span className={styles.cardBadge}>{t("dispatchBoard.maintenance")}</span>}
                        {bus.hasExpiredDocs && <span className={styles.cardBadge}>{t("dispatchBoard.expiredDocs")}</span>}
                        {!bus.available && !hasLegBlock && !hasMaintenance && !bus.hasExpiredDocs && (
                          <span className={styles.cardBadge}>{t("dispatchBoard.notReady")}</span>
                        )}
                      </div>
                    </div>
                    <div className={styles.track}>
                      <div className={styles.hourLines} aria-hidden="true">
                        {HOURS.map((hour) => <span key={hour} className={styles.hourLine} />)}
                      </div>
                      {nowPct !== null && (
                        <div
                          className={styles.nowLine}
                          data-testid="now-line"
                          style={{ left: `${nowPct}%` }}
                          title={t("dispatchBoard.nowLabel")}
                        />
                      )}
                      {bus.blocks.map((block) => renderBlock(block, key))}
                    </div>
                  </div>
                );
              })}
              {buses.length === 0 && <div className={styles.emptyRow}>{t("dispatchBoard.noBuses")}</div>}

              {drivers.map((driver) => {
                const key = `driver:${driver.id}`;
                const hasLegBlock = driver.blocks.some((b) => b.kind === "leg" || b.kind === "conflict");
                const showUnavailableBadge = !driver.available
                  && !!driver.unavailableReason
                  && !driver.onLeave
                  && !hasLegBlock;
                return (
                  <div
                    key={key}
                    className={`${styles.row} ${styles.driverRow} ${dragOver === key ? styles.rowDropActive : ""}`}
                    data-driver-row={driver.id}
                    data-available={driver.available ? "true" : "false"}
                    data-unavailable-reason={driver.unavailableReason || undefined}
                    onDragOver={(e) => handleRowDragOver(e, key)}
                    onDragLeave={() => handleRowDragLeave(key)}
                    onDrop={(e) => { void handleDriverDrop(e, driver); }}
                  >
                    <div className={styles.labelCell}>
                      <div className={styles.labelTitle}>
                        <span className={styles.resourceIcon}><UserRound size={12} /></span>
                        {driver.name}
                      </div>
                      <div className={styles.labelMeta}>
                        {driver.baseCity && <span>{driver.baseCity}</span>}
                        {driver.onLeave && <span className={styles.cardBadge}>{t("dispatchBoard.onLeave")}</span>}
                        {showUnavailableBadge && (
                          <span className={styles.cardBadge} title={driver.unavailableReason || undefined}>
                            {t("dispatchBoard.unavailable")}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className={styles.track}>
                      <div className={styles.hourLines} aria-hidden="true">
                        {HOURS.map((hour) => <span key={hour} className={styles.hourLine} />)}
                      </div>
                      {nowPct !== null && (
                        <div
                          className={styles.nowLine}
                          data-testid="now-line"
                          style={{ left: `${nowPct}%` }}
                          title={t("dispatchBoard.nowLabel")}
                        />
                      )}
                      {driver.blocks.map((block) => renderBlock(block, key))}
                    </div>
                  </div>
                );
              })}
              {drivers.length === 0 && <div className={styles.emptyRow}>{t("dispatchBoard.noDrivers")}</div>}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function DispatchBoardPage() {
  return (
    <Suspense fallback={<div className={styles.loadingState} />}>
      <TimelineBoardContent />
    </Suspense>
  );
}
