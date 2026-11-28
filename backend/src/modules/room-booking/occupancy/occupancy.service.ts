import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  OnModuleDestroy,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { join, resolve, sep } from 'path';
import type { Response } from 'express';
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
  VelxioEventDto,
} from './occupancy.dto';
import { OccupancyRepository } from './occupancy.repository';
import { FrameObjects, FrameOccupancy, VelxioVision } from './velxio-vision';

@Injectable()
export class OccupancyService implements OnModuleDestroy {
  private ticking = false;
  private readonly vision = new VelxioVision(join(process.cwd(), '..', 'ai-occupancy'));
  private readonly frameState = new Map<string, { key: string; occupancy: FrameOccupancy; objects: FrameObjects }>();
  private cameraChain: Promise<void> = Promise.resolve();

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

  async listVelxioRooms(token: string | undefined) {
    this.assertVelxioToken(token);
    const rows = await this.occupancyRepository.listVelxioRooms();
    return rows.map((row) => ({
      id: row.id as string,
      roomNumber: (row.roomNumber as string | null) ?? '',
      building: (row.building as string | null) ?? '',
      description: (row.description as string | null) ?? null,
      roomType: row.roomType as string,
      capacity: Number(row.capacity),
      bookingType: row.bookingType as string,
      device: row.deviceId
        ? {
            id: row.deviceId as string,
            name: row.deviceName as string,
            deviceType: row.deviceType as string,
            connectionStatus: row.connectionStatus as string,
          }
        : null,
    }));
  }

  async previewVelxioCamera(token: string | undefined, request: import('express').Request) {
    this.assertVelxioToken(token);
    const body = await readIncomingBody(request);
    const job = this.cameraChain.then(() => this.inspectVelxioCamera(body, request.headers['content-type']));
    this.cameraChain = job.then(
      () => undefined,
      () => undefined,
    );
    return job;
  }

  onModuleDestroy() {
    this.vision.stop();
  }

  private async inspectVelxioCamera(body: Buffer, contentType: string | undefined) {
    const parts = splitMultipart(body, contentType);
    const directory = join(process.cwd(), 'uploads', 'velxio-camera');
    mkdirSync(directory, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const fields = new Map<string, string>();
    let framePath: string | null = null;
    let frameBytes = 0;
    for (const part of parts) {
      const name = part.name || 'part';
      const image = part.filename || part.contentType.startsWith('image/') || part.body[0] === 0xff;
      if (image && part.body.length) {
        framePath = join(directory, `${stamp}-${safeFileName(part.filename || `${name}.jpg`)}`);
        writeFileSync(framePath, part.body);
        frameBytes = part.body.length;
        continue;
      }
      fields.set(name, part.body.toString('utf8').trim());
    }
    const roomId = fields.get('roomId') || '';
    console.log('--- Velxio camera request ---');
    console.log(`bytes: ${body.length}  roomId: ${roomId || '(missing)'}  note: ${fields.get('note') || ''}`);
    if (!framePath) {
      const rawPath = join(directory, `body-${stamp}.bin`);
      writeFileSync(rawPath, body);
      console.log('no image part; raw body saved:', rawPath);
      console.log('--- end Velxio camera request ---');
      return { received: true, bytes: body.length, stored: false, reason: 'no image' };
    }
    console.log(`saved frame: ${framePath} (${frameBytes} bytes)`);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(roomId)) {
      console.log('roomId is missing, so this frame was not scored');
      console.log('--- end Velxio camera request ---');
      return { received: true, bytes: body.length, stored: false, reason: 'roomId missing', frame: framePath };
    }
    const room = await this.requireRoom(roomId);
    let device = await this.occupancyRepository.findActiveDevice(room.id);
    if (!device) {
      await this.db.tx(async (t) => {
        const locked = await this.roomsRepository.lockById(room.id, t);
        if (!locked || locked.state !== 1) throw new NotFoundException('Room not found');
        await this.ensureSenseDevice(locked, t);
      });
      device = await this.occupancyRepository.findActiveDevice(room.id);
    }
    if (!device) throw new NotFoundException('This room has no camera');
    const modelName = String(device.modelName || 'yolo26n.pt');
    const threshold = Number(device.confidenceThreshold ?? 0.5);
    const absenceGraceSeconds = Number(device.absenceGraceSeconds ?? 10);
    const observationIntervalSeconds = Number(device.observationIntervalSeconds ?? 30);
    const detectionIntervalSeconds = Number(device.detectionIntervalSeconds ?? 2);
    let detections;
    let segmentedPath: string | null = null;
    try {
      const vision = await this.vision.detect(framePath, threshold, modelName);
      detections = vision.detections;
      segmentedPath = vision.markedPath;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'YOLO failed';
      console.log(`detection failed: ${message}`);
      writeCameraLatest(room.id, framePath, null);
      console.log('--- end Velxio camera request ---');
      return { received: true, bytes: body.length, stored: false, reason: message, frame: framePath };
    }
    const people = detections.filter((item) => item.label === 'person');
    const person = people[0];
    const now = Date.now() / 1000;
    const trackers = this.frameTrackers(room.id, absenceGraceSeconds, observationIntervalSeconds, detectionIntervalSeconds);
    const eventType = trackers.occupancy.update(Boolean(person), now);
    const objectChanges = trackers.objects.update(detections, now);
    const detectedAt = new Date();
    const source = device.deviceType === 'LOCAL_CAMERA' ? 'MACBOOK_CAMERA' : 'REAL_DEVICE';
    let stored = false;
    if (eventType) {
      const result = await this.db.tx(async (t) =>
        this.applyEvent(
          {
            id: device.id,
            roomId: device.roomId,
            deviceType: device.deviceType,
            observationIntervalSeconds,
          },
          {
            eventType,
            detectedAt: detectedAt.toISOString(),
            confidence: person ? person.confidence : undefined,
            source,
            inferenceMode: 'REAL_AI',
            modelName,
            roomId: room.id,
          },
          t,
        ),
      );
      stored = result.stored;
      console.log(
        `${eventType} confidence=${person ? person.confidence : 'none'} stored=${result.stored} status=${result.event?.occupancyStatus ?? result.reason ?? ''}`,
      );
    } else {
      console.log(`person=${person ? 'yes' : 'no'} confidence=${person ? person.confidence : 'none'} (no new occupancy row this frame)`);
    }
    if (objectChanges.length) {
      await this.occupancyRepository.insertSightings({
        roomId: room.id,
        deviceId: device.id,
        detectedAt,
        personPresent: Boolean(person),
        modelName,
        objects: objectChanges,
      });
      console.log('objects ' + objectChanges.map((item) => `${item.label} ${item.sightingType}`).join(', '));
    }
    await this.occupancyRepository.reportCamera(
      device.id,
      true,
      null,
      person ? person.confidence : null,
    );
    if (segmentedPath) console.log(`segmented: ${segmentedPath}`);
    writeCameraLatest(room.id, framePath, segmentedPath);
    console.log('--- end Velxio camera request ---');
    return {
      received: true,
      bytes: body.length,
      roomId: room.id,
      frame: framePath,
      segmented: segmentedPath,
      person: Boolean(person),
      confidence: person ? person.confidence : null,
      eventType,
      stored,
      objects: objectChanges.map((item) => ({ label: item.label, sightingType: item.sightingType })),
      source,
      inferenceMode: 'REAL_AI' as const,
      modelName,
    };
  }

