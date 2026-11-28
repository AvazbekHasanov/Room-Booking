import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { IDatabase } from 'pg-promise';
import { Response } from 'express';
import {
  AuthUser,
  BOOKING_REVIEW_PERMISSIONS,
  hasPermission,
  RoomPermission,
} from '../permissions';
import { OccupancyRepository } from '../occupancy/occupancy.repository';
import { RoomsRepository } from '../rooms/rooms.repository';
import { AttachmentsService, UploadedAttachment } from './attachments.service';
import { assessBooking } from './booking-lifecycle';
import { evaluateAvailability, isValidTime } from './booking-rules';
import { BookingsRepository, BookingRecord } from './bookings.repository';
import {
  BookingListQueryDto,
  CancelBookingDto,
  CreateBookingDto,
  FinishBookingDto,
  RejectBookingDto,
} from './bookings.dto';

@Injectable()
export class BookingsService {
  constructor(
    @Inject('PG_DB') private readonly db: IDatabase<any>,
    private readonly bookingsRepository: BookingsRepository,
    private readonly roomsRepository: RoomsRepository,
    private readonly attachmentsService: AttachmentsService,
    private readonly occupancyRepository: OccupancyRepository,
  ) {}

  mine(query: BookingListQueryDto, user: AuthUser) {
    return this.list({ ...query, userId: user.id }, user);
  }

  async all(query: BookingListQueryDto, user: AuthUser) {
    return this.list(query, user);
  }

  async get(id: string, user: AuthUser) {
    const booking = await this.bookingsRepository.findById(id);
    if (!booking) throw new NotFoundException('Booking not found');
    return this.present(booking, user);
  }

  async create(dto: CreateBookingDto, user: AuthUser, file?: UploadedAttachment) {
    const date = this.calendarDate(dto.date);
    const startHour = this.clock(dto.startHour);
    const endHour = this.clock(dto.endHour);
    let storedPath: string | null = null;
    let committed = false;
    try {
      const id = await this.db.tx(async (t) => {
        const room = await this.roomsRepository.lockById(dto.roomId, t);
        if (!room || room.state !== 1) {
          throw new BadRequestException('Room is not available');
        }
        if (await this.bookingsRepository.isPastStart(date, startHour, t)) {
          throw new BadRequestException('Bookings must start in the future');
        }
        await this.releaseNoShows(room.id, date, startHour, endHour, user.id, t);
        const existing = await this.bookingsRepository.blocking(
          room.id,
          date,
          null,
          t,
        );
        const decision = evaluateAvailability({
          bookingType: room.bookingType,
          existing,
          startHour,
          endHour,
          participantsCount: dto.participantsCount,
          capacity: room.capacity,
        });
        if (decision.ok === false) throw new ConflictException(decision.reason);

        let attachmentId: string | null = null;
        if (file) {
          const saved = await this.attachmentsService.save(file, user.id, t);
          storedPath = saved.absolutePath;
          attachmentId = saved.id;
        }
        const status =
          room.bookingApproval === 'NOT_REQUIRED' ? 'APPROVED' : 'UNDER_REVIEW';
        return this.bookingsRepository.insert(
          {
            actorId: user.id,
            roomId: room.id,
            userId: user.id,
            date,
            startHour,
            endHour,
            status,
            description: dto.description.trim(),
            participantsCount: dto.participantsCount,
            attachmentId,
          },
          t,
        );
      });
      committed = true;
      const booking = await this.bookingsRepository.findById(id);
      if (!booking) throw new NotFoundException('Booking not found');
      return this.present(booking, user);
    } catch (error) {
      if (!committed) await this.attachmentsService.discard(storedPath);
      throw error;
    }
  }

