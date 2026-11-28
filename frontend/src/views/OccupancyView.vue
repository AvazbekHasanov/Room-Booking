<template>
  <section>
    <div class="page-head">
      <div>
        <h1>Room occupancy</h1>
        <p>Camera presence is recorded even when a room has no booking. Scheduled use and actual use stay separate.</p>
      </div>
    </div>
    <form v-if="auth.can('OCCUPANCY_MANAGE') && rules" class="panel stack" @submit.prevent="saveRules">
      <h2>Occupancy-based booking rules</h2>
      <p class="muted">These rules use camera observations. Offline time is not counted as an empty room.</p>
      <div class="field">
        <label for="vacancy-threshold">Early finish vacancy threshold (minutes)</label>
        <InputNumber id="vacancy-threshold" v-model="rules.earlyFinishVacancyMinutes" :min="1" :max="240" />
        <small class="muted">After a person has been detected and then leaves, an administrator is asked to review the booking once the room stays empty for this long. The booking is not canceled automatically.</small>
      </div>
      <div class="field">
        <label for="noshow-threshold">No-show threshold (minutes)</label>
        <InputNumber id="noshow-threshold" v-model="rules.noShowGraceMinutes" :min="1" :max="180" />
        <small class="muted">Used only when nobody has been detected. Another request can release the room after this many minutes of confirmed absence.</small>
      </div>
      <div class="field">
        <label for="overstay">Overstay grace (minutes)</label>
        <InputNumber id="overstay" v-model="rules.overstayGraceMinutes" :min="0" :max="180" />
        <small class="muted">A person still detected this long after a booking ends is shown as a possible overstay.</small>
      </div>
      <div class="field">
        <label for="early-arrival">Early-arrival window (minutes)</label>
        <InputNumber id="early-arrival" v-model="rules.earlyArrivalMinutes" :min="0" :max="180" />
        <small class="muted">A person seen this long before the start is associated with the upcoming booking. They are not counted as having arrived for a no-show check.</small>
      </div>
      <div class="field">
        <label for="heartbeat">Heartbeat timeout (seconds)</label>
        <InputNumber id="heartbeat" v-model="rules.heartbeatTimeoutSeconds" :min="1" :max="3600" />
        <small class="muted">If the camera stops reporting for this long, occupancy becomes unknown. It is not marked empty.</small>
      </div>
      <div class="field">
        <label for="periodic">Observation interval (seconds)</label>
        <InputNumber id="periodic" v-model="rules.periodicIntervalSeconds" :min="30" :max="3600" />
        <small class="muted">How often a repeated empty or occupied reading is stored.</small>
      </div>
      <div class="field">
        <label for="retention">Keep occupancy history (days)</label>
        <InputNumber id="retention" v-model="rules.retentionDays" :min="7" :max="3650" />
      </div>
      <div class="field">
        <label><input v-model="rules.earlyFinishAlertsEnabled" type="checkbox" /> Enable early-finish alerts</label>
      </div>
      <div class="field">
        <label><input v-model="rules.autoNoShowReleaseEnabled" type="checkbox" /> Enable automatic no-show release</label>
        <small class="muted">Stays off until you turn it on. A booking that already had a person detected is never released by this rule.</small>
      </div>
      <Button type="submit" label="Save rules" :loading="savingRules" />
    </form>

    <p class="slot-note">
      The MacBook camera is watched by a Python process on this computer. YOLO decides whether a person is in the frame.
      Frames stay on the Mac. The preview window shows the boxes and the confidence. Images are not saved.
    </p>

    <p v-if="refreshedAt" class="muted">Updated {{ refreshedAt }}. A stale or offline camera is shown as unknown, not as an empty room.</p>
    <div class="filters">
      <Select v-model="buildingFilter" :options="buildingOptions" placeholder="Building" showClear />
      <Select v-model="statusFilter" :options="statusFilters" optionLabel="label" optionValue="value" placeholder="Occupancy" showClear />
      <Select v-model="monitorFilter" :options="monitorFilters" optionLabel="label" optionValue="value" placeholder="Monitoring" showClear />
    </div>
    <div v-if="dashboard" class="cards">
      <div class="stat"><span>Monitored rooms</span><strong>{{ dashboard.monitoredRooms }}</strong></div>
      <div class="stat"><span>Occupied now</span><strong>{{ dashboard.occupiedRooms }}</strong></div>
      <div class="stat"><span>Vacant now</span><strong>{{ dashboard.vacantRooms }}</strong></div>
      <div class="stat"><span>Occupied, no booking</span><strong>{{ dashboard.occupiedWithoutBooking }}</strong></div>
      <div class="stat"><span>Booked, nobody detected</span><strong>{{ dashboard.bookedButVacant }}</strong></div>
      <div class="stat"><span>Devices online / offline</span><strong>{{ dashboard.devicesOnline }} / {{ dashboard.devicesOffline }}</strong></div>
      <div class="stat"><span>Occupied hours today</span><strong>{{ dashboard.occupancyHours }}</strong></div>
      <div class="stat"><span>Known-time utilization</span><strong>{{ dashboard.utilizationPercent }}%</strong></div>
    </div>

    <div v-if="dashboard" class="chart-grid">
      <article class="panel">
        <h2>Occupied minutes by hour</h2>
        <div class="bars">
          <div v-for="item in dashboard.byHour" :key="item.hour" class="bar">
            <span :style="{ height: barHeight(item.occupiedMinutes, maxHour) }"></span>
            <small>{{ item.hour }}</small>
          </div>
        </div>
      </article>
      <article class="panel">
        <h2>Booked time and actual occupancy</h2>
        <p class="muted">Minutes today. Unknown and offline time is left out of utilization.</p>
        <div class="compare">
          <div>
            <span>Booked</span>
            <strong>{{ dashboard.bookedVersusOccupied.bookedMinutes }} min</strong>
            <i :style="{ width: compareWidth(dashboard.bookedVersusOccupied.bookedMinutes) }"></i>
          </div>
          <div>
            <span>Occupied during a booking</span>
            <strong>{{ dashboard.bookedVersusOccupied.occupiedDuringBooking }} min</strong>
            <i class="during" :style="{ width: compareWidth(dashboard.bookedVersusOccupied.occupiedDuringBooking) }"></i>
          </div>
          <div>
            <span>Occupied without a booking</span>
            <strong>{{ dashboard.bookedVersusOccupied.occupiedWithoutBooking }} min</strong>
            <i class="without" :style="{ width: compareWidth(dashboard.bookedVersusOccupied.occupiedWithoutBooking) }"></i>
          </div>
        </div>
      </article>
      <article class="panel">
        <h2>Occupied minutes by room</h2>
        <div v-for="item in dashboard.byRoom" :key="item.roomId" class="compare">
          <div>
            <span>{{ item.name }}</span>
            <strong>{{ item.occupiedMinutes }} occupied · {{ item.bookedMinutes }} booked</strong>
            <i :style="{ width: compareWidth(item.occupiedMinutes) }"></i>
          </div>
        </div>
      </article>
    </div>

    <div class="panel" style="margin-bottom: 14px">
      <h2>Alerts</h2>
      <DataTable :value="alerts" dataKey="id" lazy paginator :rows="pageSize" :first="alertOffset" :totalRecords="alertTotal" alwaysShowPaginator :rowsPerPageOptions="pageSizeOptions" :paginatorTemplate="paginatorTemplate" :currentPageReportTemplate="pageReportTemplate" @page="onAlertPage">
        <Column header="No." style="width: 4.5rem"><template #body="{ index }">{{ alertOffset + index + 1 }}</template></Column>
        <Column header="When"><template #body="{ data }">{{ formatWhen(data.alertAt) }}</template></Column>
        <Column header="Room"><template #body="{ data }">{{ data.building }} · {{ data.roomNumber }}</template></Column>
        <Column header="Type"><template #body="{ data }">{{ alertTypeLabel[data.alertType] || data.alertType }}</template></Column>
        <Column field="description" header="Detail" />
        <Column header=""><template #body="{ data }"><Button v-if="data.resolutionStatus === 'OPEN'" label="Resolve" text @click="resolve(data.id)" /></template></Column>
        <template #empty>No alerts.</template>
      </DataTable>
    </div>

    <div v-if="auth.can('OCCUPANCY_MANAGE')" class="panel" style="margin-bottom: 14px">
      <h2>Assign the MacBook camera</h2>
      <p class="muted">Choose an existing room. Then start the Python agent. Start monitoring opens the camera.</p>
      <div class="filters">
        <InputText v-model="roomSearch" class="grow" placeholder="Search a room" @keyup.enter="searchRooms" />
        <Button label="Search" @click="searchRooms" />
      </div>
      <div class="filters">
        <label>Camera index <InputNumber v-model="cameraIndex" :min="0" :max="8" /></label>
        <label>Confidence <InputNumber v-model="confidence" :min="0.05" :max="0.99" :minFractionDigits="2" :maxFractionDigits="2" :step="0.05" /></label>
        <label>Check every (s) <InputNumber v-model="detectionInterval" :min="1" :max="30" /></label>
        <label>Absence grace (s) <InputNumber v-model="absenceGrace" :min="1" :max="120" /></label>
      </div>
      <div v-for="room in roomHits" :key="room.id" class="assign-row">
        <span>{{ roomName(room) }}</span>
        <Button label="Register MacBook camera" size="small" @click="registerCamera(room.id)" />
      </div>
      <p v-if="cameraReady" class="slot-note">Camera registered. The agent token is stored on this Mac. Start the Python agent, then press Start monitoring.</p>
    </div>

    <article v-if="insights" class="panel" style="margin-bottom: 14px">
      <h2>Reserved time and confirmed use</h2>
      <p class="muted">{{ insights.note }}</p>
      <p v-for="room in insights.rooms" :key="room.roomId">{{ room.explanation }}</p>
      <p v-if="!insights.rooms.length" class="muted">No monitored room has a measurement for today yet.</p>
      <p class="muted">
        Bookings currently marked as a possible no-show: {{ countLifecycle('POSSIBLE_NO_SHOW') }}.
        Confirmed early finishes: {{ countLifecycle('FINISHED_EARLY') }}.
        Automatic releases: {{ countLifecycle('AUTO_RELEASED') }}.
      </p>
    </article>
    <article v-if="objects.length" class="panel" style="margin-bottom: 14px">
      <h2>Objects detected</h2>
      <p class="muted">These are object categories seen by the camera. A sighting is not a confirmed lost item, and the system does not know who it belongs to.</p>
      <ul class="object-list">
        <li v-for="item in objects" :key="`${item.roomId}-${item.label}`">
          <strong>{{ item.label }}</strong>
          <span>{{ item.building }} · {{ item.roomNumber }} · {{ item.latestType === 'GONE' ? 'No longer observed' : 'Still observed' }} · {{ item.category === 'ITEM' ? 'Possible item left behind' : 'Room fixture' }}</span>
          <small>{{ formatWhen(item.firstSeen) }} – {{ formatWhen(item.lastSeen) }}</small>
        </li>
      </ul>
    </article>

    <div class="occ-grid">
      <article v-for="room in visibleRooms" :key="room.id" class="panel occ-card">
        <div class="occ-top">
          <div>
            <strong>{{ room.name }}</strong>
            <span class="status-pill" :class="room.displayStatus">{{ occupancyStatusLabel[room.displayStatus] }}</span>
          </div>
          <RouterLink :to="`/occupancy/${room.id}`">History</RouterLink>
        </div>
        <p>{{ statusLine(room) }}</p>
        <p class="muted">
          {{ room.booking ? `Booking ${room.booking.startHour}–${room.booking.endHour}` : 'No active booking' }}
        </p>
        <p class="muted">
          {{ room.device.name }}
          · {{ deviceKind(room) }}
          · {{ connectionLabel(room) }}
        </p>
        <p v-if="occupancySourceLabel(room.source, room.device.modelName)" class="muted">
          {{ occupancySourceLabel(room.source, room.device.modelName) }}
        </p>
        <p class="muted">Last person {{ formatWhen(room.lastPersonAt) }}</p>
        <p class="muted">
          Last detection {{ formatWhen(room.lastObservedAt) }}
          <template v-if="room.lastConfidence != null"> · confidence {{ Math.round(room.lastConfidence * 100) }}%</template>
          <template v-if="room.device.lastFps != null"> · {{ room.device.lastFps }} fps</template>
        </p>
        <div v-if="auth.can('OCCUPANCY_MANAGE') && room.device.type === 'LOCAL_CAMERA'" class="actions">
          <Button v-if="!room.device.monitoringEnabled" label="Start monitoring" size="small" @click="monitor(room.id, true)" />
          <Button v-else label="Stop monitoring" size="small" severity="secondary" @click="monitor(room.id, false)" />
        </div>
      </article>
    </div>
    <p v-if="!rooms.length" class="panel empty">No room has a device yet.</p>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { useToast } from 'primevue/usetoast';
