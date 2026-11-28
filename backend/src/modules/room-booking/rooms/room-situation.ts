export const ROOM_SITUATIONS = [
  'AVAILABLE',
  'OCCUPIED',
  'BOOKED',
  'BOOKED_BUT_VACANT',
  'POSSIBLE_NO_SHOW',
  'POSSIBLY_FINISHED_EARLY',
  'OCCUPIED_WITHOUT_BOOKING',
  'POSSIBLE_OVERSTAY',
  'DEVICE_OFFLINE',
] as const;

export type RoomSituation = (typeof ROOM_SITUATIONS)[number];

export interface SituationInput {
  monitored: boolean;
  deviceOffline: boolean;
  presence: 'OCCUPIED' | 'VACANT' | 'UNKNOWN';
  presenceFresh: boolean;
  activeBooking: boolean;
  lifecycle: string | null;
  overstay: boolean;
}

export function deriveSituation(input: SituationInput): RoomSituation {
  if (input.monitored && input.deviceOffline) return 'DEVICE_OFFLINE';
  const occupied = input.presenceFresh && input.presence === 'OCCUPIED';
  const vacant = input.presenceFresh && input.presence === 'VACANT';

  if (occupied) {
    if (input.overstay && !input.activeBooking) return 'POSSIBLE_OVERSTAY';
    if (input.activeBooking) return 'OCCUPIED';
    return 'OCCUPIED_WITHOUT_BOOKING';
  }

  if (input.activeBooking) {
    if (!vacant) return 'BOOKED';
    if (input.lifecycle === 'POSSIBLY_FINISHED_EARLY') return 'POSSIBLY_FINISHED_EARLY';
    if (input.lifecycle === 'POSSIBLE_NO_SHOW') return 'POSSIBLE_NO_SHOW';
    return 'BOOKED_BUT_VACANT';
  }

  return 'AVAILABLE';
}

export function situationBookable(situation: RoomSituation, autoNoShowRelease: boolean) {
  if (situation === 'AVAILABLE') return true;
  return situation === 'POSSIBLE_NO_SHOW' && autoNoShowRelease;
}

export function situationCopy(
  situation: RoomSituation,
  options: { confirmedVacant: boolean; monitored: boolean; autoNoShowRelease: boolean },
) {
  switch (situation) {
    case 'AVAILABLE':
      if (options.confirmedVacant) {
        return {
          title: 'Available now',
          description: 'No active reservation, and the camera currently confirms the room is empty.',
          action: 'Book this room',
        };
      }
      if (!options.monitored) {
        return {
          title: 'No reservation now',
          description: 'No active reservation. This room is not monitored, so emptiness is not confirmed.',
          action: 'Book this room',
        };
      }
      return {
        title: 'No reservation now',
        description: 'No active reservation. The latest camera reading is not fresh enough to confirm the room is empty.',
        action: 'Book this room',
      };
    case 'OCCUPIED':
      return {
        title: 'Occupied',
        description: 'A person is currently detected during an active reservation.',
        action: 'Choose another time',
      };
    case 'BOOKED':
      return {
        title: 'Reserved',
        description: 'A reservation is active. Occupancy has not been confirmed, so the room is not treated as empty.',
        action: 'Choose another time',
      };
    case 'BOOKED_BUT_VACANT':
      return {
        title: 'Reserved, not confirmed',
        description: 'The room is reserved. The camera has not confirmed that someone is using it.',
        action: 'Wait, or ask an administrator to review it',
      };
    case 'POSSIBLE_NO_SHOW':
      return options.autoNoShowRelease
        ? {
            title: 'Possible no-show',
            description: 'Nobody has arrived within the no-show period. Submitting another request for this time finishes the empty reservation.',
            action: 'Request this time',
          }
        : {
            title: 'Possible no-show',
            description: 'Nobody has arrived within the no-show period. Automatic release is off, so the room stays reserved until an administrator reviews it.',
            action: 'An administrator may review the reservation',
          };
    case 'POSSIBLY_FINISHED_EARLY':
      return {
        title: 'May have finished early',
        description: 'A person was detected, then the camera confirmed the room stayed empty. An administrator must confirm before the remaining time can be booked.',
        action: 'Administrator confirmation required',
      };
    case 'OCCUPIED_WITHOUT_BOOKING':
      return {
        title: 'Occupied without a booking',
        description: 'A person is detected and no reservation covers this time.',
        action: 'Review the room',
      };
    case 'POSSIBLE_OVERSTAY':
      return {
        title: 'Possible overstay',
        description: 'A person is still detected after the reservation ended.',
        action: 'Review the room',
      };
    case 'DEVICE_OFFLINE':
      return {
        title: 'Camera offline',
        description: 'The monitoring device is unavailable. Missing readings are not treated as an empty room.',
        action: 'Occupancy information is temporarily unavailable',
      };
  }
}

export function explainRecommendation(input: {
  roomLabel: string;
  capacity: number;
  participants: number;
  approvalRequired: boolean;
  availabilityOk: boolean;
  availabilityReason: string | null;
  situation: RoomSituation;
  confirmedVacant: boolean;
  monitored: boolean;
  autoNoShowRelease: boolean;
  replacesNoShow: boolean;
}) {
  if (input.participants > input.capacity) {
    return {
      suitable: false,
      score: 0,
      reason: `${input.roomLabel} seats ${input.capacity}, which is fewer than ${input.participants} participants.`,
    };
  }
  if (!input.availabilityOk) {
    const held =
      input.availabilityReason === 'This room is already reserved for the selected time' &&
      !input.autoNoShowRelease
        ? ' The time stays reserved until an administrator releases it.'
        : '';
    return {
      suitable: false,
      score: 0,
      reason: `${input.roomLabel} is not available for the selected time. ${input.availabilityReason ?? 'It conflicts with another reservation.'}${held}`,
    };
  }

  const spare = input.capacity - input.participants;
  let score = 80 - Math.min(30, spare);
  if (!input.approvalRequired) score += 8;
  if (input.confirmedVacant) score += 6;
  if (input.monitored) score += 4;
  if (input.situation === 'DEVICE_OFFLINE') score -= 12;
  if (input.replacesNoShow) score -= 4;

  const notes = [
    input.replacesNoShow
      ? 'An empty reservation overlaps this time and will be finished when the request is submitted, because automatic no-show release is on.'
      : '',
    input.confirmedVacant
      ? 'The latest camera reading shows the room is empty now. That does not mean it will stay empty until the requested time.'
      : input.situation === 'DEVICE_OFFLINE'
        ? 'The camera is offline, so emptiness is not confirmed.'
        : !input.monitored
          ? 'This room is not monitored, so emptiness is not confirmed.'
          : 'A current empty reading is not available, so emptiness is not confirmed.',
    input.approvalRequired
      ? 'An administrator must approve the request.'
      : 'The request does not need administrator approval.',
  ].filter(Boolean);

  return {
    suitable: true,
    score,
    reason: `${input.roomLabel} is recommended because it seats ${input.capacity} and has no conflicting reservation for the selected time. ${notes.join(' ')}`,
  };
}
