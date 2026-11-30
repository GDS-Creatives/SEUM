import { query, queryOne } from '../db';

jest.mock('../db', () => ({
  query: jest.fn(),
  queryOne: jest.fn(),
}));

const mockQ = query as jest.Mock;
const mockQ1 = queryOne as jest.Mock;
const TID = 'tenant-1';
const TRIP_ID = 'trip-1';

const { generateInvoiceLinesFromTripLegs } = require('../services/invoiceService');

describe('generateInvoiceLinesFromTripLegs', () => {
  it('generates invoice lines from priced legs', async () => {
    const legs = [
      {
        legId: 'leg-1',
        legCode: 'TR-1-L1',
        origin: 'Jeddah',
        destination: 'Makkah',
        legDate: '2026-12-01',
        departureTime: '08:00',
        pax_planned: 45,
        required_vehicle_count: 2,
        vehicle_type: 'Bus',
        route_type: 'arrival',
        pricePerVehicle: 450,
        lineTotal: 900,
        priced: true,
      },
      {
        legId: 'leg-2',
        legCode: 'TR-1-L2',
        origin: 'Makkah',
        destination: 'Riyadh',
        legDate: '2026-12-02',
        departureTime: '10:00',
        pax_planned: 45,
        required_vehicle_count: 1,
        vehicle_type: 'Coaster',
        route_type: 'intercity',
        pricePerVehicle: 300,
        lineTotal: 300,
        priced: true,
      },
    ];

    const lines = await generateInvoiceLinesFromTripLegs(TID, TRIP_ID, legs);

    expect(lines).toHaveLength(2);
    expect(lines[0].description).toContain('TR-1-L1');
    expect(lines[0].description).toContain('Jeddah');
    expect(lines[0].description).toContain('Makkah');
    expect(lines[0].quantity).toBe(2);
    expect(lines[0].unit_price).toBe(450);
    expect(lines[0].total).toBe(900);
    expect(lines[1].quantity).toBe(1);
    expect(lines[1].unit_price).toBe(300);
    expect(lines[1].total).toBe(300);
  });

  it('skips unpriced legs', async () => {
    const legs = [
      {
        legId: 'leg-1',
        legCode: 'TR-1-L1',
        origin: 'Jeddah',
        destination: 'Makkah',
        legDate: '2026-12-01',
        departureTime: '08:00',
        pax_planned: 45,
        required_vehicle_count: 1,
        vehicle_type: 'Bus',
        route_type: 'arrival',
        pricePerVehicle: null,
        lineTotal: null,
        priced: false,
      },
    ];

    const lines = await generateInvoiceLinesFromTripLegs(TID, TRIP_ID, legs);

    expect(lines).toHaveLength(0);
  });

  it('returns empty array for no legs', async () => {
    const lines = await generateInvoiceLinesFromTripLegs(TID, TRIP_ID, []);
    expect(lines).toHaveLength(0);
  });
});
