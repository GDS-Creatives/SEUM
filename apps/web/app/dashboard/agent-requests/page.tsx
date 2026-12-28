"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { CheckCircle2, ClipboardList, RefreshCw, XCircle } from "lucide-react";
import { api } from "@/services/api";
import { useLanguage, formatDate } from "@/lib/i18n";
import styles from "./page.module.css";

type OfficeRequest = {
  id: string;
  requestType: string;
  status: string;
  agentId: string;
  agentName: string | null;
  bookingId: string | null;
  tripId: string | null;
  bookingReference: string | null;
  tripNumber: string | null;
  requestedByName: string | null;
  payload: Record<string, any>;
  reason: string | null;
  decisionNote: string | null;
  decidedAt: string | null;
  createdAt: string;
};

type Filter = "all" | "pending" | "approved" | "rejected" | "cancelled";

function requestTypeLabel(type: string, t: (key: string) => string): string {
  switch (type) {
    case "new_booking": return t("agent.requestType.new_booking");
    case "change_request": return t("agent.requestType.change_request");
    default: return type;
  }
}

function requestStatusLabel(status: string, t: (key: string) => string): string {
  switch (status) {
    case "pending": return t("agent.requestStatus.pending");
    case "approved": return t("agent.requestStatus.approved");
    case "rejected": return t("agent.requestStatus.rejected");
    case "cancelled": return t("agent.requestStatus.cancelled");
    default: return status;
  }
}

function statusColor(status: string): string {
  switch (status) {
    case "approved": return "#10b981";
    case "rejected": return "#ef4444";
    case "cancelled": return "#6b7280";
    default: return "#f59e0b";
  }
}

