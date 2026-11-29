<template>
  <section>
    <div class="page-head">
      <div>
        <h1>Find a room</h1>
        <p>Tell us when you need a room and how many people are coming. Matching rooms are explained in plain language.</p>
      </div>
    </div>
    <form class="panel filters" @submit.prevent="search">
      <DatePicker v-model="dateValue" dateFormat="yy-mm-dd" showIcon :minDate="new Date()" />
      <Select v-model="startHour" :options="times" placeholder="Start" />
      <Select v-model="endHour" :options="times" placeholder="End" />
      <InputNumber v-model="participants" :min="1" :max="500" placeholder="People" />
      <Select v-model="building" :options="buildings" placeholder="Building" showClear />
      <InputText v-model="floor" placeholder="Floor, such as 1" />
      <Select v-model="roomType" :options="roomTypeOptions" optionLabel="label" optionValue="value" placeholder="Room type" showClear />
      <Select v-model="bookingType" :options="bookingTypeOptions" optionLabel="label" optionValue="value" placeholder="Whole room or shared" showClear />
      <Select v-model="approval" :options="approvalOptions" optionLabel="label" optionValue="value" placeholder="Approval" showClear />
      <Button type="submit" label="Show rooms" :loading="loading" />
    </form>
    <p v-if="error" class="slot-note">{{ error }}</p>
    <div v-else-if="loading" class="panel">Looking for rooms…</div>
    <div v-else-if="searched && !rooms.length" class="panel empty">No rooms match these filters.</div>
    <div v-else class="find-list">
      <article v-for="room in rooms" :key="room.id" class="panel find-card" :class="{ suitable: room.suitable }">
        <div class="occ-top">
          <div>
            <strong>{{ room.building }} · {{ room.roomNumber }}</strong>
            <span class="status-pill" :class="room.situation">{{ room.title }}</span>
          </div>
          <span>{{ room.capacity }} seats</span>
        </div>
        <p>{{ room.reason }}</p>
        <p class="muted">
          {{ roomTypeLabel[room.roomType] }} · {{ bookingTypeLabel[room.bookingType] }} ·
          {{ room.bookingApproval === 'NOT_REQUIRED' ? 'No approval needed' : 'Approval required' }}
          <template v-if="room.monitored"> · Monitored</template>
          <template v-else> · Not monitored</template>
        </p>
        <p v-if="room.nextReservation" class="muted">Next reservation {{ room.nextReservation.startHour }}–{{ room.nextReservation.endHour }}.</p>
        <div class="actions">
          <Button label="Room details" severity="secondary" size="small" @click="router.push(`/rooms/${room.id}`)" />
          <Button v-if="room.suitable" label="Request this room" size="small" @click="open(room)" />
        </div>
      </article>
    </div>
    <BookingDialog
      :visible="dialogOpen"
      :room="selected"
      :date="date"
      :start="startHour"
      :end="endHour"
      @update:visible="dialogOpen = $event"
      @saved="search"
    />
  </section>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import Button from 'primevue/button';
import DatePicker from 'primevue/datepicker';
import InputNumber from 'primevue/inputnumber';
import InputText from 'primevue/inputtext';
import Select from 'primevue/select';
import BookingDialog from '../components/BookingDialog.vue';
import { api, errorMessage, http } from '../api';
import {
  approvalOptions,
  bookingTypeLabel,
  bookingTypeOptions,
  roomTypeLabel,
  roomTypeOptions,
  bookingDayEnd,
  bookingDayStart,
  bookingSlotMinutes,
  formatMinutes,
  timeOptions,
  toIsoDate,
} from '../format';

interface RoomCard {
  id: string;
  building: string;
  roomNumber: string;
  roomType: string;
  bookingType: string;
  capacity: number;
  bookingApproval: string;
  title: string;
  situation: string;
  reason: string;
  suitable: boolean;
  monitored: boolean;
  nextReservation: { startHour: string; endHour: string } | null;
}

const router = useRouter();
const times = timeOptions();
const initial = nextSearch();
const dateValue = ref(initial.date);
const date = ref(toIsoDate(initial.date));
const startHour = ref(initial.start);
const endHour = ref(initial.end);
const participants = ref(1);
const building = ref<string | null>(null);
const floor = ref('');
const roomType = ref<string | null>(null);
const bookingType = ref<string | null>(null);
const approval = ref<string | null>(null);
const buildings = ref<string[]>([]);
const rooms = ref<RoomCard[]>([]);
const loading = ref(false);
const searched = ref(false);
const error = ref('');
const dialogOpen = ref(false);
const selected = ref<RoomCard | null>(null);

onMounted(async () => {
  const meta = await api<{ buildings: string[] }>(http.get('/rooms/meta'));
  buildings.value = meta.buildings;
  await search();
});

async function search() {
  if (!dateValue.value) return;
  date.value = toIsoDate(dateValue.value);
  loading.value = true;
  error.value = '';
  searched.value = true;
  try {
    const data = await api<{ rooms: RoomCard[] }>(
      http.get('/rooms/recommendations', {
        params: {
          date: date.value,
          startHour: startHour.value,
          endHour: endHour.value,
          participants: participants.value || 1,
          building: building.value || undefined,
          floor: floor.value.trim() || undefined,
          roomType: roomType.value || undefined,
          bookingType: bookingType.value || undefined,
          approval: approval.value || undefined,
        },
      }),
    );
    rooms.value = data.rooms;
  } catch (caught) {
    rooms.value = [];
    error.value = errorMessage(caught);
  } finally {
    loading.value = false;
  }
}

function nextSearch() {
  const now = new Date();
  let startMinutes =
    Math.ceil((now.getHours() * 60 + now.getMinutes() + 1) / bookingSlotMinutes) * bookingSlotMinutes;
  if (startMinutes < bookingDayStart) startMinutes = bookingDayStart;
  if (startMinutes >= bookingDayEnd) {
    const tomorrow = new Date(now);
    tomorrow.setDate(now.getDate() + 1);
    return { date: tomorrow, start: '09:00', end: '10:00' };
  }
  const endMinutes = Math.min(startMinutes + 60, bookingDayEnd);
  return { date: now, start: formatMinutes(startMinutes), end: formatMinutes(endMinutes) };
}

function open(room: RoomCard) {
  selected.value = room;
  dialogOpen.value = true;
}
</script>
