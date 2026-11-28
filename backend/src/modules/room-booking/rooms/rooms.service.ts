import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { IDatabase } from 'pg-promise';
import {
  AuthUser,
  BOOKING_APPROVALS,
  BOOKING_STATUSES,
  BOOKING_TYPES,
  hasPermission,
  ROOM_TYPES,
  RoomPermission,
} from '../permissions';
import { BookingsRepository } from '../bookings/bookings.repository';
import { evaluateAvailability, isValidTime } from '../bookings/booking-rules';
import { RoomsRepository } from './rooms.repository';
import {
  AvailabilityQueryDto,
  CreateRoomDto,
  RoomListQueryDto,
  TimetableQueryDto,
  UpdateRoomDto,
} from './rooms.dto';

@Injectable()
export class RoomsService {
  constructor(
    @Inject('PG_DB') private readonly db: IDatabase<any>,
    private readonly roomsRepository: RoomsRepository,
    private readonly bookingsRepository: BookingsRepository,
  ) {}

  async meta(user: AuthUser) {
    const buildings = await this.roomsRepository.meta(this.canSeeInactive(user));
    return {
      buildings,
      roomTypes: ROOM_TYPES,
      bookingTypes: BOOKING_TYPES,
      bookingApprovals: BOOKING_APPROVALS,
      bookingStatuses: BOOKING_STATUSES,
    };
  }

  list(query: RoomListQueryDto, user: AuthUser) {
    return this.roomsRepository.list({
      search: query.search || undefined,
      building: query.building || undefined,
      roomType: query.roomType,
      bookingType: query.bookingType,
      includeInactive: Boolean(query.includeInactive) && this.canSeeInactive(user),
      limit: query.limit ?? 100,
      offset: query.offset ?? 0,
    });
  }

  async get(id: string, user: AuthUser) {
    const room = await this.roomsRepository.findById(id);
    if (!room) throw new NotFoundException('Room not found');
    if (room.state !== 1 && !this.canSeeInactive(user)) {
      throw new NotFoundException('Room not found');
    }
    return room;
  }

  async create(dto: CreateRoomDto, user: AuthUser) {
    const id = await this.db.tx(async (t) => {
      await t.one(`SELECT pg_advisory_xact_lock(hashtext($1)::bigint) AS locked`, [
        this.roomKey(dto.building, dto.roomNumber),
      ]);
      const duplicate = await this.roomsRepository.findDuplicate(
        dto.building,
        dto.roomNumber,
        null,
        t,
      );
      if (duplicate) {
        throw new ConflictException('An active room with this number already exists in the building');
      }
      return this.roomsRepository.insert(
        {
          building: dto.building,
          roomNumber: dto.roomNumber,
          roomType: dto.roomType,
          bookingType: dto.bookingType,
          description: dto.description?.trim() || null,
          bookingApproval: dto.bookingApproval,
          actorId: user.id,
        },
        t,
      );
    });
    return this.roomsRepository.findById(id);
  }

  async update(id: string, dto: UpdateRoomDto, user: AuthUser) {
    await this.db.tx(async (t) => {
      const current = await this.roomsRepository.lockById(id, t);
      if (!current) throw new NotFoundException('Room not found');
      const existing = await this.roomsRepository.findById(id, t);
      if (!existing) throw new NotFoundException('Room not found');
      const next = {
        building: dto.building ?? existing.building,
        roomNumber: dto.roomNumber ?? existing.roomNumber,
        roomType: dto.roomType ?? existing.roomType,
        bookingType: dto.bookingType ?? existing.bookingType,
        description:
          dto.description === undefined
            ? existing.description
            : dto.description?.trim() || null,
        bookingApproval: dto.bookingApproval ?? existing.bookingApproval,
        state: dto.state ?? existing.state,
      };
      if (!next.bookingApproval) {
        throw new BadRequestException('Booking approval is required');
      }
      await t.one(`SELECT pg_advisory_xact_lock(hashtext($1)::bigint) AS locked`, [
        this.roomKey(next.building, next.roomNumber),
      ]);
      if (next.state === 1) {
        const duplicate = await this.roomsRepository.findDuplicate(
          next.building,
          next.roomNumber,
          id,
          t,
        );
        if (duplicate) {
          throw new ConflictException(
            'An active room with this number already exists in the building',
          );
        }
      }
      await this.roomsRepository.update(
        id,
        { ...next, bookingApproval: next.bookingApproval, actorId: user.id },
        t,
      );
    });
    return this.roomsRepository.findById(id);
  }

