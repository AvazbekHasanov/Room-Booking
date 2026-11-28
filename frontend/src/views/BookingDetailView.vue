<template>
  <section>
    <div class="page-head">
      <div>
        <h1>Booking</h1>
        <p v-if="booking">{{ roomName(booking.room) }} · {{ booking.date }}</p>
      </div>
      <div v-if="booking" class="actions">
        <Button
          v-if="canApprove"
          label="Approve"
          :loading="working"
          @click="approve"
        />
        <Button v-if="canReject" label="Reject" severity="danger" @click="rejectOpen = true" />
        <Button v-if="canFinish" label="Finish booking" @click="finishOpen = true" />
        <Button v-if="canCancel" label="Cancel booking" severity="secondary" @click="cancelOpen = true" />
      </div>
    </div>
    <div v-if="booking" class="panel">
      <dl class="definition">
        <dt>Status</dt>
        <dd><StatusTag :status="booking.status" /></dd>
        <dt>When</dt>
        <dd>{{ booking.date }} · {{ booking.startHour }}–{{ booking.endHour }}</dd>
        <dt>Room</dt>
        <dd>{{ roomName(booking.room) }}</dd>
        <dt>Requested by</dt>
        <dd>{{ booking.user ? `${personName(booking.user)} (${booking.user.email})` : 'Hidden' }}</dd>
        <dt>Participants</dt>
        <dd>{{ booking.participantsCount ?? '—' }}</dd>
        <dt>Description</dt>
        <dd>{{ booking.description || '—' }}</dd>
        <dt>Rejection note</dt>
        <dd>{{ booking.rejectedNote || '—' }}</dd>
        <dt>Cancellation note</dt>
        <dd>{{ booking.cancellationNote || '—' }}</dd>
        <template v-if="booking.actualFinishedAt">
          <dt>Originally scheduled</dt>
          <dd>{{ booking.date }} · {{ booking.startHour }}–{{ booking.endHour }}</dd>
          <dt>{{ booking.finishReason === 'AUTO_RELEASE_NO_SHOW' ? 'Released' : 'Actually finished' }}</dt>
          <dd>{{ when(booking.actualFinishedAt) }}</dd>
          <dt>Difference</dt>
          <dd>{{ differenceText(booking.finishDifferenceMinutes) }}</dd>
          <dt>Reason</dt>
          <dd>{{ reasonText(booking.finishReason) }}</dd>
        </template>
        <dt>Attachment</dt>
        <dd>
          <Button
            v-if="booking.attachment"
            :label="booking.attachment.originalName || 'Download'"
            link
            @click="download"
          />
          <span v-else>—</span>
        </dd>
      </dl>
    </div>
    <div v-if="visit" class="panel visit-panel">
      <h2>People detected</h2>
      <dl class="definition">
        <dt>Current status</dt>
        <dd>{{ statusText(visit.summary.currentStatus) }}</dd>
        <template v-if="visit.summary.personDetected && visit.summary.lastPersonAt">
          <dt>Last person detected</dt>
          <dd>{{ clock(visit.summary.lastPersonAt) }}</dd>
          <dt>Last detection confidence</dt>
          <dd>{{ visit.summary.lastConfidence == null ? '—' : `${Math.round(visit.summary.lastConfidence * 100)}%` }}</dd>
          <dt>No person detected for</dt>
          <dd>{{ vacancyText(visit.summary) }}</dd>
        </template>
      </dl>
      <p v-if="!visit.summary.personDetected" class="muted">No person detected during this booking.</p>
      <p class="muted">
        Each block is 10 minutes of the original schedule. Green means a person was detected.
        Light grey means the camera confirmed the room was empty. Stripes mean the time has not happened,
        or the camera did not provide a usable observation. Missing data is not treated as an empty room.
      </p>
      <div class="heat">
        <button
          v-for="bucket in visit.heatmap"
          :key="bucket.start"
          type="button"
          class="heat-cell"
          :class="[bucket.observation.toLowerCase(), { selected: selected?.start === bucket.start }]"
          :title="heatTip(bucket)"
          @click="selected = bucket"
        >
          <small>{{ clock(bucket.start) }}</small>
        </button>
      </div>
      <p v-if="selected" class="muted">{{ heatTip(selected) }}</p>
      <h2>Objects in the room</h2>
      <p class="muted">
        Other things the camera recognizes, such as a bag, laptop, or bottle. Useful when something is left behind.
      </p>
      <p v-if="!visit.objects.length" class="muted">No objects recorded for this booking yet.</p>
      <ul v-else class="object-list">
        <li v-for="item in visit.objects" :key="item.label" :class="{ left: item.leftBehind }">
          <strong>{{ item.label }}</strong>
          <span>{{ objectNote(item) }}</span>
          <small>{{ Math.round(item.maxConfidence * 100) }}% · {{ clock(item.firstSeen) }}–{{ clock(item.lastSeen) }}</small>
        </li>
      </ul>
    </div>
    <Dialog v-model:visible="finishOpen" modal header="Finish booking" :style="{ width: '28rem' }">
      <div class="stack">
        <p class="muted">The original {{ booking?.startHour }}–{{ booking?.endHour }} schedule stays on the record. Finishing now releases the room from this moment, and another person can book the remaining time. This cannot be undone.</p>
        <div class="field">
          <label for="finish-note">Note</label>
          <Textarea id="finish-note" v-model="finishNote" rows="3" autoResize />
        </div>
        <Button label="Finish booking" :loading="working" @click="finish" />
      </div>
    </Dialog>
    <Dialog v-model:visible="rejectOpen" modal header="Reject request" :style="{ width: '28rem' }">
      <div class="stack">
        <div class="field">
          <label for="reject-note">Reason</label>
          <Textarea id="reject-note" v-model="rejectedNote" rows="4" autoResize />
        </div>
        <Button label="Reject request" severity="danger" :loading="working" @click="reject" />
      </div>
    </Dialog>
    <Dialog v-model:visible="cancelOpen" modal header="Cancel booking" :style="{ width: '28rem' }">
      <div class="stack">
        <div class="field">
          <label for="cancel-note">Note</label>
          <Textarea id="cancel-note" v-model="cancellationNote" rows="3" autoResize />
        </div>
        <Button label="Cancel booking" :loading="working" @click="cancel" />
      </div>
    </Dialog>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { useToast } from 'primevue/usetoast';
