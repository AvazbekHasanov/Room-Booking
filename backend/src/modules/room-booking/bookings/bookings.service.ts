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
import { RoomsRepository } from '../rooms/rooms.repository';
import { AttachmentsService, UploadedAttachment } from './attachments.service';
import { evaluateAvailability, isValidTime } from './booking-rules';
import { BookingsRepository, BookingRecord } from './bookings.repository';
import {
  BookingListQueryDto,
  CancelBookingDto,
  CreateBookingDto,
  RejectBookingDto,
} from './bookings.dto';

@Injectable()
export class BookingsService {
  constructor(
    @Inject('PG_DB') private readonly db: IDatabase<any>,
    private readonly bookingsRepository: BookingsRepository,
    private readonly roomsRepository: RoomsRepository,
    private readonly attachmentsService: AttachmentsService,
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
      limit: query.limit ?? 50,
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
