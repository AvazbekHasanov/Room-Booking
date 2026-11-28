export interface PresencePoint {
  at: number;
  status: 'OCCUPIED' | 'VACANT';
  confidence?: number | null;
}

export interface BookingAssessment {
  personDetected: boolean;
  firstPersonAt: number | null;
  lastPersonAt: number | null;
  lastConfidence: number | null;
  current: 'OCCUPIED' | 'VACANT' | 'UNKNOWN' | 'CAMERA_OFFLINE';
  vacantSince: number | null;
  vacantMinutes: number | null;
  continuousAbsence: boolean;
  suggestEarlyFinish: boolean;
  possibleNoShow: boolean;
}

export function finishDifferenceMinutes(actualFinishedAt: number, scheduledEnd: number) {
  return Math.round((actualFinishedAt - scheduledEnd) / 60_000);
}

export function assessBooking(input: {
  now: number;
  start: number;
  end: number;
  earlyArrivalMs: number;
  events: PresencePoint[];
  cameraOnline: boolean;
  lastHeartbeatAt: number | null;
  heartbeatTimeoutMs: number;
  maxEventGapMs: number;
  vacancyThresholdMs: number;
  noShowThresholdMs: number;
  earlyFinishAlertsEnabled: boolean;
}): BookingAssessment {
  const events = [...input.events]
    .filter((event) => event.at <= input.now)
    .sort((a, b) => a.at - b.at);
  const people = events.filter(
    (event) =>
      event.status === 'OCCUPIED' &&
      event.at >= input.start &&
      event.at < input.end &&
      event.at <= input.now,
  );
  const lastPerson = people.length ? people[people.length - 1] : null;
  const heartbeatFresh =
    input.cameraOnline &&
    input.lastHeartbeatAt != null &&
    input.now - input.lastHeartbeatAt <= input.heartbeatTimeoutMs;
  const last = events.length ? events[events.length - 1] : null;
  const lastFresh =
    heartbeatFresh &&
    last != null &&
    input.now - last.at <= input.maxEventGapMs;

  let current: BookingAssessment['current'] = 'UNKNOWN';
  if (!input.cameraOnline || !heartbeatFresh) current = 'CAMERA_OFFLINE';
  else if (lastFresh && last?.status === 'OCCUPIED') current = 'OCCUPIED';
  else if (lastFresh && last?.status === 'VACANT') current = 'VACANT';

  const vacantSince = current === 'VACANT' ? vacantSuffixStart(events, input.now, input.maxEventGapMs) : null;
  const vacantMinutes =
    vacantSince == null ? null : Math.max(0, Math.floor((input.now - vacantSince) / 60_000));
  const coversStart =
    vacantSince != null && vacantSince <= input.start + input.maxEventGapMs && !lastPerson;
  const duringBooking = input.now >= input.start && input.now < input.end;

  return {
    personDetected: Boolean(lastPerson),
    firstPersonAt: people.length ? people[0].at : null,
    lastPersonAt: lastPerson ? lastPerson.at : null,
    lastConfidence: lastPerson?.confidence == null ? null : Number(lastPerson.confidence),
    current,
    vacantSince,
    vacantMinutes,
    continuousAbsence: coversStart && current === 'VACANT',
    suggestEarlyFinish:
      input.earlyFinishAlertsEnabled &&
      duringBooking &&
      Boolean(lastPerson) &&
      vacantSince != null &&
      vacantSince >= (lastPerson?.at ?? 0) &&
      input.now - vacantSince >= input.vacancyThresholdMs,
    possibleNoShow:
      duringBooking &&
      !lastPerson &&
      coversStart &&
      current === 'VACANT' &&
      input.now >= input.start + input.noShowThresholdMs,
  };
}

function vacantSuffixStart(events: PresencePoint[], now: number, maxGapMs: number) {
  const points = events.filter((event) => event.at <= now);
  if (!points.length || points[points.length - 1].status !== 'VACANT') return null;
  let since = points[points.length - 1].at;
  for (let index = points.length - 1; index >= 0; index -= 1) {
    const event = points[index];
    if (event.status !== 'VACANT') break;
    const previous = points[index - 1];
    if (!previous || previous.status !== 'VACANT' || event.at - previous.at > maxGapMs) {
      since = event.at;
      break;
    }
    since = previous.at;
  }
  return since;
}