  async cameraReport(roomId: string) {
    await this.requireRoom(roomId);
    const cards = await this.rooms();
    const card = cards.find((item) => item.id === roomId) ?? null;
    const labels = await this.occupancyRepository.latestLabels(roomId);
    const latest = readCameraLatest(roomId);
    const frameReady = Boolean(latest && safeCameraFile(latest.frame));
    const segmentedReady = Boolean(latest?.segmented && safeCameraFile(latest.segmented));
    const visible = labels
      .filter((item) => item.sightingType !== 'GONE')
      .map((item) => ({
        label: item.label as string,
        category: item.category as string,
        confidence: Number(item.confidence),
      }));
    const displayStatus = card?.displayStatus ?? 'UNKNOWN';
    const confidence = card?.lastConfidence == null ? null : Number(card.lastConfidence);
    const copy = describeCamera({
      monitored: Boolean(card),
      displayStatus,
      confidence,
      visible,
      capturedAt: latest?.capturedAt ?? null,
    });
    return {
      monitored: Boolean(card),
      displayStatus,
      headline: copy.headline,
      report: copy.report,
      capturedAt: latest?.capturedAt ?? null,
      hasFrame: frameReady,
      hasSegmented: segmentedReady,
      confidence,
      visible,
    };
  }

  streamCameraFrame(roomId: string, kind: 'segmented' | 'original', res: Response) {
    const latest = readCameraLatest(roomId);
    const stored = kind === 'original' ? latest?.frame : latest?.segmented || latest?.frame;
    const absolute = stored ? safeCameraFile(stored) : null;
    if (!absolute) throw new NotFoundException('No camera frame yet');
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'no-store');
    createReadStream(absolute).pipe(res);
  }

  private frameTrackers(roomId: string, absenceGraceSeconds: number, observationIntervalSeconds: number, detectionIntervalSeconds: number) {
    const key = `${absenceGraceSeconds}:${observationIntervalSeconds}:${detectionIntervalSeconds}`;
    const existing = this.frameState.get(roomId);
    if (existing?.key === key) return existing;
    const created = {
      key,
      occupancy: new FrameOccupancy(absenceGraceSeconds, observationIntervalSeconds, detectionIntervalSeconds),
      objects: new FrameObjects(absenceGraceSeconds, observationIntervalSeconds),
    };
    this.frameState.set(roomId, created);
    return created;
  }

  async ingestVelxio(token: string | undefined, dto: VelxioEventDto) {
    this.assertVelxioToken(token);
    const detectedAt = new Date(dto.detectedAt);
    if (Number.isNaN(detectedAt.getTime())) {
      throw new BadRequestException('Detection time is invalid');
    }
    if (detectedAt.getTime() > Date.now() + 5 * 60_000) {
      throw new BadRequestException('Detection time is too far in the future');
    }
    const room = await this.requireRoom(dto.roomId);
    return this.db.tx(async (t) => {
      const locked = await this.roomsRepository.lockById(room.id, t);
      if (!locked || locked.state !== 1) throw new NotFoundException('Room not found');
      const device = await this.ensureSenseDevice(locked, t);
      const result = await this.applyEvent(
        device,
        {
          eventType: dto.eventType,
          detectedAt: dto.detectedAt,
          source: 'SIMULATOR',
          inferenceMode: 'SYNTHETIC_SIGNAL',
          roomId: room.id,
        },
        t,
      );
      await this.occupancyRepository.touchHeartbeat(device.id, t);
      const reason = (result as { reason?: string }).reason ?? null;
      return {
        accepted: true,
        stored: result.stored,
        duplicate: result.duplicate,
        reason,
        message: velxioResultMessage(result.stored, result.duplicate, reason),
        roomId: room.id,
        eventType: dto.eventType,
        source: 'SIMULATOR' as const,
        inferenceMode: 'SYNTHETIC_SIGNAL' as const,
        occupancyStatus: result.event?.occupancyStatus ?? null,
        classification: result.event?.classification ?? null,
      };
    });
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
          : device?.deviceType === 'XIAO_ESP32S3_SENSE'
            ? 'Presence from the Velxio XIAO ESP32-S3 Sense is a synthetic signal. It is not YOLO inference.'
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

  async itemFinder(label?: string) {
    const chosen = (label ?? '').trim().toLowerCase();
    if (chosen && !/^[a-z][a-z ]{0,39}$/.test(chosen)) {
      throw new BadRequestException('Choose an item the camera has already recorded');
    }
    const catalog = await this.occupancyRepository.itemCatalog();
    if (!chosen) return { catalog, label: null, places: [], recent: [] };
    const [places, recent] = await Promise.all([
      this.occupancyRepository.itemPlaces(chosen),
      this.occupancyRepository.itemSightings(chosen),
    ]);
    return { catalog, label: chosen, places, recent };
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

  private assertVelxioToken(token: string | undefined) {
    const expected = this.config.get<string>('VELXIO_DEVICE_TOKEN')?.trim() ?? '';
    if (!expected) {
      throw new ServiceUnavailableException('Velxio integration is not configured');
    }
    if (!token?.trim()) {
      throw new UnauthorizedException('Device token missing');
    }
    const actual = createHash('sha256').update(token.trim()).digest();
    const wanted = createHash('sha256').update(expected).digest();
    if (!timingSafeEqual(actual, wanted)) {
      throw new UnauthorizedException('Invalid integration token');
    }
  }

  private async ensureSenseDevice(
    room: { id: string; roomNumber: string | null },
    conn: any,
  ) {
    const existing = await this.occupancyRepository.lockActiveDevice(room.id, conn);
    if (existing) {
      if (existing.deviceType !== 'XIAO_ESP32S3_SENSE') {
        throw new ConflictException('This room is already monitored by another device');
      }
      return existing;
    }
    const secret = randomBytes(24).toString('hex');
    return this.occupancyRepository.insertSenseDevice(
      {
        roomId: room.id,
        name: `XIAO ESP32-S3 Sense ${room.roomNumber ?? ''}`.trim(),
        tokenHash: createHash('sha256').update(secret).digest('hex'),
        tokenPrefix: secret.slice(0, 8),
      },
      conn,
    );
  }
}

function cameraRoot() {
  return resolve(process.cwd(), 'uploads', 'velxio-camera');
}

function writeCameraLatest(roomId: string, frame: string, segmented: string | null) {
  const directory = join(cameraRoot(), 'latest');
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    join(directory, `${roomId}.json`),
    JSON.stringify({ frame, segmented, capturedAt: new Date().toISOString() }),
  );
}

