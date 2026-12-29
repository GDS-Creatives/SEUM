import { z } from 'zod';
import { LEG_TYPES } from '@seum/shared';
import { isValidFlightDateTime } from '../utils/time';

// ISO 3166 country English names used for nationality validation.
// Rejects free-text values such as "EGAPT" that are not real country names.
export const VALID_NATIONALITIES = [
  'Saudi Arabia','Egypt','Pakistan','India','Bangladesh','Indonesia','Malaysia',
  'United Arab Emirates','Qatar','Kuwait','Bahrain','Oman','Jordan','Lebanon',
  'Iraq','Syria','Yemen','Morocco','Algeria','Tunisia','Libya','Sudan',
  'Nigeria','Ghana','Senegal','Mali','Niger','Chad','Cameroon','Ethiopia',
  'Kenya','Tanzania','Uganda','South Africa','Turkey','Iran','Afghanistan',
  'United Kingdom','United States','Canada','Australia','Germany','France',
  'Italy','Spain','Netherlands','Belgium','Switzerland','Austria','Sweden',
  'Norway','Denmark','Finland','Poland','Czech Republic','Greece','Portugal',
  'Ireland','Brazil','Argentina','Mexico','Chile','Colombia','Peru','Japan',
  'South Korea','China','Thailand','Vietnam','Philippines','Singapore',
  'Hong Kong','Taiwan','New Zealand','Ireland',
];

function isValidNationality(value: string | undefined | null): boolean {
  if (!value) return true; // optional field
  return VALID_NATIONALITIES.includes(value.trim());
}

const nationalityField = z.string().max(100).nullable().optional().refine(
  (v) => isValidNationality(v),
  { message: 'Nationality must be a valid country name' },
);

export const createRouteSchema = z.object({
  name: z.string().min(1, 'Route name is required').max(255),
  code: z.string().min(1, 'Route code is required').max(50),
  origin: z.string().min(1, 'Origin is required').max(255),
  destination: z.string().min(1, 'Destination is required').max(255),
  distanceKm: z.number().positive().optional(),
  estimatedDurationMinutes: z.number().int().positive().optional(),
  description: z.string().max(500).optional(),
  routeType: z.enum(['regular', 'hajj', 'umrah', 'charter', 'shuttle']).default('regular'),
  status: z.enum(['active', 'inactive', 'discontinued']).default('active'),
});

export const updateRouteSchema = createRouteSchema.partial();

export const createStopSchema = z.object({
  stopName: z.string().min(1, 'Stop name is required').max(255),
  stopOrder: z.number().int().min(0),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  estimatedArrivalMinutes: z.number().int().positive().optional(),
});

export const routeQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().positive().max(100).default(20),
  status: z.enum(['active', 'inactive', 'discontinued']).optional(),
  routeType: z.enum(['regular', 'hajj', 'umrah', 'charter', 'shuttle']).optional(),
  search: z.string().optional(),
});

// ─── Trips ───
export const TRIP_TYPES = ['single', 'round'] as const;
export const TRIP_LEG_STATUSES = ['scheduled', 'assigned', 'en_route', 'at_pickup', 'picked_up', 'delayed', 'completed', 'cancelled'] as const;
export const TRIP_LEG_ROUTE_TYPES = LEG_TYPES;
export const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
export const TIME_REGEX = /^\d{2}:\d{2}(:\d{2})?$/;

const flightDateTimeSchema = z.string().trim().refine(isValidFlightDateTime, {
  message: 'Flight time must be an ISO date-time (e.g. 2026-12-20T14:30 or 2026-12-20T14:30:00+03:00)',
});

export const legStopSchema = z.object({
  name: z.string().trim().min(1).max(255),
  address: z.string().max(500).optional(),
  notes: z.string().max(500).optional(),
  time: z.string().max(20).optional(),
});

export const vehicleRequirementSchema = z.object({
  vehicleType: z.string().trim().min(1).max(50),
  count: z.number().int().min(1).max(50),
});

