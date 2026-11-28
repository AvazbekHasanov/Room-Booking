export const BLOCKING_STATUSES = ['UNDER_REVIEW', 'APPROVED'] as const;

export interface BlockingBooking {
  startHour: string;
  endHour: string;
  status: string;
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

export function evaluateAvailability(input: {
  bookingType: 'FULLY' | 'PARTIAL' | string;
  existing: BlockingBooking[];
  startHour: string;
  endHour: string;
}): { ok: true } | { ok: false; reason: string } {
  if (toMinutes(input.endHour) <= toMinutes(input.startHour)) {
    return { ok: false, reason: 'End time must be later than start time' };
  }

  const blocking = input.existing.filter((booking) =>
    (BLOCKING_STATUSES as readonly string[]).includes(booking.status),
  );

  if (input.bookingType === 'FULLY') {
    if (blocking.length > 0) {
      return {
        ok: false,
        reason: 'This room is already reserved for the selected date',
      };
    }
    return { ok: true };
  }

  const overlap = blocking.some((booking) =>
    intervalsOverlap(
      input.startHour,
      input.endHour,
      booking.startHour,
      booking.endHour,
    ),
  );
  if (overlap) {
    return {
      ok: false,
      reason: 'The requested time overlaps an existing booking',
    };
  }
  return { ok: true };
}
