// Six occupancy demonstrations against the running API.
// Presence posted here is a synthetic signal (source SIMULATOR), not camera inference.
//
// 1. Unbooked room: person enters, then leaves.
// 2. Booked room: person arrives and leaves inside the booking.
// 3. Booked room, nobody arrives: possible no-show after the grace period.
// 4. Person still present after the booking: possible overstay.
// 5. Unbooked visit, then a booking starts: the earlier event keeps its original context.
// 6. Simulator stops and the heartbeat goes stale: the room becomes device-offline.
//    Stored history is left as it was.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const env = Object.fromEntries(
  readFileSync(new URL('../.env', import.meta.url), 'utf8')
    .split('\n')
    .filter((line) => line && !line.startsWith('#') && line.includes('='))
    .map((line) => {
      const index = line.indexOf('=');
      return [line.slice(0, index), line.slice(index + 1)];
    }),
);

const base = 'http://127.0.0.1:7001/api';
const date = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Vienna',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
}).format(new Date());

function sql(statement) {
  return execFileSync(
    'psql',
    [env.DATABASE_URL, '-v', 'ON_ERROR_STOP=1', '-t', '-A', '-c', statement],
    { encoding: 'utf8' },
  ).trim();
}

async function call(path, { method = 'GET', token, deviceToken, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (deviceToken) headers['X-Device-Token'] = deviceToken;
  const response = await fetch(base + path, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(`${method} ${path} -> ${response.status} ${JSON.stringify(payload)}`);
    error.status = response.status;
    throw error;
  }
  return payload.data;
}

function at(time) {
  return `${date}T${time}:00+01:00`;
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function event(device, eventType, time) {
  return call('/occupancy/v1/devices/events', {
    method: 'POST',
    deviceToken: device.token,
    body: {
      eventType,
      detectedAt: time,
      source: 'SIMULATOR',
      inferenceMode: 'SYNTHETIC_SIGNAL',
    },
  });
}

async function roomRow(token, roomId) {
  const rooms = await call('/occupancy/v1/rooms', { token });
  return rooms.find((room) => room.id === roomId);
}

async function main() {
  const login = await call('/auth/login', {
    method: 'POST',
    body: { email: env.ADMIN_EMAIL, password: env.ADMIN_PASSWORD },
  });
  const token = login.accessToken;

  sql(`
    DELETE FROM room_occupancy_alerts
    WHERE room_id IN (SELECT room_id FROM room_devices WHERE name LIKE 'Demo Sense %');
    DELETE FROM room_occupancy_events
    WHERE device_id IN (SELECT id FROM room_devices WHERE name LIKE 'Demo Sense %');
    DELETE FROM room_presence_current
    WHERE room_id IN (SELECT room_id FROM room_devices WHERE name LIKE 'Demo Sense %');
    DELETE FROM room_devices WHERE name LIKE 'Demo Sense %';
    UPDATE room_bookings
    SET state = 0, status = 'CANCELED', updated_at = now()
    WHERE description LIKE 'Occupancy demo:%' AND state = 1;
  `);

  const roomLines = sql(`
    SELECT r.id || '|' || COALESCE(r.building, '') || '|' || COALESCE(r.room_number, '')
    FROM rooms r
    WHERE r.state = 1
      AND NOT EXISTS (
        SELECT 1 FROM room_devices d WHERE d.room_id = r.id AND d.state = 1
      )
      AND NOT EXISTS (
        SELECT 1 FROM room_bookings b
        WHERE b.room_id = r.id AND b.state = 1 AND b.date = '${date}'::date
          AND b.status IN ('APPROVED', 'UNDER_REVIEW')
      )
    ORDER BY r.room_number
    LIMIT 6
  `).split('\n').filter(Boolean);
  assert(roomLines.length === 6, `Need 6 free rooms, found ${roomLines.length}`);
  const rooms = roomLines.map((line) => {
    const [id, building, roomNumber] = line.split('|');
    return { id, building, roomNumber, label: `${building} ${roomNumber}`.trim() };
  });
  const [roomA, roomB, roomC, roomD, roomE, roomF] = rooms;

  async function assign(room, name) {
    const created = await call(`/occupancy/v1/rooms/${room.id}/device`, {
      method: 'POST',
      token,
      body: { name },
    });
    assert(created.token, `Token missing for ${name}`);
    return { ...room, deviceId: created.id, token: created.token };
  }

  const deviceA = await assign(roomA, 'Demo Sense A');
  const deviceB = await assign(roomB, 'Demo Sense B');
  const deviceC = await assign(roomC, 'Demo Sense C');
  const deviceD = await assign(roomD, 'Demo Sense D');
  const deviceE = await assign(roomE, 'Demo Sense E');
  const deviceF = await assign(roomF, 'Demo Sense F');

  for (const device of [deviceA, deviceB, deviceC, deviceD, deviceE, deviceF]) {
    await call(`/occupancy/v1/rooms/${device.id}/simulator`, {
      method: 'POST',
      token,
      body: { action: 'start' },
    });
  }

  const crossed = await fetch(base + '/occupancy/v1/devices/events', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Device-Token': deviceA.token,
    },
    body: JSON.stringify({
      eventType: 'PERSON_DETECTED',
      detectedAt: new Date().toISOString(),
      source: 'SIMULATOR',
      inferenceMode: 'SYNTHETIC_SIGNAL',
      roomId: deviceB.id,
    }),
  });
  assert(crossed.status === 403, `A device for another room should be rejected, got ${crossed.status}`);

  const entered = await event(deviceA, 'PERSON_DETECTED', new Date().toISOString());
  assert(entered.event.classification === 'OCCUPIED_WITHOUT_BOOKING', 'Demo 1 enter');
  let current = await roomRow(token, deviceA.id);
  assert(current.displayStatus === 'OCCUPIED', 'Demo 1 occupied');
  assert(current.classification === 'OCCUPIED_WITHOUT_BOOKING', 'Demo 1 class');
  const left = await event(deviceA, 'NO_PERSON_DETECTED', new Date(Date.now() + 1000).toISOString());
  assert(left.event.classification === 'VACANT', 'Demo 1 leave');
  current = await roomRow(token, deviceA.id);
  assert(current.displayStatus === 'VACANT', 'Demo 1 vacant');

  const adminId = sql(`SELECT id FROM auth_users WHERE lower(username) = lower('${env.ADMIN_EMAIL.replace(/'/g, '')}') AND state = 1 LIMIT 1`);
  function book(roomId, start, end, description) {
    return sql(`
      INSERT INTO room_bookings (
        created_at, created_by, state, room_id, user_id, date, start_hour, end_hour,
        status, description, participants_count
      ) VALUES (
        now(), ${adminId}, 1, '${roomId}', ${adminId}, '${date}'::date,
        '${start}'::time, '${end}'::time, 'APPROVED', '${description}', 2
      )
      RETURNING id
    `);
  }

  book(deviceB.id, '10:00', '11:00', 'Occupancy demo: normal booking');
  const arrived = await event(deviceB, 'PERSON_DETECTED', at('10:05'));
  assert(arrived.event.classification === 'OCCUPIED_WITH_BOOKING', 'Demo 2 arrive');
  const departed = await event(deviceB, 'NO_PERSON_DETECTED', at('10:50'));
  assert(departed.event.classification === 'VACANT', 'Demo 2 leave');
  assert(departed.event.bookingContext === 'WITH_ACTIVE_BOOKING', 'Demo 2 still inside the booking');

  book(deviceC.id, '11:00', '12:00', 'Occupancy demo: no-show');
  const vacantDuring = await event(deviceC, 'NO_PERSON_DETECTED', at('11:20'));
  assert(vacantDuring.event.classification === 'BOOKED_BUT_VACANT', 'Demo 3 vacant during booking');
  const noShow = await call('/occupancy/v1/alerts?status=OPEN&limit=50', { token });
  assert(
    noShow.items.some((alert) => alert.roomId === deviceC.id && alert.alertType === 'POSSIBLE_NO_SHOW'),
    'Demo 3 alert',
  );

  book(deviceD.id, '12:00', '13:00', 'Occupancy demo: overstay');
  const duringBooking = await event(deviceD, 'PERSON_DETECTED', at('12:10'));
  assert(duringBooking.event.classification === 'OCCUPIED_WITH_BOOKING', 'Demo 4 during booking');
  const stayed = await event(deviceD, 'PERSON_DETECTED', at('13:15'));
  assert(stayed.event.classification === 'OCCUPIED_AFTER_BOOKING', 'Demo 4 overstay class');
  const overstay = await call('/occupancy/v1/alerts?status=OPEN&limit=50', { token });
  assert(
    overstay.items.some((alert) => alert.roomId === deviceD.id && alert.alertType === 'POSSIBLE_OVERSTAY'),
    'Demo 4 alert',
  );

  const early = await event(deviceE, 'PERSON_DETECTED', at('13:30'));
  assert(early.event.classification === 'OCCUPIED_WITHOUT_BOOKING', 'Demo 5 before any booking');
  book(deviceE.id, '14:00', '18:00', 'Occupancy demo: booking after arrival');
  const during = await event(deviceE, 'PERSON_DETECTED', new Date().toISOString());
  assert(during.event.classification === 'OCCUPIED_WITH_BOOKING', 'Demo 5 during booking');
  const history = await call(
    `/occupancy/v1/rooms/${deviceE.id}/history?date=${date}&limit=20&offset=0`,
    { token },
  );
  const original = history.items.find((item) => item.classification === 'OCCUPIED_WITHOUT_BOOKING');
  assert(original, 'Demo 5 keeps the earlier unbooked event');

  const seen = await event(deviceF, 'PERSON_DETECTED', new Date().toISOString());
  assert(seen.stored, 'Demo 6 observation stored');
  const before = await call(
    `/occupancy/v1/rooms/${deviceF.id}/history?date=${date}&limit=20&offset=0`,
    { token },
  );
  await call(`/occupancy/v1/rooms/${deviceF.id}/simulator`, {
    method: 'POST',
    token,
    body: { action: 'stop' },
  });
  sql(`
    UPDATE room_devices
    SET last_heartbeat = now() - interval '3 minutes'
    WHERE id = '${deviceF.deviceId}'
  `);
  await call('/occupancy/v1/maintenance/tick', { method: 'POST', token });
  current = await roomRow(token, deviceF.id);
  assert(current.displayStatus === 'DEVICE_OFFLINE', `Demo 6 status ${current.displayStatus}`);
  const after = await call(
    `/occupancy/v1/rooms/${deviceF.id}/history?date=${date}&limit=20&offset=0`,
    { token },
  );
  assert(after.total === before.total, 'Demo 6 history unchanged');
  const offlineAlerts = await call('/occupancy/v1/alerts?status=OPEN&limit=50', { token });
  assert(
    offlineAlerts.items.some((alert) => alert.roomId === deviceF.id && alert.alertType === 'DEVICE_OFFLINE'),
    'Demo 6 alert',
  );

  const timeline = await call(`/occupancy/v1/rooms/${deviceB.id}/timeline?date=${date}`, { token });
  assert(timeline.bookings.length === 1, 'Demo 2 timeline booking');
  assert(
    timeline.slices.some((slice) => slice.occupancyStatus === 'OCCUPIED' && slice.bookingId),
    'Demo 2 timeline occupied during booking',
  );

  const dashboard = await call('/occupancy/v1/dashboard', { token });
  console.log(JSON.stringify({
    date,
    rooms: [deviceA, deviceB, deviceC, deviceD, deviceE, deviceF].map((room) => room.label),
    dashboard: {
      monitoredRooms: dashboard.monitoredRooms,
      occupiedRooms: dashboard.occupiedRooms,
      vacantRooms: dashboard.vacantRooms,
      occupiedWithoutBooking: dashboard.occupiedWithoutBooking,
      bookedButVacant: dashboard.bookedButVacant,
      devicesOnline: dashboard.devicesOnline,
      devicesOffline: dashboard.devicesOffline,
    },
  }, null, 2));
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
