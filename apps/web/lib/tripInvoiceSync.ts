/**
 * B2: hands the draft-invoice refresh outcome from the trip edit form to the
 * trip detail page across the client-side navigation after a price save.
 */
export interface TripInvoiceSyncFlash {
  status: "updated" | "created" | "credit_note_required" | "no_price" | "not_updated" | "not_found" | "failed";
  invoiceNumber?: string | null;
}

const tripInvoiceSyncKey = (tripId: string) => `seum_trip_invoice_sync_${tripId}`;

/** Only outcomes the user must see are stored; "no price" is not a warning. */
export function storeTripInvoiceSync(tripId: string, sync: TripInvoiceSyncFlash | null | undefined) {
  if (!tripId || !sync || typeof sync.status !== "string") return;
  if (sync.status === "no_price" || sync.status === "not_found") return;
  try {
    sessionStorage.setItem(tripInvoiceSyncKey(tripId), JSON.stringify({
      status: sync.status,
      invoiceNumber: sync.invoiceNumber ?? null,
    }));
  } catch {
    // Storage may be unavailable; the save itself already succeeded.
  }
}

export function takeTripInvoiceSync(tripId: string): TripInvoiceSyncFlash | null {
  if (!tripId) return null;
  try {
    const key = tripInvoiceSyncKey(tripId);
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    sessionStorage.removeItem(key);
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed.status === "string" ? parsed : null;
  } catch {
    return null;
  }
}
