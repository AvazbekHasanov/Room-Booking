import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes } from 'crypto';
import { mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import { IDatabase } from 'pg-promise';
import { assessBooking } from '../bookings/booking-lifecycle';
import { RoomsRepository } from '../rooms/rooms.repository';
import {
  buildTimeline,
  classifyPresence,
  OccupancySettings,
  overstayDue,
  ScheduleBooking,
} from './occupancy-rules';
import {
  AgentStatusDto,
  AssignDeviceDto,
  DeviceEventDto,
  MonitoringDto,
  ObjectBatchDto,
  RegisterCameraDto,
  VisitQueryDto,
  SimulatorActionDto,
  UpdateOccupancySettingsDto,
} from './occupancy.dto';
import { OccupancyRepository } from './occupancy.repository';

@Injectable()
export class OccupancyService {
  private ticking = false;

  constructor(
    @Inject('PG_DB') private readonly db: IDatabase<any>,
    private readonly config: ConfigService,
    private readonly roomsRepository: RoomsRepository,
    private readonly occupancyRepository: OccupancyRepository,
  ) {}

  private timeZone() {
    return this.config.get<string>('APP_TIMEZONE') || 'Europe/Vienna';
  }

  async ingest(token: string | undefined, dto: DeviceEventDto) {
    if (!token) throw new UnauthorizedException('Device token missing');
    if (dto.source === 'SIMULATOR' && dto.inferenceMode !== 'SYNTHETIC_SIGNAL') {
      throw new BadRequestException(
        'Simulator events must be marked as synthetic signals, not real inference',
      );
    }
    if (dto.source === 'MACBOOK_CAMERA' && dto.inferenceMode !== 'REAL_AI') {
      throw new BadRequestException('MacBook camera events must come from real YOLO inference');
    }
    if (dto.source === 'MACBOOK_CAMERA' && !dto.modelName) {
      throw new BadRequestException('MacBook camera events must name the detection model');
    }
    if (
      dto.source === 'MACBOOK_CAMERA' &&
      dto.eventType === 'PERSON_DETECTED' &&
      dto.confidence == null
    ) {
      throw new BadRequestException('A person detection needs the model confidence');
    }
    const detectedAt = new Date(dto.detectedAt);
    if (Number.isNaN(detectedAt.getTime())) {
      throw new BadRequestException('Detection time is invalid');
    }
    if (detectedAt.getTime() > Date.now() + 5 * 60_000) {
      throw new BadRequestException('Detection time is too far in the future');
    }
    const tokenHash = createHash('sha256').update(token).digest('hex');
    return this.db.tx(async (t) => {
      const device = await this.occupancyRepository.lockDeviceByHash(tokenHash, t);
      if (!device || Number(device.state) !== 1) {
        throw new UnauthorizedException('Unknown device');
      }
      if (dto.roomId && dto.roomId !== device.roomId) {
        throw new ForbiddenException('This device is not assigned to that room');
      }
      if (dto.source === 'MACBOOK_CAMERA' && device.deviceType !== 'LOCAL_CAMERA') {
        throw new ForbiddenException('This device is not the MacBook camera for that room');
      }
      return this.applyEvent(device, dto, t);
    });
  }

  private async applyEvent(
    device: {
      id: string;
      roomId: string;
      deviceType?: string;
      observationIntervalSeconds?: number | null;
    },
    dto: DeviceEventDto,
    t: any,
  ) {
    const detectedAt = new Date(dto.detectedAt);
    {
      const settings = await this.occupancyRepository.settings(t);
      const bookings = (
        await this.occupancyRepository.bookingsNear(
          device.roomId,
          detectedAt,
          this.timeZone(),
          t,
        )
      ).map((booking) => ({
        id: booking.id,
        startAt: new Date(booking.startAt),
        endAt: new Date(booking.endAt),
      }));
      const personPresent = dto.eventType === 'PERSON_DETECTED';
      const active = bookings.find(
        (booking) => booking.startAt <= detectedAt && detectedAt < booking.endAt,
      );
      const seenDuringActive = personPresent
        ? true
        : active
          ? await this.occupancyRepository.personSeenDuring(
              device.roomId,
              active.startAt,
              active.endAt,
              t,
            )
          : false;
      const classified = classifyPresence({
        personPresent,
        at: detectedAt,
        bookings,
        settings,
        seenDuringActive,
      });
      const latest = await this.occupancyRepository.latestEvent(device.roomId, t);
      const changed =
        !latest || latest.occupancyStatus !== classified.occupancyStatus;
      const late = latest && detectedAt < new Date(latest.detectedAt);
      if (!changed && !late) {
        const elapsed = detectedAt.getTime() - new Date(latest.detectedAt).getTime();
        const intervalSeconds =
          Number(device.observationIntervalSeconds) || settings.periodicIntervalSeconds;
        if (elapsed < intervalSeconds * 1000) {
          return { stored: false, duplicate: false, reason: 'unchanged', event: null };
        }
      }
      const saved = await this.occupancyRepository.insertEvent(
        {
          roomId: device.roomId,
          deviceId: device.id,
          occupancyStatus: classified.occupancyStatus,
          eventType: dto.eventType,
          observationKind: late ? 'LATE' : changed ? 'STATE_CHANGE' : 'PERIODIC',
          confidence: dto.confidence ?? null,
          detectedAt,
          bookingId: classified.bookingId,
          bookingContext: classified.bookingContext,
          classification: classified.classification,
          source: dto.source,
          inferenceMode: dto.inferenceMode,
          modelName: dto.modelName ?? null,
        },
        t,
      );
      if (!saved.duplicate && !late) {
        await this.occupancyRepository.upsertCurrent(
          {
            roomId: device.roomId,
            deviceId: device.id,
            personDetected: personPresent,
            presenceStatus: classified.occupancyStatus,
            source: dto.source,
            observedAt: detectedAt,
            deviceStatus: 'ONLINE',
            bookingContext: classified.bookingContext,
            bookingId: classified.bookingId,
            classification: classified.classification,
          },
          t,
        );
        if (dto.confidence != null) {
          await t.none(
            `UPDATE room_presence_current SET last_confidence = $2 WHERE room_id = $1`,
            [device.roomId, dto.confidence],
          );
        }
        await this.applyAlerts(
          {
            roomId: device.roomId,
            deviceId: device.id,
            classified,
            at: detectedAt,
            bookings,
            settings,
          },
          t,
        );
      }
      return {
        stored: !saved.duplicate,
        duplicate: saved.duplicate,
        event: saved.event,
      };
    }
  }

  async heartbeat(token: string | undefined, deviceId: string) {
    if (!token) throw new UnauthorizedException('Device token missing');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const device = await this.occupancyRepository.lockDeviceByHash(tokenHash, this.db);
    if (!device || device.id !== deviceId || Number(device.state) !== 1) {
      throw new UnauthorizedException('Unknown device');
    }
    await this.occupancyRepository.touchHeartbeat(deviceId);
    await this.occupancyRepository.resolveAlerts(device.roomId, ['DEVICE_OFFLINE'], null);
    return { ok: true };
  }

  async rooms() {
    const settings = await this.occupancyRepository.settings();
    const rows = await this.occupancyRepository.listRooms();
    const now = Date.now();
    return rows.map((row) => this.presentRoom(row, settings, now));
  }

  async history(roomId: string, limit = 10, offset = 0, date?: string) {
    await this.requireRoom(roomId);
    return this.occupancyRepository.history(roomId, limit, offset, date ?? null, this.timeZone());
  }

  async timeline(roomId: string, date: string) {
    const room = await this.requireRoom(roomId);
    const zone = this.timeZone();
    const dayStart = zonedDate(date, zone);
    const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);
    const [{ prior, events }, bookings, device] = await Promise.all([
      this.occupancyRepository.eventsForDay(roomId, dayStart, dayEnd),
      this.occupancyRepository.bookingsForDay(roomId, date, zone),
      this.occupancyRepository.findActiveDevice(roomId),
    ]);
    const settings = await this.occupancyRepository.settings();
    const now = new Date();
    let offlineAt: Date | null = null;
    if (device && date === todayInZone(now, zone)) {
      const heartbeat = device.lastHeartbeat ? new Date(device.lastHeartbeat).getTime() : 0;
      if (!heartbeat || now.getTime() - heartbeat > settings.heartbeatTimeoutSeconds * 1000) {
        offlineAt = new Date((heartbeat || now.getTime()) + settings.heartbeatTimeoutSeconds * 1000);
      }
    }
    const schedule: ScheduleBooking[] = bookings.map((booking) => ({
      id: booking.id,
      startAt: new Date(booking.startAt),
      endAt: new Date(booking.endAt),
    }));
    return {
      date,
      room,
      inferenceNote:
        device?.deviceType === 'LOCAL_CAMERA'
          ? 'Detections come from YOLO running on this MacBook camera. Frames stay on this computer.'
          : 'Older simulator rows are synthetic signals. They are not the output of a person-detection model.',
      bookings: bookings.map((booking) => ({
        id: booking.id,
        startHour: booking.startHour,
        endHour: booking.endHour,
        status: booking.status,
        description: booking.description,
        start: new Date(booking.startAt).toISOString(),
        end: new Date(booking.endAt).toISOString(),
      })),
      events: events.map(serializeEvent),
      slices: buildTimeline({
        dayStart,
        dayEnd,
        now,
        events: events.map(asObservation),
        prior: prior ? asObservation(prior) : null,
        bookings: schedule,
        offlineAt,
      }),
    };
  }

  async dashboard() {
    const monitored = await this.rooms();
    const zone = this.timeZone();
    const now = new Date();
    const dayStart = zonedDate(todayInZone(now, zone), zone);
    const events = await this.occupancyRepository.eventsSince(dayStart);
    const byRoom = new Map<string, typeof events>();
    for (const event of events) {
      const list = byRoom.get(event.roomId) ?? [];
      list.push(event);
      byRoom.set(event.roomId, list);
    }
    const byHour = Array.from({ length: 24 }, (_, hour) => ({ hour, occupiedMinutes: 0 }));
    let occupiedMinutes = 0;
    let knownMinutes = 0;
    let duringBooking = 0;
    let withoutBooking = 0;
    const roomBars: { roomId: string; name: string; occupiedMinutes: number; bookedMinutes: number }[] = [];
    for (const room of monitored) {
      const roomEvents = (byRoom.get(room.id) ?? []).map(asObservation);
      const bookings = await this.occupancyRepository.bookingsForDay(room.id, todayInZone(now, zone), zone);
      const schedule: ScheduleBooking[] = bookings.map((booking) => ({
        id: booking.id,
        startAt: new Date(booking.startAt),
        endAt: new Date(booking.endAt),
      }));
      const slices = buildTimeline({
        dayStart,
        dayEnd: new Date(dayStart.getTime() + 24 * 60 * 60 * 1000),
        now,
        events: roomEvents,
        prior: null,
        bookings: schedule,
        offlineAt: room.displayStatus === 'DEVICE_OFFLINE' ? room.offlineAt : null,
      });
      let roomOccupied = 0;
      for (const slice of slices) {
        const minutes = (new Date(slice.end).getTime() - new Date(slice.start).getTime()) / 60000;
        if (slice.occupancyStatus === 'UNKNOWN') continue;
        knownMinutes += minutes;
        if (slice.occupancyStatus === 'OCCUPIED') {
          occupiedMinutes += minutes;
          roomOccupied += minutes;
          const hour = hourInZone(new Date(slice.start), zone);
          byHour[hour].occupiedMinutes += minutes;
          if (slice.bookingId) duringBooking += minutes;
          else withoutBooking += minutes;
        }
      }
      const bookedMinutes = schedule.reduce((sum, booking) => {
        const start = Math.max(booking.startAt.getTime(), dayStart.getTime());
        const end = Math.min(booking.endAt.getTime(), now.getTime());
        return sum + Math.max(0, end - start) / 60000;
      }, 0);
      roomBars.push({
        roomId: room.id,
        name: room.name,
        occupiedMinutes: Math.round(roomOccupied),
        bookedMinutes: Math.round(bookedMinutes),
      });
    }
    const utilization = knownMinutes > 0 ? Math.round((occupiedMinutes / knownMinutes) * 1000) / 10 : 0;
    return {
      monitoredRooms: monitored.length,
      occupiedRooms: monitored.filter((room) => room.displayStatus === 'OCCUPIED').length,
      vacantRooms: monitored.filter((room) => room.displayStatus === 'VACANT').length,
      unknownRooms: monitored.filter((room) => room.displayStatus === 'UNKNOWN' || room.displayStatus === 'DEVICE_OFFLINE').length,
      occupiedWithoutBooking: monitored.filter((room) => room.classification === 'OCCUPIED_WITHOUT_BOOKING').length,
      bookedButVacant: monitored.filter((room) => room.classification === 'BOOKED_BUT_VACANT').length,
      devicesOnline: monitored.filter((room) => room.device.connectionStatus === 'ONLINE').length,
      devicesOffline: monitored.filter((room) => room.device.connectionStatus !== 'ONLINE').length,
      occupancyHours: Math.round((occupiedMinutes / 60) * 10) / 10,
      utilizationPercent: utilization,
      byHour: byHour.map((item) => ({ ...item, occupiedMinutes: Math.round(item.occupiedMinutes) })),
      byRoom: roomBars,
      bookedVersusOccupied: {
        bookedMinutes: roomBars.reduce((sum, room) => sum + room.bookedMinutes, 0),
        occupiedDuringBooking: Math.round(duringBooking),
        occupiedWithoutBooking: Math.round(withoutBooking),
      },
    };
  }

  async insights(from?: string, to?: string) {
    const today = todayInZone(new Date(), this.timeZone());
    const start = (from || today).slice(0, 10);
    const end = (to || start).slice(0, 10);
    const counts = await this.occupancyRepository.lifecycleSummary(start, end);
    const todayView = start === today && end === today ? await this.dashboard() : null;
    const rooms = (todayView?.byRoom ?? []).map((room) => {
      const measured = room.bookedMinutes > 0;
      const unused = Math.max(0, room.bookedMinutes - room.occupiedMinutes);
      return {
        ...room,
        unusedMinutes: measured ? unused : null,
        explanation: measured
          ? `${room.name} was reserved for ${minutesText(room.bookedMinutes)}. Confirmed camera occupancy today is ${minutesText(room.occupiedMinutes)}, including time outside the reservation. Offline and unknown time is excluded.`
          : `${room.name} has no reserved time in today's measured window.`,
      };
    });
    return {
      from: start,
      to: end,
      measuredToday: Boolean(todayView),
      note: 'Reserved time is compared with confirmed camera occupancy only. A missing camera reading is not counted as empty.',
      counts,
      rooms,
    };
  }

  objects() {
    return this.occupancyRepository.objectActivity();
  }

  alerts(status: string | undefined, limit = 10, offset = 0) {
    return this.occupancyRepository.listAlerts(status, limit, offset);
  }

  resolveAlert(id: string) {
    return this.occupancyRepository.resolveAlert(id).then((row) => {
      if (!row) throw new NotFoundException('Alert not found');
      return row;
    });
  }

  settings() {
    return this.occupancyRepository.settings();
  }

  updateSettings(dto: UpdateOccupancySettingsDto) {
    return this.occupancyRepository.updateSettings(dto);
  }

  async assignDevice(dto: AssignDeviceDto) {
    if (!dto.roomId) throw new BadRequestException('Room is required');
    const room = await this.requireRoom(dto.roomId);
    const existing = await this.occupancyRepository.findActiveDevice(room.id);
    if (existing) {
      return {
        id: existing.id,
        roomId: existing.roomId,
        name: existing.name,
        tokenPrefix: existing.tokenPrefix,
        token: null,
        alreadyAssigned: true,
      };
    }
    const token = randomBytes(24).toString('hex');
    const created = await this.occupancyRepository.insertDevice({
      roomId: room.id,
      name: dto.name?.trim() || `XIAO ESP32-S3 Sense ${room.roomNumber}`,
      tokenHash: createHash('sha256').update(token).digest('hex'),
      tokenPrefix: token.slice(0, 8),
    });
    return { ...created, token, alreadyAssigned: false };
  }

  async rotateToken(roomId: string) {
    const existing = await this.occupancyRepository.findActiveDevice(roomId);
    await this.requireRoom(roomId);
    const token = randomBytes(24).toString('hex');
    const updated = await this.occupancyRepository.rotateToken(
      roomId,
      createHash('sha256').update(token).digest('hex'),
      token.slice(0, 8),
    );
    if (!updated) throw new NotFoundException('This room has no device');
    if (existing?.deviceType === 'LOCAL_CAMERA') {
      this.writeAgentToken(token, updated.id, roomId);
    }
    return { ...updated, token };
  }

  async simulate(roomId: string, dto: SimulatorActionDto) {
    const device = await this.occupancyRepository.findActiveDevice(roomId);
    if (!device) throw new NotFoundException('Assign a device before starting the simulator');
    if (dto.action === 'start' || dto.action === 'stop') {
      const updated = await this.occupancyRepository.setSimulator(roomId, dto.action === 'start');
      if (dto.action === 'start' && updated) {
        await this.occupancyRepository.touchHeartbeat(updated.id);
        await this.occupancyRepository.resolveAlerts(roomId, ['DEVICE_OFFLINE'], null);
      }
      return {
        simulatorEnabled: dto.action === 'start',
        source: 'SIMULATOR',
        inferenceMode: 'SYNTHETIC_SIGNAL',
        note: 'The in-app simulator sends synthetic presence signals. It does not run a camera model.',
      };
    }
    if (!device.simulatorEnabled) {
      throw new BadRequestException('Start the simulator before sending a presence signal');
    }
    return this.db.tx(async (t) => {
      const locked = await t.oneOrNone(
        `
          SELECT id, room_id AS "roomId", name, state, simulator_enabled AS "simulatorEnabled"
          FROM room_devices
          WHERE id = $1 AND state = 1
          FOR UPDATE
        `,
        [device.id],
      );
      if (!locked) throw new NotFoundException('Assign a device before starting the simulator');
      return this.applyEvent(
        locked,
        {
          eventType: dto.action === 'present' ? 'PERSON_DETECTED' : 'NO_PERSON_DETECTED',
          detectedAt: new Date().toISOString(),
          source: 'SIMULATOR',
          inferenceMode: 'SYNTHETIC_SIGNAL',
          roomId,
        },
        t,
      );
    });
  }

  async tick() {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const settings = await this.occupancyRepository.settings();
      const zone = this.timeZone();
      await this.occupancyRepository.refreshSimulators();
      const offline = await this.occupancyRepository.markOffline(settings.heartbeatTimeoutSeconds);
      await this.occupancyRepository.markPresenceOffline(offline.map((device) => device.id));
      for (const device of offline) {
        await this.occupancyRepository.ensureAlert({
          roomId: device.roomId,
          deviceId: device.id,
          bookingId: null,
          alertType: 'DEVICE_OFFLINE',
          description: `${device.name} stopped sending heartbeats. Occupancy is unknown until it reconnects.`,
          alertAt: new Date(),
        });
        await this.occupancyRepository.resolveAlerts(
          device.roomId,
          ['OCCUPIED_WITHOUT_BOOKING'],
          null,
        );
      }
      const noShows = await this.occupancyRepository.noShowCandidates(
        zone,
        settings.noShowGraceMinutes,
      );
      for (const booking of noShows) {
        await this.occupancyRepository.ensureAlert({
          roomId: booking.roomId,
          deviceId: booking.deviceId,
          bookingId: booking.id,
          alertType: 'POSSIBLE_NO_SHOW',
          description: `${booking.building} ${booking.roomNumber} is booked ${booking.startHour}–${booking.endHour} and no person has been detected.`,
          alertAt: new Date(),
        });
      }
      const overstays = await this.occupancyRepository.overstayCandidates(
        settings.overstayGraceMinutes,
      );
      for (const row of overstays) {
        await this.occupancyRepository.ensureAlert({
          roomId: row.roomId,
          deviceId: row.deviceId,
          bookingId: row.bookingId,
          alertType: 'POSSIBLE_OVERSTAY',
          description: `${row.building} ${row.roomNumber} still has someone inside after the booking ended at ${row.endHour}.`,
          alertAt: new Date(),
        });
      }
      const unbooked = await this.occupancyRepository.unbookedCandidates();
      for (const row of unbooked) {
        await this.occupancyRepository.ensureAlert({
          roomId: row.roomId,
          deviceId: row.deviceId,
          bookingId: null,
          alertType: 'OCCUPIED_WITHOUT_BOOKING',
          description: `${row.building} ${row.roomNumber} is occupied and has no active booking.`,
          alertAt: new Date(),
        });
      }
      await this.occupancyRepository.pruneEvents(settings.retentionDays);
    } finally {
      this.ticking = false;
    }
  }

  private async applyAlerts(
    input: {
      roomId: string;
      deviceId: string;
      classified: ReturnType<typeof classifyPresence>;
      at: Date;
      bookings: ScheduleBooking[];
      settings: OccupancySettings;
    },
    conn: IDatabase<any>,
  ) {
    const { classified } = input;
    if (classified.classification === 'OCCUPIED_WITHOUT_BOOKING') {
      await this.occupancyRepository.ensureAlert(
        {
          roomId: input.roomId,
          deviceId: input.deviceId,
          bookingId: null,
          alertType: 'OCCUPIED_WITHOUT_BOOKING',
          description: 'A person is in the room and no booking covers this time.',
          alertAt: input.at,
        },
        conn,
      );
    } else {
      await this.occupancyRepository.resolveAlerts(
        input.roomId,
        ['OCCUPIED_WITHOUT_BOOKING'],
        null,
        conn,
      );
    }
    if (classified.classification === 'BOOKED_BUT_VACANT' && classified.bookingId) {
      await this.occupancyRepository.ensureAlert(
        {
          roomId: input.roomId,
          deviceId: input.deviceId,
          bookingId: classified.bookingId,
          alertType: 'POSSIBLE_NO_SHOW',
          description: 'The booking is active and no person has been detected during it.',
          alertAt: input.at,
        },
        conn,
      );
    }
    if (classified.classification === 'OCCUPIED_WITH_BOOKING' && classified.bookingId) {
      await this.occupancyRepository.resolveAlerts(
        input.roomId,
        ['POSSIBLE_NO_SHOW'],
        classified.bookingId,
        conn,
      );
    }
    if (classified.classification === 'OCCUPIED_AFTER_BOOKING' && classified.bookingId) {
      const booking = input.bookings.find((item) => item.id === classified.bookingId);
      if (booking && overstayDue(booking, input.at, input.settings.overstayGraceMinutes)) {
        await this.occupancyRepository.ensureAlert(
          {
            roomId: input.roomId,
            deviceId: input.deviceId,
            bookingId: classified.bookingId,
            alertType: 'POSSIBLE_OVERSTAY',
            description: 'A person is still in the room after the booking ended.',
            alertAt: input.at,
          },
          conn,
        );
      }
    }
    if (classified.occupancyStatus === 'VACANT') {
      await this.occupancyRepository.resolveAlerts(
        input.roomId,
        ['POSSIBLE_OVERSTAY', 'OCCUPIED_WITHOUT_BOOKING'],
        null,
        conn,
      );
    }
  }

  private presentRoom(row: any, settings: OccupancySettings, now: number) {
    const heartbeat = row.lastHeartbeat ? new Date(row.lastHeartbeat).getTime() : 0;
    const offline = !heartbeat || now - heartbeat > settings.heartbeatTimeoutSeconds * 1000;
    const presence = row.presenceStatus || 'UNKNOWN';
    const localCamera = row.deviceType === 'LOCAL_CAMERA';
    const cameraDown =
      localCamera &&
      (row.connectionStatus === 'CAMERA_OFFLINE' || (row.monitoringEnabled && offline));
    const displayStatus = cameraDown
      ? 'CAMERA_OFFLINE'
      : localCamera && !row.monitoringEnabled
        ? 'UNKNOWN'
        : offline
          ? 'DEVICE_OFFLINE'
          : presence === 'OCCUPIED' || presence === 'VACANT'
            ? presence
            : 'UNKNOWN';
    return {
      id: row.id,
      name: [row.building, row.roomNumber].filter(Boolean).join(' · '),
      building: row.building,
      roomNumber: row.roomNumber,
      capacity: Number(row.capacity),
      displayStatus,
      occupancyStatus: offline ? 'UNKNOWN' : presence,
      classification: offline ? null : row.classification,
      bookingContext: offline ? null : row.bookingContext,
      lastObservedAt: row.lastObservedAt,
      lastConfidence: row.lastConfidence == null ? null : Number(row.lastConfidence),
      lastPersonAt: row.lastPersonAt,
      lastVacantAt: row.lastVacantAt,
      offlineAt: offline ? new Date((heartbeat || now) + settings.heartbeatTimeoutSeconds * 1000) : null,
      source: row.source,
      booking: row.bookingId
        ? {
            id: row.bookingId,
            date: row.bookingDate,
            startHour: row.bookingStart,
            endHour: row.bookingEnd,
            status: row.bookingStatus,
            description: row.bookingDescription,
          }
        : null,
      device: {
        id: row.deviceId,
        name: row.deviceName,
        type: row.deviceType,
        tokenPrefix: row.tokenPrefix,
        connectionStatus: cameraDown ? 'CAMERA_OFFLINE' : offline ? 'OFFLINE' : row.connectionStatus,
        lastHeartbeat: row.lastHeartbeat,
        simulatorEnabled: row.simulatorEnabled,
        monitoringEnabled: row.monitoringEnabled,
        cameraIndex: row.cameraIndex,
        confidenceThreshold: row.confidenceThreshold == null ? null : Number(row.confidenceThreshold),
        detectionIntervalSeconds: row.detectionIntervalSeconds,
        absenceGraceSeconds: row.absenceGraceSeconds,
        observationIntervalSeconds: row.observationIntervalSeconds,
        modelName: row.modelName,
        lastFps: row.lastFps == null ? null : Number(row.lastFps),
      },
    };
  }

  async registerCamera(roomId: string, dto: RegisterCameraDto) {
    const room = await this.requireRoom(roomId);
    const existing = await this.occupancyRepository.findActiveDevice(room.id);
    if (existing && existing.deviceType !== 'LOCAL_CAMERA') {
      throw new ConflictException('This room already has a different device');
    }
    const settings = this.cameraSettings(dto);
    if (existing) {
      await this.occupancyRepository.updateCamera(room.id, settings);
      return { id: existing.id, roomId: room.id, alreadyAssigned: true, token: null };
    }
    const token = randomBytes(24).toString('hex');
    const created = await this.occupancyRepository.insertCamera({
      roomId: room.id,
      name: 'MacBook Built-in Camera',
      tokenHash: createHash('sha256').update(token).digest('hex'),
      tokenPrefix: token.slice(0, 8),
      modelName: 'yolo26n.pt',
      ...settings,
    });
    this.writeAgentToken(token, created.id, room.id);
    return { ...created, token, alreadyAssigned: false };
  }

  async setMonitoring(roomId: string, dto: MonitoringDto) {
    const device = await this.occupancyRepository.findActiveDevice(roomId);
    if (!device || device.deviceType !== 'LOCAL_CAMERA') {
      throw new NotFoundException('Register the MacBook camera on this room first');
    }
    const updated = await this.occupancyRepository.setMonitoring(roomId, dto.enabled);
    return updated;
  }

  async agentConfig(token: string | undefined) {
    if (!token) throw new UnauthorizedException('Device token missing');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const config = await this.occupancyRepository.agentConfig(tokenHash);
    if (!config) throw new UnauthorizedException('Unknown camera');
    return config;
  }

  async recordObjects(token: string | undefined, dto: ObjectBatchDto) {
    if (!token) throw new UnauthorizedException('Device token missing');
    const detectedAt = new Date(dto.detectedAt);
    if (Number.isNaN(detectedAt.getTime()) || detectedAt.getTime() > Date.now() + 5 * 60_000) {
      throw new BadRequestException('Detection time is invalid');
    }
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const device = await this.occupancyRepository.lockDeviceByHash(tokenHash, this.db);
    if (!device || device.deviceType !== 'LOCAL_CAMERA' || Number(device.state) !== 1) {
      throw new UnauthorizedException('Unknown camera');
    }
    await this.occupancyRepository.insertSightings({
      roomId: device.roomId,
      deviceId: device.id,
      detectedAt,
      personPresent: dto.personPresent,
      modelName: dto.modelName,
      objects: dto.objects,
    });
    return { stored: dto.objects.length };
  }

  async visit(roomId: string, query: VisitQueryDto) {
    await this.requireRoom(roomId);
    const window = await this.occupancyRepository.visitWindow(
      roomId,
      query.date,
      query.start,
      query.end,
      this.timeZone(),
    );
    const start = new Date(window.startAt);
    const end = new Date(window.endAt);
    if (!(end > start)) throw new BadRequestException('The booking end must be after the start');
    const settings = await this.occupancyRepository.settings();
    const now = Date.now();
    const priorPoint = window.prior
      ? [{
          at: new Date(window.prior.detectedAt).getTime(),
          status: window.prior.occupancyStatus as 'OCCUPIED' | 'VACANT',
          confidence: window.prior.confidence == null ? null : Number(window.prior.confidence),
        }]
      : [];
    const points = [
      ...priorPoint,
      ...window.events.map((event) => ({
        at: new Date(event.detectedAt).getTime(),
        status: event.occupancyStatus as 'OCCUPIED' | 'VACANT',
        confidence: event.confidence == null ? null : Number(event.confidence),
      })),
    ];
    const camera = window.camera;
    const cameraOnline = Boolean(
      camera &&
        camera.connectionStatus === 'ONLINE' &&
        (camera.deviceType !== 'LOCAL_CAMERA' || camera.monitoringEnabled),
    );
    const summary = assessBooking({
      now,
      start: start.getTime(),
      end: end.getTime(),
      earlyArrivalMs: settings.earlyArrivalMinutes * 60_000,
      events: points,
      cameraOnline,
      lastHeartbeatAt: camera?.lastHeartbeat ? new Date(camera.lastHeartbeat).getTime() : null,
      heartbeatTimeoutMs: settings.heartbeatTimeoutSeconds * 1000,
      maxEventGapMs: Math.max(settings.heartbeatTimeoutSeconds, settings.periodicIntervalSeconds) * 1000,
      vacancyThresholdMs: settings.earlyFinishVacancyMinutes * 60_000,
      noShowThresholdMs: settings.noShowGraceMinutes * 60_000,
      earlyFinishAlertsEnabled: settings.earlyFinishAlertsEnabled,
    });
    const roomVacant = summary.current === 'VACANT';
    return {
      start: start.toISOString(),
      end: end.toISOString(),
      summary: {
        currentStatus: summary.current,
        personDetected: summary.personDetected,
        lastPersonAt: summary.lastPersonAt == null ? null : new Date(summary.lastPersonAt).toISOString(),
        lastConfidence: summary.lastConfidence,
        vacantMinutes: summary.current === 'VACANT' ? summary.vacantMinutes : null,
      },
      heatmap: buildHeatmap(start, end, window.prior, window.events, settings.heartbeatTimeoutSeconds * 1000),
      objects: summarizeObjects(window.sightings, roomVacant),
    };
  }

  async reportCamera(token: string | undefined, dto: AgentStatusDto) {
    if (!token) throw new UnauthorizedException('Device token missing');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const device = await this.occupancyRepository.lockDeviceByHash(tokenHash, this.db);
    if (!device || device.deviceType !== 'LOCAL_CAMERA' || Number(device.state) !== 1) {
      throw new UnauthorizedException('Unknown camera');
    }
    await this.occupancyRepository.reportCamera(
      device.id,
      dto.cameraOk,
      dto.fps ?? null,
      dto.lastConfidence ?? null,
    );
    return { ok: true };
  }

  private cameraSettings(dto: RegisterCameraDto) {
    return {
      cameraIndex: dto.cameraIndex ?? 0,
      confidenceThreshold: dto.confidenceThreshold ?? 0.5,
      detectionIntervalSeconds: dto.detectionIntervalSeconds ?? 2,
      absenceGraceSeconds: dto.absenceGraceSeconds ?? 10,
      observationIntervalSeconds: dto.observationIntervalSeconds ?? 30,
    };
  }

  private writeAgentToken(token: string, deviceId: string, roomId: string) {
    const directory = join(process.cwd(), '..', 'ai-occupancy');
    mkdirSync(directory, { recursive: true });
    writeFileSync(
      join(directory, '.device-token'),
      JSON.stringify({ token, deviceId, roomId }),
      { mode: 0o600 },
    );
  }

  private async requireRoom(roomId: string) {
    const room = await this.roomsRepository.findById(roomId);
    if (!room || room.state !== 1) throw new NotFoundException('Room not found');
    return room;
  }
}

