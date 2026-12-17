"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Bus,
  Calendar,
  ChevronDown,
  ChevronUp,
  Clock,
  CreditCard,
  Download,
  FileText,
  MapPin,
  Phone,
  Plane,
  RefreshCw,
  Receipt,
  User,
  Users,
  Wallet,
} from "lucide-react";
import { api } from "@/services/api";
import { useLanguage, formatDate, formatDateTime, formatCurrency, formatNumber } from "@/lib/i18n";
import styles from "./page.module.css";

type AgentProfile = {
  id: string;
  name: string;
  companyName: string | null;
  displayName: string;
  phone: string | null;
  email: string | null;
  address: string | null;
};

type AgentVehicle = {
  plateNumber: string | null;
  vehicleType: string | null;
  driverName: string | null;
};

type AgentLeg = {
  id: string;
  legNo: number;
  legCode: string | null;
  origin: string;
  destination: string;
  legDate: string;
  departureTime: string | null;
  arrivalTime: string | null;
  pickupAt: string | null;
  landingTime: string | null;
  status: string;
  preDelayStatus: string | null;
  delayReason: string | null;
  estimatedAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  paxPlanned: number | null;
  paxActual: number | null;
  flightNumber: string | null;
  flightAirline: string | null;
  vehicles: AgentVehicle[];
  vehicleCount: number;
  manifestAvailable: boolean;
};

type AgentTrip = {
  id: string;
  tripNumber: string | null;
  tripTitle: string | null;
  scheduledDate: string;
  scheduledStartTime: string | null;
  noOfPax: number | null;
  status: string;
  programStatus: string | null;
  opsStatus: string | null;
  closingStatus: string | null;
  vehicleType: string | null;
  vehicleCount: number | null;
  groupLeader: string | null;
  groupLeaderNo: string | null;
  sellingPrice: number | null;
  legs: AgentLeg[];
  legSummary: {
    total: number;
    scheduled: number;
    inProgress: number;
    completed: number;
    delayed: number;
    cancelled: number;
  };
};

type AgentPayment = {
  id: string;
  invoiceId: string | null;
  invoiceNumber: string | null;
  invoiceStatus: string | null;
  amount: number;
  method: string;
  reference: string | null;
  receivedAt: string;
  notes: string | null;
  createdAt: string;
};

type AgentInvoice = {
  id: string;
  invoiceNumber: string;
  customerName: string;
  invoiceDate: string;
  dueDate: string;
  subtotal: number;
  taxAmount: number;
  total: number;
  paidAmount: number;
  balance: number;
  status: string;
  notes: string | null;
  referenceTripIds: string[];
  lineCount: number;
  createdAt: string;
};

type AgentInvoiceDetail = AgentInvoice & {
  lineItems: Array<{
    id: string;
    description: string;
    quantity: number;
    unitPrice: number;
    total: number;
    vatRate: number | null;
    vatAmount: number | null;
  }>;
  payments: AgentPayment[];
};

type AgentPaymentsResult = {
  data: AgentPayment[];
  summary: { count: number; totalAmount: number };
};

type Tab = "trips" | "invoices" | "payments";

function statusColor(status: string): string {
  switch (status) {
    case "completed": return "#10b981";
    case "in_progress":
    case "en_route": return "#3b82f6";
    case "at_pickup":
    case "picked_up": return "#f59e0b";
    case "delayed": return "#ef4444";
    case "cancelled": return "#6b7280";
    case "issued":
    case "overdue": return "#f59e0b";
    case "paid": return "#10b981";
    case "refunded": return "#8b5cf6";
    default: return "#64748b";
  }
}

function isLiveStatus(status: string): boolean {
  return ["en_route", "at_pickup", "picked_up", "delayed"].includes(status);
}

