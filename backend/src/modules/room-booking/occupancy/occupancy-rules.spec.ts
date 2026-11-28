import { classifyPresence, overstayDue } from './occupancy-rules';

const settings = {
  noShowGraceMinutes: 15,
  overstayGraceMinutes: 10,
  earlyArrivalMinutes: 30,
};

function at(value: string) {
  return new Date(value);
}

const booking = {
  id: 'booking-1',
  startAt: at('2026-11-28T10:00:00+01:00'),
  endAt: at('2026-11-28T11:00:00+01:00'),
};

describe('occupancy classification', () => {
  it('records a person in an unbooked room', () => {
    const result = classifyPresence({
      personPresent: true,
      at: at('2026-11-28T09:05:00+01:00'),
      bookings: [],
      settings,
      seenDuringActive: false,
    });
    expect(result.classification).toBe('OCCUPIED_WITHOUT_BOOKING');
    expect(result.bookingId).toBeNull();
  });

  it('associates a person with the active booking', () => {
    const result = classifyPresence({
      personPresent: true,
      at: at('2026-11-28T10:15:00+01:00'),
      bookings: [booking],
      settings,
      seenDuringActive: true,
    });
    expect(result.classification).toBe('OCCUPIED_WITH_BOOKING');
    expect(result.bookingId).toBe('booking-1');
  });

  it('keeps a booked room vacant until the no-show grace ends', () => {
    const early = classifyPresence({
      personPresent: false,
      at: at('2026-11-28T10:05:00+01:00'),
      bookings: [booking],
      settings,
      seenDuringActive: false,
    });
    const late = classifyPresence({
      personPresent: false,
      at: at('2026-11-28T10:20:00+01:00'),
      bookings: [booking],
      settings,
      seenDuringActive: false,
    });
    expect(early.classification).toBe('VACANT');
    expect(late.classification).toBe('BOOKED_BUT_VACANT');
  });

  it('does not call a visited booking a no-show', () => {
    const result = classifyPresence({
      personPresent: false,
      at: at('2026-11-28T10:50:00+01:00'),
      bookings: [booking],
      settings,
      seenDuringActive: true,
    });
    expect(result.classification).toBe('VACANT');
    expect(result.bookingContext).toBe('WITH_ACTIVE_BOOKING');
  });

  it('classifies a person who stays after the booking', () => {
    const result = classifyPresence({
      personPresent: true,
      at: at('2026-11-28T13:15:00+01:00'),
      bookings: [
        {
          id: 'afternoon',
          startAt: at('2026-11-28T12:00:00+01:00'),
          endAt: at('2026-11-28T13:00:00+01:00'),
        },
      ],
      settings,
      seenDuringActive: true,
    });
    expect(result.classification).toBe('OCCUPIED_AFTER_BOOKING');
    expect(
      overstayDue(
        {
          id: 'afternoon',
          startAt: at('2026-11-28T12:00:00+01:00'),
          endAt: at('2026-11-28T13:00:00+01:00'),
        },
        at('2026-11-28T13:15:00+01:00'),
        10,
      ),
    ).toBe(true);
  });

  it('classifies an early arrival before the next booking', () => {
    const result = classifyPresence({
      personPresent: true,
      at: at('2026-11-28T13:40:00+01:00'),
      bookings: [
        {
          id: 'later',
          startAt: at('2026-11-28T14:00:00+01:00'),
          endAt: at('2026-11-28T15:00:00+01:00'),
        },
      ],
      settings,
      seenDuringActive: false,
    });
    expect(result.classification).toBe('OCCUPIED_BEFORE_BOOKING');
  });

  it('keeps an earlier unbooked observation unchanged when a later booking exists outside the early window', () => {
    const result = classifyPresence({
      personPresent: true,
      at: at('2026-11-28T13:00:00+01:00'),
      bookings: [
        {
          id: 'later',
          startAt: at('2026-11-28T14:00:00+01:00'),
          endAt: at('2026-11-28T15:00:00+01:00'),
        },
      ],
      settings,
      seenDuringActive: false,
    });
    expect(result.classification).toBe('OCCUPIED_WITHOUT_BOOKING');
  });
});