import Button from 'primevue/button';
import Column from 'primevue/column';
import DataTable, { type DataTablePageEvent } from 'primevue/datatable';
import InputNumber from 'primevue/inputnumber';
import InputText from 'primevue/inputtext';
import Select from 'primevue/select';
import { api, errorMessage, http } from '../api';
import { alertTypeLabel, occupancyClassLabel, occupancySourceLabel, occupancyStatusLabel, roomName } from '../format';
import { pageReportTemplate, pageSizeOptions, paginatorTemplate } from '../pagination';
import { useAuthStore } from '../stores/auth';

interface RoomCard {
  id: string;
  name: string;
  building: string;
  displayStatus: string;
  classification: string | null;
  lastObservedAt: string | null;
  lastPersonAt: string | null;
  lastConfidence: number | null;
  source: string | null;
  booking: { startHour: string; endHour: string } | null;
  device: {
    name: string;
    type: string;
    connectionStatus: string;
    monitoringEnabled: boolean;
    modelName: string | null;
    lastFps: number | null;
  };
}
interface Dashboard {
  monitoredRooms: number;
  occupiedRooms: number;
  vacantRooms: number;
  occupiedWithoutBooking: number;
  bookedButVacant: number;
  devicesOnline: number;
  devicesOffline: number;
  occupancyHours: number;
  utilizationPercent: number;
  byHour: { hour: number; occupiedMinutes: number }[];
  byRoom: { roomId: string; name: string; occupiedMinutes: number; bookedMinutes: number }[];
  bookedVersusOccupied: { bookedMinutes: number; occupiedDuringBooking: number; occupiedWithoutBooking: number };
}

