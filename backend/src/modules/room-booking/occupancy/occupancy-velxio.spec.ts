import 'reflect-metadata';
import { config as loadEnv } from 'dotenv';
import { resolve } from 'path';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { createHash, randomBytes } from 'crypto';
import { IDatabase } from 'pg-promise';
import { HttpExceptionFilter } from '../../../common/filters/http-exception.filter';
import { ResponseInterceptor } from '../../../common/interceptors/response.interceptor';
import { IS_PUBLIC_KEY } from '../auth/public.decorator';

const request = require('supertest');
import { RoomsRepository } from '../rooms/rooms.repository';
import { OccupancyController } from './occupancy.controller';
import { OccupancyRepository } from './occupancy.repository';
import { OccupancyService } from './occupancy.service';

loadEnv({ path: resolve(__dirname, '../../../../.env') });
process.env.VELXIO_DEVICE_TOKEN = 'velxio-test-token';

const TOKEN = 'velxio-test-token';

describe('Velxio occupancy integration', () => {
  let app: INestApplication;
  let db: IDatabase<any>;
  let service: OccupancyService;
  let repository: OccupancyRepository;
  const roomIds: string[] = [];
  let openRoomId = '';
  let inactiveRoomId = '';
  let cameraRoomId = '';
  let cameraToken = '';
  const suffix = `${Date.now()}`;

  beforeAll(async () => {
    if (!process.env.DATABASE_URL) {
      throw new Error('DATABASE_URL is required to test Velxio against the existing database');
    }
    db = require('pg-promise')()(process.env.DATABASE_URL);
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true })],
      controllers: [OccupancyController],
      providers: [
        RoomsRepository,
        OccupancyRepository,
        OccupancyService,
        { provide: 'PG_DB', useValue: db },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    );
    app.useGlobalInterceptors(new ResponseInterceptor(app.get(Reflector)));
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.init();
    service = app.get(OccupancyService);
    repository = app.get(OccupancyRepository);
    openRoomId = await insertRoom(db, 1, `VX-${suffix}`, 'Velxio open room');
    inactiveRoomId = await insertRoom(db, 0, `VX-OFF-${suffix}`, 'Inactive room');
    cameraRoomId = await insertRoom(db, 1, `VX-CAM-${suffix}`, 'Camera room');
    roomIds.push(openRoomId, inactiveRoomId, cameraRoomId);
    cameraToken = randomBytes(24).toString('hex');
    await repository.insertCamera({
      roomId: cameraRoomId,
      name: 'MacBook Built-in Camera',
      tokenHash: hash(cameraToken),
      tokenPrefix: cameraToken.slice(0, 8),
      cameraIndex: 0,
      confidenceThreshold: 0.5,
      detectionIntervalSeconds: 2,
      absenceGraceSeconds: 10,
      observationIntervalSeconds: 30,
      modelName: 'yolo26n.pt',
    });
  });

  afterAll(async () => {
    if (db && roomIds.length) {
      await db.none(`DELETE FROM room_object_sightings WHERE room_id = ANY($1::uuid[])`, [roomIds]);
      await db.none(`DELETE FROM room_occupancy_alerts WHERE room_id = ANY($1::uuid[])`, [roomIds]);
      await db.none(`DELETE FROM room_occupancy_events WHERE room_id = ANY($1::uuid[])`, [roomIds]);
      await db.none(`DELETE FROM room_presence_current WHERE room_id = ANY($1::uuid[])`, [roomIds]);
      await db.none(`DELETE FROM room_devices WHERE room_id = ANY($1::uuid[])`, [roomIds]);
      await db.none(`DELETE FROM rooms WHERE id = ANY($1::uuid[])`, [roomIds]);
    }
    if (app) await app.close();
    if (db) await db.$pool.end();
  });

  it('exposes the Velxio routes without a user JWT', () => {
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, OccupancyController.prototype.velxioRooms)).toBe(true);
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, OccupancyController.prototype.velxioEvent)).toBe(true);
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, OccupancyController.prototype.velxioCamera)).toBe(true);
  });

  it('returns active rooms that can accept the Sense board', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/occupancy/v1/velxio/rooms')
      .set('X-Device-Token', TOKEN);

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    const ids = response.body.data.map((room: { id: string }) => room.id);
    expect(ids).toContain(openRoomId);
    expect(ids).not.toContain(inactiveRoomId);
    expect(ids).not.toContain(cameraRoomId);
    const room = response.body.data.find((item: { id: string }) => item.id === openRoomId);
    expect(room).toMatchObject({
      roomNumber: `VX-${suffix}`,
      building: 'Velxio Test',
      description: 'Velxio open room',
      roomType: 'SEMINAR',
      capacity: 18,
      bookingType: 'FULLY',
      device: null,
    });
    expect(JSON.stringify(response.body)).not.toContain(TOKEN);
    expect(room.token).toBeUndefined();
  });

  it('rejects a missing or invalid integration token', async () => {
    const missing = await request(app.getHttpServer()).get('/api/occupancy/v1/velxio/rooms');
    const invalid = await request(app.getHttpServer())
      .post('/api/occupancy/v1/velxio/events')
      .set('X-Device-Token', 'wrong-token')
      .send({ roomId: openRoomId, eventType: 'PERSON_DETECTED', detectedAt: new Date().toISOString() });
    expect(missing.status).toBe(401);
    expect(invalid.status).toBe(401);
    expect(invalid.body.success).toBe(false);
  });

  it('rejects an unknown room, a bad event type, and a forged source', async () => {
    const missingRoom = await request(app.getHttpServer())
      .post('/api/occupancy/v1/velxio/events')
      .set('X-Device-Token', TOKEN)
      .send({
        roomId: '11111111-1111-4111-8111-111111111111',
        eventType: 'PERSON_DETECTED',
        detectedAt: new Date().toISOString(),
      });
    const badType = await request(app.getHttpServer())
      .post('/api/occupancy/v1/velxio/events')
      .set('X-Device-Token', TOKEN)
      .send({ roomId: openRoomId, eventType: 'NO_PERSON_DETECTED', detectedAt: new Date().toISOString() });
    const forged = await request(app.getHttpServer())
      .post('/api/occupancy/v1/velxio/events')
      .set('X-Device-Token', TOKEN)
      .send({
        roomId: openRoomId,
        eventType: 'PERSON_DETECTED',
        detectedAt: new Date().toISOString(),
        source: 'MACBOOK_CAMERA',
        inferenceMode: 'REAL_AI',
      });
    const inactive = await request(app.getHttpServer())
      .post('/api/occupancy/v1/velxio/events')
      .set('X-Device-Token', TOKEN)
      .send({
        roomId: inactiveRoomId,
        eventType: 'PERSON_DETECTED',
        detectedAt: new Date().toISOString(),
      });
    expect(missingRoom.status).toBe(404);
    expect(badType.status).toBe(400);
    expect(forged.status).toBe(400);
    expect(inactive.status).toBe(404);
  });

  it('stores simulated presence and keeps the MacBook camera path intact', async () => {
    const detectedAt = new Date(Date.now() - 5000).toISOString();
    const detected = await request(app.getHttpServer())
      .post('/api/occupancy/v1/velxio/events')
      .set('X-Device-Token', TOKEN)
      .send({ roomId: openRoomId, eventType: 'PERSON_DETECTED', detectedAt });
    expect(detected.status).toBe(200);
    expect(detected.body.data).toMatchObject({
      accepted: true,
      stored: true,
      duplicate: false,
      message: 'Occupancy event accepted',
      source: 'SIMULATOR',
      inferenceMode: 'SYNTHETIC_SIGNAL',
      occupancyStatus: 'OCCUPIED',
    });

    const repeated = await request(app.getHttpServer())
      .post('/api/occupancy/v1/velxio/events')
      .set('X-Device-Token', TOKEN)
      .send({
        roomId: openRoomId,
        eventType: 'PERSON_DETECTED',
        detectedAt: new Date(Date.now() - 4000).toISOString(),
      });
    expect(repeated.status).toBe(200);
    expect(repeated.body.data).toMatchObject({
      stored: false,
      duplicate: false,
      reason: 'unchanged',
      message: 'Occupancy state unchanged',
    });
    const sameInstant = await request(app.getHttpServer())
      .post('/api/occupancy/v1/velxio/events')
      .set('X-Device-Token', TOKEN)
      .send({ roomId: openRoomId, eventType: 'PERSON_DETECTED', detectedAt });
    expect(sameInstant.status).toBe(200);
    expect(sameInstant.body.data.stored).toBe(false);
    const beforeLeave = await db.one(
      `SELECT count(*)::int AS count FROM room_occupancy_events WHERE room_id = $1`,
      [openRoomId],
    );
    expect(beforeLeave.count).toBe(1);

    const occupied = await service.rooms();
    const occupiedRoom = occupied.find((room) => room.id === openRoomId);
    expect(occupiedRoom?.displayStatus).toBe('OCCUPIED');
    expect(occupiedRoom?.source).toBe('SIMULATOR');
    expect(occupiedRoom?.device.type).toBe('XIAO_ESP32S3_SENSE');
    const dashboard = await service.dashboard();
    expect(dashboard.byRoom.some((room) => room.roomId === openRoomId)).toBe(true);

    const leftAt = new Date().toISOString();
    const left = await request(app.getHttpServer())
      .post('/api/occupancy/v1/velxio/events')
      .set('X-Device-Token', TOKEN)
      .send({ roomId: openRoomId, eventType: 'PERSON_LEFT', detectedAt: leftAt });
    expect(left.status).toBe(200);
    expect(left.body.data).toMatchObject({
      stored: true,
      source: 'SIMULATOR',
      inferenceMode: 'SYNTHETIC_SIGNAL',
      occupancyStatus: 'VACANT',
      message: 'Occupancy event accepted',
    });

    const presence = await db.one(
      `
        SELECT presence_status AS "presenceStatus",
               source,
               last_person_at AS "lastPersonAt"
        FROM room_presence_current
        WHERE room_id = $1
      `,
      [openRoomId],
    );
    expect(presence.presenceStatus).toBe('VACANT');
    expect(presence.source).toBe('SIMULATOR');
    expect(new Date(presence.lastPersonAt).toISOString()).toBe(detectedAt);

    const events = await db.any(
      `
        SELECT event_type AS "eventType", source, inference_mode AS "inferenceMode"
        FROM room_occupancy_events
        WHERE room_id = $1
        ORDER BY detected_at
      `,
      [openRoomId],
    );
    expect(events).toEqual([
      { eventType: 'PERSON_DETECTED', source: 'SIMULATOR', inferenceMode: 'SYNTHETIC_SIGNAL' },
      { eventType: 'PERSON_LEFT', source: 'SIMULATOR', inferenceMode: 'SYNTHETIC_SIGNAL' },
    ]);
    const vacant = (await service.rooms()).find((room) => room.id === openRoomId);
    expect(vacant?.displayStatus).toBe('VACANT');
    expect(new Date(vacant?.lastPersonAt).toISOString()).toBe(detectedAt);

    const blocked = await request(app.getHttpServer())
      .post('/api/occupancy/v1/velxio/events')
      .set('X-Device-Token', TOKEN)
      .send({
        roomId: cameraRoomId,
        eventType: 'PERSON_DETECTED',
        detectedAt: new Date().toISOString(),
      });
    expect(blocked.status).toBe(409);

    const camera = await repository.findActiveDevice(cameraRoomId);
    await service.setMonitoring(cameraRoomId, { enabled: true });
    const cameraEvent = await service.ingest(cameraToken, {
      eventType: 'PERSON_DETECTED',
      detectedAt: new Date().toISOString(),
      confidence: 0.91,
      source: 'MACBOOK_CAMERA',
      inferenceMode: 'REAL_AI',
      modelName: 'yolo26n.pt',
      roomId: cameraRoomId,
    });
    expect(cameraEvent.stored).toBe(true);
    expect(cameraEvent.event?.source).toBe('MACBOOK_CAMERA');
    expect(cameraEvent.event?.inferenceMode).toBe('REAL_AI');
    await service.heartbeat(cameraToken, camera.id);
    const monitored = await service.rooms();
    const cameraCard = monitored.find((room) => room.id === cameraRoomId);
    expect(cameraCard?.device.type).toBe('LOCAL_CAMERA');
    expect(cameraCard?.source).toBe('MACBOOK_CAMERA');
    expect(cameraCard?.displayStatus).toBe('OCCUPIED');
    expect(monitored.find((room) => room.id === openRoomId)?.source).toBe('SIMULATOR');
  });
});

function hash(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

async function insertRoom(db: IDatabase<any>, state: number, roomNumber: string, description: string) {
  const row = await db.one<{ id: string }>(
    `
      INSERT INTO rooms (
        created_at, created_by, state, building, room_number, room_type,
        booking_type, capacity, description, booking_approval
      ) VALUES (
        now(), 1, $1, 'Velxio Test', $2, 'SEMINAR'::room_types, 'FULLY'::booking_types,
        18, $3, 'NOT_REQUIRED'::booking_approval_types
      )
      RETURNING id
    `,
    [state, roomNumber, description],
  );
  return row.id;
}