export const tripLegSchema = z.object({
  origin: z.string().min(1, 'Leg origin is required').max(255),
  destination: z.string().min(1, 'Leg destination is required').max(255),
  legDate: z.string().regex(DATE_REGEX, 'Leg date must be YYYY-MM-DD'),
  departureTime: z.string().regex(TIME_REGEX, 'Invalid departure time').optional(),
  arrivalTime: z.string().regex(TIME_REGEX, 'Invalid arrival time').optional(),
  overnightFlag: z.boolean().optional(),
  routeType: z.enum(TRIP_LEG_ROUTE_TYPES).optional(),
  notes: z.string().max(500).optional(),
  // D15: full leg details (optional so older clients keep working)
  paxPlanned: z.number().int().min(0).max(100000).nullable().optional(),
  luggage: z.string().max(1000).nullable().optional(),
  specialRequests: z.string().max(2000).nullable().optional(),
  stops: z.array(legStopSchema).max(20).nullable().optional(),
  pickupPoint: z.string().max(255).nullable().optional(),
  pickupMapLink: z.string().max(1000).nullable().optional(),
  flightTerminal: z.string().max(50).nullable().optional(),
  vehicleRequirements: z.array(vehicleRequirementSchema).max(10).nullable().optional(),
  editedManually: z.boolean().optional(),
  // Leg-level dispatch metadata (optional so older clients keep working)
  status: z.enum(TRIP_LEG_STATUSES).optional(),
  requiredVehicleCount: z.number().int().min(0).max(100).nullable().optional(),
  vehicleType: z.string().max(100).nullable().optional(),
  source: z.enum(['auto', 'manual']).optional(),
  srcId: z.string().max(255).optional(),
  autoKey: z.string().max(255).optional(),
  autoSig: z.string().max(255).optional(),
});

export const flightSchema = z.object({
  /** Stable row key persisted with the trip so derived leg srcIds survive edits. */
  _key: z.string().max(100).optional(),
  flightNo: z.string().max(50).optional(),
  airline: z.string().max(100).optional(),
  from: z.string().max(255).optional(),
  to: z.string().max(255).optional(),
  date: z.string().regex(DATE_REGEX).optional(),
  time: z.string().regex(TIME_REGEX).optional(),
  flightType: z.enum(['arrival', 'departure']).optional(),
  terminal: z.string().max(50).optional(),
  pax: z.number().int().min(0).max(100000).optional(),
});

export const hotelSchema = z.object({
  _key: z.string().max(100).optional(),
  city: z.string().max(255).optional(),
  hotel: z.string().max(255).optional(),
  from: z.string().regex(DATE_REGEX).optional(),
  to: z.string().regex(DATE_REGEX).optional(),
});

export const tripGroupSchema = z.object({
  groupNo: z.string().max(50).optional(),
  groupLeader: z.string().max(255).optional(),
  groupLeaderNo: z.string().max(50).optional(),
  nationality: nationalityField,
  noOfPax: z.number().int().min(0).optional(),
  nusukInfo: z.record(z.unknown()).optional(),
});

export const manifestSchema = z.object({
  tripTitle: z.string().max(255).optional(),
  vehicleType: z.string().max(100).optional(),
  vehicleCount: z.number().int().min(1).max(100).optional(),
  groupLeader: z.string().max(255).optional(),
  groupLeaderNo: z.string().max(50).optional(),
  nationality: nationalityField,
  agent: z.string().max(255).optional(),
  agentId: z.string().uuid().optional().nullable(),
  groupNo: z.string().max(50).optional(),
  noOfPax: z.number().int().min(0).optional(),
  sellingPrice: z.number().min(0).optional(),
  nusukInfo: z.record(z.unknown()).optional(),
  groups: z.array(tripGroupSchema).max(50).optional(),
  flights: z.array(flightSchema).optional(),
  hotels: z.array(hotelSchema).optional(),
});

