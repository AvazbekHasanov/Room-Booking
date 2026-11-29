<template>
  <Dialog
    :visible="visible"
    modal
    header="Request a room"
    :style="{ width: '34rem' }"
    @update:visible="emit('update:visible', $event)"
  >
    <form class="stack" @submit.prevent="submit">
      <p class="muted" style="margin: 0">
        {{ roomLabel }}
        <br />
        {{ hint }}
      </p>
      <div class="field">
        <label for="booking-date">Date</label>
        <DatePicker
          id="booking-date"
          v-model="dateValue"
          dateFormat="yy-mm-dd"
          showIcon
          :minDate="new Date()"
        />
      </div>
      <p v-if="seatNote" class="muted" style="margin: 0">{{ seatNote }}</p>
      <p v-if="releaseHint" class="muted" style="margin: 0">{{ releaseHint }}</p>
      <p v-if="slotMessage" class="slot-note">{{ slotMessage }}</p>
      <div class="form-grid">
        <div class="field">
          <label for="start-hour">Start</label>
          <Select
            id="start-hour"
            v-model="startHour"
            :options="times"
            :optionDisabled="startIsBusy"
            :disabled="loadingSlots"
          />
        </div>
        <div class="field">
          <label for="end-hour">End</label>
          <Select
            id="end-hour"
            v-model="endHour"
            :options="times"
            :optionDisabled="endIsBusy"
            :disabled="loadingSlots"
          />
        </div>
      </div>
      <div class="field">
        <label for="participants">Participants</label>
        <InputNumber id="participants" v-model="participantsCount" :min="1" :max="capacity" />
      </div>
      <div class="field">
        <label for="description">Description</label>
        <Textarea id="description" v-model="description" rows="3" autoResize />
      </div>
      <div class="field">
        <label for="attachment">Attachment</label>
        <input
          id="attachment"
          class="file-field"
          type="file"
          accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.doc,.docx,.odt"
          @change="onFile"
        />
      </div>
      <div class="actions">
        <Button type="submit" label="Submit request" :loading="saving" :disabled="!canSubmit" />
        <Button type="button" label="Cancel" severity="secondary" text @click="close" />
      </div>
    </form>
  </Dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useToast } from 'primevue/usetoast';
import Button from 'primevue/button';
import DatePicker from 'primevue/datepicker';
import Dialog from 'primevue/dialog';
import InputNumber from 'primevue/inputnumber';
import Select from 'primevue/select';
import Textarea from 'primevue/textarea';
import { api, errorMessage, http } from '../api';
import {
  bookingDayEnd,
  parseIsoDate,
  peakOccupied,
  roomName,
  timeOptions,
  toIsoDate,
  toMinutes,
} from '../format';

const props = defineProps<{
  visible: boolean;
  room: {
    id: string;
    building: string;
    roomNumber: string;
    bookingType: string;
    bookingApproval: string | null;
    capacity: number;
  } | null;
  date: string;
  start: string;
  end: string;
}>();

const emit = defineEmits<{
  'update:visible': [boolean];
  saved: [];
}>();

interface OccupiedSlot {
  startHour: string;
  endHour: string;
  status: string;
  participantsCount: number | null;
  occupancyLifecycle?: string | null;
}

const toast = useToast();
const times = timeOptions();
const dateValue = ref<Date | null>(null);
const startHour = ref('09:00');
const endHour = ref('10:00');
const participantsCount = ref(1);
const description = ref('');
const file = ref<File | null>(null);
const saving = ref(false);
const loadingSlots = ref(false);
const occupied = ref<OccupiedSlot[]>([]);
const autoRelease = ref(false);
let slotRequest = 0;

