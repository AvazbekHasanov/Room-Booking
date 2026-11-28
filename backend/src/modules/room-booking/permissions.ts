export const ROOM_PERMISSIONS = [
  { code: 'ROOM_VIEW', name: 'View rooms' },
  { code: 'ROOM_CREATE', name: 'Create rooms' },
  { code: 'ROOM_UPDATE', name: 'Update rooms' },
  { code: 'ROOM_DELETE', name: 'Deactivate rooms' },
  { code: 'BOOKING_CREATE', name: 'Create booking requests' },
  { code: 'BOOKING_VIEW', name: 'View all bookings' },
  { code: 'BOOKING_APPROVE', name: 'Approve booking requests' },
  { code: 'BOOKING_REJECT', name: 'Reject booking requests' },
  { code: 'BOOKING_MANAGE', name: 'Manage bookings' },
  { code: 'USER_MANAGE', name: 'Manage users and permissions' },
  { code: 'OCCUPANCY_VIEW', name: 'View room occupancy' },
  { code: 'OCCUPANCY_MANAGE', name: 'Manage occupancy devices' },
] as const;

export const RoomPermission = {
  ROOM_VIEW: 'ROOM_VIEW',
  ROOM_CREATE: 'ROOM_CREATE',
  ROOM_UPDATE: 'ROOM_UPDATE',
  ROOM_DELETE: 'ROOM_DELETE',
  BOOKING_CREATE: 'BOOKING_CREATE',
  BOOKING_VIEW: 'BOOKING_VIEW',
  BOOKING_APPROVE: 'BOOKING_APPROVE',
  BOOKING_REJECT: 'BOOKING_REJECT',
  BOOKING_MANAGE: 'BOOKING_MANAGE',
  USER_MANAGE: 'USER_MANAGE',
  OCCUPANCY_VIEW: 'OCCUPANCY_VIEW',
  OCCUPANCY_MANAGE: 'OCCUPANCY_MANAGE',
} as const;

export type RoomPermissionCode = (typeof ROOM_PERMISSIONS)[number]['code'];

export const ROOM_TYPES = [
  'SEMINAR',
  'LECTURE_HALL',
  'COMPUTER_LAB',
  'CONFERENCE_ROOM',
  'AUDITORIUM',
  'EXAMINATION_ROOM',
  'MEETING_ROOM',
  'OTHER',
] as const;

export const BOOKING_TYPES = ['FULLY', 'PARTIAL'] as const;
export const BOOKING_APPROVALS = ['REQUIRED', 'NOT_REQUIRED'] as const;
export const BOOKING_STATUSES = [
  'UNDER_REVIEW',
  'APPROVED',
  'REJECTED',
  'CANCELED',
] as const;
export const USER_TYPES = ['STUDENT', 'STAFF', 'ADMIN', 'GUEST'] as const;

export const ROOM_READ_PERMISSIONS = [
  RoomPermission.ROOM_VIEW,
  RoomPermission.ROOM_CREATE,
  RoomPermission.ROOM_UPDATE,
  RoomPermission.ROOM_DELETE,
  RoomPermission.BOOKING_CREATE,
  RoomPermission.BOOKING_VIEW,
  RoomPermission.BOOKING_APPROVE,
  RoomPermission.BOOKING_REJECT,
  RoomPermission.BOOKING_MANAGE,
];

export const BOOKING_REVIEW_PERMISSIONS = [
  RoomPermission.BOOKING_VIEW,
  RoomPermission.BOOKING_APPROVE,
  RoomPermission.BOOKING_REJECT,
  RoomPermission.BOOKING_MANAGE,
];

export interface AuthUser {
  id: number;
  email: string;
  firstName: string;
  lastName: string;
  userType: (typeof USER_TYPES)[number];
  state: number;
  permissions: string[];
}

export function hasPermission(user: AuthUser, ...codes: string[]): boolean {
  if (user.userType === 'ADMIN') return true;
  return codes.some((code) => user.permissions.includes(code));
}