export const createTripSchemaBase = manifestSchema.extend({
  routeId: z.string().min(1, 'Route is required').optional(),
  busId: z.string().min(1, 'Bus is required').optional(),
  driverId: z.string().optional(),
  tripType: z.enum(TRIP_TYPES).default('single'),
  scheduledDate: z.string().min(1, 'Scheduled date is required'),
  scheduledStartTime: z.string().min(1, 'Start time is required'),
  scheduledEndTime: z.string().optional(),
  legs: z.array(tripLegSchema).optional(),
  notes: z.string().max(1000).optional(),
});

export const createTripSchema = createTripSchemaBase.refine(v => v.tripType !== 'round' || (v.legs && v.legs.length >= 2), {
  message: 'Round trips require at least 2 legs (stops with dates)',
  path: ['legs'],
});

export const updateTripSchema = createTripSchemaBase.partial().omit({ routeId: true }).extend({
  // Nullable on update so an edit can clear these optional fields.
  vehicleCount: z.number().int().min(1).max(100).nullable().optional(),
  sellingPrice: z.number().min(0).nullable().optional(),
  /** B17(1): required after reviewing server-previewed leg time changes. */
  confirmLegTimeChanges: z.boolean().optional(),
  /** D16: optimistic concurrency token (trip.updatedAt loaded by the editor). */
  expectedUpdatedAt: z.string().optional(),
  /** Optional programme status change saved with the trip (confirmed runs check). */
  programStatus: z.enum(['draft', 'quoted', 'confirmed', 'in_progress', 'completed', 'closed', 'cancelled']).optional(),
}).refine(
  v => v.tripType !== 'round' || (v.legs !== undefined && v.legs.length >= 2),
  { message: 'Round trips require at least 2 legs (stops with dates)', path: ['legs'] }
);

export const delayTripSchema = z.object({
  delayMinutes: z.number().int().positive('Delay must be positive'),
  delayReason: z.string().min(1, 'Delay reason is required').max(500),
  estimatedNewEndTime: z.string().optional(),
});

export const cancelTripSchema = z.object({
  rejectionReason: z.string().min(1, 'Cancellation reason is required').max(500),
});

export const reopenTripSchema = z.object({
  reason: z.string().trim().min(3, 'Reopen reason must be at least 3 characters').max(500),
});

export const tripQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().positive().max(100).default(20),
  status: z.enum(['scheduled', 'en_route', 'completed', 'cancelled', 'delayed']).optional(),
  tripType: z.enum(TRIP_TYPES).optional(),
  busId: z.string().optional(),
  routeId: z.string().optional(),
  driverId: z.string().optional(),
  agentId: z.string().optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  search: z.string().optional(),
  /** B28: only future, not-yet-started, scheduled trips open for booking. */
  bookable: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true')),
});

// ─── Leg-level dispatch ───
export const updateTripLegSchema = z.object({
  origin: z.string().min(1).max(255).optional(),
  destination: z.string().min(1).max(255).optional(),
  legDate: z.string().regex(DATE_REGEX, 'Leg date must be YYYY-MM-DD').optional(),
  departureTime: z.string().regex(TIME_REGEX, 'Invalid departure time').nullable().optional(),
  arrivalTime: z.string().regex(TIME_REGEX, 'Invalid arrival time').nullable().optional(),
  overnightFlag: z.boolean().optional(),
  routeType: z.enum(TRIP_LEG_ROUTE_TYPES).nullable().optional(),
  notes: z.string().max(500).nullable().optional(),
  requiredVehicleCount: z.number().int().min(0).max(100).nullable().optional(),
  vehicleType: z.string().max(100).nullable().optional(),
  flightNumber: z.string().max(50).nullable().optional(),
  flightAirline: z.string().max(100).nullable().optional(),
  landingTime: flightDateTimeSchema.nullable().optional(),
  // D15: full leg details (editable per leg)
  paxPlanned: z.number().int().min(0).max(100000).nullable().optional(),
  luggage: z.string().max(1000).nullable().optional(),
  specialRequests: z.string().max(2000).nullable().optional(),
  stops: z.array(legStopSchema).max(20).nullable().optional(),
  pickupPoint: z.string().max(255).nullable().optional(),
  pickupMapLink: z.string().max(1000).nullable().optional(),
  flightTerminal: z.string().max(50).nullable().optional(),
  vehicleRequirements: z.array(vehicleRequirementSchema).max(10).nullable().optional(),
});

