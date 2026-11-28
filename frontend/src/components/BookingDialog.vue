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
      <p v-if="slotMessage" class="slot-note">{{ slotMessage }}</p>
      <div class="form-grid">
        <div class="field">
          <label for="start-hour">Start</label>
          <Select
            id="start-hour"
            v-model="startHour"
            :options="times"
            :optionDisabled="startIsBusy"
            :disabled="dayTaken || loadingSlots"
          />
        </div>
        <div class="field">
          <label for="end-hour">End</label>
          <Select
            id="end-hour"
            v-model="endHour"
            :options="times"
            :optionDisabled="endIsBusy"
            :disabled="dayTaken || loadingSlots"
          />
        </div>
      </div>
      <div class="field">
        <label for="participants">Participants</label>
        <InputNumber id="participants" v-model="participantsCount" :min="1" :max="5000" />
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
import { parseIsoDate, roomName, timeOptions, toIsoDate, toMinutes } from '../format';

const props = defineProps<{
  visible: boolean;
  room: {
    id: string;
    building: string;
    roomNumber: string;
    bookingType: string;
    bookingApproval: string | null;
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
let slotRequest = 0;

const roomLabel = computed(() => (props.room ? roomName(props.room) : ''));
const hint = computed(() =>
  props.room?.bookingType === 'FULLY'
    ? 'This room can be reserved only once on the selected date. Booked times cannot be selected.'
    : props.room?.bookingApproval === 'NOT_REQUIRED'
      ? 'Booked times are disabled. An available request is approved immediately.'
      : 'Booked times are disabled. This room requires approval before the booking is confirmed.',
);
const dayTaken = computed(
  () => props.room?.bookingType === 'FULLY' && occupied.value.length > 0,
);
const slotMessage = computed(() => {
  if (loadingSlots.value) return '';
  if (dayTaken.value) return 'This room is already reserved for the selected date.';
  if (!times.some((time) => !startIsBusy(time))) return 'No free time remains on this date.';
  return '';
});
const canSubmit = computed(
  () => !saving.value && !loadingSlots.value && !slotMessage.value && !rangeIsBusy(),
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

function onFile(event: Event) {
  const input = event.target as HTMLInputElement;
  file.value = input.files?.[0] ?? null;
}

function close() {
  emit('update:visible', false);
}

function blockingSlots() {
  return occupied.value.filter(
    (booking) => booking.status === 'UNDER_REVIEW' || booking.status === 'APPROVED',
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

function rangeIsBusy(start = startHour.value, end = endHour.value) {
  const startMinutes = toMinutes(start);
  const endMinutes = toMinutes(end);
  if (endMinutes <= startMinutes) return true;
  if (props.room?.bookingType === 'FULLY') return blockingSlots().length > 0;
  return blockingSlots().some(
    (booking) => startMinutes < toMinutes(booking.endHour) && endMinutes > toMinutes(booking.startHour),
  );
}

function startIsBusy(time: string) {
  const minutes = toMinutes(time);
  if (minutes >= 20 * 60 || isPastStart(minutes)) return true;
  if (props.room?.bookingType === 'FULLY') return blockingSlots().length > 0;
  const inside = blockingSlots().some(
    (booking) => minutes >= toMinutes(booking.startHour) && minutes < toMinutes(booking.endHour),
  );
  if (inside) return true;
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
    const data = await api<{ rooms: Array<{ id: string; bookings: OccupiedSlot[] }> }>(
      http.get('/rooms/timetable', {
        params: { date, roomId: props.room.id, limit: 1 },
      }),
    );
    if (requestId !== slotRequest) return;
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
