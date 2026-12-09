import { requiredVehiclesForPax } from '../services/tripService';

describe('requiredVehiclesForPax', () => {
  it.each([
    [45, 'Bus', 1],
    [46, 'Bus', 2],
    [30, 'Coaster', 2],
    [22, 'Coaster', 1],
    [12, 'Hiace', 2],
    [9, 'Staria', 2],
    [7, 'GMC', 2],
    [5, 'Sedan', 2],
  ])('calculates %i pax in %s as %i vehicle(s)', (pax, type, expected) => {
    expect(requiredVehiclesForPax(pax as number, type as string)).toBe(expected);
  });

  it('matches vehicle types case-insensitively', () => {
    expect(requiredVehiclesForPax(30, 'coaster')).toBe(2);
    expect(requiredVehiclesForPax(46, ' bus ')).toBe(2);
  });

  it('returns null when pax or a known vehicle type is missing', () => {
    expect(requiredVehiclesForPax(45, null)).toBeNull();
    expect(requiredVehiclesForPax(45, 'Unknown')).toBeNull();
    expect(requiredVehiclesForPax(0, 'Bus')).toBeNull();
    expect(requiredVehiclesForPax(null, 'Bus')).toBeNull();
  });
});