// ─── D14: trip templates ───
export const createTripTemplateSchema = z.object({
  name: z.string().trim().min(1, 'Template name is required').max(200),
  description: z.string().max(1000).optional(),
  tripType: z.string().max(50).optional(),
  payload: z.record(z.unknown()).default({}),
});

export const buildTripTemplateSchema = z.object({
  startDate: z.string().regex(DATE_REGEX, 'Start date must be YYYY-MM-DD'),
  flights: z.array(z.any()).optional(),
  hotels: z.array(z.any()).optional(),
  noOfPax: z.number().int().positive().max(100000).optional(),
  vehicleType: z.string().max(100).optional(),
  vehicleCount: z.number().int().positive().max(100).optional(),
  currentLegs: z.array(z.any()).optional(),
});

export const saveTripAsTemplateSchema = z.object({
  name: z.string().trim().min(1, 'Template name is required').max(200),
  description: z.string().max(1000).optional(),
});

export type CreateTripTemplateInput = z.infer<typeof createTripTemplateSchema>;
export type BuildTripTemplateInput = z.infer<typeof buildTripTemplateSchema>;
export type SaveTripAsTemplateInput = z.infer<typeof saveTripAsTemplateSchema>;

/** D5: dispatch flight-time update. Arrival legs take `landingTime`, departure legs take `flightTime`. */
export const updateLegFlightSchema = z.object({
  flightNumber: z.string().max(50).optional().nullable(),
  flightAirline: z.string().max(100).optional().nullable(),
  landingTime: flightDateTimeSchema.nullable().optional(),
  flightTime: flightDateTimeSchema.nullable().optional(),
});
export type UpdateLegFlightInput = z.infer<typeof updateLegFlightSchema>;

export const tripLegQuerySchema = z.object({
  date: z.string().regex(DATE_REGEX).optional(),
  startDate: z.string().regex(DATE_REGEX).optional(),
  endDate: z.string().regex(DATE_REGEX).optional(),
  status: z.enum(TRIP_LEG_STATUSES).optional(),
  programStatus: z.string().optional(),
  tripId: z.string().uuid().optional(),
  search: z.string().optional(),
  agent: z.string().optional(),
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().positive().max(200).default(100),
});

export const updateLegStatusSchema = z.object({
  status: z.enum(TRIP_LEG_STATUSES),
  /** Required when moving at_pickup → picked_up. */
  paxActual: z.number().int().min(0).max(10000).optional(),
  /** Required when moving any open leg → delayed. */
  delayReason: z.string().min(3).max(500).optional(),
  /** New estimated pickup time, ISO 8601. Required with delayReason. */
  estimatedAt: z
    .string()
    .refine((value) => !Number.isNaN(Date.parse(value)), 'Invalid estimated time')
    .optional(),
  /** Required when cancelling a leg. */
  cancelReason: z.string().min(3).max(500).optional(),
  /** D29: real event time when a driver sends a queued offline update. */
  occurredAt: z
    .string()
    .refine((value) => !Number.isNaN(Date.parse(value)), 'Invalid occurred time')
    .optional(),
});

export const legAssignmentSchema = z.object({
  busId: z.string().uuid('Bus is required'),
  driverId: z.string().uuid().nullable().optional(),
  /** D20: optional second driver on the same vehicle. */
  secondDriverId: z.string().uuid().nullable().optional(),
  notes: z.string().max(500).nullable().optional(),
  capacityOverrideReason: z.string().max(500).nullable().optional(),
  /** Required when company policy allows a driving/rest override with reason. */
  overrideReason: z.string().max(500).nullable().optional(),
  /** D18: reason for replacing a bus or driver on an existing assignment. */
  changeReason: z.string().trim().max(500).optional(),
  /** D21: optional reason recorded when a driver ranked higher in turn order is skipped. */
  turnSkipReason: z.string().trim().max(500).optional(),
});

