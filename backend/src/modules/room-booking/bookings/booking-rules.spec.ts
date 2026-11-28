import {
  evaluateAvailability,
  intervalsOverlap,
} from './booking-rules';

describe('room booking availability', () => {
  it('treats adjacent partial slots as available', () => {
    expect(intervalsOverlap('10:00', '12:00', '12:00', '13:00')).toBe(false);
    expect(
      evaluateAvailability({
        bookingType: 'PARTIAL',
        startHour: '12:00',
        endHour: '13:00',
        existing: [
          { startHour: '10:00', endHour: '12:00', status: 'APPROVED' },
        ],
      }).ok,
    ).toBe(true);
  });

  it('rejects overlapping partial slots', () => {
    const result = evaluateAvailability({
      bookingType: 'PARTIAL',
      startHour: '10:00',
      endHour: '12:00',
      existing: [
        { startHour: '09:00', endHour: '11:00', status: 'UNDER_REVIEW' },
      ],
    });
    expect(result.ok).toBe(false);
  });

  it('allows several non-overlapping partial bookings', () => {
    const existing = [
      { startHour: '09:00', endHour: '10:00', status: 'APPROVED' },
      { startHour: '10:00', endHour: '12:00', status: 'APPROVED' },
    ];
    expect(
      evaluateAvailability({
        bookingType: 'PARTIAL',
        startHour: '13:00',
        endHour: '14:00',
        existing,
      }).ok,
    ).toBe(true);
  });

  it('reserves a FULLY room for the whole date', () => {
    const result = evaluateAvailability({
      bookingType: 'FULLY',
      startHour: '11:00',
      endHour: '12:00',
      existing: [{ startHour: '09:00', endHour: '10:00', status: 'APPROVED' }],
    });
    expect(result.ok).toBe(false);
  });

  it('ignores canceled and rejected bookings', () => {
    expect(
      evaluateAvailability({
        bookingType: 'FULLY',
        startHour: '09:00',
        endHour: '10:00',
        existing: [
          { startHour: '09:00', endHour: '10:00', status: 'CANCELED' },
          { startHour: '11:00', endHour: '12:00', status: 'REJECTED' },
        ],
      }).ok,
    ).toBe(true);
  });

  it('rejects an end time that is not later than the start', () => {
    expect(
      evaluateAvailability({
        bookingType: 'PARTIAL',
        startHour: '10:00',
        endHour: '10:00',
        existing: [],
      }).ok,
    ).toBe(false);
  });
});