import Button from 'primevue/button';
import Dialog from 'primevue/dialog';
import Textarea from 'primevue/textarea';
import StatusTag from '../components/StatusTag.vue';
import { api, errorMessage, http } from '../api';
import { personName, roomName } from '../format';
import { useAuthStore } from '../stores/auth';

interface Booking {
  id: string;
  date: string;
  startHour: string;
  endHour: string;
  status: string;
  own: boolean;
  description: string | null;
  participantsCount: number | null;
  rejectedNote: string | null;
  cancellationNote: string | null;
  attachment: { originalName: string | null } | null;
  room: { id: string; building: string; roomNumber: string };
  occupancyLifecycle: string;
  finishReason: string | null;
  actualFinishedAt: string | null;
  finishDifferenceMinutes: number | null;
  user: { id: number; firstName: string; lastName: string; email: string } | null;
}

const route = useRoute();
const toast = useToast();
const auth = useAuthStore();
const booking = ref<Booking | null>(null);
const working = ref(false);
const rejectOpen = ref(false);
const cancelOpen = ref(false);
const rejectedNote = ref('');
const cancellationNote = ref('');
const finishOpen = ref(false);
const finishNote = ref('');

interface HeatBucket {
  start: string;
  end: string;
  occupiedRatio: number | null;
  maxConfidence: number | null;
  observation: 'PERSON' | 'VACANT' | 'UNAVAILABLE' | 'FUTURE';
  lastDetectionAt: string | null;
}

