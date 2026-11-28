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
import { BookingsService } from '../bookings/bookings.service';
import { evaluateAvailability, intervalsOverlap, isValidTime, toMinutes } from '../bookings/booking-rules';
import { OccupancyRepository } from '../occupancy/occupancy.repository';
import { OccupancySettings } from '../occupancy/occupancy-rules';
import { RoomsRepository } from './rooms.repository';
import {
  deriveSituation,
  explainRecommendation,
  situationBookable,
  situationCopy,
} from './room-situation';
import {
  AvailabilityQueryDto,
  CreateRoomDto,
  RecommendQueryDto,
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
    private readonly bookingsService: BookingsService,
    private readonly occupancyRepository: OccupancyRepository,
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
      limit: query.limit ?? 10,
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
          capacity: dto.capacity,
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
        capacity: dto.capacity ?? existing.capacity,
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
    await this.bookingsService.refreshLifecycles();
    const settings = await this.occupancyRepository.settings();
    const result = await this.roomsRepository.timetable({
      date,
      search: query.search || undefined,
      building: query.building || undefined,
      roomType: query.roomType,
      bookingType: query.bookingType,
      roomId: query.roomId,
      limit: query.limit ?? 10,
      offset: query.offset ?? 0,
    });
    return {
      date,
      autoNoShowReleaseEnabled: settings.autoNoShowReleaseEnabled,
      noShowGraceMinutes: settings.noShowGraceMinutes,
      earlyFinishVacancyMinutes: settings.earlyFinishVacancyMinutes,
      total: result.total,
      rooms: result.rows.map(({ room, bookings }) => ({
        ...room,
        bookings: bookings.map((booking) => {
          const sensitive = this.canSeeSensitive(user, booking.userId);
          return {
            id: booking.id,
            startHour: booking.startHour,
            endHour: booking.endHour,
            status: booking.status,
            own: booking.userId === user.id,
            description: sensitive ? booking.description : null,
            participantsCount: booking.participantsCount,
            occupancyLifecycle: booking.occupancyLifecycle,
            released: booking.released,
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
      participantsCount: query.participantsCount ?? 1,
      capacity: room.capacity,
    });
    return {
      available: decision.ok,
      reason: decision.ok === false ? decision.reason : null,
    };
  }

  async assistant(user: AuthUser) {
    const settings = await this.occupancyRepository.settings();
    const rows = await this.roomsRepository.assistantBoard();
    const sensitive = hasPermission(
      user,
      RoomPermission.OCCUPANCY_VIEW,
      RoomPermission.OCCUPANCY_MANAGE,
    );
    return {
      autoNoShowReleaseEnabled: settings.autoNoShowReleaseEnabled,
      noShowGraceMinutes: settings.noShowGraceMinutes,
      earlyFinishVacancyMinutes: settings.earlyFinishVacancyMinutes,
      rooms: rows.map((row) => this.presentAssistant(row, settings, sensitive)),
    };
  }

  async recommend(query: RecommendQueryDto, user: AuthUser) {
    const date = this.calendarDate(query.date);
    const startHour = this.clock(query.startHour);
    const endHour = this.clock(query.endHour);
    if (toMinutes(endHour) <= toMinutes(startHour)) {
      throw new BadRequestException('End time must be later than start time');
    }
    if (await this.bookingsRepository.isPastStart(date, startHour, this.db)) {
      throw new BadRequestException('Bookings must start in the future');
    }
    const settings = await this.occupancyRepository.settings();
    const sensitive = hasPermission(
      user,
      RoomPermission.OCCUPANCY_VIEW,
      RoomPermission.OCCUPANCY_MANAGE,
    );
    const [board, reservations] = await Promise.all([
      this.roomsRepository.assistantBoard(),
      this.roomsRepository.dayReservations(date),
    ]);
    const byRoom = new Map<string, Array<Record<string, any>>>();
    for (const row of reservations) {
      const list = byRoom.get(row.roomId) ?? [];
      list.push(row);
      byRoom.set(row.roomId, list);
    }
    const floor = query.floor?.trim().toLowerCase();
    const rooms = board
      .filter((row) => {
        if (query.building && row.building !== query.building) return false;
        if (query.roomType && row.roomType !== query.roomType) return false;
        if (query.bookingType && row.bookingType !== query.bookingType) return false;
        if (query.approval && (row.bookingApproval || 'REQUIRED') !== query.approval) return false;
        if (floor) {
          const number = String(row.roomNumber ?? '').toLowerCase();
          if (!number.startsWith(floor) && !number.includes(`.${floor}`)) return false;
        }
        return true;
      })
      .map((row) => {
        const live = this.presentAssistant(row, settings, sensitive);
        const day = byRoom.get(row.id) ?? [];
        const replacesNoShow =
          settings.autoNoShowReleaseEnabled &&
          day.some(
            (item) =>
              item.occupancyLifecycle === 'POSSIBLE_NO_SHOW' &&
              intervalsOverlap(startHour, endHour, item.startHour, item.endHour),
          );
        const existing = day
          .filter(
            (item) =>
              !(settings.autoNoShowReleaseEnabled && item.occupancyLifecycle === 'POSSIBLE_NO_SHOW'),
          )
          .map((item) => ({
            startHour: item.startHour as string,
            endHour: item.endHour as string,
            status: item.status as string,
            participantsCount:
              item.participantsCount == null ? null : Number(item.participantsCount),
          }));
        const decision = evaluateAvailability({
          bookingType: row.bookingType,
          existing,
          startHour,
          endHour,
          participantsCount: query.participants,
          capacity: Number(row.capacity),
        });
        const explanation = explainRecommendation({
          roomLabel: [row.building, row.roomNumber].filter(Boolean).join(' '),
          capacity: Number(row.capacity),
          participants: query.participants,
          approvalRequired: (row.bookingApproval || 'REQUIRED') === 'REQUIRED',
          availabilityOk: decision.ok,
          availabilityReason: decision.ok === false ? decision.reason : null,
          situation: live.situation,
          confirmedVacant: live.confirmedVacant,
          monitored: live.monitored,
          autoNoShowRelease: settings.autoNoShowReleaseEnabled,
          replacesNoShow,
        });
        return {
          ...live,
          suitable: explanation.suitable,
          score: explanation.score,
          reason: explanation.reason,
          replacesNoShow,
          requestedTimeFree: decision.ok,
        };
      })
      .sort((a, b) => Number(b.suitable) - Number(a.suitable) || b.score - a.score);
    return {
      date,
      startHour,
      endHour,
      participants: query.participants,
      autoNoShowReleaseEnabled: settings.autoNoShowReleaseEnabled,
      rooms,
    };
  }

  private presentAssistant(row: any, settings: OccupancySettings, sensitive: boolean) {
    const now = Date.now();
    const monitored = Boolean(row.deviceType);
    const heartbeat = row.lastHeartbeat ? new Date(row.lastHeartbeat).getTime() : 0;
    const stale = !heartbeat || now - heartbeat > settings.heartbeatTimeoutSeconds * 1000;
    const localCamera = row.deviceType === 'LOCAL_CAMERA';
    const deviceOffline =
      monitored &&
      (row.connectionStatus === 'OFFLINE' ||
        row.connectionStatus === 'CAMERA_OFFLINE' ||
        (localCamera && row.monitoringEnabled && stale) ||
        (localCamera && !row.monitoringEnabled) ||
        (!localCamera && stale));
    const detectedAt = row.detectedAt ? new Date(row.detectedAt).getTime() : 0;
    const gap = Math.max(settings.heartbeatTimeoutSeconds, settings.periodicIntervalSeconds) * 1000;
    const presence =
      row.occupancyStatus === 'OCCUPIED' || row.occupancyStatus === 'VACANT'
        ? row.occupancyStatus
        : 'UNKNOWN';
    const presenceFresh = !deviceOffline && detectedAt > 0 && now - detectedAt <= gap;
    const recentEnded = row.recentEndedAt ? new Date(row.recentEndedAt).getTime() : 0;
    const overstay =
      recentEnded > 0 && now - recentEnded <= settings.overstayGraceMinutes * 60_000;
    const situation = deriveSituation({
      monitored,
      deviceOffline,
      presence,
      presenceFresh,
      activeBooking: Boolean(row.bookingId),
      lifecycle: row.lifecycle ?? null,
      overstay,
    });
    const confirmedVacant = !deviceOffline && presenceFresh && presence === 'VACANT';
    const copy = situationCopy(situation, {
      confirmedVacant,
      monitored,
      autoNoShowRelease: settings.autoNoShowReleaseEnabled,
    });
    return {
      id: row.id as string,
      building: row.building ?? '',
      roomNumber: row.roomNumber ?? '',
      roomType: row.roomType,
      bookingType: row.bookingType,
      capacity: Number(row.capacity),
      bookingApproval: row.bookingApproval || 'REQUIRED',
      description: row.description ?? null,
      situation,
      title: copy.title,
      situationText: copy.description,
      action: copy.action,
      bookableNow: situationBookable(situation, settings.autoNoShowReleaseEnabled),
      confirmedVacant,
      monitored,
      booking: row.bookingId
        ? {
            id: row.bookingId,
            startHour: row.bookingStart,
            endHour: row.bookingEnd,
            lifecycle: row.lifecycle,
            vacantMinutes: sensitive && row.vacantMinutes != null ? Number(row.vacantMinutes) : null,
          }
        : null,
      nextReservation: row.nextStart ? { startHour: row.nextStart, endHour: row.nextEnd } : null,
      lastDetectedAt: sensitive && row.detectedAt ? row.detectedAt : null,
      vacantMinutes: sensitive && row.vacantMinutes != null ? Number(row.vacantMinutes) : null,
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
