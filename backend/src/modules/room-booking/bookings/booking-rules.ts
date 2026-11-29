export const BLOCKING_STATUSES = ['UNDER_REVIEW', 'APPROVED'] as const;

export interface BlockingBooking {
  startHour: string;
  endHour: string;
  status: string;
  participantsCount?: number | null;
  released?: boolean;
}

export function toMinutes(value: string): number {
  const match = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value);
  if (!match) {
    throw new Error('Invalid time');
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3] ?? 0);
  if (hours > 23 || minutes > 59 || seconds > 59) {
    throw new Error('Invalid time');
  }
  return hours * 60 + minutes + seconds / 60;
}

export function isValidTime(value: string): boolean {
  try {
    toMinutes(value);
    return true;
  } catch {
    return false;
  }
}

export function intervalsOverlap(
  startA: string,
  endA: string,
  startB: string,
  endB: string,
): boolean {
  const a0 = toMinutes(startA);
  const a1 = toMinutes(endA);
  const b0 = toMinutes(startB);
  const b1 = toMinutes(endB);
  return a0 < b1 && a1 > b0;
}

export function peopleInBooking(booking: { participantsCount?: number | null }) {
  if (booking.participantsCount == null) return 1;
  return Math.max(0, Number(booking.participantsCount));
}

/** Highest number of people already booked at any moment inside the interval. */
export function peakOccupied(
  bookings: BlockingBooking[],
  startHour: string,
  endHour: string,
): number {
  const start = toMinutes(startHour);
  const end = toMinutes(endHour);
  const points = new Set<number>([start]);
  for (const booking of bookings) {
    const begin = toMinutes(booking.startHour);
    if (begin >= start && begin < end) points.add(begin);
  }
  let peak = 0;
  for (const point of points) {
    const occupied = bookings.reduce((sum, booking) => {
      const begin = toMinutes(booking.startHour);
      const finish = toMinutes(booking.endHour);
      if (begin <= point && point < finish) return sum + peopleInBooking(booking);
      return sum;
    }, 0);
    peak = Math.max(peak, occupied);
  }
  return peak;
}

export function evaluateAvailability(input: {
  bookingType: 'FULLY' | 'PARTIAL' | string;
  existing: BlockingBooking[];
  startHour: string;
  endHour: string;
  participantsCount: number;
  capacity: number;
}): { ok: true } | { ok: false; reason: string } {
  const start = toMinutes(input.startHour);
  const end = toMinutes(input.endHour);
  if (end <= start) {
    return { ok: false, reason: 'End time must be later than start time' };
  }
  if (start < 5 * 60 || end > 22 * 60) {
    return { ok: false, reason: 'Bookings run from 05:00 to 22:00' };
  }
  if (start % 15 !== 0 || end % 15 !== 0) {
    return { ok: false, reason: 'Choose a time on a 15-minute interval' };
  }
  if (input.participantsCount < 1) {
    return { ok: false, reason: 'Enter the number of participants' };
  }
  if (input.participantsCount > input.capacity) {
    return { ok: false, reason: `This room seats ${input.capacity} people` };
  }

  const blocking = input.existing.filter((booking) =>
    (BLOCKING_STATUSES as readonly string[]).includes(booking.status),
  );

  if (input.bookingType === 'FULLY') {
    const overlap = blocking.some((booking) =>
      intervalsOverlap(input.startHour, input.endHour, booking.startHour, booking.endHour),
    );
    if (overlap) {
      return { ok: false, reason: 'This room is already reserved for the selected time' };
    }
    return { ok: true };
  }

  const peak = peakOccupied(blocking, input.startHour, input.endHour);
  const free = input.capacity - peak;
  if (input.participantsCount > free) {
    return {
      ok: false,
      reason:
        free <= 0
          ? 'This room is full for the selected time'
          : `Only ${free} seats are free for the selected time`,
    };
  }
  return { ok: true };
}