function readCameraLatest(roomId: string) {
  const file = join(cameraRoot(), 'latest', `${roomId}.json`);
  if (!existsSync(file)) return null;
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as {
      frame?: string;
      segmented?: string | null;
      capturedAt?: string;
    };
    if (!parsed.frame || !parsed.capturedAt) return null;
    return { frame: parsed.frame, segmented: parsed.segmented ?? null, capturedAt: parsed.capturedAt };
  } catch {
    return null;
  }
}

function safeCameraFile(stored: string) {
  const root = cameraRoot();
  const target = resolve(stored);
  if (target !== root && !target.startsWith(root + sep)) return null;
  if (!existsSync(target)) return null;
  return target;
}

function describeCamera(input: {
  monitored: boolean;
  displayStatus: string;
  confidence: number | null;
  visible: { label: string }[];
  capturedAt: string | null;
}) {
  if (!input.monitored) {
    return {
      headline: 'No camera is assigned',
      report: 'This room has no camera, so there is no live picture or detection.',
    };
  }
  const names = input.visible.map((item) => item.label);
  const things = names.length
    ? `Also in view: ${names.join(', ')}.`
    : 'No other object is marked in the latest frame.';
  if (input.displayStatus === 'CAMERA_OFFLINE' || input.displayStatus === 'DEVICE_OFFLINE') {
    return {
      headline: 'The camera is offline',
      report: 'Frames have stopped. The picture below is the last one received. A missing frame does not mean the room is empty.',
    };
  }
  if (!input.capturedAt) {
    return {
      headline: 'Waiting for the first frame',
      report: 'The camera is assigned, and no picture has arrived yet.',
    };
  }
  if (input.displayStatus === 'OCCUPIED') {
    const confidence = input.confidence == null ? '' : ` The person detection is ${Math.round(input.confidence * 100)}%.`;
    return {
      headline: 'A person is in the room',
      report: `The latest frame shows a person.${confidence} ${things} People are not identified.`,
    };
  }
  if (input.displayStatus === 'VACANT') {
    return {
      headline: 'No person is in view',
      report: `The latest frame shows no person. ${things}`,
    };
  }
  return {
    headline: 'The camera reading is unknown',
    report: `The latest picture is not enough to call the room occupied or empty. ${things}`,
  };
}

