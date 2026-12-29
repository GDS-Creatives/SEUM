"use client";
import { useState, useEffect, useCallback, useRef } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Search, X, Check, User, Building2, CalendarDays, Clock, Route as RouteIcon, Plus, Trash2, Plane, Hotel as HotelIcon, Bus as BusIcon, AlertTriangle } from "lucide-react";
import SeatMap from "@/components/SeatMap";
import { bookingService, customerService, tripService, waitlistService, type Customer, type TripSummary, type ProgrammeFlight, type ProgrammeHotel, type DuplicateBookingMatch } from "@/services/bookings";
import { useLanguage, formatDate, formatNumber, formatCurrency, type Lang } from "@/lib/i18n";
import styles from "./page.module.css";

const VEHICLE_TYPES = ["Bus", "Coaster", "Hiace", "Staria", "GMC", "Sedan"] as const;

// B28: only not-yet-started scheduled trips in the future are bookable.
const BOOKABLE_STATUSES = ["scheduled"];

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function tripRouteLabel(t: TripSummary): string {
  if (t.origin && t.destination) return `${t.origin} → ${t.destination}`;
  if (t.routeName) return t.routeName;
  return "—";
}

function tripOptionLabel(t: TripSummary, lang: Lang): string {
  const time = t.scheduledStartTime ? ` ${t.scheduledStartTime}` : "";
  return [
    t.tripNumber || null,
    t.tripTitle || null,
    tripRouteLabel(t),
    `${formatDate(t.scheduledDate, lang)}${time}`,
    t.busPlate || null,
  ].filter(Boolean).join(" · ");
}

interface PassengerForm {
  name: string;
  idNumber: string;
  seat: number | null;
  age: string;
  special: string;
}

