"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { Printer, ArrowLeft, Clock, Bus, Users, Phone, AlertTriangle } from "lucide-react";
import { useLanguage } from "@/lib/i18n";

const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000/api/v1";

interface SheetLeg {
  legId: string;
  legCode: string | null;
  legDate: string;
  departureTime: string | null;
  arrivalTime: string | null;
  origin: string;
  destination: string;
  status: string;
  pax: number;
  groupLeader: string | null;
  groupLeaderNo: string | null;
  agentPhone: string | null;
  busId: string | null;
  busPlate: string | null;
  driverName: string | null;
}

interface DriverSheet {
  driver: { id: string; name: string } | null;
  date: string | null;
  legs: SheetLeg[];
}

const STATUS_LABEL: Record<string, string> = {
  scheduled: "Scheduled",
  assigned: "Assigned",
  en_route: "En Route",
  at_pickup: "At Pickup",
  picked_up: "Picked Up",
  completed: "Completed",
  cancelled: "Cancelled",
  delayed: "Delayed",
};

export default function DriverSheetPage() {
  const { lang, t } = useLanguage();
  const { id } = useParams<{ id: string }>();
  const [sheet, setSheet] = useState<DriverSheet | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!id) return;
    setLoading(true);
    const token = localStorage.getItem("seum_access_token");
    fetch(`${API}/drivers/${encodeURIComponent(id)}/sheet`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(async (r) => {
        const json = await r.json();
        if (!json.success) throw new Error(json.error?.message || t("drivers.sheet.back"));
        return json.data;
      })
      .then((data: DriverSheet) => { setSheet(data); setLoading(false); })
      .catch((err: any) => { setError(err.message || t("drivers.sheet.back")); setLoading(false); });
  }, [id, t]);

  const print = () => window.print();

  if (loading) return (
    <div className="min-h-screen bg-bg p-6 text-text">
      <p>{t("drivers.profile.loading")}</p>
    </div>
  );
  if (!sheet) return (
    <div className="min-h-screen bg-bg p-6 text-text">
      <p>{error || t("drivers.profile.notFound")}</p>
    </div>
  );

  return (
    <div className="min-h-screen bg-bg p-6">
      {/* Non-print header */}
      <div className="print-hide flex items-center justify-between mb-6">
        <div>
          <LinkBack />
          <h1 className="text-2xl font-bold text-text">{t("drivers.sheet.title")}</h1>
          <p className="text-text-secondary">{t("drivers.sheet.subtitle")}</p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={print}
            className="px-4 py-2 bg-border border border-border rounded text-text-sm text-text hover:bg-hover disabled:opacity-50"
          >
            <Printer size={14} /> {t("drivers.sheet.print")}
          </button>
        </div>
      </div>

      {/* Printable sheet */}
      <div className="sheet max-w-3xl mx-auto bg-surface border border-border rounded-xl p-6 shadow-sm">
        <div className="print-header mb-6 border-b border-border pb-4 flex items-start justify-between">
          <div>
            <div className="text-sm text-text-secondary flex items-center gap-1">
              <Clock size={14} /> {t("drivers.sheet.date")}:{" "}
              <span className="font-semibold text-text">{sheet.date}</span>
            </div>
            <div className="text-sm text-text-secondary mt-1 flex items-center gap-1">
              <Users size={14} /> {t("drivers.sheet.driver")}:{" "}
              <span className="font-semibold text-text">{sheet.driver?.name || "—"}</span>
            </div>
          </div>
          <div className="text-right">
            <div className="text-xs text-text-secondary uppercase tracking-wider">SEUM</div>
            <div className="font-mono text-sm font-semibold text-text">{sheet.driver?.id?.slice(0, 8) || "—"}</div>
          </div>
        </div>

        {(sheet.legs || []).length === 0 ? (
          <div className="rounded-lg border border-border bg-bg p-8 text-center">
            <AlertTriangle size={24} className="mx-auto mb-2 text-text-tertiary" />
            <p className="text-text-secondary">{t("drivers.sheet.noLegs")}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-border">
                  <th className="pb-2 text-text-secondary font-semibold w-[90px]">{t("drivers.sheet.colTime")}</th>
                  <th className="pb-2 text-text-secondary font-semibold">{t("drivers.sheet.colRoute")}</th>
                  <th className="pb-2 text-text-secondary font-semibold w-[70px]">{t("drivers.sheet.colPax")}</th>
                  <th className="pb-2 text-text-secondary font-semibold w-[130px]">{t("drivers.sheet.colBus")}</th>
                  <th className="pb-2 text-text-secondary font-semibold w-[100px]">{t("drivers.sheet.colStatus")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {sheet.legs.map((leg) => (
                  <tr key={leg.legId} className="group">
                    <td className="py-3 text-text">
                      {leg.departureTime ? leg.departureTime.slice(0, 5) : "—"}{" "}
                      {leg.arrivalTime && <span className="text-text-tertiary text-xs">→ {leg.arrivalTime.slice(0, 5)}</span>}
                    </td>
                    <td className="py-3 text-text">
                      <div className="font-semibold"><span>{leg.legCode}</span> · {leg.origin} → {leg.destination}</div>
                      {leg.groupLeader && (
                        <div className="text-xs text-text-secondary mt-1 flex items-center gap-1">
                          <Users size={12} /> {t("drivers.sheet.groupLeader")}: {leg.groupLeader}
                          {leg.groupLeaderNo && <span className="ml-1">({leg.groupLeaderNo})</span>}
                        </div>
                      )}
                      {leg.agentPhone && (
                        <div className="text-xs text-text-secondary mt-1 flex items-center gap-1">
                          <Phone size={12} /> {t("drivers.sheet.agentPhone")}: {leg.agentPhone}
                        </div>
                      )}
                    </td>
                    <td className="py-3 text-text">{leg.pax > 0 ? String(leg.pax) : "—"}</td>
                    <td className="py-3 text-text">
                      <div className="font-semibold">{leg.busPlate || "—"}</div>
                    </td>
                    <td className="py-3 text-text">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold border ${
                          leg.status === "completed" || leg.status === "cancelled"
                            ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                            : leg.status === "assigned" || leg.status === "en_route"
                              ? "border-blue-200 bg-blue-50 text-blue-700"
                              : leg.status === "delayed"
                                ? "border-amber-200 bg-amber-50 text-amber-700"
                                : "border-border bg-border text-text-secondary"
                        }`}
                      >
                        {STATUS_LABEL[leg.status || ""] || leg.status || "—"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="mt-6 border-t border-border pt-4 flex items-center justify-between text-xs text-text-secondary">
          <span>SEUM · Driver Daily Sheet</span>
          <span>Page 1 of 1</span>
        </div>
      </div>

      <style jsx>{`
        @media print {
          .print-hide { display: none !important; }
          .sheet { box-shadow: none !important; border: none !important; }
          body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        }
      `}</style>
    </div>
  );
}

function LinkBack() {
  const { id } = useParams<{ id: string }>();
  const { t } = useLanguage();
  return (
    <a
      href={`/dashboard/drivers/${id}`}
      className="inline-flex items-center gap-1 text-text-sm text-primary hover:underline"
    >
      <ArrowLeft size={14} /> {t("drivers.sheet.back")}
    </a>
  );
}