function splitMultipart(body: Buffer, contentType: string | undefined) {
  const match = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType ?? '');
  const boundary = match?.[1] ?? match?.[2];
  if (!boundary) return [];
  const delimiter = Buffer.from(`--${boundary}`);
  const parts: { name: string; filename: string; contentType: string; body: Buffer }[] = [];
  let start = body.indexOf(delimiter);
  while (start !== -1) {
    let partStart = start + delimiter.length;
    if (body[partStart] === 45 && body[partStart + 1] === 45) break;
    if (body[partStart] === 13 && body[partStart + 1] === 10) partStart += 2;
    else if (body[partStart] === 10) partStart += 1;
    const next = body.indexOf(delimiter, partStart);
    if (next === -1) break;
    let partEnd = next;
    if (body[partEnd - 2] === 13 && body[partEnd - 1] === 10) partEnd -= 2;
    else if (body[partEnd - 1] === 10) partEnd -= 1;
    const raw = body.subarray(partStart, partEnd);
    const headerEnd = raw.indexOf('\r\n\r\n');
    const headerText = headerEnd === -1 ? raw.toString('utf8') : raw.subarray(0, headerEnd).toString('utf8');
    const disposition = /content-disposition:\s*([^\r\n]+)/i.exec(headerText)?.[1] ?? '';
    const name = /name="([^"]*)"/.exec(disposition)?.[1] ?? '';
    const filename = /filename="([^"]*)"/.exec(disposition)?.[1] ?? '';
    const partType = /content-type:\s*([^\r\n]+)/i.exec(headerText)?.[1]?.trim() ?? '';
    parts.push({
      name,
      filename,
      contentType: partType,
      body: headerEnd === -1 ? Buffer.alloc(0) : raw.subarray(headerEnd + 4),
    });
    start = next;
  }
  return parts;
}

function safeFileName(name: string) {
  const cleaned = name.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '');
  return cleaned || 'frame.jpg';
}

function readIncomingBody(request: import('express').Request) {
  if (request.readableEnded) {
    if (Buffer.isBuffer(request.body)) return Promise.resolve(request.body);
    if (typeof request.body === 'string') return Promise.resolve(Buffer.from(request.body));
    if (request.body && typeof request.body === 'object' && Object.keys(request.body).length) {
      return Promise.resolve(Buffer.from(JSON.stringify(request.body)));
    }
    return Promise.resolve(Buffer.alloc(0));
  }
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer | string) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });
    request.on('end', () => resolve(Buffer.concat(chunks)));
    request.on('error', reject);
  });
}

function velxioResultMessage(stored: boolean, duplicate: boolean, reason: string | null) {
  if (duplicate) return 'Occupancy event already recorded';
  if (stored) return 'Occupancy event accepted';
  if (reason === 'unchanged') return 'Occupancy state unchanged';
  return 'Occupancy event accepted';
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
