import { evaluateDrivingRestCandidate, assertDrivingRestPolicy } from '../services/tripLegService';

const limits = { maxDrivingHoursPerDay: 10, minRestHours: 8 };
const leg = (id: string, departure: string, arrival: string) => ({
  id, leg_code: `${id}-code`, departure_time: departure, arrival_time: arrival,
});

describe('driving/rest candidate evaluation', () => {
  it('accepts a candidate within daily-driving and rest limits', () => {
    const violations = evaluateDrivingRestCandidate(
      leg('new', '20:00', '22:00'),
      [leg('old', '08:00', '10:00')],
      limits,
    );
    expect(violations).toEqual([]);
  });

  it('flags daily driving above the company limit', () => {
    const violations = evaluateDrivingRestCandidate(
      leg('new', '18:00', '23:00'),
      [leg('old', '06:00', '12:00')],
      limits,
    );
    expect(violations.some((message) => message.includes('11.0h exceeds the 10h daily limit'))).toBe(true);
  });

  it('flags insufficient rest between the candidate and an adjacent duty', () => {
    const violations = evaluateDrivingRestCandidate(
      leg('new', '12:30', '14:00'),
      [leg('old', '08:00', '12:00')],
      limits,
    );
    expect(violations.some((message) => message.includes('30 min, below the 8h minimum'))).toBe(true);
  });

  it('ignores rest violations between pre-existing duties when the candidate itself has enough rest', () => {
    const violations = evaluateDrivingRestCandidate(
      leg('new', '22:00', '23:00'),
      [leg('old-1', '06:00', '08:00'), leg('old-2', '08:30', '10:00')],
      limits,
    );
    expect(violations).toEqual([]);
  });
});

describe('driving/rest override policy', () => {
  const violations = ['total driving 11.0h exceeds the 10h daily limit'];

  it('always rejects a violation when policy is block', () => {
    expect(() => assertDrivingRestPolicy({ drivingRestOverridePolicy: 'block' }, violations, 'Written reason'))
      .toThrow('Driving/rest limits block this assignment');
  });

  it('requires a written reason in allow_with_reason mode', () => {
    expect(() => assertDrivingRestPolicy({ drivingRestOverridePolicy: 'allow_with_reason' }, violations))
      .toThrow('provide a written override reason');
  });

  it('accepts a documented override in allow_with_reason mode', () => {
    expect(() => assertDrivingRestPolicy(
      { drivingRestOverridePolicy: 'allow_with_reason' },
      violations,
      'Dispatcher approved extended duty due to flight delay',
    )).not.toThrow();
  });

  it('does nothing when there is no violation', () => {
    expect(() => assertDrivingRestPolicy({ drivingRestOverridePolicy: 'block' }, [])).not.toThrow();
  });
});