export default function AgentRequestsPage() {
  const { lang, t } = useLanguage();
  const [requests, setRequests] = useState<OfficeRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [success, setSuccess] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await api.get<OfficeRequest[]>("/agent-requests");
      setRequests(Array.isArray(data) ? data : []);
    } catch (err: any) {
      setError(err?.message || t("officeRequests.failed"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    load();
  }, [load]);

  const filtered = useMemo(
    () => (filter === "all" ? requests : requests.filter((r) => r.status === filter)),
    [requests, filter],
  );

  const pendingCount = requests.filter((r) => r.status === "pending").length;

  const decide = async (request: OfficeRequest, decision: "approve" | "reject") => {
    setActionError("");
    setSuccess("");
    const note = (notes[request.id] || "").trim();
    if (decision === "reject" && !note) {
      setActionError(t("officeRequests.reasonRequired"));
      return;
    }
    setBusyId(request.id);
    try {
      const updated = await api.post<OfficeRequest>(`/agent-requests/${request.id}/${decision}`, {
        decisionNote: note || undefined,
      });
      setRequests((prev) => prev.map((r) => (r.id === request.id ? { ...r, ...(updated || {}) } : r)));
      setSuccess(decision === "approve" ? t("officeRequests.approved") : t("officeRequests.rejected"));
    } catch (err: any) {
      setActionError(err?.message || t("officeRequests.failed"));
    } finally {
      setBusyId(null);
    }
  };

  const filters: Array<{ key: Filter; label: string }> = [
    { key: "all", label: t("officeRequests.filterAll") },
    { key: "pending", label: t("officeRequests.filterPending") },
    { key: "approved", label: t("officeRequests.filterApproved") },
    { key: "rejected", label: t("officeRequests.filterRejected") },
    { key: "cancelled", label: t("officeRequests.filterCancelled") },
  ];

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <h1 className={styles.title}>
            <ClipboardList size={22} /> {t("officeRequests.title")}
            {pendingCount > 0 && <span className={styles.pendingBadge}>{pendingCount}</span>}
          </h1>
          <p className={styles.subtitle}>{t("officeRequests.subtitle")}</p>
        </div>
        <button className={styles.refreshBtn} onClick={load}>
          <RefreshCw size={15} /> {t("officeRequests.refresh")}
        </button>
      </header>

      <div className={styles.filters}>
        {filters.map((f) => (
          <button
            key={f.key}
            className={`${styles.filterBtn} ${filter === f.key ? styles.filterActive : ""}`}
            onClick={() => setFilter(f.key)}
          >
            {f.label}
          </button>
        ))}
      </div>

      {error && <div className={styles.error}>{error}</div>}
      {actionError && <div className={styles.error}>{actionError}</div>}
      {success && <div className={styles.success}>{success}</div>}

      {loading ? (
        <div className={styles.empty}>{t("officeRequests.loading")}</div>
      ) : filtered.length === 0 ? (
        <div className={styles.empty}>{t("officeRequests.empty")}</div>
      ) : (
        <div className={styles.list}>
          {filtered.map((request) => {
            const payload = request.payload || {};
            const changes = typeof payload.changes === "string" && payload.changes
              ? payload.changes
              : payload.changes && typeof payload.changes === "object"
                ? JSON.stringify(payload.changes)
                : null;
            const busy = busyId === request.id;
            return (
              <article key={request.id} className={styles.card}>
                <div className={styles.cardHead}>
                  <div className={styles.cardTitleRow}>
                    <span className={styles.cardTitle}>{requestTypeLabel(request.requestType, t)}</span>
                    <span className={styles.agentName}>{request.agentName || "—"}</span>
                    <span className={styles.muted}>
                      {t("officeRequests.created")}: {formatDate(request.createdAt, lang)}
                    </span>
                  </div>
                  <span className={styles.badge} style={{ backgroundColor: statusColor(request.status) }}>
                    {requestStatusLabel(request.status, t)}
                  </span>
                </div>

                <div className={styles.metaRow}>
                  {request.bookingReference && (
                    <span className={styles.metaItem}>
                      {t("officeRequests.booking")}: <strong>{request.bookingReference}</strong>
                    </span>
                  )}
                  {request.tripNumber && (
                    <span className={styles.metaItem}>
                      {t("officeRequests.trip")}: <strong>{request.tripNumber}</strong>
                    </span>
                  )}
                  {payload.groupName && (
                    <span className={styles.metaItem}>
                      {t("officeRequests.groupName")}: {String(payload.groupName)}
                    </span>
                  )}
                  {payload.groupNo && (
                    <span className={styles.metaItem}>
                      {t("officeRequests.groupNo")}: {String(payload.groupNo)}
                    </span>
                  )}
                  {payload.noOfPax && (
                    <span className={styles.metaItem}>
                      {t("officeRequests.pax")}: {String(payload.noOfPax)}
                    </span>
                  )}
                  {payload.vehicleType && (
                    <span className={styles.metaItem}>
                      {t("officeRequests.vehicleType")}: {String(payload.vehicleType)}
                    </span>
                  )}
                  {request.requestedByName && (
                    <span className={styles.metaItem}>{request.requestedByName}</span>
                  )}
                </div>

                {(request.reason || payload.notes) && (
                  <div className={styles.detail}>
                    {request.reason && (
                      <div>
                        <span className={styles.detailLabel}>{t("officeRequests.reason")}:</span> {request.reason}
                      </div>
                    )}
                    {payload.notes && (
                      <div>
                        <span className={styles.detailLabel}>{t("officeRequests.notes")}:</span> {String(payload.notes)}
                      </div>
                    )}
                  </div>
                )}
                {changes && (
                  <div className={styles.detail}>
                    <span className={styles.detailLabel}>{t("officeRequests.changes")}:</span> {changes}
                  </div>
                )}
                {request.decisionNote && (
                  <div className={styles.detail}>
                    <span className={styles.detailLabel}>{t("officeRequests.decisionNote")}:</span> {request.decisionNote}
                  </div>
                )}

                {request.status === "pending" && (
                  <div className={styles.decisionRow}>
                    <input
                      className={styles.input}
                      placeholder={t("officeRequests.decisionPh")}
                      value={notes[request.id] || ""}
                      onChange={(e) => setNotes((prev) => ({ ...prev, [request.id]: e.target.value }))}
                      aria-label={`${t("officeRequests.decisionNote")} ${request.id}`}
                    />
                    <button
                      className={styles.approveBtn}
                      disabled={busy}
                      onClick={() => decide(request, "approve")}
                    >
                      <CheckCircle2 size={14} /> {busy ? t("officeRequests.approving") : t("officeRequests.approve")}
                    </button>
                    <button
                      className={styles.rejectBtn}
                      disabled={busy}
                      onClick={() => decide(request, "reject")}
                    >
                      <XCircle size={14} /> {busy ? t("officeRequests.rejecting") : t("officeRequests.reject")}
                    </button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
