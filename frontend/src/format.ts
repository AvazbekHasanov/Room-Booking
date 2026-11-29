export interface SessionUser {
  id: number;
  firstName: string;
  lastName: string;
  email: string;
  userType: 'ADMIN' | 'STAFF' | 'STUDENT' | 'GUEST';
  state: number;
  permissions: string[];
}

export const roomTypeOptions = [
  { value: 'SEMINAR', label: 'Seminar' },
  { value: 'LECTURE_HALL', label: 'Lecture hall' },
  { value: 'COMPUTER_LAB', label: 'Computer lab' },
  { value: 'CONFERENCE_ROOM', label: 'Conference room' },
  { value: 'AUDITORIUM', label: 'Auditorium' },
  { value: 'EXAMINATION_ROOM', label: 'Examination room' },
  { value: 'MEETING_ROOM', label: 'Meeting room' },
  { value: 'OTHER', label: 'Other' },
];

export const bookingTypeOptions = [
  { value: 'FULLY', label: 'Whole room' },
  { value: 'PARTIAL', label: 'Shared seats' },
];

export const approvalOptions = [
  { value: 'REQUIRED', label: 'Approval required' },
  { value: 'NOT_REQUIRED', label: 'Automatic approval' },
];

export const statusOptions = [
  { value: 'UNDER_REVIEW', label: 'Under review' },
  { value: 'APPROVED', label: 'Approved' },
  { value: 'REJECTED', label: 'Rejected' },
  { value: 'CANCELED', label: 'Canceled' },
];

const labels = (options: { value: string; label: string }[]) =>
  Object.fromEntries(options.map((option) => [option.value, option.label]));

export const roomTypeLabel = labels(roomTypeOptions);
export const bookingTypeLabel = labels(bookingTypeOptions);
export const approvalLabel = labels(approvalOptions);
export const statusLabel = labels(statusOptions);

export const occupancyStatusLabel: Record<string, string> = {
  OCCUPIED: 'Occupied',
  VACANT: 'Vacant',
  UNKNOWN: 'Unknown',
  DEVICE_OFFLINE: 'Device offline',
  CAMERA_OFFLINE: 'Camera offline',
};

export function occupancySourceLabel(source?: string | null, modelName?: string | null) {
  if (source === 'MACBOOK_CAMERA') return `MacBook camera · ${modelName || 'YOLO'}`;
  if (source === 'SIMULATOR') return 'Simulator · synthetic signal';
  if (source === 'REAL_DEVICE') return 'Device';
  return '';
}

export const occupancyClassLabel: Record<string, string> = {
  OCCUPIED_WITH_BOOKING: 'Occupied, booking active',
  OCCUPIED_WITHOUT_BOOKING: 'Occupied, no booking',
  OCCUPIED_BEFORE_BOOKING: 'Occupied before booking',
  OCCUPIED_AFTER_BOOKING: 'Occupied after booking',
  BOOKED_BUT_VACANT: 'Booked, nobody detected',
  VACANT: 'Vacant',
  WITH_ACTIVE_BOOKING: 'Active booking',
  WITHOUT_BOOKING: 'No booking',
  BEFORE_BOOKING: 'Before booking',
  AFTER_BOOKING: 'After booking',
};

export const situationLabel: Record<string, string> = {
  AVAILABLE: 'Available now',
  OCCUPIED: 'Occupied',
  BOOKED: 'Reserved',
  BOOKED_BUT_VACANT: 'Reserved, not confirmed',
  POSSIBLE_NO_SHOW: 'Possible no-show',
  POSSIBLY_FINISHED_EARLY: 'May have finished early',
  OCCUPIED_WITHOUT_BOOKING: 'Occupied, no booking',
  POSSIBLE_OVERSTAY: 'Possible overstay',
  DEVICE_OFFLINE: 'Camera offline',
};

export const permissionHelp: Record<string, string> = {
  ROOM_VIEW: 'See the room catalog.',
  ROOM_CREATE: 'Add rooms.',
  ROOM_UPDATE: 'Edit rooms.',
  ROOM_DELETE: 'Deactivate rooms.',
  BOOKING_CREATE: 'Request a room.',
  BOOKING_VIEW: 'See every booking, not only their own.',
  BOOKING_APPROVE: 'Approve booking requests.',
  BOOKING_REJECT: 'Reject booking requests.',
  BOOKING_MANAGE: 'Cancel bookings and confirm an early finish.',
  USER_MANAGE: 'Manage accounts and these permissions.',
  OCCUPANCY_VIEW: 'See camera occupancy, no-shows, and early finishes.',
  OCCUPANCY_MANAGE: 'Change occupancy rules and camera monitoring.',
};

export const alertTypeLabel: Record<string, string> = {
  POSSIBLE_NO_SHOW: 'Possible no-show',
  OCCUPIED_WITHOUT_BOOKING: 'Occupied without booking',
  POSSIBLE_OVERSTAY: 'Possible overstay',
  DEVICE_OFFLINE: 'Device offline',
};

export function statusSeverity(status: string) {
  if (status === 'APPROVED') return 'success';
  if (status === 'UNDER_REVIEW') return 'warn';
  if (status === 'REJECTED') return 'danger';
  return 'secondary';
}

export function roomName(room: { building?: string | null; roomNumber?: string | null }) {
  return [room.building, room.roomNumber].filter(Boolean).join(' · ');
}

export function toIsoDate(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function parseIsoDate(value: string) {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year, month - 1, day);
}

export function addDays(value: string, days: number) {
  const date = parseIsoDate(value);
  date.setDate(date.getDate() + days);
  return toIsoDate(date);
}

export function formatLongDate(value: string) {
  return parseIsoDate(value).toLocaleDateString(undefined, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

export const bookingDayStart = 5 * 60;
export const bookingDayEnd = 22 * 60;
export const bookingSlotMinutes = 15;

export function timeOptions() {
  const options: string[] = [];
  for (let minutes = bookingDayStart; minutes <= bookingDayEnd; minutes += bookingSlotMinutes) {
    options.push(formatMinutes(minutes));
  }
  return options;
}

export function bookingHourLabels() {
  const labels: string[] = [];
  for (let minutes = bookingDayStart; minutes < bookingDayEnd; minutes += 60) {
    labels.push(formatMinutes(minutes).slice(0, 2));
  }
  return labels;
}

export function formatMinutes(total: number) {
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

export function toMinutes(value: string) {
  const [hours, minutes] = value.split(':').map(Number);
  return hours * 60 + minutes;
}

export function peopleInBooking(booking: { participantsCount?: number | null }) {
  if (booking.participantsCount == null) return 1;
  return Math.max(0, Number(booking.participantsCount));
}

export function peakOccupied(
  bookings: { startHour: string; endHour: string; participantsCount?: number | null }[],
  startHour: string,
  endHour: string,
) {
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

export function occupiedAt(
  bookings: { startHour: string; endHour: string; participantsCount?: number | null }[],
  minute: number,
) {
  return bookings.reduce((sum, booking) => {
    const begin = toMinutes(booking.startHour);
    const finish = toMinutes(booking.endHour);
    if (begin <= minute && minute < finish) return sum + peopleInBooking(booking);
    return sum;
  }, 0);
}

export function personName(person?: { firstName?: string; lastName?: string } | null) {
  return [person?.firstName, person?.lastName].filter(Boolean).join(' ') || 'User';
}
