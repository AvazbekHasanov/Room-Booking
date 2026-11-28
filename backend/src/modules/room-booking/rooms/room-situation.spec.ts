import { deriveSituation, explainRecommendation, situationBookable, situationCopy } from './room-situation';

const vacant = {
  monitored: true,
  deviceOffline: false,
  presence: 'VACANT' as const,
  presenceFresh: true,
  activeBooking: false,
  lifecycle: null,
  overstay: false,
};

describe('room situation', () => {
  it('treats a confirmed empty room with no booking as available', () => {
    const situation = deriveSituation(vacant);
    expect(situation).toBe('AVAILABLE');
    expect(situationCopy(situation, { confirmedVacant: true, monitored: true, autoNoShowRelease: false }).description).toContain('confirms the room is empty');
    expect(situationBookable(situation, false)).toBe(true);
  });

  it('does not call a room empty when the camera is offline', () => {
    const situation = deriveSituation({ ...vacant, deviceOffline: true, presenceFresh: false, presence: 'UNKNOWN' });
    expect(situation).toBe('DEVICE_OFFLINE');
    expect(situationCopy(situation, { confirmedVacant: false, monitored: true, autoNoShowRelease: false }).description).toContain('not treated as an empty room');
    expect(situationBookable(situation, true)).toBe(false);
  });

  it('keeps a no-show reserved unless automatic release is on', () => {
    const situation = deriveSituation({ ...vacant, activeBooking: true, lifecycle: 'POSSIBLE_NO_SHOW' });
    expect(situation).toBe('POSSIBLE_NO_SHOW');
    expect(situationBookable(situation, false)).toBe(false);
    expect(situationBookable(situation, true)).toBe(true);
    expect(situationCopy(situation, { confirmedVacant: true, monitored: true, autoNoShowRelease: false }).description).toContain('stays reserved');
  });

  it('does not let an early finish be booked before an administrator confirms it', () => {
    const situation = deriveSituation({
      ...vacant,
      activeBooking: true,
      lifecycle: 'POSSIBLY_FINISHED_EARLY',
    });
    expect(situation).toBe('POSSIBLY_FINISHED_EARLY');
    expect(situationBookable(situation, true)).toBe(false);
  });

  it('separates unexpected occupancy from an overstay', () => {
    expect(deriveSituation({ ...vacant, presence: 'OCCUPIED' })).toBe('OCCUPIED_WITHOUT_BOOKING');
    expect(deriveSituation({ ...vacant, presence: 'OCCUPIED', overstay: true })).toBe('POSSIBLE_OVERSTAY');
    expect(deriveSituation({ ...vacant, presence: 'OCCUPIED', activeBooking: true })).toBe('OCCUPIED');
  });

  it('does not treat a stale reading as confirmed vacancy during a booking', () => {
    expect(
      deriveSituation({
        ...vacant,
        presenceFresh: false,
        presence: 'VACANT',
        activeBooking: true,
        lifecycle: 'POSSIBLE_NO_SHOW',
      }),
    ).toBe('BOOKED');
  });
});

describe('room recommendations', () => {
  it('explains a matching room without promising it stays empty', () => {
    const result = explainRecommendation({
      roomLabel: 'Main Building A-12',
      capacity: 20,
      participants: 4,
      approvalRequired: false,
      availabilityOk: true,
      availabilityReason: null,
      situation: 'AVAILABLE',
      confirmedVacant: true,
      monitored: true,
      autoNoShowRelease: true,
      replacesNoShow: false,
    });
    expect(result.suitable).toBe(true);
    expect(result.reason).toContain('no conflicting reservation');
    expect(result.reason).toContain('does not mean it will stay empty');
  });

  it('keeps a no-show unavailable when automatic release is off', () => {
    const result = explainRecommendation({
      roomLabel: 'Main Building A-12',
      capacity: 20,
      participants: 4,
      approvalRequired: true,
      availabilityOk: false,
      availabilityReason: 'This room is already reserved for the selected time',
      situation: 'POSSIBLE_NO_SHOW',
      confirmedVacant: true,
      monitored: true,
      autoNoShowRelease: false,
      replacesNoShow: false,
    });
    expect(result.suitable).toBe(false);
    expect(result.reason).toContain('stays reserved');
  });

  it('explains that an enabled no-show release happens on submit', () => {
    const result = explainRecommendation({
      roomLabel: 'Main Building A-12',
      capacity: 20,
      participants: 4,
      approvalRequired: false,
      availabilityOk: true,
      availabilityReason: null,
      situation: 'POSSIBLE_NO_SHOW',
      confirmedVacant: true,
      monitored: true,
      autoNoShowRelease: true,
      replacesNoShow: true,
    });
    expect(result.suitable).toBe(true);
    expect(result.reason).toContain('finished when the request is submitted');
  });

  it('does not describe an offline camera as a vacant room', () => {
    const result = explainRecommendation({
      roomLabel: 'Lab 2',
      capacity: 12,
      participants: 8,
      approvalRequired: false,
      availabilityOk: true,
      availabilityReason: null,
      situation: 'DEVICE_OFFLINE',
      confirmedVacant: false,
      monitored: true,
      autoNoShowRelease: false,
      replacesNoShow: false,
    });
    expect(result.reason).toContain('emptiness is not confirmed');
    expect(result.reason).not.toContain('shows the room is empty');
  });
});