interface SeenObject {
  label: string;
  category: string;
  maxConfidence: number;
  firstSeen: string;
  lastSeen: string;
  status: 'IN_VIEW' | 'GONE';
  leftBehind: boolean;
}

const visit = ref<{
  heatmap: HeatBucket[];
  objects: SeenObject[];
  summary: {
    currentStatus: 'OCCUPIED' | 'VACANT' | 'UNKNOWN' | 'CAMERA_OFFLINE';
    personDetected: boolean;
    lastPersonAt: string | null;
    lastConfidence: number | null;
    vacantMinutes: number | null;
  };
} | null>(null);
const selected = ref<HeatBucket | null>(null);
let visitTimer: number | undefined;

const canDecide = computed(() => {
  if (!booking.value || booking.value.status !== 'UNDER_REVIEW') return false;
  if (booking.value.own && auth.user?.userType !== 'ADMIN') return false;
  return true;
});
const canApprove = computed(
  () => canDecide.value && (auth.can('BOOKING_APPROVE') || auth.can('BOOKING_MANAGE')),
);
const canReject = computed(
  () =>
    canDecide.value &&
    (auth.can('BOOKING_REJECT') || auth.can('BOOKING_APPROVE') || auth.can('BOOKING_MANAGE')),
);
const canFinish = computed(() => {
  if (!booking.value || !auth.can('BOOKING_MANAGE')) return false;
  if (booking.value.status !== 'APPROVED' || booking.value.actualFinishedAt) return false;
  if (booking.value.occupancyLifecycle !== 'POSSIBLY_FINISHED_EARLY') return false;
  return visit.value?.summary.currentStatus === 'VACANT';
});
const canCancel = computed(() => {
  if (!booking.value) return false;
  if (!['UNDER_REVIEW', 'APPROVED'].includes(booking.value.status)) return false;
  return booking.value.own || auth.can('BOOKING_MANAGE');
});

onMounted(async () => {
  await load();
  await loadVisit();
  visitTimer = window.setInterval(loadVisit, 15000);
});

onUnmounted(() => {
  if (visitTimer) window.clearInterval(visitTimer);
});

async function load() {
  booking.value = await api<Booking>(http.get(`/bookings/${route.params.id}`));
}

async function loadVisit() {
  if (!booking.value?.room.id) return;
  try {
    visit.value = await api(
      http.get(`/occupancy/v1/rooms/${booking.value.room.id}/visit`, {
        params: {
          date: booking.value.date,
          start: booking.value.startHour,
          end: booking.value.endHour,
        },
      }),
    );
  } catch (error) {
    const status = (error as { response?: { status?: number } }).response?.status;
    if (status === 403) visit.value = null;
  }
}

function clock(value: string) {
  return new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'Europe/Vienna',
  }).format(new Date(value));
}

function vacancyText(summary: { currentStatus: string; vacantMinutes: number | null }) {
  if (summary.currentStatus === 'CAMERA_OFFLINE' || summary.currentStatus === 'UNKNOWN') {
    return 'Not confirmed. The camera is not providing a current observation.';
  }
  if (summary.currentStatus === 'OCCUPIED' || summary.vacantMinutes == null) return 'A person is in view';
  return `${summary.vacantMinutes} minutes`;
}

function statusText(status: string) {
  if (status === 'OCCUPIED') return 'Occupied';
  if (status === 'VACANT') return 'Vacant';
  if (status === 'CAMERA_OFFLINE') return 'Camera offline';
  return 'Unknown';
}

function when(value: string) {
  return new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    hourCycle: 'h23',
    timeZone: 'Europe/Vienna',
  }).format(new Date(value));
}

function differenceText(minutes: number | null) {
  if (minutes == null) return '—';
  if (minutes === 0) return 'Finished on schedule';
  if (minutes < 0) return `Finished ${Math.abs(minutes)} minutes early`;
  return `Finished ${minutes} minutes late`;
}