const auth = useAuthStore();
const toast = useToast();
const rooms = ref<RoomCard[]>([]);
const dashboard = ref<Dashboard | null>(null);
const alerts = ref<any[]>([]);
const alertTotal = ref(0);
const alertOffset = ref(0);
const pageSize = ref(10);
const roomSearch = ref('');
const roomHits = ref<{ id: string; building: string; roomNumber: string }[]>([]);
const cameraReady = ref(false);
const savingRules = ref(false);
const rules = ref<{
  earlyFinishVacancyMinutes: number;
  noShowGraceMinutes: number;
  overstayGraceMinutes: number;
  earlyArrivalMinutes: number;
  heartbeatTimeoutSeconds: number;
  periodicIntervalSeconds: number;
  retentionDays: number;
  earlyFinishAlertsEnabled: boolean;
  autoNoShowReleaseEnabled: boolean;
} | null>(null);
const insights = ref<{ note: string; rooms: { roomId: string; explanation: string }[]; counts: { lifecycle: string; count: number }[] } | null>(null);
const objects = ref<{ roomId: string; building: string; roomNumber: string; label: string; category: string; latestType: string; firstSeen: string; lastSeen: string }[]>([]);
const refreshedAt = ref('');
const statusFilter = ref<string | null>(null);
const monitorFilter = ref<string | null>(null);
const buildingFilter = ref<string | null>(null);
const statusFilters = [
  { value: 'OCCUPIED', label: 'Occupied' },
  { value: 'VACANT', label: 'Vacant' },
  { value: 'BOOKED_BUT_VACANT', label: 'Booked but empty' },
  { value: 'CAMERA_OFFLINE', label: 'Camera offline' },
  { value: 'DEVICE_OFFLINE', label: 'Device offline' },
  { value: 'UNKNOWN', label: 'Unknown' },
];
const monitorFilters = [
  { value: 'online', label: 'Online' },
  { value: 'offline', label: 'Offline' },
];
const cameraIndex = ref(0);
const confidence = ref(0.5);
const detectionInterval = ref(2);
const absenceGrace = ref(10);
let refreshTimer: ReturnType<typeof setInterval> | undefined;