  async remove(id: string, user: AuthUser) {
    return this.update(id, { state: 0 }, user);
  }

  async timetable(query: TimetableQueryDto, user: AuthUser) {
    const date = this.calendarDate(query.date);
    const rows = await this.roomsRepository.timetable({
      date,
      search: query.search || undefined,
      building: query.building || undefined,
      roomType: query.roomType,
      bookingType: query.bookingType,
    });
    return {
      date,
      rooms: rows.map(({ room, bookings }) => ({
        ...room,
        reservedForDate: room.bookingType === 'FULLY' && bookings.length > 0,
        bookings: bookings.map((booking) => {
          const sensitive = this.canSeeSensitive(user, booking.userId);
          return {
            id: booking.id,
            startHour: booking.startHour,
            endHour: booking.endHour,
            status: booking.status,
            own: booking.userId === user.id,
            description: sensitive ? booking.description : null,
            participantsCount: sensitive ? booking.participantsCount : null,
            user: sensitive
              ? { firstName: booking.firstName, lastName: booking.lastName }
              : null,
          };
        }),
      })),
    };
  }

  async availability(query: AvailabilityQueryDto) {
    const date = this.calendarDate(query.date);
    const startHour = this.clock(query.startHour);
    const endHour = this.clock(query.endHour);
    const room = await this.roomsRepository.findById(query.roomId);
    if (!room || room.state !== 1) {
      return { available: false, reason: 'Room is not available' };
    }
    if (await this.bookingsRepository.isPastStart(date, startHour, this.db)) {
      return { available: false, reason: 'Bookings must start in the future' };
    }
    const existing = await this.bookingsRepository.blocking(
      room.id,
      date,
      null,
      this.db,
    );
    const decision = evaluateAvailability({
      bookingType: room.bookingType,
      existing,
      startHour,
      endHour,
    });
    return {
      available: decision.ok,
      reason: decision.ok === false ? decision.reason : null,
    };
  }

  private canSeeInactive(user: AuthUser) {
    return hasPermission(
      user,
      RoomPermission.ROOM_VIEW,
      RoomPermission.ROOM_CREATE,
      RoomPermission.ROOM_UPDATE,
      RoomPermission.ROOM_DELETE,
    );
  }

  private canSeeSensitive(user: AuthUser, ownerId: number) {
    return (
      user.id === ownerId ||
      hasPermission(
        user,
        RoomPermission.BOOKING_VIEW,
        RoomPermission.BOOKING_APPROVE,
        RoomPermission.BOOKING_REJECT,
        RoomPermission.BOOKING_MANAGE,
      )
    );
  }

  private roomKey(building: string, roomNumber: string) {
    return `room:${building.trim().toLowerCase()}:${roomNumber.trim().toLowerCase()}`;
  }

  private calendarDate(value: string) {
    const date = value.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new BadRequestException('Date must use YYYY-MM-DD');
    }
    const [year, month, day] = date.split('-').map(Number);
    const parsed = new Date(Date.UTC(year, month - 1, day));
    if (
      parsed.getUTCFullYear() !== year ||
      parsed.getUTCMonth() !== month - 1 ||
      parsed.getUTCDate() !== day
    ) {
      throw new BadRequestException('Date is not a real calendar day');
    }
    return date;
  }

  private clock(value: string) {
    if (!isValidTime(value)) {
      throw new BadRequestException('Time must use HH:mm');
    }
    return value.slice(0, 5);
  }
}