  async approve(id: string, user: AuthUser) {
    await this.db.tx(async (t) => {
      const peek = await t.oneOrNone(
        `SELECT room_id AS "roomId" FROM room_bookings WHERE id = $1 AND state = 1`,
        [id],
      );
      if (!peek) throw new NotFoundException('Booking not found');
      const room = await this.roomsRepository.lockById(peek.roomId, t);
      const booking = await this.bookingsRepository.lockBooking(id, t);
      if (!booking || Number(booking.state) !== 1) {
        throw new NotFoundException('Booking not found');
      }
      if (booking.status !== 'UNDER_REVIEW') {
        throw new BadRequestException('Only requests under review can be approved');
      }
      if (Number(booking.userId) === user.id && user.userType !== 'ADMIN') {
        throw new ForbiddenException('You cannot approve your own booking');
      }
      if (!room || room.state !== 1) {
        throw new BadRequestException('Room is not available');
      }
      const existing = await this.bookingsRepository.blocking(
        room.id,
        booking.date,
        booking.id,
        t,
      );
      const decision = evaluateAvailability({
        bookingType: room.bookingType,
        existing,
        startHour: booking.startHour,
        endHour: booking.endHour,
        participantsCount: Number(booking.participantsCount ?? 1),
        capacity: room.capacity,
      });
      if (decision.ok === false) throw new ConflictException(decision.reason);
      const updated = await this.bookingsRepository.approve(id, user.id, t);
      if (!updated) {
        throw new ConflictException('Booking status changed while it was being reviewed');
      }
    });
    return this.get(id, user);
  }

  async reject(id: string, dto: RejectBookingDto, user: AuthUser) {
    await this.db.tx(async (t) => {
      const booking = await this.bookingsRepository.lockBooking(id, t);
      if (!booking || Number(booking.state) !== 1) {
        throw new NotFoundException('Booking not found');
      }
      if (booking.status !== 'UNDER_REVIEW') {
        throw new BadRequestException('Only requests under review can be rejected');
      }
      if (Number(booking.userId) === user.id && user.userType !== 'ADMIN') {
        throw new ForbiddenException('You cannot reject your own booking');
      }
      const updated = await this.bookingsRepository.reject(
        id,
        user.id,
        dto.rejectedNote.trim(),
        t,
      );
      if (!updated) {
        throw new ConflictException('Booking status changed while it was being reviewed');
      }
    });
    return this.get(id, user);
  }

  async cancel(id: string, dto: CancelBookingDto, user: AuthUser) {
    const current = await this.bookingsRepository.findById(id);
    if (!current) throw new NotFoundException('Booking not found');
    const owner = current.userId === user.id;
    if (!owner && !hasPermission(user, RoomPermission.BOOKING_MANAGE)) {
      throw new ForbiddenException('You cannot cancel this booking');
    }
    await this.db.tx(async (t) => {
      const booking = await this.bookingsRepository.lockBooking(id, t);
      if (!booking || Number(booking.state) !== 1) {
        throw new NotFoundException('Booking not found');
      }
      const updated = await this.bookingsRepository.cancel(
        id,
        user.id,
        dto.cancellationNote?.trim() || null,
        t,
      );
      if (!updated) {
        throw new BadRequestException('This booking can no longer be canceled');
      }
    });
    return this.get(id, user);
  }

  async finish(id: string, dto: FinishBookingDto, user: AuthUser, early: boolean) {
    if (!hasPermission(user, RoomPermission.BOOKING_MANAGE) && user.userType !== 'ADMIN') {
      throw new ForbiddenException('Only an administrator can finish a booking');
    }
    await this.db.tx(async (t) => {
      const booking = await this.bookingsRepository.lockBooking(id, t);
      if (!booking || Number(booking.state) !== 1) throw new NotFoundException('Booking not found');
      if (booking.status !== 'APPROVED') {
        throw new BadRequestException('Only an approved booking can be finished');
      }
      const bounds = (await t.one(
        `
          SELECT (date + start_hour) AT TIME ZONE current_setting('TIMEZONE') AS "startAt",
                 (date + end_hour) AT TIME ZONE current_setting('TIMEZONE') AS "endAt"
          FROM room_bookings
          WHERE id = $1
        `,
        [id],
      )) as { startAt: Date; endAt: Date };
      const now = new Date();
      if (now < new Date(bounds.startAt)) {
        throw new BadRequestException('This booking has not started');
      }
      const settings = await this.occupancyRepository.settings(t);
      const assessment = await this.assess(
        booking.roomId,
        new Date(bounds.startAt).getTime(),
        new Date(bounds.endAt).getTime(),
        settings,
        now.getTime(),
        t,
      );
      if (!assessment?.suggestEarlyFinish) {
        throw new BadRequestException(
          assessment?.current === 'OCCUPIED'
            ? 'A person is in the room, so this booking stays open'
            : 'The room has not stayed empty long enough to finish this booking',
        );
      }
      const earlyFinish = early || now < new Date(bounds.endAt);
      const updated = await this.bookingsRepository.finish(
        {
          id,
          actorId: user.id,
          reason: earlyFinish ? 'ADMIN_CONFIRMED_EARLY_FINISH' : 'ADMIN_MANUAL_FINISH',
          note: dto.note?.trim() || null,
          at: now,
          lifecycle: earlyFinish ? 'FINISHED_EARLY' : 'COMPLETED',
        },
        t,
      );
      if (!updated) throw new ConflictException('This booking was already finished');
    });
    return this.get(id, user);
  }