const buildingOptions = computed(() => [...new Set(rooms.value.map((room) => room.building).filter(Boolean))]);
const visibleRooms = computed(() =>
  rooms.value.filter((room) => {
    if (buildingFilter.value && room.building !== buildingFilter.value) return false;
    if (statusFilter.value === 'BOOKED_BUT_VACANT') return room.classification === 'BOOKED_BUT_VACANT';
    if (statusFilter.value && room.displayStatus !== statusFilter.value) return false;
    if (monitorFilter.value === 'online' && room.device.connectionStatus !== 'ONLINE') return false;
    if (monitorFilter.value === 'offline' && room.device.connectionStatus === 'ONLINE') return false;
    return true;
  }),
);
const maxHour = computed(() => Math.max(1, ...(dashboard.value?.byHour.map((item) => item.occupiedMinutes) ?? [1])));
const maxCompare = computed(() => {
  const stats = dashboard.value?.bookedVersusOccupied;
  const roomMax = Math.max(0, ...(dashboard.value?.byRoom.map((item) => Math.max(item.occupiedMinutes, item.bookedMinutes)) ?? []));
  if (!stats) return Math.max(1, roomMax);
  return Math.max(1, roomMax, stats.bookedMinutes, stats.occupiedDuringBooking, stats.occupiedWithoutBooking);
});

