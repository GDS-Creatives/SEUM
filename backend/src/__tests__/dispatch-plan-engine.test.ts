import {
  buildOptimisedPlan,
  validateSubmittedPlan,
  vehicleTypesMatch,
  type EngineBaseInput,
  type EngineBus,
  type EngineDriver,
  type EngineInput,
  type EngineLeg,
} from '../services/dispatchPlanEngine';

const DATE = '2027-01-15';

const leg = (over: Partial<EngineLeg> = {}): EngineLeg => ({
  id: 'leg-1',
  tripId: 'trip-1',
  tripNumber: 'TR-001',
  tripTitle: 'Trip One',
  legNo: 1,
  legCode: 'TR-001-L1',
  legDate: DATE,
  departureTime: '08:00',
  arrivalTime: '10:00',
  origin: 'Jeddah',
  destination: 'Makkah',
  originLocationId: null,
  destinationLocationId: null,
  passengerCount: 40,
  requiredVehicles: 1,
  vehicleType: 'Bus',
  status: 'scheduled',
  tripStatus: 'scheduled',
  tripClosingStatus: null,
  existingAssignments: [],
  ...over,
});

const bus = (over: Partial<EngineBus> = {}): EngineBus => ({
  id: 'bus-1',
  plateNumber: 'BUS-1',
  vehicleType: 'Bus',
  capacitySeated: 50,
  blocked: false,
  ...over,
});

const driver = (over: Partial<EngineDriver> = {}): EngineDriver => ({
  id: 'drv-1',
  name: 'Ahmed',
  blocked: false,
  ...over,
});

const inputOf = (over: Partial<EngineInput> = {}): EngineInput => ({
  date: DATE,
  legs: [leg()],
  buses: [bus()],
  drivers: [driver()],
  limits: { maxDrivingHoursPerDay: 10, minRestHours: 8 },
  travelMinutes: () => 0,
  deadheadKm: () => 0,
  ...over,
});

const baseInputOf = (over: Partial<EngineBaseInput> = {}): EngineBaseInput => ({
  date: DATE,
  legs: [leg()],
  buses: [bus()],
  drivers: [driver()],
  limits: { maxDrivingHoursPerDay: 10, minRestHours: 8 },
  travelMinutes: () => 0,
  ...over,
});