  async refreshLifecycles() {
    const settings = await this.occupancyRepository.settings();
    const bookings = await this.bookingsRepository.unfinishedApproved();
    const now = Date.now();
    for (const booking of bookings) {
      const start = new Date(booking.startAt).getTime();
      const end = new Date(booking.endAt).getTime();
      if (now >= end) {
        await this.bookingsRepository.finish(
          {
            id: booking.id,
            actorId: null,
            reason: 'NORMAL_COMPLETION',
            note: null,
            at: new Date(booking.endAt),
            lifecycle: 'COMPLETED',
          },
          this.db,
        );
        continue;
      }
      const assessment = await this.assess(booking.roomId, start, end, settings, now);
      if (!assessment) continue;
      if (assessment.current === 'CAMERA_OFFLINE' || assessment.current === 'UNKNOWN') {
        continue;
      }
      let lifecycle = 'ACTIVE';
      if (assessment.suggestEarlyFinish) lifecycle = 'POSSIBLY_FINISHED_EARLY';
      else if (assessment.possibleNoShow) lifecycle = 'POSSIBLE_NO_SHOW';
      await this.bookingsRepository.markObserved(
        {
          id: booking.id,
          lifecycle,
          vacantSince: assessment.vacantSince == null ? null : new Date(assessment.vacantSince),
          confirmedVacantMinutes: assessment.vacantMinutes,
          actualStartedAt: assessment.firstPersonAt == null ? null : new Date(assessment.firstPersonAt),
        },
        this.db,
      );
    }
  }

  async download(id: string, user: AuthUser, res: Response) {
    const booking = await this.bookingsRepository.findById(id);
    if (!booking) throw new NotFoundException('Booking not found');
    if (!this.canSeeSensitive(user, booking) || !booking.attachmentId) {
      throw new NotFoundException('Attachment not found');
    }
    const file = await this.bookingsRepository.attachmentPath(booking.attachmentId);
    if (!file) throw new NotFoundException('Attachment not found');
    this.attachmentsService.stream(file, res);
  }

  private async list(
    query: BookingListQueryDto & { userId?: number },
    user: AuthUser,
  ) {
    const result = await this.bookingsRepository.list({
      userId: query.userId,
      status: query.status,
      roomId: query.roomId,
      dateFrom: query.dateFrom ? this.calendarDate(query.dateFrom) : undefined,
      dateTo: query.dateTo ? this.calendarDate(query.dateTo) : undefined,
      search: query.search || undefined,
      occupancyLifecycle: query.occupancyLifecycle,
      limit: query.limit ?? 10,
      offset: query.offset ?? 0,
    });
    return {
      total: result.total,
      items: result.items.map((item) => this.present(item, user)),
    };
  }

  private present(booking: BookingRecord, user: AuthUser) {
    const sensitive = this.canSeeSensitive(user, booking);
    return {
      id: booking.id,
      roomId: booking.roomId,
      date: booking.date,
      startHour: booking.startHour,
      endHour: booking.endHour,
      status: booking.status,
      own: booking.userId === user.id,
      participantsCount: sensitive ? booking.participantsCount : null,
      description: sensitive ? booking.description : null,
      cancellationNote: sensitive ? booking.cancellationNote : null,
      rejectedNote: sensitive ? booking.rejectedNote : null,
      hasAttachment: Boolean(booking.attachmentId),
      attachment:
        sensitive && booking.attachmentId
          ? {
              id: booking.attachmentId,
              originalName: booking.attachmentName,
              contentType: booking.attachmentContentType,
              size: booking.attachmentSize,
            }
          : null,
      createdAt: booking.createdAt,
      occupancyLifecycle: booking.occupancyLifecycle,
      finishReason: booking.finishReason,
      finishNote: booking.finishNote,
      actualStartedAt: booking.actualStartedAt,
      actualFinishedAt: booking.actualFinishedAt,
      finishDifferenceMinutes: booking.finishDifferenceMinutes,
      actualDurationMinutes: booking.actualDurationMinutes,
      confirmedVacantMinutes: booking.confirmedVacantMinutes,
      lastPersonAt: sensitive ? booking.lastPersonAt : null,
      lastPersonConfidence: sensitive ? booking.lastPersonConfidence : null,
      room: {
        id: booking.roomId,
        building: booking.building,
        roomNumber: booking.roomNumber,
        roomType: booking.roomType,
        bookingType: booking.bookingType,
        bookingApproval: booking.bookingApproval,
        state: booking.roomState,
      },
      user: sensitive
        ? {
            id: booking.userId,
            firstName: booking.firstName,
            lastName: booking.lastName,
            email: booking.email,
          }
        : null,
    };
  }