onMounted(() => {
  load();
  loadRules();
  refreshTimer = setInterval(load, 4000);
});
onUnmounted(() => {
  if (refreshTimer) clearInterval(refreshTimer);
});

async function load() {
  const [roomRows, stats, alertPage, insightRows, objectRows] = await Promise.all([
    api<RoomCard[]>(http.get('/occupancy/v1/rooms')),
    api<Dashboard>(http.get('/occupancy/v1/dashboard')),
    api<{ items: any[]; total: number }>(http.get('/occupancy/v1/alerts', { params: { status: 'OPEN', limit: pageSize.value, offset: alertOffset.value } })),
    api<NonNullable<typeof insights.value>>(http.get('/occupancy/v1/insights')),
    api<typeof objects.value>(http.get('/occupancy/v1/objects')),
  ]);
  rooms.value = roomRows;
  dashboard.value = stats;
  alerts.value = alertPage.items;
  alertTotal.value = alertPage.total;
  insights.value = insightRows;
  objects.value = objectRows;
  refreshedAt.value = new Date().toLocaleTimeString('en-GB', { timeZone: 'Europe/Vienna', hour: '2-digit', minute: '2-digit' });
}

function countLifecycle(code: string) {
  return (insights.value?.counts ?? [])
    .filter((item) => item.lifecycle === code)
    .reduce((sum, item) => sum + item.count, 0);
}

function onAlertPage(event: DataTablePageEvent) {
  pageSize.value = event.rows;
  alertOffset.value = event.first;
  load();
}

async function loadRules() {
  if (!auth.can('OCCUPANCY_MANAGE')) return;
  rules.value = await api(http.get('/occupancy/v1/settings'));
}