const roomLabel = computed(() => (props.room ? roomName(props.room) : ''));
const capacity = computed(() => props.room?.capacity || 1);
const hint = computed(() =>
  props.room?.bookingType === 'FULLY'
    ? `This room seats ${capacity.value}. One group has it for the selected hours. Other hours that day stay open.`
    : `This room seats ${capacity.value}. Several groups can book the same time while the combined number of people fits.`,
);
const seatsFree = computed(() => {
  if (props.room?.bookingType === 'FULLY') {
    return timeOverlaps(startHour.value, endHour.value) ? 0 : capacity.value;
  }
  return capacity.value - peakOccupied(blockingSlots(), startHour.value, endHour.value);
});
const seatNote = computed(() => {
  if (loadingSlots.value) return '';
  if (toMinutes(endHour.value) <= toMinutes(startHour.value)) return '';
  if (props.room?.bookingType === 'FULLY') {
    return timeOverlaps(startHour.value, endHour.value)
      ? ''
      : 'These hours reserve the whole room. Other times today remain open.';
  }
  if (seatsFree.value < 0) return '';
  return `${seatsFree.value} of ${capacity.value} seats are free for this time.`;
});
const slotMessage = computed(() => {
  if (loadingSlots.value) return '';
  if ((participantsCount.value || 0) > capacity.value) {
    return `This room seats ${capacity.value} people.`;
  }
  if (!times.some((time) => !startIsBusy(time))) {
    if (!autoRelease.value && occupied.value.some((booking) => booking.occupancyLifecycle === 'POSSIBLE_NO_SHOW')) {
      return 'No free time remains. A reservation is still held because nobody arrived, and automatic release is turned off.';
    }
    return 'No free time remains for this group size.';
  }
  if (rangeIsBusy()) {
    return seatsFree.value <= 0
      ? 'This room is full for the selected time.'
      : `Only ${seatsFree.value} seats are free for the selected time.`;
  }
  return '';
});
const releaseHint = computed(() => {
  if (!autoRelease.value || !overlapsNoShow()) return '';
  return 'Nobody has arrived for an overlapping reservation. Submitting this request finishes that empty booking.';
});
const canSubmit = computed(
  () =>
    !saving.value &&
    !loadingSlots.value &&
    !slotMessage.value &&
    (participantsCount.value || 0) >= 1 &&
    !rangeIsBusy(),
);

watch(
  () => props.visible,
  (open) => {
    if (!open) return;
    dateValue.value = parseIsoDate(props.date);
    startHour.value = props.start;
    endHour.value = props.end;
    participantsCount.value = 1;
    description.value = '';
    file.value = null;
    occupied.value = [];
    loadOccupied();
  },
);

watch(dateValue, (value, previous) => {
  if (!props.visible || !value || !previous) return;
  if (toIsoDate(value) === toIsoDate(previous)) return;
  loadOccupied();
});

watch(startHour, () => {
  if (endIsBusy(endHour.value)) chooseEnd();
});

watch(participantsCount, () => {
  if (!props.visible) return;
  ensureSelection();
});

function onFile(event: Event) {
  const input = event.target as HTMLInputElement;
  file.value = input.files?.[0] ?? null;
}

function close() {
  emit('update:visible', false);
}

function releasableNoShow(booking: OccupiedSlot) {
  return autoRelease.value && booking.occupancyLifecycle === 'POSSIBLE_NO_SHOW';
}

function overlapsNoShow() {
  return occupied.value.some(
    (booking) => releasableNoShow(booking) && timeOverlapsBooking(startHour.value, endHour.value, booking),
  );
}

function blockingSlots() {
  return occupied.value.filter(
    (booking) =>
      (booking.status === 'UNDER_REVIEW' || booking.status === 'APPROVED') &&
      !releasableNoShow(booking),
  );
}

function isPastStart(minutes: number) {
  if (!dateValue.value) return false;
  const now = new Date();
  const selected = toIsoDate(dateValue.value);
  const today = toIsoDate(now);
  if (selected < today) return true;
  if (selected > today) return false;
  return minutes <= now.getHours() * 60 + now.getMinutes();
}

