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
  { value: 'FULLY', label: 'Full day' },
  { value: 'PARTIAL', label: 'Time slots' },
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

export function timeOptions() {
  const options: string[] = [];
  for (let minutes = 8 * 60; minutes <= 20 * 60; minutes += 30) {
    options.push(formatMinutes(minutes));
  }
  return options;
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

export function personName(person?: { firstName?: string; lastName?: string } | null) {
  return [person?.firstName, person?.lastName].filter(Boolean).join(' ') || 'User';
}