export const updateLegAssignmentSchema = legAssignmentSchema.partial();

/** D18: removing an approved assignment requires a reason. */
export const removeAssignmentSchema = z.object({
  changeReason: z.string().trim().max(500, 'Reason must be 500 characters or less').optional(),
});

/** D17: rejecting a proposed assignment requires a reason. */
export const rejectAssignmentSchema = z.object({
  reason: z.string().trim().min(1, 'Rejection reason is required').max(500),
});

/** Bulk slot assignment: one entry per required vehicle slot.
 *  B30: an empty array is allowed so the last own-fleet assignment can be
 *  removed from a leg that is covered by partner (rented) vehicles. */
export const bulkLegAssignmentSchema = z.object({
  slots: z.array(
    z.object({
      slotIndex: z.number().int().min(0),
      busId: z.string().uuid('Bus is required'),
      driverId: z.string().uuid('Driver is required for each slot'),
      secondDriverId: z.string().uuid().nullable().optional(),
      notes: z.string().max(500).nullable().optional(),
      capacityOverrideReason: z.string().max(500).nullable().optional(),
    })
  ).min(0),
  overrideReason: z.string().max(500).optional(),
  /** D18: required when replacing an existing active bus/driver on the leg. */
  changeReason: z.string().trim().max(500).optional(),
  /** D21: optional reason recorded with auto-detected driver turn skips. */
  turnSkipReason: z.string().trim().max(500).optional(),
  /** B34: board drag/drop can save a partial multi-vehicle assignment. */
  allowPartial: z.boolean().optional(),
});
export type BulkLegAssignmentInput = z.infer<typeof bulkLegAssignmentSchema>;

/** Bulk assign the same bus + driver to multiple legs of one trip. */
export const bulkTripAssignSchema = z.object({
  busId: z.string().uuid('Bus is required'),
  driverId: z.string().uuid('Driver is required'),
  secondDriverId: z.string().uuid().nullable().optional(),
  legIds: z.array(z.string().uuid()).min(1, 'At least one leg is required'),
  overrideReason: z.string().max(500).optional(),
  changeReason: z.string().trim().max(500).optional(),
  turnSkipReason: z.string().trim().max(500).optional(),
});
export type BulkTripAssignInput = z.infer<typeof bulkTripAssignSchema>;

// ─── D18: change requests for approved/assigned legs ───
export const legChangeValuesSchema = z.object({
  legDate: z.string().regex(DATE_REGEX, 'Leg date must be YYYY-MM-DD').optional(),
  departureTime: z.string().regex(TIME_REGEX, 'Invalid departure time').optional(),
  arrivalTime: z.string().regex(TIME_REGEX, 'Invalid arrival time').nullable().optional(),
  paxPlanned: z.number().int().min(1).max(100000).optional(),
  pickupPoint: z.string().trim().max(255).nullable().optional(),
  origin: z.string().trim().min(1).max(255).optional(),
  destination: z.string().trim().min(1).max(255).optional(),
});

export const createLegChangeRequestSchema = z.object({
  changes: legChangeValuesSchema,
  reason: z.string().trim().max(500).optional(),
});
export type CreateLegChangeRequestInput = z.infer<typeof createLegChangeRequestSchema>;

export const changeRequestDecisionSchema = z.object({
  decisionNote: z.string().trim().max(500).optional(),
  reason: z.string().trim().max(500).optional(),
});
export type ChangeRequestDecisionInput = z.infer<typeof changeRequestDecisionSchema>;

export const changeRequestQuerySchema = z.object({
  status: z.enum(['pending', 'accepted', 'rejected']).optional(),
  tripId: z.string().uuid().optional(),
  legId: z.string().uuid().optional(),
});
export type ChangeRequestQuery = z.infer<typeof changeRequestQuerySchema>;