function reasonText(reason: string | null) {
  const labels: Record<string, string> = {
    ADMIN_MANUAL_FINISH: 'Administrator finished the booking',
    ADMIN_CONFIRMED_EARLY_FINISH: 'Administrator confirmed early finish',
    AUTO_RELEASE_NO_SHOW: 'Automatic release because nobody arrived',
    NORMAL_COMPLETION: 'Finished at the scheduled end',
    ADMIN_MANUAL_CANCELLATION: 'Canceled',
  };
  return reason ? labels[reason] || reason : '—';
}

function heatTip(bucket: HeatBucket) {
  const interval = `${clock(bucket.start)}–${clock(bucket.end)}`;
  if (bucket.observation === 'FUTURE') return `${interval}: this part of the booking has not happened yet`;
  if (bucket.observation === 'UNAVAILABLE') return `${interval}: no usable camera observation`;
  if (bucket.observation === 'VACANT') return `${interval}: no person detected`;
  const confidence = bucket.maxConfidence == null ? '' : `. Confidence ${Math.round(bucket.maxConfidence * 100)}%`;
  const seen = bucket.lastDetectionAt ? `. Last detection ${clock(bucket.lastDetectionAt)}` : '';
  return `${interval}: person detected${seen}${confidence}`;
}

function objectNote(item: SeenObject) {
  if (item.leftBehind) return 'Still in view after the person left';
  if (item.status === 'GONE') return 'No longer in view';
  if (item.category === 'ITEM') return 'In view during this booking';
  return 'Room fixture';
}

async function finish() {
  if (!booking.value) return;
  working.value = true;
  const early = booking.value.occupancyLifecycle === 'POSSIBLY_FINISHED_EARLY';
  try {
    booking.value = await api<Booking>(
      http.post(`/bookings/${route.params.id}/${early ? 'confirm-early-finish' : 'finish'}`, {
        note: finishNote.value.trim() || undefined,
      }),
    );
    finishOpen.value = false;
    toast.add({ severity: 'success', summary: 'Booking finished', life: 2500 });
    await loadVisit();
  } catch (error) {
    toast.add({ severity: 'error', summary: errorMessage(error), life: 4000 });
  } finally {
    working.value = false;
  }
}

async function approve() {
  working.value = true;
  try {
    booking.value = await api<Booking>(http.post(`/bookings/${route.params.id}/approve`));
    toast.add({ severity: 'success', summary: 'Booking approved', life: 2500 });
  } catch (error) {
    toast.add({ severity: 'error', summary: errorMessage(error), life: 4000 });
  } finally {
    working.value = false;
  }
}

async function reject() {
  if (!rejectedNote.value.trim()) {
    toast.add({ severity: 'warn', summary: 'A rejection reason is required', life: 2500 });
    return;
  }
  working.value = true;
  try {
    booking.value = await api<Booking>(
      http.post(`/bookings/${route.params.id}/reject`, { rejectedNote: rejectedNote.value.trim() }),
    );
    rejectOpen.value = false;
    toast.add({ severity: 'success', summary: 'Booking rejected', life: 2500 });
  } catch (error) {
    toast.add({ severity: 'error', summary: errorMessage(error), life: 4000 });
  } finally {
    working.value = false;
  }
}

async function cancel() {
  working.value = true;
  try {
    booking.value = await api<Booking>(
      http.patch(`/bookings/${route.params.id}/cancel`, {
        cancellationNote: cancellationNote.value.trim() || undefined,
      }),
    );
    cancelOpen.value = false;
    toast.add({ severity: 'success', summary: 'Booking canceled', life: 2500 });
  } catch (error) {
    toast.add({ severity: 'error', summary: errorMessage(error), life: 4000 });
  } finally {
    working.value = false;
  }
}

async function download() {
  const response = await http.get(`/bookings/${route.params.id}/attachment`, {
    responseType: 'blob',
  });
  const url = URL.createObjectURL(response.data);
  const link = document.createElement('a');
  link.href = url;
  link.download = booking.value?.attachment?.originalName || 'attachment';
  link.click();
  URL.revokeObjectURL(url);
}
</script>