async function saveRules() {
  if (!rules.value) return;
  savingRules.value = true;
  try {
    rules.value = await api(http.patch('/occupancy/v1/settings', {
      earlyFinishVacancyMinutes: rules.value.earlyFinishVacancyMinutes,
      noShowGraceMinutes: rules.value.noShowGraceMinutes,
      overstayGraceMinutes: rules.value.overstayGraceMinutes,
      earlyArrivalMinutes: rules.value.earlyArrivalMinutes,
      heartbeatTimeoutSeconds: rules.value.heartbeatTimeoutSeconds,
      periodicIntervalSeconds: rules.value.periodicIntervalSeconds,
      retentionDays: rules.value.retentionDays,
      earlyFinishAlertsEnabled: rules.value.earlyFinishAlertsEnabled,
      autoNoShowReleaseEnabled: rules.value.autoNoShowReleaseEnabled,
    }));
    toast.add({ severity: 'success', summary: 'Booking rules saved', life: 2500 });
  } catch (error) {
    toast.add({ severity: 'error', summary: errorMessage(error), life: 4000 });
  } finally {
    savingRules.value = false;
  }
}

async function searchRooms() {
  const data = await api<{ items: { id: string; building: string; roomNumber: string }[] }>(
    http.get('/rooms', { params: { search: roomSearch.value.trim(), limit: 8 } }),
  );
  roomHits.value = data.items;
}

async function registerCamera(roomId: string) {
  try {
    const created = await api<{ alreadyAssigned: boolean }>(
      http.post(`/occupancy/v1/rooms/${roomId}/camera`, {
        cameraIndex: cameraIndex.value,
        confidenceThreshold: confidence.value,
        detectionIntervalSeconds: detectionInterval.value,
        absenceGraceSeconds: absenceGrace.value,
        observationIntervalSeconds: 30,
      }),
    );
    cameraReady.value = true;
    toast.add({
      severity: 'success',
      summary: created.alreadyAssigned ? 'Camera settings updated' : 'MacBook camera registered',
      life: 2500,
    });
    await load();
  } catch (error) {
    toast.add({ severity: 'error', summary: errorMessage(error), life: 4000 });
  }
}

async function monitor(roomId: string, enabled: boolean) {
  try {
    await api(http.post(`/occupancy/v1/rooms/${roomId}/camera/monitoring`, { enabled }));
    await load();
  } catch (error) {
    toast.add({ severity: 'error', summary: errorMessage(error), life: 4000 });
  }
}

function deviceKind(room: RoomCard) {
  if (room.device.type === 'LOCAL_CAMERA') return room.device.modelName || 'YOLO';
  if (room.device.type === 'XIAO_ESP32S3_SENSE') return 'Velxio XIAO ESP32-S3 Sense';
  return room.device.type;
}

function connectionLabel(room: RoomCard) {
  if (room.displayStatus === 'CAMERA_OFFLINE') return 'Camera offline';
  if (room.device.type === 'LOCAL_CAMERA' && !room.device.monitoringEnabled) return 'Monitoring stopped';
  if (room.device.connectionStatus === 'ONLINE') return 'Online';
  return 'Offline';
}

function statusLine(room: RoomCard) {
  if (room.displayStatus === 'CAMERA_OFFLINE' && !room.lastObservedAt) {
    return 'Waiting for the Python agent. The preview opens on this Mac after the agent starts.';
  }
  if (room.displayStatus === 'CAMERA_OFFLINE') {
    return 'Camera offline. The last reading is kept, and the room is not marked vacant.';
  }
  if (room.displayStatus === 'DEVICE_OFFLINE') {
    return 'Device offline. The last reading is kept, and the room is not marked vacant.';
  }
  if (room.device.type === 'LOCAL_CAMERA' && !room.device.monitoringEnabled) {
    return 'Monitoring is stopped. Start it after the Python agent is running.';
  }
  return room.classification ? occupancyClassLabel[room.classification] : 'No detection yet';
}

async function resolve(id: string) {
  await api(http.post(`/occupancy/v1/alerts/${id}/resolve`));
  await load();
}

function barHeight(value: number, max: number) {
  return `${Math.max(4, (value / max) * 100)}%`;
}

function compareWidth(value: number) {
  return `${Math.max(4, (value / maxCompare.value) * 100)}%`;
}

function formatWhen(value: string | null) {
  if (!value) return '—';
  return new Date(value).toLocaleString();
}
</script>