// ─── D21: driver turn skips ───
export const recordTurnSkipSchema = z.object({
  tripLegId: z.string().uuid('A leg is required'),
  driverId: z.string().uuid('A driver is required'),
  reason: z.string().trim().max(500).optional(),
});
export type RecordTurnSkipInput = z.infer<typeof recordTurnSkipSchema>;

export const driverAvailabilityQuerySchema = z.object({
  date: z.string().regex(DATE_REGEX, 'Date must be YYYY-MM-DD'),
  startTime: z.string().regex(TIME_REGEX).optional(),
  endTime: z.string().regex(TIME_REGEX).optional(),
  legId: z.string().uuid().optional(),
  search: z.string().optional(),
});

/** Driver availability calendar over a date range. */
export const driverCalendarQuerySchema = z.object({
  startDate: z.string().regex(DATE_REGEX, 'Start date must be YYYY-MM-DD'),
  endDate: z.string().regex(DATE_REGEX, 'End date must be YYYY-MM-DD'),
  driverId: z.string().uuid().optional(),
  search: z.string().optional(),
});
export type DriverCalendarQuery = z.infer<typeof driverCalendarQuerySchema>;

export const addPassengerSchema = z.object({
  passengerName: z.string().min(1, 'Passenger name is required').max(255),
  passengerIdNumber: z.string().max(100).optional(),
  contactNumber: z.string().max(50).optional(),
  seatNumber: z.string().max(20).optional(),
  bookingReference: z.string().max(100).optional(),
});

export type CreateRouteInput = z.infer<typeof createRouteSchema>;
export type UpdateRouteInput = z.infer<typeof updateRouteSchema>;
export type CreateStopInput = z.infer<typeof createStopSchema>;
export type RouteQuery = z.infer<typeof routeQuerySchema>;
export type CreateTripInput = z.infer<typeof createTripSchema>;
export type UpdateTripInput = z.infer<typeof updateTripSchema>;
export type DelayTripInput = z.infer<typeof delayTripSchema>;
export type CancelTripInput = z.infer<typeof cancelTripSchema>;
export type TripQuery = z.infer<typeof tripQuerySchema>;
export type UpdateTripLegInput = z.infer<typeof updateTripLegSchema>;
export type TripLegQuery = z.infer<typeof tripLegQuerySchema>;
export type UpdateLegStatusInput = z.infer<typeof updateLegStatusSchema>;
export type LegAssignmentInput = z.infer<typeof legAssignmentSchema>;
export type UpdateLegAssignmentInput = z.infer<typeof updateLegAssignmentSchema>;
export type DriverAvailabilityQuery = z.infer<typeof driverAvailabilityQuerySchema>;
export const vehiclePassengerAllocationsSchema = z.object({
  allocations: z.array(
    z.object({
      assignmentId: z.string().uuid('A valid vehicle assignment is required'),
      passengerCount: z.number().int().min(0).max(100000).optional(),
      passengerIds: z.array(z.string().uuid()).max(10000).optional(),
    }).superRefine((allocation, ctx) => {
      const hasNames = allocation.passengerIds !== undefined;
      const hasCount = allocation.passengerCount !== undefined;
      if (hasNames === hasCount) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Provide either passengerIds or passengerCount for each vehicle',
        });
      }
    })
  ).min(1, 'At least one vehicle allocation is required').max(1000),
});

export type AddPassengerInput = z.infer<typeof addPassengerSchema>;
export type VehiclePassengerAllocationsInput = z.infer<typeof vehiclePassengerAllocationsSchema>;

// ─── D7: Optimisation-based day dispatch plan ───
export const dispatchPlanQuerySchema = z.object({
  date: z.string().regex(DATE_REGEX, 'Date must be YYYY-MM-DD'),
});

export const approveDispatchPlanSchema = z.object({
  date: z.string().regex(DATE_REGEX, 'Date must be YYYY-MM-DD'),
  legs: z.array(
    z.object({
      legId: z.string().min(1, 'A leg id is required'),
      slots: z.array(
        z.object({
          busId: z.string().min(1, 'A bus id is required'),
          driverId: z.string().min(1, 'A driver id is required'),
        })
      ).min(1, 'Each submitted leg needs at least one slot').max(100),
    })
  ).min(1, 'At least one leg is required').max(500),
});