function asObservation(event: {
  detectedAt: Date | string;
  occupancyStatus: 'OCCUPIED' | 'VACANT';
  bookingContext: string;
  bookingId: string | null;
}) {
  return {
    detectedAt: new Date(event.detectedAt),
    occupancyStatus: event.occupancyStatus,
    bookingContext: event.bookingContext,
    bookingId: event.bookingId,
  };
}

function serializeEvent(event: { detectedAt: Date | string; [key: string]: unknown }) {
  return { ...event, detectedAt: new Date(event.detectedAt).toISOString() };
}

function minutesText(minutes: number) {
  const whole = Math.round(minutes);
  const hours = Math.floor(whole / 60);
  const rest = whole % 60;
  if (hours === 0) return `${rest} minutes`;
  if (rest === 0) return `${hours} hour${hours === 1 ? '' : 's'}`;
  return `${hours} hour${hours === 1 ? '' : 's'} and ${rest} minutes`;
}

function todayInZone(now: Date, timeZone: string) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

function zonedDate(date: string, timeZone: string) {
  const utcGuess = new Date(`${date}T00:00:00Z`);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(utcGuess);
  const value = (type: string) => parts.find((part) => part.type === type)?.value || '0';
  const asUtc = Date.UTC(
    Number(value('year')),
    Number(value('month')) - 1,
    Number(value('day')),
    Number(value('hour')),
    Number(value('minute')),
    Number(value('second')),
  );
  const offset = asUtc - utcGuess.getTime();
  return new Date(Date.parse(`${date}T00:00:00Z`) - offset);
}