  private canSeeSensitive(user: AuthUser, booking: BookingRecord) {
    return (
      booking.userId === user.id ||
      hasPermission(user, ...BOOKING_REVIEW_PERMISSIONS)
    );
  }

  private async releaseNoShows(
    roomId: string,
    date: string,
    startHour: string,
    endHour: string,
    actorId: number,
    conn: Parameters<BookingsRepository['overlappingApproved']>[4],
  ) {
    const settings = await this.occupancyRepository.settings(conn);
    if (!settings.autoNoShowReleaseEnabled) return;
    const rows = await this.bookingsRepository.overlappingApproved(roomId, date, startHour, endHour, conn);
    const now = Date.now();
    for (const row of rows) {
      const assessment = await this.assess(
        row.roomId,
        new Date(row.startAt).getTime(),
        new Date(row.endAt).getTime(),
        settings,
        now,
        conn,
      );
      if (!assessment?.possibleNoShow) continue;
      await this.bookingsRepository.finish(
        {
          id: row.id,
          actorId,
          reason: 'AUTO_RELEASE_NO_SHOW',
          note: 'Released because nobody was detected and another reservation was requested.',
          at: new Date(),
          lifecycle: 'AUTO_RELEASED',
        },
        conn,
      );
    }
  }

  private async assess(
    roomId: string,
    start: number,
    end: number,
    settings: Awaited<ReturnType<OccupancyRepository['settings']>>,
    now: number,
    conn: Parameters<OccupancyRepository['roomEvents']>[3] = this.db,
  ) {
    const camera = await this.occupancyRepository.cameraSnapshot(roomId, conn);
    const events = await this.occupancyRepository.roomEvents(
      roomId,
      new Date(start - settings.earlyArrivalMinutes * 60_000),
      new Date(Math.min(now, end)),
      conn,
    );
    const online =
      Boolean(camera) &&
      camera?.connectionStatus === 'ONLINE' &&
      (camera.deviceType !== 'LOCAL_CAMERA' || camera.monitoringEnabled);
    return assessBooking({
      now,
      start,
      end,
      earlyArrivalMs: settings.earlyArrivalMinutes * 60_000,
      events: events.map((event) => ({
        at: new Date(event.detectedAt).getTime(),
        status: event.occupancyStatus,
        confidence: event.confidence == null ? null : Number(event.confidence),
      })),
      cameraOnline: online,
      lastHeartbeatAt: camera?.lastHeartbeat ? new Date(camera.lastHeartbeat).getTime() : null,
      heartbeatTimeoutMs: settings.heartbeatTimeoutSeconds * 1000,
      maxEventGapMs: Math.max(settings.heartbeatTimeoutSeconds, settings.periodicIntervalSeconds) * 1000,
      vacancyThresholdMs: settings.earlyFinishVacancyMinutes * 60_000,
      noShowThresholdMs: settings.noShowGraceMinutes * 60_000,
      earlyFinishAlertsEnabled: settings.earlyFinishAlertsEnabled,
    });
  }

  private calendarDate(value: string) {
    const date = value.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new BadRequestException('Date must use YYYY-MM-DD');
    }
    return date;
  }

  private clock(value: string) {
    if (!isValidTime(value)) {
      throw new BadRequestException('Time must use HH:mm');
    }
    const start = value.slice(0, 5);
    return start;
  }
}