export type DispatchPlanQuery = z.infer<typeof dispatchPlanQuerySchema>;
export type ApproveDispatchPlanInput = z.infer<typeof approveDispatchPlanSchema>;

// ─── Driver Assignment ───
export const assignDriverSchema = z.object({
  driverId: z.string().min(1, 'Driver ID is required'),
});

export const confirmTripSchema = z.object({
  confirmationStatus: z.enum(['accepted', 'rejected']),
  rejectionReason: z.string().max(500).optional(),
});

export const driverScheduleQuerySchema = z.object({
  driverId: z.string().min(1, 'Driver ID is required'),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().positive().max(100).default(50),
});

export type AssignDriverInput = z.infer<typeof assignDriverSchema>;
export type ConfirmTripInput = z.infer<typeof confirmTripSchema>;
export type DriverScheduleQuery = z.infer<typeof driverScheduleQuerySchema>;

// ─── Recurring Trip Patterns ───
export const patternLegSchema = z.object({
  origin: z.string().min(1, 'Leg origin is required').max(255),
  destination: z.string().min(1, 'Leg destination is required').max(255),
  dayOffset: z.number().int().min(0).default(0),
  departureTime: z.string().regex(TIME_REGEX, 'Invalid departure time').optional(),
  arrivalTime: z.string().regex(TIME_REGEX, 'Invalid arrival time').optional(),
  overnightFlag: z.boolean().optional(),
  routeType: z.enum(TRIP_LEG_ROUTE_TYPES).optional(),
  notes: z.string().max(500).optional(),
});

export const createRecurringTripPatternSchemaBase = manifestSchema.extend({
  routeId: z.string().min(1, 'Route is required').optional(),
  busId: z.string().optional(),
  driverId: z.string().optional(),
  tripType: z.enum(TRIP_TYPES).default('single'),
  frequency: z.enum(['daily', 'weekdays', 'weekends', 'custom_days']),
  daysOfWeek: z.array(z.number().int().min(0).max(6)).optional(),
  scheduledStartTime: z.string().min(1, 'Start time is required'),
  scheduledEndTime: z.string().optional(),
  startDate: z.string().min(1, 'Start date is required'),
  endDate: z.string().optional(),
  specificDates: z.array(z.string()).optional(),
  legs: z.array(patternLegSchema).optional(),
  notes: z.string().max(1000).optional(),
  isActive: z.boolean().default(true),
});

export const createRecurringTripPatternSchema = createRecurringTripPatternSchemaBase.refine(v => v.tripType !== 'round' || (v.legs && v.legs.length >= 2), {
  message: 'Round trip patterns require at least 2 legs',
  path: ['legs'],
});

export const updateRecurringTripPatternSchema = createRecurringTripPatternSchemaBase.partial();

export const recurringTripPatternQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().positive().max(100).default(20),
  isActive: z.coerce.boolean().optional(),
  frequency: z.enum(['daily', 'weekdays', 'weekends', 'custom_days']).optional(),
  search: z.string().optional(),
});

export const generateTripsSchema = z.object({
  startDate: z.string().min(1, 'Start date is required'),
  endDate: z.string().min(1, 'End date is required'),
});

export type CreateRecurringTripPatternInput = z.infer<typeof createRecurringTripPatternSchema>;
export type UpdateRecurringTripPatternInput = z.infer<typeof updateRecurringTripPatternSchema>;
export type RecurringTripPatternQuery = z.infer<typeof recurringTripPatternQuerySchema>;
export type GenerateTripsInput = z.infer<typeof generateTripsSchema>;

// ─── Program status transitions ───
export const programStatusSchema = z.object({
  targetStatus: z.enum(['draft', 'quoted', 'confirmed', 'in_progress', 'completed', 'closed', 'cancelled']),
  reason: z.string().max(500).optional(),
});
export type ProgramStatusInput = z.infer<typeof programStatusSchema>;

