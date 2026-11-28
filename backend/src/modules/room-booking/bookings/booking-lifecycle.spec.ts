import { evaluateAvailability } from './booking-rules';
import { assessBooking, finishDifferenceMinutes, PresencePoint } from './booking-lifecycle';

const minute = 60_000;
const start = Date.parse('2026-11-28T13:00:00.000Z');
const end = start + 120 * minute;

function every(from: number, to: number, status: 'OCCUPIED' | 'VACANT'): PresencePoint[] {
  const events: PresencePoint[] = [];
  for (let at = from; at <= to; at += 30_000) {
    events.push({ at, status, confidence: status === 'OCCUPIED' ? 0.94 : null });
  }
  return events;
}

function assess(overrides: Partial<Parameters<typeof assessBooking>[0]>) {
  return assessBooking({
    now: start + 60 * minute,
    start,
    end,
    earlyArrivalMs: 30 * minute,
    events: [],
    cameraOnline: true,
    lastHeartbeatAt: start + 60 * minute,
    heartbeatTimeoutMs: 90_000,
    maxEventGapMs: 90_000,
    vacancyThresholdMs: 30 * minute,
    noShowThresholdMs: 15 * minute,
    earlyFinishAlertsEnabled: true,
    ...overrides,
  });
}

describe('booking lifecycle', () => {
  it('asks an admin to review after the vacancy threshold', () => {
    const result = assess({
      now: start + 60 * minute,
      lastHeartbeatAt: start + 60 * minute,
      events: [
        ...every(start + 5 * minute, start + 29 * minute, 'OCCUPIED'),
        ...every(start + 30 * minute, start + 60 * minute, 'VACANT'),
      ],
    });
    expect(result.suggestEarlyFinish).toBe(true);
    expect(result.possibleNoShow).toBe(false);
    expect(result.vacantMinutes).toBe(30);
    expect(finishDifferenceMinutes(start + 65 * minute, end)).toBe(-55);
  });

  it('does not count a person who left before the booking started', () => {
    const result = assess({
      now: start + 20 * minute,
      lastHeartbeatAt: start + 20 * minute,
      events: [
        ...every(start - 40 * minute, start - 4 * minute, 'OCCUPIED'),
        ...every(start - 3 * minute, start + 20 * minute, 'VACANT'),
      ],
    });
    expect(result.personDetected).toBe(false);
    expect(result.possibleNoShow).toBe(true);
    expect(result.suggestEarlyFinish).toBe(false);
  });

  it('treats a never-occupied room as a no-show only after valid observations', () => {
    const tooSoon = assess({
      now: start + 10 * minute,
      lastHeartbeatAt: start + 10 * minute,
      events: every(start, start + 10 * minute, 'VACANT'),
    });
    expect(tooSoon.possibleNoShow).toBe(false);
    const ready = assess({
      now: start + 30 * minute,
      lastHeartbeatAt: start + 30 * minute,
      events: every(start, start + 30 * minute, 'VACANT'),
    });
    expect(ready.possibleNoShow).toBe(true);
    expect(ready.personDetected).toBe(false);
  });

  it('resets the vacancy timer when the person returns', () => {
    const result = assess({
      now: start + 40 * minute,
      lastHeartbeatAt: start + 40 * minute,
      events: [
        ...every(start + 5 * minute, start + 19 * minute, 'OCCUPIED'),
        ...every(start + 20 * minute, start + 39 * minute, 'VACANT'),
        { at: start + 40 * minute, status: 'OCCUPIED', confidence: 0.9 },
      ],
    });
    expect(result.suggestEarlyFinish).toBe(false);
    expect(result.current).toBe('OCCUPIED');
    expect(result.vacantSince).toBeNull();
  });

  it('does not expire a timer while the camera is offline', () => {
    const result = assess({
      now: start + 40 * minute,
      cameraOnline: false,
      lastHeartbeatAt: start + 10 * minute,
      events: every(start, start + 10 * minute, 'VACANT'),
    });
    expect(result.current).toBe('CAMERA_OFFLINE');
    expect(result.possibleNoShow).toBe(false);
    expect(result.suggestEarlyFinish).toBe(false);
    expect(result.vacantMinutes).toBeNull();
  });

  it('records a scheduled finish as zero minutes', () => {
    expect(finishDifferenceMinutes(end, end)).toBe(0);
  });

  it('lets only one new booking take a released slot', () => {
    const released = {
      startHour: '14:00',
      endHour: '14:30',
      status: 'APPROVED',
      participantsCount: 2,
      released: true,
    };
    const first = evaluateAvailability({
      bookingType: 'FULLY',
      existing: [released],
      startHour: '14:30',
      endHour: '15:30',
      participantsCount: 1,
      capacity: 20,
    });
    const second = evaluateAvailability({
      bookingType: 'FULLY',
      existing: [
        released,
        { startHour: '14:30', endHour: '15:30', status: 'APPROVED', participantsCount: 1 },
      ],
      startHour: '14:30',
      endHour: '15:30',
      participantsCount: 1,
      capacity: 20,
    });
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(false);
  });
});
