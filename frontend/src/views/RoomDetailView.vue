<template>
  <section>
    <div class="page-head">
      <div>
        <h1>{{ room ? roomName(room) : 'Room' }}</h1>
        <p>Room details and booking rules.</p>
      </div>
      <div class="actions">
        <Button v-if="room && auth.can('ROOM_UPDATE')" label="Edit" @click="router.push(`/rooms/${room.id}/edit`)" />
        <Button label="Find a time" severity="secondary" @click="router.push('/find')" />
        <Button v-if="room && (auth.can('OCCUPANCY_VIEW') || auth.can('OCCUPANCY_MANAGE'))" label="Occupancy" severity="secondary" @click="router.push(`/occupancy/${room.id}`)" />
      </div>
    </div>
    <div v-if="room && canSeeCamera" class="panel camera-live">
      <div class="camera-head">
        <div>
          <h2>Live camera</h2>
          <p>{{ report?.headline || 'Waiting for the camera' }}</p>
        </div>
        <span v-if="report" class="status-pill" :class="report.displayStatus">{{ occupancyStatusLabel[report.displayStatus] || report.displayStatus }}</span>
      </div>
      <div class="split">
        <figure>
          <img v-if="frameUrl" :src="frameUrl" alt="Last camera frame with detections marked" />
          <p v-else class="muted">No frame has arrived for this room yet.</p>
          <figcaption v-if="report?.capturedAt" class="muted">Last frame {{ capturedLabel }}</figcaption>
        </figure>
        <div>
          <p>{{ report?.report }}</p>
          <p class="muted">This report refreshes every few seconds.</p>
        </div>
      </div>
    </div>
    <div v-if="room" class="panel">
      <dl class="definition">
        <dt>Building</dt>
        <dd>{{ room.building }}</dd>
        <dt>Room number</dt>
        <dd>{{ room.roomNumber }}</dd>
        <dt>Type</dt>
        <dd>{{ roomTypeLabel[room.roomType] }}</dd>
        <dt>Booking</dt>
        <dd>{{ bookingTypeLabel[room.bookingType] }}</dd>
        <dt>Capacity</dt>
        <dd>{{ room.capacity }} people</dd>
        <dt>Approval</dt>
        <dd>{{ approvalLabel[room.bookingApproval || ''] || 'Approval required' }}</dd>
        <dt>State</dt>
        <dd>{{ room.state === 1 ? 'Active' : 'Inactive' }}</dd>
        <dt>Description</dt>
        <dd>{{ room.description || '—' }}</dd>
        <template v-if="live">
          <dt>Right now</dt>
          <dd>{{ live.title }}</dd>
          <dt>What that means</dt>
          <dd>{{ live.situationText }}</dd>
          <dt>Next reservation</dt>
          <dd>{{ live.nextReservation ? `${live.nextReservation.startHour}–${live.nextReservation.endHour}` : 'None scheduled' }}</dd>
          <dt v-if="live.lastDetectedAt">Last person detection</dt>
          <dd v-if="live.lastDetectedAt">{{ new Date(live.lastDetectedAt).toLocaleString('en-GB', { timeZone: 'Europe/Vienna' }) }}</dd>
        </template>
      </dl>
      <div class="actions">
        <Button label="Request this room" @click="router.push('/find')" />
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import Button from 'primevue/button';
import { api, http } from '../api';
import { approvalLabel, bookingTypeLabel, occupancyStatusLabel, roomName, roomTypeLabel } from '../format';
import { useAuthStore } from '../stores/auth';

interface Room {
  id: string;
  building: string;
  roomNumber: string;
  roomType: string;
  bookingType: string;
  capacity: number;
  bookingApproval: string | null;
  description: string | null;
  state: number;
}

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
interface LiveRoom {
  id: string;
  title: string;
  situationText: string;
  nextReservation: { startHour: string; endHour: string } | null;
  lastDetectedAt: string | null;
}

interface CameraReport {
  displayStatus: string;
  headline: string;
  report: string;
  capturedAt: string | null;
  hasFrame: boolean;
}

const room = ref<Room | null>(null);
const live = ref<LiveRoom | null>(null);
const report = ref<CameraReport | null>(null);
const frameUrl = ref('');
const canSeeCamera = computed(() => auth.can('OCCUPANCY_VIEW') || auth.can('OCCUPANCY_MANAGE'));
const capturedLabel = computed(() =>
  report.value?.capturedAt
    ? new Date(report.value.capturedAt).toLocaleString('en-GB', { timeZone: 'Europe/Vienna', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
    : '',
);
let shownAt = '';
let timer = 0;

async function refreshCamera() {
  const id = String(route.params.id);
  const next = await api<CameraReport>(http.get(`/occupancy/v1/rooms/${id}/live`));
  report.value = next;
  if (!next.hasFrame || !next.capturedAt || next.capturedAt === shownAt) return;
  const image = await http.get(`/occupancy/v1/rooms/${id}/frame`, { responseType: 'blob' });
  if (frameUrl.value) URL.revokeObjectURL(frameUrl.value);
  frameUrl.value = URL.createObjectURL(image.data);
  shownAt = next.capturedAt;
}

onMounted(async () => {
  const [record, assistant] = await Promise.all([
    api<Room>(http.get(`/rooms/${route.params.id}`)),
    api<{ rooms: LiveRoom[] }>(http.get('/rooms/assistant')),
  ]);
  room.value = record;
  live.value = assistant.rooms.find((item) => item.id === record.id) ?? null;
  if (!canSeeCamera.value) return;
  await refreshCamera();
  timer = window.setInterval(() => {
    refreshCamera().catch(() => undefined);
  }, 4000);
});

onUnmounted(() => {
  if (timer) window.clearInterval(timer);
  if (frameUrl.value) URL.revokeObjectURL(frameUrl.value);
});
</script>
