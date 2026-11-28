import { evaluateAvailability, intervalsOverlap } from './booking-rules';

describe('room booking availability', () => {
  it('treats adjacent partial slots as available', () => {
    expect(intervalsOverlap('10:00', '12:00', '12:00', '13:00')).toBe(false);
    expect(
      evaluateAvailability({
        bookingType: 'PARTIAL',
        startHour: '12:00',
        endHour: '13:00',
        participantsCount: 4,
        capacity: 20,
        existing: [
          { startHour: '10:00', endHour: '12:00', status: 'APPROVED', participantsCount: 3 },
        ],
      }).ok,
    ).toBe(true);
  });

  it('lets several groups share a partial room while seats remain', () => {
    expect(
      evaluateAvailability({
        bookingType: 'PARTIAL',
        startHour: '09:00',
        endHour: '11:00',
        participantsCount: 4,
        capacity: 20,
        existing: [
          { startHour: '09:00', endHour: '11:00', status: 'APPROVED', participantsCount: 3 },
        ],
      }).ok,
    ).toBe(true);
  });

  it('rejects a partial booking that would exceed capacity', () => {
    const result = evaluateAvailability({
      bookingType: 'PARTIAL',
      startHour: '10:00',
      endHour: '12:00',
      participantsCount: 4,
      capacity: 20,
      existing: [
        { startHour: '09:00', endHour: '11:00', status: 'UNDER_REVIEW', participantsCount: 18 },
      ],
    });
    expect(result.ok).toBe(false);
  });

  it('uses the busiest moment when bookings only partly overlap', () => {
    const result = evaluateAvailability({
      bookingType: 'PARTIAL',
      startHour: '09:00',
      endHour: '12:00',
      participantsCount: 10,
      capacity: 20,
      existing: [
        { startHour: '09:00', endHour: '11:00', status: 'APPROVED', participantsCount: 10 },
        { startHour: '10:00', endHour: '12:00', status: 'APPROVED', participantsCount: 10 },
      ],
    });
    expect(result.ok).toBe(false);
  });

  it('allows several non-overlapping partial bookings', () => {
    const existing = [
      { startHour: '09:00', endHour: '10:00', status: 'APPROVED', participantsCount: 20 },
      { startHour: '10:00', endHour: '12:00', status: 'APPROVED', participantsCount: 20 },
    ];
    expect(
      evaluateAvailability({
        bookingType: 'PARTIAL',
        startHour: '13:00',
        endHour: '14:00',
        participantsCount: 20,
        capacity: 20,
        existing,
      }).ok,
    ).toBe(true);
  });

  it('lets another group book a FULLY room later the same day', () => {
    const result = evaluateAvailability({
      bookingType: 'FULLY',
      startHour: '11:00',
      endHour: '12:00',
      participantsCount: 2,
      capacity: 20,
      existing: [
        { startHour: '09:00', endHour: '10:00', status: 'APPROVED', participantsCount: 2 },
      ],
    });
    expect(result.ok).toBe(true);
  });

  it('keeps a FULLY room exclusive during the booked hours', () => {
    const result = evaluateAvailability({
      bookingType: 'FULLY',
      startHour: '09:30',
      endHour: '10:30',
      participantsCount: 2,
      capacity: 20,
      existing: [
        { startHour: '09:00', endHour: '10:00', status: 'APPROVED', participantsCount: 2 },
      ],
    });
    expect(result.ok).toBe(false);
  });

  it('rejects a group larger than the room', () => {
    const result = evaluateAvailability({
      bookingType: 'PARTIAL',
      startHour: '09:00',
      endHour: '10:00',
      participantsCount: 21,
      capacity: 20,
      existing: [],
    });
    expect(result.ok).toBe(false);
  });

  it('ignores canceled and rejected bookings', () => {
    expect(
      evaluateAvailability({
        bookingType: 'FULLY',
        startHour: '09:00',
        endHour: '10:00',
        participantsCount: 4,
        capacity: 20,
        existing: [
          { startHour: '09:00', endHour: '10:00', status: 'CANCELED', participantsCount: 4 },
          { startHour: '11:00', endHour: '12:00', status: 'REJECTED', participantsCount: 4 },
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
        participantsCount: 1,
        capacity: 20,
        existing: [],
      }).ok,
    ).toBe(false);
  });
});