export default function AgentPortalPage() {
  const { lang, t } = useLanguage();
  const [profile, setProfile] = useState<AgentProfile | null>(null);
  const [trips, setTrips] = useState<AgentTrip[]>([]);
  const [invoices, setInvoices] = useState<AgentInvoice[]>([]);
  const [payments, setPayments] = useState<AgentPaymentsResult>({ data: [], summary: { count: 0, totalAmount: 0 } });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [tab, setTab] = useState<Tab>("trips");
  const [collapsedTrips, setCollapsedTrips] = useState<Set<string>>(new Set());
  const [invoiceDetails, setInvoiceDetails] = useState<Record<string, AgentInvoiceDetail>>({});
  const [openInvoices, setOpenInvoices] = useState<Set<string>>(new Set());
  const [detailLoadingId, setDetailLoadingId] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    setActionError("");
    try {
      const [profileRes, tripsRes, invoicesRes, paymentsRes] = await Promise.all([
        api.get<AgentProfile>("/agent/me"),
        api.get<AgentTrip[]>("/agent/me/trips"),
        api.get<AgentInvoice[]>("/agent/me/invoices?pageSize=100"),
        api.get<AgentPaymentsResult>("/agent/me/payments"),
      ]);
      setProfile(profileRes);
      setTrips(Array.isArray(tripsRes) ? tripsRes : []);
      setInvoices(Array.isArray(invoicesRes) ? invoicesRes : []);
      setPayments(paymentsRes && Array.isArray(paymentsRes.data) ? paymentsRes : { data: [], summary: { count: 0, totalAmount: 0 } });
    } catch (err: any) {
      setError(err?.message || t("agent.failed"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    load();
  }, [load]);

  const stats = useMemo(() => {
    const liveLegs = trips.reduce(
      (sum, trip) => sum + trip.legs.filter((leg) => isLiveStatus(leg.status)).length,
      0,
    );
    const totalInvoiced = invoices
      .filter((inv) => !["draft", "cancelled"].includes(inv.status))
      .reduce((sum, inv) => sum + Number(inv.total || 0), 0);
    const outstanding = invoices
      .filter((inv) => !["draft", "cancelled"].includes(inv.status))
      .reduce((sum, inv) => sum + Number(inv.balance || 0), 0);
    return {
      trips: trips.length,
      liveLegs,
      totalInvoiced,
      outstanding,
      totalPaid: Number(payments.summary?.totalAmount || 0),
    };
  }, [trips, invoices, payments]);

  const toggleTrip = (tripId: string) => {
    setCollapsedTrips((prev) => {
      const next = new Set(prev);
      if (next.has(tripId)) next.delete(tripId);
      else next.add(tripId);
      return next;
    });
  };

  const downloadLegManifest = async (leg: AgentLeg) => {
    const key = `leg:${leg.id}`;
    setActionError("");
    setDownloading(key);
    try {
      await api.download(
        `/agent/me/legs/${leg.id}/manifest/pdf`,
        `manifest-${leg.legCode || leg.id.slice(0, 8)}.pdf`,
      );
    } catch (err: any) {
      setActionError(err?.message || t("agent.failed"));
    } finally {
      setDownloading(null);
    }
  };

  const downloadInvoice = async (invoice: AgentInvoice) => {
    const key = `invoice:${invoice.id}`;
    setActionError("");
    setDownloading(key);
    try {
      await api.download(
        `/agent/me/invoices/${invoice.id}/pdf`,
        `invoice-${invoice.invoiceNumber || invoice.id.slice(0, 8)}.pdf`,
      );
    } catch (err: any) {
      setActionError(err?.message || t("agent.failed"));
    } finally {
      setDownloading(null);
    }
  };

  const toggleInvoiceDetails = async (invoice: AgentInvoice) => {
    setActionError("");
    const opening = !openInvoices.has(invoice.id);
    setOpenInvoices((prev) => {
      const next = new Set(prev);
      if (opening) next.add(invoice.id);
      else next.delete(invoice.id);
      return next;
    });
    if (!opening || invoiceDetails[invoice.id]) return;
    setDetailLoadingId(invoice.id);
    try {
      const detail = await api.get<AgentInvoiceDetail>(`/agent/me/invoices/${invoice.id}`);
      setInvoiceDetails((prev) => ({ ...prev, [invoice.id]: detail }));
    } catch (err: any) {
      setActionError(err?.message || t("agent.failed"));
    } finally {
      setDetailLoadingId(null);
    }
  };

  if (loading) {
    return (
      <div className={styles.page}>
        <div className={styles.empty}>
          <RefreshCw size={28} className={styles.spin} />
          <p>{t("agent.loading")}</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className={styles.page}>
        <div className={styles.error}>{error}</div>
        <button className={styles.btnRefresh} onClick={load}>
          <RefreshCw size={16} /> {t("agent.retry")}
        </button>
      </div>
    );
  }

  const dir = lang === "ar" ? "rtl" : "ltr";
  const livePayments = payments.data || [];

  return (
    <div className={styles.page} dir={dir}>
      <header className={styles.header}>
        <div>
          <h1>{t("agent.title")}</h1>
          <p className={styles.subtitle}>
            {profile?.displayName ? `${profile.displayName} — ` : ""}
            {t("agent.subtitle")}
          </p>
        </div>
        <button className={styles.btnRefresh} onClick={load}>
          <RefreshCw size={16} /> {t("agent.refresh")}
        </button>
      </header>

      {profile && (profile.phone || profile.email || profile.address) && (
        <div className={styles.profileRow}>
          {profile.phone && (
            <span className={styles.profileItem}>
              <Phone size={14} /> <a href={`tel:${profile.phone}`}>{profile.phone}</a>
            </span>
          )}
          {profile.email && (
            <span className={styles.profileItem}>
              <Receipt size={14} /> {profile.email}
            </span>
          )}
          {profile.address && (
            <span className={styles.profileItem}>
              <MapPin size={14} /> {profile.address}
            </span>
          )}
        </div>
      )}

      <div className={styles.stats}>
        <StatCard icon={<Calendar size={18} />} label={t("agent.stats.trips")} value={formatNumber(stats.trips, lang)} />
        <StatCard icon={<Bus size={18} />} label={t("agent.stats.liveLegs")} value={formatNumber(stats.liveLegs, lang)} />
        <StatCard icon={<FileText size={18} />} label={t("agent.stats.invoiced")} value={formatCurrency(stats.totalInvoiced, lang)} />
        <StatCard icon={<Clock size={18} />} label={t("agent.stats.outstanding")} value={formatCurrency(stats.outstanding, lang)} />
        <StatCard icon={<Wallet size={18} />} label={t("agent.stats.paid")} value={formatCurrency(stats.totalPaid, lang)} />
      </div>

      <div className={styles.tabs} role="tablist">
        <button
          role="tab"
          aria-selected={tab === "trips"}
          className={`${styles.tab} ${tab === "trips" ? styles.tabActive : ""}`}
          onClick={() => setTab("trips")}
        >
          <Calendar size={15} /> {t("agent.tabs.trips")} ({trips.length})
        </button>
        <button
          role="tab"
          aria-selected={tab === "invoices"}
          className={`${styles.tab} ${tab === "invoices" ? styles.tabActive : ""}`}
          onClick={() => setTab("invoices")}
        >
          <FileText size={15} /> {t("agent.tabs.invoices")} ({invoices.length})
        </button>
        <button
          role="tab"
          aria-selected={tab === "payments"}
          className={`${styles.tab} ${tab === "payments" ? styles.tabActive : ""}`}
          onClick={() => setTab("payments")}
        >
          <CreditCard size={15} /> {t("agent.tabs.payments")} ({livePayments.length})
        </button>
      </div>

      {actionError && <div className={styles.error}>{actionError}</div>}

      {tab === "trips" && (
        <section className={styles.section}>
          {trips.length === 0 ? (
            <div className={styles.empty}>
              <Bus size={32} />
              <p>{t("agent.trips.empty")}</p>
            </div>
          ) : (
            trips.map((trip) => {
              const collapsed = collapsedTrips.has(trip.id);
              return (
                <article key={trip.id} className={styles.card}>
                  <div className={styles.cardHead}>
                    <div className={styles.tripHead}>
                      <span className={styles.tripNumber}>{trip.tripNumber || trip.id.slice(0, 8)}</span>
                      {trip.tripTitle && <span className={styles.tripTitle}>{trip.tripTitle}</span>}
                    </div>
                    <span className={styles.badge} style={{ backgroundColor: statusColor(trip.status) }}>
                      {t(`agent.status.${trip.status}`)}
                    </span>
                  </div>

                  <div className={styles.metaRow}>
                    <span className={styles.metaItem}>
                      <Calendar size={14} /> {t("agent.trips.date")}: {formatDate(trip.scheduledDate, lang)}
                      {trip.scheduledStartTime ? ` · ${trip.scheduledStartTime}` : ""}
                    </span>
                    <span className={styles.metaItem}>
                      <Users size={14} /> {t("agent.trips.pax")}: {trip.noOfPax ?? "—"}
                    </span>
                    {trip.groupLeader && (
                      <span className={styles.metaItem}>
                        <User size={14} /> {t("agent.trips.groupLeader")}: {trip.groupLeader}
                        {trip.groupLeaderNo ? ` (${trip.groupLeaderNo})` : ""}
                      </span>
                    )}
                    <span className={styles.metaItem}>
                      <Bus size={14} /> {t("agent.trips.legs")}: {trip.legs.length}
                    </span>
                    {trip.legSummary.inProgress + trip.legSummary.delayed > 0 && (
                      <span className={styles.liveTag}>{t("agent.trips.liveNow")}</span>
                    )}
                  </div>

                  {trip.legs.length === 0 ? (
                    <div className={styles.muted}>{t("agent.trips.noLegs")}</div>
                  ) : (
                    <>
                      <button className={styles.linkBtn} onClick={() => toggleTrip(trip.id)}>
                        {collapsed ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
                        {collapsed ? t("agent.trips.showLegs") : t("agent.trips.hideLegs")}
                      </button>
                      {!collapsed && (
                        <div className={styles.legs}>
                          {trip.legs.map((leg) => (
                            <LegCard
                              key={leg.id}
                              leg={leg}
                              lang={lang}
                              t={t}
                              downloading={downloading === `leg:${leg.id}`}
                              onDownload={() => downloadLegManifest(leg)}
                            />
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </article>
              );
            })
          )}
        </section>
      )}

      {tab === "invoices" && (
        <section className={styles.section}>
          {invoices.length === 0 ? (
            <div className={styles.empty}>
              <FileText size={32} />
              <p>{t("agent.invoices.empty")}</p>
            </div>
          ) : (
            invoices.map((invoice) => {
              const open = openInvoices.has(invoice.id);
              const detail = invoiceDetails[invoice.id];
              return (
                <article key={invoice.id} className={styles.card}>
                  <div className={styles.cardHead}>
                    <div className={styles.tripHead}>
                      <span className={styles.tripNumber}>{invoice.invoiceNumber}</span>
                      <span className={styles.mutedInline}>
                        {t("agent.invoices.due")}: {formatDate(invoice.dueDate, lang)}
                      </span>
                    </div>
                    <span className={styles.badge} style={{ backgroundColor: statusColor(invoice.status) }}>
                      {t(`agent.status.${invoice.status}`)}
                    </span>
                  </div>

                  <div className={styles.metaRow}>
                    <span className={styles.metaItem}>
                      <Calendar size={14} /> {t("agent.invoices.date")}: {formatDate(invoice.invoiceDate, lang)}
                    </span>
                    <span className={styles.metaItem}>
                      {t("agent.invoices.total")}: <strong>{formatCurrency(invoice.total, lang)}</strong>
                    </span>
                    <span className={styles.metaItem}>
                      {t("agent.invoices.paid")}: {formatCurrency(invoice.paidAmount, lang)}
                    </span>
                    <span className={styles.metaItem}>
                      {t("agent.invoices.balance")}: <strong>{formatCurrency(invoice.balance, lang)}</strong>
                    </span>
                  </div>

                  <div className={styles.actions}>
                    <button
                      className={styles.actionBtn}
                      onClick={() => downloadInvoice(invoice)}
                      disabled={downloading === `invoice:${invoice.id}`}
                    >
                      <Download size={14} />
                      {downloading === `invoice:${invoice.id}` ? t("agent.leg.downloading") : t("agent.invoices.downloadPdf")}
                    </button>
                    <button className={styles.actionBtn} onClick={() => toggleInvoiceDetails(invoice)}>
                      {open ? t("agent.invoices.hideDetails") : t("agent.invoices.details")}
                    </button>
                  </div>

                  {open && (
                    <div className={styles.detailBox}>
                      {detailLoadingId === invoice.id && <div className={styles.muted}>{t("agent.loading")}</div>}
                      {detail && (
                        <>
                          <h3 className={styles.detailTitle}>{t("agent.invoices.lineItems")}</h3>
                          {detail.lineItems.length === 0 ? (
                            <div className={styles.muted}>{t("agent.invoices.noLines")}</div>
                          ) : (
                            <div className={styles.tableWrap}>
                              <table className={styles.table}>
                                <thead>
                                  <tr>
                                    <th>{t("agent.invoices.description")}</th>
                                    <th>{t("agent.invoices.qty")}</th>
                                    <th>{t("agent.invoices.unitPrice")}</th>
                                    <th>{t("agent.invoices.lineTotal")}</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {detail.lineItems.map((line) => (
                                    <tr key={line.id}>
                                      <td>{line.description}</td>
                                      <td>{formatNumber(line.quantity, lang)}</td>
                                      <td>{formatCurrency(line.unitPrice, lang)}</td>
                                      <td>{formatCurrency(line.total, lang)}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}

                          <h3 className={styles.detailTitle}>{t("agent.invoices.payments")}</h3>
                          {detail.payments.length === 0 ? (
                            <div className={styles.muted}>{t("agent.invoices.noPayments")}</div>
                          ) : (
                            <div className={styles.tableWrap}>
                              <table className={styles.table}>
                                <thead>
                                  <tr>
                                    <th>{t("agent.invoices.paymentDate")}</th>
                                    <th>{t("agent.invoices.method")}</th>
                                    <th>{t("agent.invoices.reference")}</th>
                                    <th>{t("agent.payments.amount")}</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {detail.payments.map((payment) => (
                                    <tr key={payment.id}>
                                      <td>{formatDate(payment.receivedAt, lang)}</td>
                                      <td>{payment.method}</td>
                                      <td>{payment.reference || "—"}</td>
                                      <td>{formatCurrency(payment.amount, lang)}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </article>
              );
            })
          )}
        </section>
      )}

      {tab === "payments" && (
        <section className={styles.section}>
          <div className={styles.paymentSummary}>
            <div>
              <span className={styles.statLabel}>{t("agent.payments.count")}</span>
              <span className={styles.statValue}>{formatNumber(livePayments.length, lang)}</span>
            </div>
            <div>
              <span className={styles.statLabel}>{t("agent.payments.total")}</span>
              <span className={styles.statValue}>{formatCurrency(payments.summary?.totalAmount || 0, lang)}</span>
            </div>
          </div>

          {livePayments.length === 0 ? (
            <div className={styles.empty}>
              <CreditCard size={32} />
              <p>{t("agent.payments.empty")}</p>
            </div>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>{t("agent.payments.date")}</th>
                    <th>{t("agent.payments.invoice")}</th>
                    <th>{t("agent.payments.method")}</th>
                    <th>{t("agent.payments.reference")}</th>
                    <th>{t("agent.payments.amount")}</th>
                    <th>{t("agent.payments.notes")}</th>
                  </tr>
                </thead>
                <tbody>
                  {livePayments.map((payment) => (
                    <tr key={payment.id}>
                      <td>{formatDate(payment.receivedAt, lang)}</td>
                      <td>{payment.invoiceNumber || t("agent.payments.unallocated")}</td>
                      <td>{payment.method}</td>
                      <td>{payment.reference || "—"}</td>
                      <td>{formatCurrency(payment.amount, lang)}</td>
                      <td>{payment.notes || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

function StatCard({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className={styles.statCard}>
      <span className={styles.statIcon}>{icon}</span>
      <span className={styles.statLabel}>{label}</span>
      <span className={styles.statValue}>{value}</span>
    </div>
  );
}

function LegCard({
  leg,
  lang,
  t,
  downloading,
  onDownload,
}: {
  leg: AgentLeg;
  lang: "en" | "ar";
  t: (key: string) => string;
  downloading: boolean;
  onDownload: () => void;
}) {
  const timeText = [leg.departureTime, leg.arrivalTime].filter(Boolean).join(" – ");
  const flightText = [leg.flightNumber, leg.flightAirline].filter(Boolean).join(" · ");
  return (
    <div className={styles.legCard}>
      <div className={styles.legHead}>
        <div className={styles.legTitle}>
          <span className={styles.legCode}>{leg.legCode || `#${leg.legNo}`}</span>
          <span className={styles.badge} style={{ backgroundColor: statusColor(leg.status) }}>
            {t(`agent.status.${leg.status}`)}
          </span>
        </div>
        {leg.manifestAvailable && (
          <button className={styles.actionBtn} onClick={onDownload} disabled={downloading}>
            <Download size={14} />
            {downloading ? t("agent.leg.downloading") : t("agent.leg.manifestPdf")}
          </button>
        )}
      </div>

      <div className={styles.legBody}>
        <div className={styles.row}>
          <MapPin size={14} />
          <span>{leg.origin} → {leg.destination}</span>
        </div>
        <div className={styles.row}>
          <Clock size={14} />
          <span>
            {formatDate(leg.legDate, lang)}
            {timeText ? ` · ${timeText}` : ""}
          </span>
        </div>
        {flightText && (
          <div className={styles.row}>
            <Plane size={14} />
            <span>
              {t("agent.leg.flight")}: {flightText}
              {leg.landingTime ? ` · ${formatDateTime(leg.landingTime, lang)}` : ""}
            </span>
          </div>
        )}
        <div className={styles.row}>
          <Bus size={14} />
          <span>
            {t("agent.leg.vehicles")}:{" "}
            {leg.vehicles.length === 0
              ? t("agent.leg.noVehicles")
              : leg.vehicles
                  .map((vehicle) =>
                    [vehicle.plateNumber || "—", vehicle.driverName].filter(Boolean).join(" / "),
                  )
                  .join(" · ")}
          </span>
        </div>
        {leg.paxActual !== null && leg.paxActual !== undefined && (
          <div className={styles.row}>
            <Users size={14} />
            <span>{t("agent.leg.paxActual")}: {leg.paxActual}</span>
          </div>
        )}
        {leg.delayReason && (
          <div className={`${styles.row} ${styles.delayRow}`}>
            <Clock size={14} />
            <span>
              {t("agent.leg.delayReason")}: {leg.delayReason}
              {leg.estimatedAt ? ` · ${t("agent.leg.eta")}: ${formatDateTime(leg.estimatedAt, lang)}` : ""}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