function freshStatus(
  time: number,
  points: { at: number; status: string }[],
  maxGapMs: number,
) {
  const known = points.filter((point) => point.at <= time);
  const latest = known.length ? known[known.length - 1] : null;
  if (!latest || time - latest.at > maxGapMs) return 'UNKNOWN';
  return latest.status;
}

function statusAt(
  time: number,
  prior: { detectedAt: Date | string; occupancyStatus: string } | null,
  events: { detectedAt: Date | string; occupancyStatus: string }[],
) {
  const points = [
    ...(prior ? [{ at: new Date(prior.detectedAt).getTime(), status: prior.occupancyStatus }] : []),
    ...events.map((event) => ({ at: new Date(event.detectedAt).getTime(), status: event.occupancyStatus })),
  ].filter((point) => point.at <= time);
  return points.length ? points[points.length - 1].status : 'UNKNOWN';
}

function buildHeatmap(
  start: Date,
  end: Date,
  prior: { detectedAt: Date | string; occupancyStatus: string; confidence: number | null } | null,
  events: { detectedAt: Date | string; occupancyStatus: string; confidence: number | null }[],
  maxGapMs: number,
) {
  const bucketMs = 10 * 60 * 1000;
  const now = Date.now();
  const points = [
    ...(prior
      ? [{ at: new Date(prior.detectedAt).getTime(), status: prior.occupancyStatus, confidence: prior.confidence }]
      : []),
    ...events.map((event) => ({
      at: new Date(event.detectedAt).getTime(),
      status: event.occupancyStatus,
      confidence: event.confidence == null ? null : Number(event.confidence),
    })),
  ].sort((a, b) => a.at - b.at);
  const buckets = [];
  for (let cursor = start.getTime(); cursor < end.getTime(); cursor += bucketMs) {
    const bucketEnd = Math.min(cursor + bucketMs, end.getTime());
    if (cursor >= now) {
      buckets.push({
        start: new Date(cursor).toISOString(),
        end: new Date(bucketEnd).toISOString(),
        occupiedRatio: null,
        maxConfidence: null,
        observation: 'FUTURE',
        lastDetectionAt: null,
      });
      continue;
    }
    const limit = Math.min(bucketEnd, now);
    const cuts = [
      cursor,
      ...points.filter((point) => point.at > cursor && point.at < limit).map((point) => point.at),
      limit,
    ];
    let occupied = 0;
    let known = 0;
    for (let index = 0; index < cuts.length - 1; index += 1) {
      const status = freshStatus(cuts[index], points, maxGapMs);
      const slice = cuts[index + 1] - cuts[index];
      if (status === 'OCCUPIED' || status === 'VACANT') known += slice;
      if (status === 'OCCUPIED') occupied += slice;
    }
    const detections = points.filter(
      (point) => point.at >= cursor && point.at < limit && point.status === 'OCCUPIED',
    );
    const confidences = detections
      .filter((point) => point.confidence != null)
      .map((point) => Number(point.confidence));
    const elapsed = Math.max(1, limit - cursor);
    let observation: 'PERSON' | 'VACANT' | 'UNAVAILABLE' = 'UNAVAILABLE';
    if (occupied > 0) observation = 'PERSON';
    else if (known >= elapsed * 0.5) observation = 'VACANT';
    buckets.push({
      start: new Date(cursor).toISOString(),
      end: new Date(bucketEnd).toISOString(),
      occupiedRatio: observation === 'UNAVAILABLE' ? null : Math.round((occupied / Math.max(known, 1)) * 100) / 100,
      maxConfidence: confidences.length ? Math.round(Math.max(...confidences) * 100) / 100 : null,
      observation,
      lastDetectionAt: detections.length ? new Date(detections[detections.length - 1].at).toISOString() : null,
    });
  }
  return buckets;
}