function timeOverlapsBooking(start: string, end: string, booking: OccupiedSlot) {
  const startMinutes = toMinutes(start);
  const endMinutes = toMinutes(end);
  const begin = toMinutes(booking.startHour);
  const finish = toMinutes(booking.endHour);
  return startMinutes < finish && endMinutes > begin;
}

function timeOverlaps(start: string, end: string) {
  return blockingSlots().some((booking) => timeOverlapsBooking(start, end, booking));
}

function rangeIsBusy(start = startHour.value, end = endHour.value, count = participantsCount.value || 0) {
  const startMinutes = toMinutes(start);
  const endMinutes = toMinutes(end);
  if (endMinutes <= startMinutes || count < 1 || count > capacity.value) return true;
  if (props.room?.bookingType === 'FULLY') return timeOverlaps(start, end);
  return peakOccupied(blockingSlots(), start, end) + count > capacity.value;
}

function startIsBusy(time: string) {
  const minutes = toMinutes(time);
  if (minutes >= bookingDayEnd || isPastStart(minutes)) return true;
  return !times.some((end) => toMinutes(end) > minutes && !rangeIsBusy(time, end));
}

function endIsBusy(time: string) {
  return rangeIsBusy(startHour.value, time);
}

function chooseEnd() {
  const ends = times.filter((time) => !endIsBusy(time));
  const preferred =
    ends.find((time) => toMinutes(time) >= toMinutes(startHour.value) + 60) ?? ends[0];
  if (preferred) endHour.value = preferred;
}

function ensureSelection() {
  if (startIsBusy(startHour.value)) {
    const next = times.find((time) => !startIsBusy(time));
    if (next) startHour.value = next;
  }
  if (endIsBusy(endHour.value)) chooseEnd();
}

async function loadOccupied() {
  if (!props.room || !dateValue.value) return;
  const requestId = ++slotRequest;
  const date = toIsoDate(dateValue.value);
  loadingSlots.value = true;
  try {
    const data = await api<{
      autoNoShowReleaseEnabled?: boolean;
      rooms: Array<{ id: string; bookings: OccupiedSlot[] }>;
    }>(
      http.get('/rooms/timetable', {
        params: { date, roomId: props.room.id, limit: 1 },
      }),
    );
    if (requestId !== slotRequest) return;
    autoRelease.value = Boolean(data.autoNoShowReleaseEnabled);
    const room = data.rooms.find((item) => item.id === props.room?.id);
    occupied.value = room?.bookings ?? [];
    ensureSelection();
  } catch (error) {
    if (requestId !== slotRequest) return;
    toast.add({ severity: 'error', summary: errorMessage(error), life: 4000 });
  } finally {
    if (requestId === slotRequest) loadingSlots.value = false;
  }
}

async function submit() {
  if (!props.room || !dateValue.value || !canSubmit.value) return;
  if (startIsBusy(startHour.value) || endIsBusy(endHour.value) || rangeIsBusy()) {
    toast.add({
      severity: 'warn',
      summary: slotMessage.value || 'That time is already booked',
      life: 3000,
    });
    return;
  }
  if (!description.value.trim()) {
    toast.add({ severity: 'warn', summary: 'Add a short description', life: 2500 });
    return;
  }
  const body = new FormData();
  body.set('roomId', props.room.id);
  body.set('date', toIsoDate(dateValue.value));
  body.set('startHour', startHour.value);
  body.set('endHour', endHour.value);
  body.set('description', description.value.trim());
  body.set('participantsCount', String(participantsCount.value || 1));
  if (file.value) body.set('attachment', file.value);
  saving.value = true;
  try {
    const created = await api<{ status: string }>(http.post('/bookings', body));
    toast.add({
      severity: 'success',
      summary: created.status === 'APPROVED' ? 'Booking approved' : 'Request submitted',
      life: 2500,
    });
    emit('saved');
    close();
  } catch (error) {
    toast.add({ severity: 'error', summary: errorMessage(error), life: 4000 });
  } finally {
    saving.value = false;
  }
}
</script>
