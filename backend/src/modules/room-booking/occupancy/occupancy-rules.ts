export interface ScheduleBooking {
  id: string;
  startAt: Date;
  endAt: Date;
}

export interface OccupancySettings {
  periodicIntervalSeconds: number;
  heartbeatTimeoutSeconds: number;
  noShowGraceMinutes: number;
  overstayGraceMinutes: number;
  earlyArrivalMinutes: number;
  retentionDays: number;
  earlyFinishVacancyMinutes: number;
  earlyFinishAlertsEnabled: boolean;
  autoNoShowReleaseEnabled: boolean;
}

export interface ClassifiedPresence {
  occupancyStatus: 'OCCUPIED' | 'VACANT';
  bookingId: string | null;
  bookingContext:
    | 'WITH_ACTIVE_BOOKING'
    | 'WITHOUT_BOOKING'
    | 'BEFORE_BOOKING'
    | 'AFTER_BOOKING'
    | 'BOOKED_BUT_VACANT';
  classification: string;
}

const AFTER_WINDOW_MINUTES = 180;

export function classifyPresence(input: {
  personPresent: boolean;
  at: Date;
  bookings: ScheduleBooking[];
  settings: Pick<
    OccupancySettings,
    'noShowGraceMinutes' | 'overstayGraceMinutes' | 'earlyArrivalMinutes'
  >;
  seenDuringActive: boolean;
}): ClassifiedPresence {
  const at = input.at.getTime();
  const active = input.bookings
    .filter((booking) => booking.startAt.getTime() <= at && at < booking.endAt.getTime())
    .sort((a, b) => a.startAt.getTime() - b.startAt.getTime())[0];
  const previous = input.bookings
    .filter((booking) => booking.endAt.getTime() <= at)
    .sort((a, b) => b.endAt.getTime() - a.endAt.getTime())[0];
  const next = input.bookings
    .filter((booking) => booking.startAt.getTime() > at)
    .sort((a, b) => a.startAt.getTime() - b.startAt.getTime())[0];
  const earlyMs = input.settings.earlyArrivalMinutes * 60_000;
  const afterMs = AFTER_WINDOW_MINUTES * 60_000;

  if (input.personPresent) {
    if (active) {
      return named(true, active.id, 'WITH_ACTIVE_BOOKING');
    }
    const early =
      next && at >= next.startAt.getTime() - earlyMs ? next : undefined;
    if (early) return named(true, early.id, 'BEFORE_BOOKING');
    if (previous && at < previous.endAt.getTime() + afterMs) {
      return named(true, previous.id, 'AFTER_BOOKING');
    }
    return named(true, null, 'WITHOUT_BOOKING');
  }

  if (active) {
    const graceOver =
      at >= active.startAt.getTime() + input.settings.noShowGraceMinutes * 60_000;
    if (graceOver && !input.seenDuringActive) {
      return named(false, active.id, 'BOOKED_BUT_VACANT');
    }
    return named(false, active.id, 'WITH_ACTIVE_BOOKING');
  }
  return named(false, null, 'WITHOUT_BOOKING');
}

function named(
  personPresent: boolean,
  bookingId: string | null,
  bookingContext: ClassifiedPresence['bookingContext'],
): ClassifiedPresence {
  let classification = 'VACANT';
  if (personPresent && bookingContext === 'WITH_ACTIVE_BOOKING') {
    classification = 'OCCUPIED_WITH_BOOKING';
  } else if (personPresent && bookingContext === 'WITHOUT_BOOKING') {
    classification = 'OCCUPIED_WITHOUT_BOOKING';
  } else if (personPresent && bookingContext === 'BEFORE_BOOKING') {
    classification = 'OCCUPIED_BEFORE_BOOKING';
  } else if (personPresent && bookingContext === 'AFTER_BOOKING') {
    classification = 'OCCUPIED_AFTER_BOOKING';
  } else if (!personPresent && bookingContext === 'BOOKED_BUT_VACANT') {
    classification = 'BOOKED_BUT_VACANT';
  }
  return {
    occupancyStatus: personPresent ? 'OCCUPIED' : 'VACANT',
    bookingId,
    bookingContext,
    classification,
  };
}

export function overstayDue(
  booking: ScheduleBooking,
  at: Date,
  graceMinutes: number,
) {
  return at.getTime() >= booking.endAt.getTime() + graceMinutes * 60_000;
}

export interface TimelineSlice {
  start: string;
  end: string;
  occupancyStatus: 'OCCUPIED' | 'VACANT' | 'UNKNOWN';
  bookingContext: string | null;
  bookingId: string | null;
}

export function buildTimeline(input: {
  dayStart: Date;
  dayEnd: Date;
  now: Date;
  events: Array<{
    detectedAt: Date;
    occupancyStatus: 'OCCUPIED' | 'VACANT';
    bookingContext: string;
    bookingId: string | null;
  }>;
  prior: {
    detectedAt: Date;
    occupancyStatus: 'OCCUPIED' | 'VACANT';
    bookingContext: string;
    bookingId: string | null;
  } | null;
  bookings: ScheduleBooking[];
  offlineAt: Date | null;
}): TimelineSlice[] {
  const endLimit =
    input.dayEnd.getTime() > input.now.getTime() &&
    input.dayStart.getTime() <= input.now.getTime()
      ? input.now
      : input.dayEnd;
  if (endLimit.getTime() <= input.dayStart.getTime()) return [];

  const points = [input.dayStart.getTime(), endLimit.getTime()];
  for (const event of input.events) {
    if (event.detectedAt >= input.dayStart && event.detectedAt < endLimit) {
      points.push(event.detectedAt.getTime());
    }
  }
  for (const booking of input.bookings) {
    if (booking.startAt > input.dayStart && booking.startAt < endLimit) {
      points.push(booking.startAt.getTime());
    }
    if (booking.endAt > input.dayStart && booking.endAt < endLimit) {
      points.push(booking.endAt.getTime());
    }
  }
  if (
    input.offlineAt &&
    input.offlineAt > input.dayStart &&
    input.offlineAt < endLimit
  ) {
    points.push(input.offlineAt.getTime());
  }
  const marks = [...new Set(points)].sort((a, b) => a - b);
  const slices: TimelineSlice[] = [];
  for (let index = 0; index < marks.length - 1; index += 1) {
    const start = marks[index];
    const end = marks[index + 1];
    if (end <= start) continue;
    const at = new Date(start);
    const known = [...input.events, ...(input.prior ? [input.prior] : [])]
      .filter((event) => event.detectedAt.getTime() <= start)
      .sort((a, b) => b.detectedAt.getTime() - a.detectedAt.getTime())[0];
    const offline = input.offlineAt != null && start >= input.offlineAt.getTime();
    const booking = input.bookings.find(
      (item) => item.startAt.getTime() <= start && start < item.endAt.getTime(),
    );
    slices.push({
      start: new Date(start).toISOString(),
      end: new Date(end).toISOString(),
      occupancyStatus: offline ? 'UNKNOWN' : known?.occupancyStatus ?? 'UNKNOWN',
      bookingContext: offline ? null : known?.bookingContext ?? null,
      bookingId: booking?.id ?? (offline ? null : known?.bookingId ?? null),
    });
    void at;
  }
  return slices;
}