// ─── Vehicle suggestion ───
export const suggestVehiclesQuerySchema = z.object({
  pax: z.coerce.number().int().min(0).max(1000),
  vehicleType: z.string().optional(),
  legDate: z.string().regex(DATE_REGEX, 'Date must be YYYY-MM-DD'),
  departureTime: z.string().regex(TIME_REGEX).optional(),
  arrivalTime: z.string().regex(TIME_REGEX).optional(),
  excludeLegId: z.string().uuid().optional(),
});
export type SuggestVehiclesQuery = z.infer<typeof suggestVehiclesQuerySchema>;

// ─── D8: Partner (rented) companies, vehicles, drivers and leg costs ───
export const partnerCompanySchema = z.object({
  name: z.string().trim().min(1, 'Partner company name is required').max(255),
  contactName: z.string().trim().max(255).nullable().optional(),
  contactPhone: z.string().trim().max(50).nullable().optional(),
  contactEmail: z.string().trim().email('Enter a valid email').max(255).nullable().optional().or(z.literal('')),
  notes: z.string().max(2000).nullable().optional(),
  isActive: z.boolean().optional(),
});
export const updatePartnerCompanySchema = partnerCompanySchema.partial();
export type PartnerCompanyInput = z.infer<typeof partnerCompanySchema>;
export type UpdatePartnerCompanyInput = z.infer<typeof updatePartnerCompanySchema>;

export const partnerVehicleSchema = z.object({
  plateNumber: z.string().trim().min(1, 'Plate number is required').max(50),
  vehicleType: z.string().trim().max(100).nullable().optional(),
  make: z.string().trim().max(100).nullable().optional(),
  model: z.string().trim().max(100).nullable().optional(),
  year: z.coerce.number().int().min(1980).max(2100).nullable().optional(),
  capacitySeated: z.coerce.number().int().min(0).max(200).optional(),
  notes: z.string().max(2000).nullable().optional(),
  isActive: z.boolean().optional(),
});
export const updatePartnerVehicleSchema = partnerVehicleSchema.partial();
export type PartnerVehicleInput = z.infer<typeof partnerVehicleSchema>;
export type UpdatePartnerVehicleInput = z.infer<typeof updatePartnerVehicleSchema>;

export const partnerDriverSchema = z.object({
  name: z.string().trim().min(1, 'Driver name is required').max(255),
  phone: z.string().trim().max(50).nullable().optional(),
  licenseNumber: z.string().trim().max(100).nullable().optional(),
  licenseExpiry: z.string().regex(DATE_REGEX, 'License expiry must be YYYY-MM-DD').nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
  isActive: z.boolean().optional(),
});
export const updatePartnerDriverSchema = partnerDriverSchema.partial();
export type PartnerDriverInput = z.infer<typeof partnerDriverSchema>;
export type UpdatePartnerDriverInput = z.infer<typeof updatePartnerDriverSchema>;

export const partnerQuerySchema = z.object({
  search: z.string().trim().max(200).optional(),
  includeInactive: z.enum(['true', 'false']).optional(),
});
export type PartnerQuery = z.infer<typeof partnerQuerySchema>;

export const partnerAssignmentSchema = z.object({
  partnerVehicleId: z.string().uuid('Select a partner vehicle'),
  partnerDriverId: z.string().uuid('Select a partner driver'),
  costPerLeg: z.coerce.number().min(0, 'Cost per leg cannot be negative').max(100000000),
  currency: z.string().trim().length(3).optional(),
  notes: z.string().max(500).nullable().optional(),
});
export const updatePartnerAssignmentSchema = z.object({
  partnerDriverId: z.string().uuid().optional(),
  costPerLeg: z.coerce.number().min(0, 'Cost per leg cannot be negative').max(100000000).optional(),
  currency: z.string().trim().length(3).optional(),
  notes: z.string().max(500).nullable().optional(),
});
export type PartnerAssignmentInput = z.infer<typeof partnerAssignmentSchema>;
export type UpdatePartnerAssignmentInput = z.infer<typeof updatePartnerAssignmentSchema>;