describe('dispatchPlanEngine', () => {
  describe('vehicleTypesMatch', () => {
    it('matches normalized types and treats blanks as unrestricted', () => {
      expect(vehicleTypesMatch('Bus', 'bus')).toBe(true);
      expect(vehicleTypesMatch('Mini Bus', 'MiniBus')).toBe(true);
      expect(vehicleTypesMatch('Bus', 'Van')).toBe(false);
      expect(vehicleTypesMatch(null, 'Van')).toBe(true);
      expect(vehicleTypesMatch('Bus', '')).toBe(true);
    });
  });

  describe('buildOptimisedPlan', () => {
    it('proposes an eligible bus and driver for an open leg', async () => {
      const plan = await buildOptimisedPlan(inputOf());
      expect(plan.legs).toHaveLength(1);
      expect(plan.legs[0].slots).toEqual([
        expect.objectContaining({
          busId: 'bus-1',
          driverId: 'drv-1',
          plateNumber: 'BUS-1',
          driverName: 'Ahmed',
          overallSlotIndex: 0,
        }),
      ]);
      expect(plan.unassigned).toHaveLength(0);
      expect(plan.totalProposedSlots).toBe(1);
    });

    it('keeps the same bus + driver pair across legs of the same trip', async () => {
      const plan = await buildOptimisedPlan(inputOf({
        legs: [
          leg({ id: 'leg-1', legNo: 1, legCode: 'TR-001-L1', departureTime: '08:00', arrivalTime: '10:00' }),
          leg({ id: 'leg-2', legNo: 2, legCode: 'TR-001-L2', departureTime: '18:00', arrivalTime: '20:00' }),
        ],
        buses: [bus({ id: 'bus-1', plateNumber: 'BUS-1' }), bus({ id: 'bus-2', plateNumber: 'BUS-2' })],
        drivers: [driver({ id: 'drv-1', name: 'Ahmed' }), driver({ id: 'drv-2', name: 'Bilal' })],
      }));
      expect(plan.legs).toHaveLength(2);
      expect(plan.legs[0].slots[0].busId).toBe('bus-1');
      expect(plan.legs[0].slots[0].driverId).toBe('drv-1');
      expect(plan.legs[1].slots[0].busId).toBe('bus-1');
      expect(plan.legs[1].slots[0].driverId).toBe('drv-1');
      expect(plan.legs[1].slots[0].keptPair).toBe(true);
    });

    it('prefers the bus with the lowest deadhead insertion cost', async () => {
      const context = leg({
        id: 'ctx-1',
        tripId: 'other-trip',
        legDate: '2027-01-14',
        departureTime: '16:00',
        arrivalTime: '18:00',
        origin: 'Makkah',
        destination: 'Makkah',
        existingAssignments: [{ busId: 'bus-1', driverId: null }],
      });
      const contextTwo = leg({
        id: 'ctx-2',
        tripId: 'other-trip-2',
        legDate: '2027-01-14',
        departureTime: '16:00',
        arrivalTime: '18:00',
        origin: 'Jeddah',
        destination: 'Jeddah',
        existingAssignments: [{ busId: 'bus-2', driverId: null }],
      });
      const plan = await buildOptimisedPlan(inputOf({
        legs: [leg({ origin: 'Jeddah', destination: 'Makkah' })],
        contextLegs: [context, contextTwo],
        buses: [bus({ id: 'bus-1', plateNumber: 'BUS-1' }), bus({ id: 'bus-2', plateNumber: 'BUS-2' })],
        deadheadKm: (from, to) => {
          if (from.toLowerCase() === 'makkah' && to.toLowerCase() === 'jeddah') return 80;
          if (from.toLowerCase() === 'jeddah' && to.toLowerCase() === 'makkah') return 70;
          return 0;
        },
      }));
      expect(plan.legs[0].slots[0].busId).toBe('bus-2');
      expect(plan.legs[0].slots[0].deadheadKm).toBe(0);
      expect(plan.legs[0].emptyKm).toBe(0);
    });

    it('reports a leg as unassigned when no bus of the required type is free', async () => {
      const plan = await buildOptimisedPlan(inputOf({
        buses: [bus({ vehicleType: 'Van' })],
      }));
      expect(plan.legs).toHaveLength(0);
      expect(plan.unassigned).toEqual([
        expect.objectContaining({ legId: 'leg-1', code: 'no_bus', missingSlots: 1 }),
      ]);
    });

    it('never uses a blocked bus or a blocked driver', async () => {
      const noBus = await buildOptimisedPlan(inputOf({
        buses: [bus({ blocked: true, blockedReason: 'in maintenance' })],
      }));
      expect(noBus.unassigned[0].code).toBe('no_bus');

      const noDriver = await buildOptimisedPlan(inputOf({
        drivers: [driver({ blocked: true, blockedReason: 'on approved annual leave' })],
      }));
      expect(noDriver.unassigned[0].code).toBe('no_driver');
    });

    it('assigns two distinct buses when one vehicle cannot seat all passengers', async () => {
      const plan = await buildOptimisedPlan(inputOf({
        legs: [leg({ passengerCount: 80, requiredVehicles: 2 })],
        buses: [
          bus({ id: 'bus-1', plateNumber: 'BUS-1', capacitySeated: 50 }),
          bus({ id: 'bus-2', plateNumber: 'BUS-2', capacitySeated: 40 }),
        ],
        drivers: [driver({ id: 'drv-1', name: 'Ahmed' }), driver({ id: 'drv-2', name: 'Bilal' })],
      }));
      expect(plan.legs[0].slots).toHaveLength(2);
      expect(new Set(plan.legs[0].slots.map((slot) => slot.busId)).size).toBe(2);
      expect(new Set(plan.legs[0].slots.map((slot) => slot.driverId)).size).toBe(2);
      expect(plan.legs[0].slots.map((slot) => slot.overallSlotIndex)).toEqual([0, 1]);
    });

    it('reports capacity failure when the available buses cannot seat everyone', async () => {
      const plan = await buildOptimisedPlan(inputOf({
        legs: [leg({ passengerCount: 80, requiredVehicles: 2 })],
        buses: [bus({ capacitySeated: 50 })],
        drivers: [driver()],
      }));
      expect(plan.legs).toHaveLength(0);
      expect(plan.unassigned[0].code).toBe('capacity');
    });

    it('respects schedule conflicts for a bus already on another leg', async () => {
      const existing = leg({
        id: 'existing-leg',
        tripId: 'other-trip',
        departureTime: '09:00',
        arrivalTime: '11:00',
        existingAssignments: [{ busId: 'bus-1', driverId: 'drv-1' }],
      });
      const plan = await buildOptimisedPlan(inputOf({
        legs: [leg({ departureTime: '08:30', arrivalTime: '10:30' })],
        contextLegs: [existing],
        buses: [bus({ id: 'bus-1' }), bus({ id: 'bus-2', plateNumber: 'BUS-2' })],
        drivers: [driver({ id: 'drv-1' }), driver({ id: 'drv-2', name: 'Bilal' })],
      }));
      expect(plan.legs[0].slots[0].busId).toBe('bus-2');
      expect(plan.legs[0].slots[0].driverId).toBe('drv-2');
    });

    it('adds travel time between a previous leg destination and the next pickup', async () => {
      const existing = leg({
        id: 'existing-leg',
        tripId: 'other-trip',
        departureTime: '06:00',
        arrivalTime: '08:00',
        originLocationId: 'loc-a',
        destinationLocationId: 'loc-b',
        existingAssignments: [{ busId: 'bus-1', driverId: null }],
      });
      const plan = await buildOptimisedPlan(inputOf({
        legs: [leg({
          departureTime: '09:00',
          arrivalTime: '11:00',
          originLocationId: 'loc-c',
          destinationLocationId: 'loc-d',
        })],
        contextLegs: [existing],
        travelMinutes: async (from, to) => (from === 'loc-b' && to === 'loc-c' ? 90 : 0),
      }));
      expect(plan.unassigned[0].code).toBe('no_bus');
    });

    it('blocks drivers who would exceed daily driving hours or minimum rest', async () => {
      const daily = await buildOptimisedPlan(inputOf({
        legs: [
          leg({ id: 'leg-1', departureTime: '06:00', arrivalTime: '13:00', legNo: 1 }),
          leg({ id: 'leg-2', departureTime: '15:00', arrivalTime: '19:00', legNo: 2, legCode: 'TR-001-L2' }),
        ],
      }));
      expect(daily.legs).toHaveLength(1);
      expect(daily.unassigned[0]).toEqual(expect.objectContaining({ legId: 'leg-2', code: 'no_driver' }));

      const rest = await buildOptimisedPlan(inputOf({
        legs: [
          leg({ id: 'leg-1', departureTime: '06:00', arrivalTime: '10:00', legNo: 1 }),
          leg({ id: 'leg-2', departureTime: '12:00', arrivalTime: '16:00', legNo: 2, legCode: 'TR-001-L2' }),
        ],
      }));
      expect(rest.legs).toHaveLength(1);
      expect(rest.unassigned[0].code).toBe('no_driver');
    });

    it('checks rest across midnight using neighbouring-date context', async () => {
      const previousNight = leg({
        id: 'ctx-night',
        tripId: 'other-trip',
        legDate: '2027-01-14',
        departureTime: '22:00',
        arrivalTime: '02:00',
        existingAssignments: [{ busId: 'bus-1', driverId: 'drv-1' }],
      });
      const plan = await buildOptimisedPlan(inputOf({
        legs: [leg({ departureTime: '03:00', arrivalTime: '05:00' })],
        contextLegs: [previousNight],
        drivers: [driver({ id: 'drv-1' }), driver({ id: 'drv-2', name: 'Bilal' })],
      }));
      expect(plan.legs[0].slots[0].busId).toBe('bus-1');
      expect(plan.legs[0].slots[0].driverId).toBe('drv-2');
    });

    it('reports locked legs and keeps existing complete assignments', async () => {
      const plan = await buildOptimisedPlan(inputOf({
        legs: [
          leg({ id: 'leg-locked', tripClosingStatus: 'closed', legNo: 1 }),
          leg({
            id: 'leg-done',
            legNo: 2,
            legCode: 'TR-001-L2',
            departureTime: '12:00',
            arrivalTime: '14:00',
            existingAssignments: [{ id: 'a-1', busId: 'bus-1', driverId: 'drv-1' }],
          }),
        ],
      }));
      expect(plan.unassigned).toEqual([
        expect.objectContaining({ legId: 'leg-locked', code: 'locked' }),
      ]);
      expect(plan.alreadyAssigned).toHaveLength(1);
      expect(plan.alreadyAssigned[0].legId).toBe('leg-done');
    });

    it('fills only the missing slots on a partially assigned leg', async () => {
      const plan = await buildOptimisedPlan(inputOf({
        legs: [leg({
          passengerCount: 80,
          requiredVehicles: 2,
          existingAssignments: [{ id: 'a-1', busId: 'bus-1', driverId: 'drv-1' }],
        })],
        buses: [
          bus({ id: 'bus-1', capacitySeated: 50 }),
          bus({ id: 'bus-2', plateNumber: 'BUS-2', capacitySeated: 40 }),
        ],
        drivers: [driver({ id: 'drv-1' }), driver({ id: 'drv-2', name: 'Bilal' })],
      }));
      expect(plan.legs).toHaveLength(1);
      expect(plan.legs[0].existingSlots).toHaveLength(1);
      expect(plan.legs[0].slots).toHaveLength(1);
      expect(plan.legs[0].slots[0]).toEqual(expect.objectContaining({
        busId: 'bus-2',
        driverId: 'drv-2',
        overallSlotIndex: 1,
      }));
    });

    it('proposes a partial plan with the real shortage when drivers run out (B23)', async () => {
      const plan = await buildOptimisedPlan(inputOf({
        legs: [leg({ passengerCount: 40, requiredVehicles: 2 })],
        buses: [
          bus({ id: 'bus-1', plateNumber: 'BUS-1', capacitySeated: 50 }),
          bus({ id: 'bus-2', plateNumber: 'BUS-2', capacitySeated: 40 }),
        ],
        drivers: [driver({ id: 'drv-1', name: 'Ahmed' })],
      }));
      expect(plan.legs).toHaveLength(1);
      expect(plan.legs[0].slots).toHaveLength(1);
      expect(plan.legs[0].shortage).toEqual(expect.objectContaining({
        missingVehicles: 1,
        code: 'short_driver',
        availableDrivers: 1,
        availableBuses: 2,
      }));
      expect(plan.unassigned).toHaveLength(0);
      expect(plan.totalProposedSlots).toBe(1);
    });

    it('proposes a partial plan when buses run out and names the shortage (B23)', async () => {
      const plan = await buildOptimisedPlan(inputOf({
        legs: [leg({ passengerCount: 40, requiredVehicles: 2 })],
        buses: [bus({ id: 'bus-1', plateNumber: 'BUS-1', capacitySeated: 50 })],
        drivers: [driver({ id: 'drv-1', name: 'Ahmed' }), driver({ id: 'drv-2', name: 'Bilal' })],
      }));
      expect(plan.legs).toHaveLength(1);
      expect(plan.legs[0].slots).toHaveLength(1);
      expect(plan.legs[0].shortage).toEqual(expect.objectContaining({
        missingVehicles: 1,
        code: 'short_bus',
        availableDrivers: 2,
        availableBuses: 1,
      }));
      expect(plan.unassigned).toHaveLength(0);
    });

    it('never proposes a partial plan that cannot seat the passengers (B23)', async () => {
      const plan = await buildOptimisedPlan(inputOf({
        legs: [leg({ passengerCount: 120, requiredVehicles: 2 })],
        buses: [
          bus({ id: 'bus-1', plateNumber: 'BUS-1', capacitySeated: 50 }),
          bus({ id: 'bus-2', plateNumber: 'BUS-2', capacitySeated: 40 }),
        ],
        drivers: [driver({ id: 'drv-1', name: 'Ahmed' })],
      }));
      expect(plan.legs).toHaveLength(0);
      expect(plan.unassigned).toHaveLength(1);
      expect(plan.unassigned[0].code).toBe('capacity');
    });

    it('flags an existing assignment that has no driver instead of overwriting it', async () => {
      const plan = await buildOptimisedPlan(inputOf({
        legs: [leg({ existingAssignments: [{ busId: 'bus-1', driverId: null }] })],
      }));
      expect(plan.unassigned[0].code).toBe('existing_incomplete');
    });
  });

  describe('validateSubmittedPlan', () => {
    it('accepts a valid proposal', async () => {
      const result = await validateSubmittedPlan(baseInputOf(), [
        { legId: 'leg-1', slots: [{ busId: 'bus-1', driverId: 'drv-1' }] },
      ]);
      expect(result).toEqual({ ok: true, errors: [] });
    });

    it('rejects duplicate buses on one leg', async () => {
      const result = await validateSubmittedPlan(baseInputOf({
        legs: [leg({ passengerCount: 80, requiredVehicles: 2 })],
        buses: [bus({ id: 'bus-1', capacitySeated: 50 }), bus({ id: 'bus-2', plateNumber: 'BUS-2', capacitySeated: 50 })],
        drivers: [driver({ id: 'drv-1' }), driver({ id: 'drv-2', name: 'Bilal' })],
      }), [
        {
          legId: 'leg-1',
          slots: [
            { busId: 'bus-1', driverId: 'drv-1' },
            { busId: 'bus-1', driverId: 'drv-2' },
          ],
        },
      ]);
      expect(result.ok).toBe(false);
      expect(result.errors.join(' ')).toContain('same bus twice');
    });

    it('rejects insufficient capacity', async () => {
      const result = await validateSubmittedPlan(baseInputOf({
        legs: [leg({ passengerCount: 80, requiredVehicles: 2 })],
        buses: [bus({ id: 'bus-1', capacitySeated: 30 }), bus({ id: 'bus-2', plateNumber: 'BUS-2', capacitySeated: 20 })],
        drivers: [driver({ id: 'drv-1' }), driver({ id: 'drv-2', name: 'Bilal' })],
      }), [
        {
          legId: 'leg-1',
          slots: [
            { busId: 'bus-1', driverId: 'drv-1' },
            { busId: 'bus-2', driverId: 'drv-2' },
          ],
        },
      ]);
      expect(result.ok).toBe(false);
      expect(result.errors.join(' ')).toContain('below 80 passenger');
    });

    it('rejects a blocked bus and a wrong vehicle type', async () => {
      const result = await validateSubmittedPlan(baseInputOf({
        buses: [bus({ blocked: true, blockedReason: 'documents expired' })],
      }), [{ legId: 'leg-1', slots: [{ busId: 'bus-1', driverId: 'drv-1' }] }]);
      expect(result.ok).toBe(false);
      expect(result.errors.join(' ')).toContain('documents expired');

      const wrongType = await validateSubmittedPlan(baseInputOf({
        buses: [bus({ vehicleType: 'Van' })],
      }), [{ legId: 'leg-1', slots: [{ busId: 'bus-1', driverId: 'drv-1' }] }]);
      expect(wrongType.ok).toBe(false);
      expect(wrongType.errors.join(' ')).toContain('not Bus');
    });

    it('rejects conflicts between two submitted legs', async () => {
      const result = await validateSubmittedPlan(baseInputOf({
        legs: [
          leg({ id: 'leg-1', departureTime: '08:00', arrivalTime: '10:00' }),
          leg({ id: 'leg-2', legNo: 2, legCode: 'TR-001-L2', departureTime: '09:00', arrivalTime: '11:00' }),
        ],
        buses: [bus({ id: 'bus-1' }), bus({ id: 'bus-2', plateNumber: 'BUS-2' })],
        drivers: [driver({ id: 'drv-1' }), driver({ id: 'drv-2', name: 'Bilal' })],
      }), [
        { legId: 'leg-1', slots: [{ busId: 'bus-1', driverId: 'drv-1' }] },
        { legId: 'leg-2', slots: [{ busId: 'bus-1', driverId: 'drv-1' }] },
      ]);
      expect(result.ok).toBe(false);
      expect(result.errors.join(' ')).toContain('already on');
    });

    it('accepts a partial plan when the seats still cover the passengers (B23)', async () => {
      const result = await validateSubmittedPlan(baseInputOf({
        legs: [leg({ passengerCount: 40, requiredVehicles: 2 })],
      }), [{ legId: 'leg-1', slots: [{ busId: 'bus-1', driverId: 'drv-1' }] }]);
      expect(result).toEqual({ ok: true, errors: [] });
    });

    it('rejects a partial plan that leaves passengers without seats (B23)', async () => {
      const result = await validateSubmittedPlan(baseInputOf({
        legs: [leg({ passengerCount: 80, requiredVehicles: 2 })],
      }), [{ legId: 'leg-1', slots: [{ busId: 'bus-1', driverId: 'drv-1' }] }]);
      expect(result.ok).toBe(false);
      expect(result.errors.join(' ')).toContain('below 80 passenger');
    });

    it('still rejects more vehicles than the leg requires (B23)', async () => {
      const result = await validateSubmittedPlan(baseInputOf({
        buses: [bus({ id: 'bus-1' }), bus({ id: 'bus-2', plateNumber: 'BUS-2' })],
        drivers: [driver({ id: 'drv-1' }), driver({ id: 'drv-2', name: 'Bilal' })],
      }), [
        {
          legId: 'leg-1',
          slots: [
            { busId: 'bus-1', driverId: 'drv-1' },
            { busId: 'bus-2', driverId: 'drv-2' },
          ],
        },
      ]);
      expect(result.ok).toBe(false);
      expect(result.errors.join(' ')).toContain('needs 1 vehicle(s)');
    });

    it('rejects a leg that is already fully assigned and a leg from another date', async () => {
      const already = await validateSubmittedPlan(baseInputOf({
        legs: [leg({
          requiredVehicles: 1,
          existingAssignments: [{ busId: 'bus-1', driverId: 'drv-1' }],
        })],
      }), [{ legId: 'leg-1', slots: [{ busId: 'bus-1', driverId: 'drv-1' }] }]);
      expect(already.ok).toBe(false);
      expect(already.errors.join(' ')).toContain('already fully assigned');

      const wrongDate = await validateSubmittedPlan(baseInputOf(), [
        { legId: 'leg-unknown', slots: [{ busId: 'bus-1', driverId: 'drv-1' }] },
      ]);
      expect(wrongDate.ok).toBe(false);
      expect(wrongDate.errors.join(' ')).toContain('not an open leg');
    });
  });
});