export default function NewBookingPage() {
  const router = useRouter();
  const { lang, t: tr } = useLanguage();
  const [trips, setTrips] = useState<TripSummary[]>([]);
  const [tripsLoading, setTripsLoading] = useState(true);

  const [customerQuery, setCustomerQuery] = useState("");
  const [customerResults, setCustomerResults] = useState<Customer[]>([]);
  const [customerSelected, setCustomerSelected] = useState<Customer | null>(null);
  const [searching, setSearching] = useState(false);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [tripId, setTripId] = useState("");
  const [availability, setAvailability] = useState<{ capacity: number; occupied: number[] } | null>(null);
  const [availLoading, setAvailLoading] = useState(false);

  const [waitlistPax, setWaitlistPax] = useState("1");
  const [waitlistMsg, setWaitlistMsg] = useState("");
  const [waitlistError, setWaitlistError] = useState("");
  const [waitlistSubmitting, setWaitlistSubmitting] = useState(false);

  const [selectedSeats, setSelectedSeats] = useState<number[]>([]);
  const [passengers, setPassengers] = useState<PassengerForm[]>([]);
  const [totalAmount, setTotalAmount] = useState("");
  const [paidAmount, setPaidAmount] = useState("");
  const [notes, setNotes] = useState("");

  // D11 — programme booking mode
  const [bookingType, setBookingType] = useState<"seat" | "programme">("seat");
  const [groupName, setGroupName] = useState("");
  const [groupNo, setGroupNo] = useState("");
  const [nusukGroupNo, setNusukGroupNo] = useState("");
  const [supervisorName, setSupervisorName] = useState("");
  const [supervisorPhone, setSupervisorPhone] = useState("");
  const [flights, setFlights] = useState<ProgrammeFlight[]>([
    { flightNo: "", airline: "", from: "", to: "", date: "", time: "", flightType: "arrival" },
  ]);
  const [hotels, setHotels] = useState<ProgrammeHotel[]>([
    { city: "", hotel: "", from: "", to: "" },
  ]);
  const [vehicleType, setVehicleType] = useState("Bus");
  const [vehicleCount, setVehicleCount] = useState("1");
  const [programmePax, setProgrammePax] = useState("1");

  const [submitError, setSubmitError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [duplicateMatches, setDuplicateMatches] = useState<DuplicateBookingMatch[]>([]);

  useEffect(() => {
    tripService.bookable({ pageSize: "100" })
      .then((r) => {
        const today = todayIso();
        const bookable = r.data.filter(
          (t) =>
            BOOKABLE_STATUSES.includes(t.status) &&
            !!t.scheduledDate &&
            String(t.scheduledDate).slice(0, 10) >= today,
        );
        bookable.sort((a, b) => (a.scheduledDate < b.scheduledDate ? -1 : 1));
        setTrips(bookable);
      })
      .catch(() => setTrips([]))
      .finally(() => setTripsLoading(false));
  }, []);

  const searchCustomers = useCallback(async (q: string) => {
    if (!q.trim()) { setCustomerResults([]); return; }
    setSearching(true);
    try {
      const results = await customerService.search(q.trim());
      setCustomerResults(results.slice(0, 8));
    } catch {
      setCustomerResults([]);
    }
    setSearching(false);
  }, []);

  useEffect(() => {
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => searchCustomers(customerQuery), 300);
    return () => {
      if (searchTimer.current) clearTimeout(searchTimer.current);
    };
  }, [customerQuery, searchCustomers]);

  function selectCustomer(c: Customer) {
    setCustomerSelected(c);
    setCustomerQuery("");
    setCustomerResults([]);
  }

  async function handleTripChange(value: string) {
    setTripId(value);
    setSelectedSeats([]);
    setPassengers([]);
    setAvailability(null);
    setWaitlistMsg("");
    setWaitlistError("");
    setWaitlistPax("1");
    if (!value) return;
    setAvailLoading(true);
    try {
      const a = await bookingService.availability(value);
      setAvailability({ capacity: a.capacity, occupied: a.occupied });
    } catch (err) {
      setSubmitError((err as Error).message);
    }
    setAvailLoading(false);
  }

  useEffect(() => {
    setPassengers((prev) => {
      const bySeat = new Map(prev.map((p) => [p.seat, p]));
      return selectedSeats.map((seat) => bySeat.get(seat) || { name: "", idNumber: "", seat, age: "", special: "" });
    });
  }, [selectedSeats]);

  function toggleSeat(seat: number) {
    setSelectedSeats((prev) =>
      prev.includes(seat) ? prev.filter((s) => s !== seat) : [...prev, seat]
    );
  }

  function updatePassenger(index: number, patch: Partial<PassengerForm>) {
    setPassengers((prev) => prev.map((p, i) => (i === index ? { ...p, ...patch } : p)));
  }

  function updateFlight(index: number, patch: Partial<ProgrammeFlight>) {
    setFlights((prev) => prev.map((f, i) => (i === index ? { ...f, ...patch } : f)));
  }

  function updateHotel(index: number, patch: Partial<ProgrammeHotel>) {
    setHotels((prev) => prev.map((h, i) => (i === index ? { ...h, ...patch } : h)));
  }

  function duplicateReasonLabel(reason: string): string {
    if (reason === "Same group number") return tr("bookings.new.dupReasonGroup");
    if (reason === "Same Nusuk group number") return tr("bookings.new.dupReasonNusuk");
    if (reason === "Same arrival flight on same date") return tr("bookings.new.dupReasonFlight");
    return reason;
  }

  async function submitProgrammeBooking(skipDuplicateCheck = false) {
    if (!customerSelected) { setSubmitError(tr("bookings.new.errCustomer")); return; }
    if (!groupName.trim()) { setSubmitError(tr("bookings.new.errGroupName")); return; }
    const pax = Number(programmePax);
    if (!programmePax || !Number.isFinite(pax) || pax <= 0) { setSubmitError(tr("bookings.new.errProgrammePax")); return; }
    const total = Number(totalAmount);
    if (!totalAmount || total <= 0) { setSubmitError(tr("bookings.new.errTotal")); return; }
    if (paidAmount && Number(paidAmount) > total) { setSubmitError(tr("bookings.new.errPaid")); return; }

    const flightRows = flights.filter((f) => (f.flightNo || f.airline || f.from || f.to || f.date || f.time || "").toString().trim() !== "");
    if (flightRows.some((f) => !f.from?.trim() || !f.to?.trim() || !f.date || !f.time)) {
      setSubmitError(tr("bookings.new.errFlightRoute"));
      return;
    }
    const hotelRows = hotels.filter((h) => (h.city || h.hotel || h.from || h.to || "").toString().trim() !== "");
    if (hotelRows.some((h) => !h.city?.trim() || !h.hotel?.trim() || !h.from || !h.to)) {
      setSubmitError(tr("bookings.new.errHotelRow"));
      return;
    }
    if (flightRows.length === 0 && hotelRows.length === 0) {
      setSubmitError(tr("bookings.new.errProgrammeLegs"));
      return;
    }

    const countNum = Number(vehicleCount);
    setSubmitting(true);
    setSubmitError("");
    try {
      if (!skipDuplicateCheck) {
        const arrivalFlightRow = flightRows.find(
          (f) => (f.flightType || "arrival") === "arrival" && f.flightNo?.trim() && f.date,
        ) || flightRows.find((f) => f.flightNo?.trim() && f.date);
        let matches: DuplicateBookingMatch[] = [];
        try {
          matches = await bookingService.duplicateCheck({
            customerId: customerSelected.id,
            groupNo: groupNo.trim() || undefined,
            nusukGroupNo: nusukGroupNo.trim() || undefined,
            arrivalFlight: arrivalFlightRow?.flightNo?.trim() || undefined,
            arrivalDate: arrivalFlightRow?.date || undefined,
          });
        } catch {
          // Advisory check — never block saving when the duplicate-check request fails.
          matches = [];
        }
        if (matches.length > 0) {
          setDuplicateMatches(matches);
          setSubmitting(false);
          return;
        }
      }
      setDuplicateMatches([]);
      const created = await bookingService.create({
        customer_id: customerSelected.id,
        booking_type: "programme",
        group_name: groupName.trim(),
        group_no: groupNo.trim() || null,
        nusuk_group_no: nusukGroupNo.trim() || null,
        supervisor_name: supervisorName.trim() || null,
        supervisor_phone: supervisorPhone.trim() || null,
        flights: flightRows.map((f) => ({
          flightNo: f.flightNo?.trim() || undefined,
          airline: f.airline?.trim() || undefined,
          from: f.from?.trim() || undefined,
          to: f.to?.trim() || undefined,
          date: f.date || undefined,
          time: f.time || undefined,
          flightType: f.flightType || "arrival",
        })),
        hotels: hotelRows.map((h) => ({
          city: h.city?.trim() || undefined,
          hotel: h.hotel?.trim() || undefined,
          from: h.from || undefined,
          to: h.to || undefined,
        })),
        programme_json: {
          noOfPax: pax,
          vehicleType,
          vehicleCount: countNum > 0 ? Math.floor(countNum) : 1,
        },
        total_amount: total,
        paid_amount: paidAmount ? Number(paidAmount) : undefined,
        notes: notes.trim() || undefined,
      });
      router.push(`/dashboard/bookings/${created.id}`);
    } catch (err) {
      setSubmitError((err as Error).message || tr("bookings.new.errCreate"));
      setSubmitting(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitError("");
    if (bookingType === "programme") {
      await submitProgrammeBooking();
      return;
    }
    if (!customerSelected) { setSubmitError(tr("bookings.new.errCustomer")); return; }
    if (!tripId) { setSubmitError(tr("bookings.new.errTrip")); return; }
    if (selectedSeats.length === 0) { setSubmitError(tr("bookings.new.errSeats")); return; }
    if (passengers.some((p) => !p.name.trim())) { setSubmitError(tr("bookings.new.errNames")); return; }
    const total = Number(totalAmount);
    if (!totalAmount || total <= 0) { setSubmitError(tr("bookings.new.errTotal")); return; }
    if (paidAmount && Number(paidAmount) > total) { setSubmitError(tr("bookings.new.errPaid")); return; }

    setSubmitting(true);
    try {
      const created = await bookingService.create({
        customer_id: customerSelected.id,
        trip_id: tripId,
        seat_numbers: selectedSeats.sort((a, b) => a - b),
        passengers: passengers.map((p) => ({
          passenger_name: p.name.trim(),
          id_number: p.idNumber.trim() || undefined,
          seat_number: p.seat ?? undefined,
          age: p.age ? Number(p.age) : undefined,
          special_requirements: p.special.trim() || undefined,
        })),
        total_amount: total,
        paid_amount: paidAmount ? Number(paidAmount) : undefined,
        notes: notes.trim() || undefined,
      });
      router.push(`/dashboard/bookings/${created.id}`);
    } catch (err) {
      setSubmitError((err as Error).message || tr("bookings.new.errCreate"));
      setSubmitting(false);
    }
  }

  const selectedTrip = trips.find((t) => t.id === tripId);

  async function handleJoinWaitlist() {
    setWaitlistError("");
    setWaitlistMsg("");
    if (!customerSelected) { setWaitlistError(tr("bookings.new.errCustomer")); return; }
    if (!tripId) { setWaitlistError(tr("bookings.new.errTrip")); return; }
    const pax = Number(waitlistPax);
    if (!waitlistPax || pax <= 0) { setWaitlistError(tr("bookings.new.errPax")); return; }
    setWaitlistSubmitting(true);
    try {
      const entry = await waitlistService.join({
        trip_id: tripId,
        customer_id: customerSelected.id,
        number_of_passengers: pax,
      });
      setWaitlistMsg(
        `${customerSelected.name} ${tr("bookings.new.wlJoinedA")}${formatNumber(entry.numberOfPassengers, lang)} ${entry.numberOfPassengers > 1 ? tr("bookings.new.seatPlural") : tr("bookings.new.seatSingular")})${tr("bookings.new.wlJoinedB")}`
      );
    } catch (err) {
      setWaitlistError((err as Error).message || tr("bookings.new.errJoin"));
    }
    setWaitlistSubmitting(false);
  }

  return (
    <div className={styles.page}>
      <Link href="/dashboard/bookings" className={styles.backLink}><ArrowLeft size={14} /> {tr("bookings.new.back")}</Link>
      <div className={styles.header}>
        <div>
          <h1>{tr("bookings.new.title")}</h1>
          <p className={styles.subtitle}>{bookingType === "programme" ? tr("bookings.new.programmeSubtitle") : tr("bookings.new.subtitle")}</p>
        </div>
      </div>

      <form onSubmit={handleSubmit} className={styles.form}>
        {submitError && <div className={styles.error}>{submitError}</div>}

        {duplicateMatches.length > 0 && (
          <section className={styles.duplicatePanel} role="alert" aria-live="polite">
            <div className={styles.duplicateHeader}>
              <AlertTriangle size={18} />
              <div>
                <h2 className={styles.duplicateTitle}>{tr("bookings.new.duplicateTitle")}</h2>
                <p className={styles.duplicateHint}>{tr("bookings.new.duplicateHint")}</p>
              </div>
            </div>
            <ul className={styles.duplicateList}>
              {duplicateMatches.map((m) => (
                <li key={m.bookingId} className={styles.duplicateItem}>
                  <div className={styles.duplicateInfo}>
                    <div className={styles.duplicateTop}>
                      <span className={styles.duplicateRef}>{m.bookingReference}</span>
                      <span className={styles.duplicateStatus}>{m.status}</span>
                    </div>
                    {(m.groupName || m.groupNo) && (
                      <span className={styles.duplicateMeta}>
                        {[m.groupName, m.groupNo].filter(Boolean).join(" · ")}
                      </span>
                    )}
                    <span className={styles.duplicateReasons}>
                      {tr("bookings.new.duplicateReasons")}: {m.reasons.map(duplicateReasonLabel).join("; ")}
                    </span>
                  </div>
                  <Link
                    href={`/dashboard/bookings/${m.bookingId}`}
                    className={styles.duplicateOpenLink}
                    onClick={() => setDuplicateMatches([])}
                  >
                    {tr("bookings.new.duplicateOpenExisting")}
                  </Link>
                </li>
              ))}
            </ul>
            <div className={styles.duplicateActions}>
              <button type="button" className={styles.cancelBtn} onClick={() => setDuplicateMatches([])}>
                {tr("bookings.new.duplicateCancel")}
              </button>
              <button
                type="button"
                className={styles.primaryBtn}
                onClick={() => { void submitProgrammeBooking(true); }}
                disabled={submitting}
              >
                {submitting ? tr("bookings.new.creating") : tr("bookings.new.duplicateCreateAnyway")}
              </button>
            </div>
          </section>
        )}

        <section className={styles.card}>
          <div className={styles.typeToggle} role="group" aria-label={tr("bookings.new.typeLabel")}>
            <button
              type="button"
              className={bookingType === "seat" ? styles.typeBtnActive : styles.typeBtn}
              aria-pressed={bookingType === "seat"}
              onClick={() => { setBookingType("seat"); setSubmitError(""); setDuplicateMatches([]); }}
            >
              <BusIcon size={14} /> {tr("bookings.new.typeSeat")}
            </button>
            <button
              type="button"
              className={bookingType === "programme" ? styles.typeBtnActive : styles.typeBtn}
              aria-pressed={bookingType === "programme"}
              onClick={() => { setBookingType("programme"); setSubmitError(""); setDuplicateMatches([]); }}
            >
              <RouteIcon size={14} /> {tr("bookings.new.typeProgramme")}
            </button>
          </div>
        </section>

        <section className={styles.card}>
          <h2 className={styles.cardTitle}>{tr("bookings.new.stepCustomer")}</h2>
          {customerSelected ? (
            <div className={styles.selectedCustomer}>
              <span className={styles.customerIcon}>{customerSelected.isCompany ? <Building2 size={16} /> : <User size={16} />}</span>
              <div className={styles.customerInfo}>
                <span className={styles.customerName}>{customerSelected.name}</span>
                <span className={styles.customerMeta}>
                  {customerSelected.phone || "—"}
                  {customerSelected.isCompany && customerSelected.companyName ? ` · ${customerSelected.companyName}` : ""}
                </span>
              </div>
              <button type="button" className={styles.removeBtn} onClick={() => setCustomerSelected(null)} title={tr("bookings.new.changeCustomer")}>
                <X size={14} />
              </button>
            </div>
          ) : (
            <div className={styles.customerSearch}>
              <div className={styles.searchBox}>
                <Search size={14} />
                <input
                  value={customerQuery}
                  onChange={(e) => setCustomerQuery(e.target.value)}
                  placeholder={tr("bookings.new.searchCustomersPh")}
                  autoFocus
                />
                {searching && <span className={styles.searchHint}>{tr("bookings.new.searching")}</span>}
              </div>
              {customerResults.length > 0 && (
                <ul className={styles.resultsList}>
                  {customerResults.map((c) => (
                    <li key={c.id}>
                      <button type="button" onClick={() => selectCustomer(c)}>
                        <span className={styles.resultIcon}>{c.isCompany ? <Building2 size={14} /> : <User size={14} />}</span>
                        <span className={styles.resultText}>
                          <span className={styles.resultName}>{c.name}</span>
                          <span className={styles.resultMeta}>
                            {c.phone || "—"}
                            {c.isCompany && c.companyName ? ` · ${c.companyName}` : ""}
                          </span>
                        </span>
                        <Check size={14} className={styles.resultCheck} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {customerQuery.trim() && !searching && customerResults.length === 0 && (
                <p className={styles.noResults}>{tr("bookings.new.noCustomers")}</p>
              )}
            </div>
          )}
        </section>

        {bookingType === "seat" && (
        <section className={styles.card}>
          <h2 className={styles.cardTitle}>{tr("bookings.new.stepTrip")}</h2>
          {tripsLoading ? (
            <div className={styles.loading}>{tr("bookings.new.loadingTrips")}</div>
          ) : trips.length === 0 ? (
            <p className={styles.noResults}>{tr("bookings.new.noTrips")}</p>
          ) : (
            <>
              <label className={styles.fieldLabel}>{tr("bookings.new.tripLabel")}</label>
              <select className={styles.select} value={tripId} onChange={(e) => handleTripChange(e.target.value)}>
                <option value="">{tr("bookings.new.selectTrip")}</option>
                {trips.map((t) => (
                  <option key={t.id} value={t.id}>
                    {tripOptionLabel(t, lang)}
                  </option>
                ))}
              </select>
              {selectedTrip && (
                <div className={styles.tripSummary}>
                  {selectedTrip.tripNumber && <span className={styles.tripPill}>{selectedTrip.tripNumber}</span>}
                  {selectedTrip.tripTitle && <span className={styles.tripPill}>{selectedTrip.tripTitle}</span>}
                  <span className={styles.tripPill}><CalendarDays size={12} /> {formatDate(selectedTrip.scheduledDate, lang)}</span>
                  <span className={styles.tripPill}><Clock size={12} /> {selectedTrip.scheduledStartTime || "—"}</span>
                  <span className={styles.tripPill}><RouteIcon size={12} /> {tripRouteLabel(selectedTrip)}</span>
                  {selectedTrip.busPlate && <span className={styles.tripPill}>{selectedTrip.busPlate}</span>}
                  <span className={`${styles.tripPill} ${styles.tripStatus}`}>{selectedTrip.status}</span>
                </div>
              )}
              {availLoading && <div className={styles.loading}>{tr("bookings.new.checkingSeats")}</div>}
              {availability && (
                <div className={styles.seatSection}>
                  <SeatMap
                    capacity={availability.capacity}
                    occupied={availability.occupied}
                    selected={selectedSeats}
                    maxSelectable={availability.capacity}
                    onToggle={toggleSeat}
                  />
                </div>
              )}
              {availability && availability.occupied.length >= availability.capacity && !availLoading && (
                <div className={styles.waitlistPanel}>
                  <p className={styles.waitlistHint}>
                    {tr("bookings.new.soldOut")} {customerSelected ? `${customerSelected.name} ${tr("bookings.new.canJoin")}` : tr("bookings.new.selectCustomerFirst")}
                  </p>
                  {waitlistMsg && <p className={styles.waitlistSuccess}>{waitlistMsg}</p>}
                  {waitlistError && <p className={styles.error}>{waitlistError}</p>}
                  <div className={styles.waitlistRow}>
                    <label className={styles.fieldLabel}>{tr("bookings.new.passengersLabel")}</label>
                    <input
                      className={`${styles.select} ${styles.waitlistPax}`}
                      type="number"
                      min={1}
                      max={availability.capacity}
                      value={waitlistPax}
                      onChange={(e) => setWaitlistPax(e.target.value)}
                    />
                    <button
                      type="button"
                      className={styles.secondaryBtn}
                      onClick={handleJoinWaitlist}
                      disabled={waitlistSubmitting || !customerSelected}
                    >
                      {waitlistSubmitting ? tr("bookings.new.joining") : tr("bookings.new.joinWaitlist")}
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </section>
        )}

        {bookingType === "seat" && (
        <section className={styles.card}>
          <h2 className={styles.cardTitle}>{tr("bookings.new.stepPassengers")}</h2>
          {selectedSeats.length === 0 ? (
            <p className={styles.noResults}>{tr("bookings.new.selectSeatsHint")}</p>
          ) : (
            <div className={styles.passengerTable}>
              <div className={styles.passengerHead}>
                <span>{tr("bookings.new.colSeat")}</span><span>{tr("bookings.new.colName")}</span><span>{tr("bookings.new.colId")}</span><span>{tr("bookings.new.colAge")}</span><span>{tr("bookings.new.colSpecial")}</span>
              </div>
              {passengers.map((p, i) => (
                <div key={p.seat} className={styles.passengerRow}>
                  <span className={styles.seatNum}>#{p.seat}</span>
                  <input
                    className={styles.passengerInput}
                    value={p.name}
                    onChange={(e) => updatePassenger(i, { name: e.target.value })}
                    placeholder={tr("bookings.new.phPassengerName")}
                  />
                  <input
                    className={styles.passengerInput}
                    value={p.idNumber}
                    onChange={(e) => updatePassenger(i, { idNumber: e.target.value })}
                    placeholder={tr("bookings.new.phIdNumber")}
                  />
                  <input
                    className={`${styles.passengerInput} ${styles.smallInput}`}
                    type="number"
                    min={1}
                    max={120}
                    value={p.age}
                    onChange={(e) => updatePassenger(i, { age: e.target.value })}
                    placeholder={tr("bookings.new.phAge")}
                  />
                  <input
                    className={styles.passengerInput}
                    value={p.special}
                    onChange={(e) => updatePassenger(i, { special: e.target.value })}
                    placeholder={tr("bookings.new.phSpecial")}
                  />
                </div>
              ))}
            </div>
          )}
        </section>
        )}

        {bookingType === "programme" && (
          <>
            <section className={styles.card}>
              <h2 className={styles.cardTitle}>{tr("bookings.new.stepProgramme")}</h2>
              <div className={styles.formRow}>
                <div className={styles.field}>
                  <label htmlFor="programmeGroupName">{tr("bookings.new.groupName")}</label>
                  <input id="programmeGroupName" value={groupName} onChange={(e) => setGroupName(e.target.value)} />
                </div>
                <div className={styles.field}>
                  <label htmlFor="programmeGroupNo">{tr("bookings.new.groupNo")}</label>
                  <input id="programmeGroupNo" value={groupNo} onChange={(e) => setGroupNo(e.target.value)} />
                </div>
                <div className={styles.field}>
                  <label htmlFor="programmeNusukGroupNo">{tr("bookings.new.nusukGroupNo")}</label>
                  <input id="programmeNusukGroupNo" value={nusukGroupNo} onChange={(e) => setNusukGroupNo(e.target.value)} />
                </div>
                <div className={styles.field}>
                  <label htmlFor="programmeSupervisorName">{tr("bookings.new.supervisorName")}</label>
                  <input id="programmeSupervisorName" value={supervisorName} onChange={(e) => setSupervisorName(e.target.value)} />
                </div>
                <div className={styles.field}>
                  <label htmlFor="programmeSupervisorPhone">{tr("bookings.new.supervisorPhone")}</label>
                  <input id="programmeSupervisorPhone" value={supervisorPhone} onChange={(e) => setSupervisorPhone(e.target.value)} />
                </div>
              </div>
            </section>

            <section className={styles.card}>
              <div className={styles.sectionHead}>
                <h2 className={styles.cardTitle}><Plane size={14} /> {tr("bookings.new.stepFlights")}</h2>
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  onClick={() => setFlights((prev) => [...prev, { flightNo: "", airline: "", from: "", to: "", date: "", time: "", flightType: "arrival" }])}
                >
                  <Plus size={13} /> {tr("bookings.new.addFlight")}
                </button>
              </div>
              {flights.length === 0 && <p className={styles.noResults}>{tr("bookings.new.noFlights")}</p>}
              {flights.map((f, i) => (
                <div key={i} className={styles.programmeRow}>
                  <div className={styles.field}>
                    <label htmlFor={`flightNo-${i}`}>{tr("bookings.new.flightNo")}</label>
                    <input id={`flightNo-${i}`} aria-label={`${tr("bookings.new.flightNo")} ${i + 1}`} value={f.flightNo || ""} onChange={(e) => updateFlight(i, { flightNo: e.target.value })} />
                  </div>
                  <div className={styles.field}>
                    <label htmlFor={`airline-${i}`}>{tr("bookings.new.airline")}</label>
                    <input id={`airline-${i}`} aria-label={`${tr("bookings.new.airline")} ${i + 1}`} value={f.airline || ""} onChange={(e) => updateFlight(i, { airline: e.target.value })} />
                  </div>
                  <div className={styles.field}>
                    <label htmlFor={`from-${i}`}>{tr("bookings.new.from")}</label>
                    <input id={`from-${i}`} aria-label={`${tr("bookings.new.from")} ${i + 1}`} value={f.from || ""} onChange={(e) => updateFlight(i, { from: e.target.value })} />
                  </div>
                  <div className={styles.field}>
                    <label htmlFor={`to-${i}`}>{tr("bookings.new.to")}</label>
                    <input id={`to-${i}`} aria-label={`${tr("bookings.new.to")} ${i + 1}`} value={f.to || ""} onChange={(e) => updateFlight(i, { to: e.target.value })} />
                  </div>
                  <div className={styles.field}>
                    <label htmlFor={`date-${i}`}>{tr("bookings.new.date")}</label>
                    <input id={`date-${i}`} type="date" aria-label={`${tr("bookings.new.date")} ${i + 1}`} value={f.date || ""} onChange={(e) => updateFlight(i, { date: e.target.value })} />
                  </div>
                  <div className={styles.field}>
                    <label htmlFor={`time-${i}`}>{tr("bookings.new.time")}</label>
                    <input id={`time-${i}`} type="time" aria-label={`${tr("bookings.new.time")} ${i + 1}`} value={f.time || ""} onChange={(e) => updateFlight(i, { time: e.target.value })} />
                  </div>
                  <div className={styles.field}>
                    <label htmlFor={`flightType-${i}`}>{tr("bookings.new.flightType")}</label>
                    <select id={`flightType-${i}`} aria-label={`${tr("bookings.new.flightType")} ${i + 1}`} className={styles.select} value={f.flightType || "arrival"} onChange={(e) => updateFlight(i, { flightType: e.target.value as "arrival" | "departure" })}>
                      <option value="arrival">{tr("bookings.new.flightArrival")}</option>
                      <option value="departure">{tr("bookings.new.flightDeparture")}</option>
                    </select>
                  </div>
                  <button type="button" className={styles.removeRowBtn} aria-label={`${tr("bookings.new.remove")} ${i + 1}`} onClick={() => setFlights((prev) => prev.filter((_, idx) => idx !== i))}>
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </section>

            <section className={styles.card}>
              <div className={styles.sectionHead}>
                <h2 className={styles.cardTitle}><HotelIcon size={14} /> {tr("bookings.new.stepHotels")}</h2>
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  onClick={() => setHotels((prev) => [...prev, { city: "", hotel: "", from: "", to: "" }])}
                >
                  <Plus size={13} /> {tr("bookings.new.addHotel")}
                </button>
              </div>
              {hotels.length === 0 && <p className={styles.noResults}>{tr("bookings.new.noHotels")}</p>}
              {hotels.map((h, i) => (
                <div key={i} className={styles.hotelRow}>
                  <div className={styles.field}>
                    <label htmlFor={`hotelCity-${i}`}>{tr("bookings.new.city")}</label>
                    <input id={`hotelCity-${i}`} aria-label={`${tr("bookings.new.city")} ${i + 1}`} value={h.city || ""} onChange={(e) => updateHotel(i, { city: e.target.value })} />
                  </div>
                  <div className={styles.field}>
                    <label htmlFor={`hotelName-${i}`}>{tr("bookings.new.hotel")}</label>
                    <input id={`hotelName-${i}`} aria-label={`${tr("bookings.new.hotel")} ${i + 1}`} value={h.hotel || ""} onChange={(e) => updateHotel(i, { hotel: e.target.value })} />
                  </div>
                  <div className={styles.field}>
                    <label htmlFor={`hotelFrom-${i}`}>{tr("bookings.new.checkIn")}</label>
                    <input id={`hotelFrom-${i}`} type="date" aria-label={`${tr("bookings.new.checkIn")} ${i + 1}`} value={h.from || ""} onChange={(e) => updateHotel(i, { from: e.target.value })} />
                  </div>
                  <div className={styles.field}>
                    <label htmlFor={`hotelTo-${i}`}>{tr("bookings.new.checkOut")}</label>
                    <input id={`hotelTo-${i}`} type="date" aria-label={`${tr("bookings.new.checkOut")} ${i + 1}`} value={h.to || ""} onChange={(e) => updateHotel(i, { to: e.target.value })} />
                  </div>
                  <button type="button" className={styles.removeRowBtn} aria-label={`${tr("bookings.new.remove")} ${tr("bookings.new.hotel")} ${i + 1}`} onClick={() => setHotels((prev) => prev.filter((_, idx) => idx !== i))}>
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </section>

            <section className={styles.card}>
              <h2 className={styles.cardTitle}><BusIcon size={14} /> {tr("bookings.new.stepVehicles")}</h2>
              <div className={styles.programmeGrid}>
                <div className={styles.field}>
                  <label htmlFor="programmeVehicleType">{tr("bookings.new.vehicleType")}</label>
                  <select id="programmeVehicleType" className={styles.select} value={vehicleType} onChange={(e) => setVehicleType(e.target.value)}>
                    {VEHICLE_TYPES.map((v) => <option key={v} value={v}>{v}</option>)}
                  </select>
                </div>
                <div className={styles.field}>
                  <label htmlFor="programmeVehicleCount">{tr("bookings.new.vehicleCount")}</label>
                  <input id="programmeVehicleCount" type="number" min={1} value={vehicleCount} onChange={(e) => setVehicleCount(e.target.value)} />
                </div>
                <div className={styles.field}>
                  <label htmlFor="programmePax">{tr("bookings.new.noOfPax")}</label>
                  <input id="programmePax" type="number" min={1} value={programmePax} onChange={(e) => setProgrammePax(e.target.value)} />
                </div>
              </div>
            </section>
          </>
        )}

        <section className={styles.card}>
          <h2 className={styles.cardTitle}>{tr("bookings.new.stepPayment")}</h2>
          <div className={styles.formRow}>
            <div className={styles.field}>
              <label>{tr("bookings.new.totalAmount")}</label>
              <input
                type="number"
                min={0}
                step="0.01"
                value={totalAmount}
                onChange={(e) => setTotalAmount(e.target.value)}
                placeholder={tr("bookings.new.amountPh")}
              />
            </div>
            <div className={styles.field}>
              <label>{tr("bookings.new.paidAmount")}</label>
              <input
                type="number"
                min={0}
                step="0.01"
                value={paidAmount}
                onChange={(e) => setPaidAmount(e.target.value)}
                placeholder={tr("bookings.new.amountPh")}
              />
            </div>
            <div className={`${styles.field} ${styles.fieldFull}`}>
              <label>{tr("bookings.new.notesLabel")}</label>
              <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={tr("bookings.new.notesPh")} />
            </div>
          </div>
        </section>

        <div className={styles.formActions}>
          <Link href="/dashboard/bookings" className={styles.cancelBtn}>{tr("bookings.new.cancel")}</Link>
          <button type="submit" className={styles.primaryBtn} disabled={submitting}>
            {submitting ? tr("bookings.new.creating") : tr("bookings.new.createBooking")}
          </button>
        </div>
      </form>
    </div>
  );
}