function summarizeObjects(
  sightings: {
    label: string;
    category: string;
    confidence: number | string;
    sightingType: string;
    personPresent: boolean;
    detectedAt: Date | string;
  }[],
  roomVacant: boolean,
) {
  const grouped = new Map<string, {
    label: string;
    category: string;
    maxConfidence: number;
    firstSeen: string;
    lastSeen: string;
    status: 'IN_VIEW' | 'GONE';
    seenWithPerson: boolean;
  }>();
  for (const sighting of sightings) {
    const at = new Date(sighting.detectedAt).toISOString();
    const confidence = Number(sighting.confidence);
    const current = grouped.get(sighting.label);
    if (!current) {
      grouped.set(sighting.label, {
        label: sighting.label,
        category: sighting.category,
        maxConfidence: confidence,
        firstSeen: at,
        lastSeen: at,
        status: sighting.sightingType === 'GONE' ? 'GONE' : 'IN_VIEW',
        seenWithPerson: sighting.personPresent,
      });
      continue;
    }
    current.maxConfidence = Math.max(current.maxConfidence, confidence);
    current.lastSeen = at;
    current.status = sighting.sightingType === 'GONE' ? 'GONE' : 'IN_VIEW';
    current.seenWithPerson = current.seenWithPerson || sighting.personPresent;
  }
  return [...grouped.values()].map((item) => ({
    ...item,
    maxConfidence: Math.round(item.maxConfidence * 100) / 100,
    leftBehind: roomVacant && item.category === 'ITEM' && item.status === 'IN_VIEW' && item.seenWithPerson,
  }));
}

function hourInZone(date: Date, timeZone: string) {
  const hour = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    hourCycle: 'h23',
  }).format(date);
  return Number(hour);
}
