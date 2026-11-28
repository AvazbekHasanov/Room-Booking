<template>
  <section>
    <div class="page-head">
      <div>
        <h1>Book a room</h1>
        <p>Pick a free time on {{ formatLongDate(date) }}, then send your request.</p>
      </div>
      <div class="actions">
        <Button icon="pi pi-chevron-left" severity="secondary" text @click="shift(-1)" />
        <DatePicker v-model="dateValue" dateFormat="yy-mm-dd" showIcon />
        <Button icon="pi pi-chevron-right" severity="secondary" text @click="shift(1)" />
        <Button label="Today" severity="secondary" @click="goToday" />
      </div>
    </div>
    <div class="filters">
      <InputText v-model="search" class="grow" placeholder="Search building, number, or description" @keyup.enter="reload" />
      <Select v-model="building" :options="buildings" placeholder="Building" showClear />
      <Select v-model="roomType" :options="roomTypeOptions" optionLabel="label" optionValue="value" placeholder="Room type" showClear />
      <Select v-model="bookingType" :options="bookingTypeOptions" optionLabel="label" optionValue="value" placeholder="Booking type" showClear />
      <Button label="Apply" @click="reload" />
    </div>
    <div class="legend">
      <span><i class="swatch approved"></i>Approved</span>
      <span><i class="swatch pending"></i>Under review</span>
    </div>
    <div v-if="loading" class="panel">Loading timetable…</div>
    <div v-else-if="!rooms.length" class="panel empty">No rooms match these filters.</div>
    <div v-else class="timetable">
      <article v-for="(room, index) in rooms" :key="room.id" class="room-row">
        <div class="room-label">
          <span class="row-no">{{ offset + index + 1 }}</span>
          <strong>{{ roomName(room) }}</strong>
          <span>{{ roomTypeLabel[room.roomType] }}</span>
          <em>{{ bookingTypeLabel[room.bookingType] }}</em>
          <Button
            v-if="!(room.bookingType === 'FULLY' && room.bookings.length)"
            label="Request this room"
            size="small"
            @click="openCreate(room, '09:00', '10:00')"
          />
        </div>
        <div class="track-wrap">
          <div class="hours">
            <span v-for="hour in hours" :key="hour">{{ hour }}</span>
          </div>
          <div v-if="room.bookingType === 'FULLY'" class="track">
            <button
              v-if="!room.bookings.length"
              type="button"
              class="full-day open"
              @click="openCreate(room, '09:00', '10:00')"
            >
              Available for the day
              <small>One booking reserves the date</small>
            </button>
            <button
              v-else
              type="button"
              class="full-day reserved"
              @click="openBooking(room.bookings[0])"
            >
              Reserved {{ room.bookings[0].startHour }}–{{ room.bookings[0].endHour }}
              <small>{{ caption(room.bookings[0]) }}</small>
            </button>
          </div>
          <div v-else class="track" @click="onTrackClick($event, room)">
            <button
              v-for="booking in room.bookings"
              :key="booking.id"
              type="button"
              class="block"
              :class="booking.status"
              :style="blockStyle(booking)"
              @click.stop="openBooking(booking)"
            >
              {{ booking.startHour }}–{{ booking.endHour }}
              <small>{{ caption(booking) }}</small>
            </button>
          </div>
        </div>
      </article>
    </div>
    <Paginator
      class="list-pager"
      :rows="pageSize"
      :totalRecords="total"
      :first="offset"
      :rowsPerPageOptions="pageSizeOptions"
      :template="paginatorTemplate"
      :currentPageReportTemplate="pageReportTemplate"
      alwaysShow
      @page="onPage"
    />
    <BookingDialog
      :visible="dialogOpen"
      :room="selectedRoom"
      :date="date"
      :start="dialogStart"
      :end="dialogEnd"
      @update:visible="dialogOpen = $event"
      @saved="load"
    />
    <Dialog v-model:visible="detailOpen" modal header="Booking" :style="{ width: '28rem' }">
      <div v-if="selectedBooking" class="stack">
        <StatusTag :status="selectedBooking.status" />
        <p style="margin: 0">
          {{ selectedBooking.startHour }}–{{ selectedBooking.endHour }}
        </p>
        <p v-if="selectedBooking.description" style="margin: 0">{{ selectedBooking.description }}</p>
        <p v-if="selectedBooking.user" class="muted" style="margin: 0">
          {{ personName(selectedBooking.user) }}
        </p>
        <p v-else class="muted" style="margin: 0">Booked by another group</p>
        <RouterLink :to="`/bookings/${selectedBooking.id}`">Open details</RouterLink>
      </div>
    </Dialog>
  </section>
</template>

<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import Button from 'primevue/button';
import DatePicker from 'primevue/datepicker';
import Dialog from 'primevue/dialog';
import InputText from 'primevue/inputtext';
import Paginator, { type PageState } from 'primevue/paginator';
import Select from 'primevue/select';
import BookingDialog from '../components/BookingDialog.vue';
import StatusTag from '../components/StatusTag.vue';
import { api, http } from '../api';
import { pageReportTemplate, pageSizeOptions, paginatorTemplate } from '../pagination';
import {
  addDays,
  bookingTypeLabel,
  bookingTypeOptions,
  formatLongDate,
  formatMinutes,
  parseIsoDate,
  personName,
  roomName,
  roomTypeLabel,
  roomTypeOptions,
  statusLabel,
  toIsoDate,
  toMinutes,
} from '../format';
interface SlotBooking {
  id: string;
  startHour: string;
  endHour: string;
  status: string;
  own: boolean;
  description: string | null;
  user: { firstName: string; lastName: string } | null;
}

interface TimetableRoom {
  id: string;
  building: string;
  roomNumber: string;
  roomType: string;
  bookingType: string;
  bookingApproval: string | null;
  reservedForDate: boolean;
  bookings: SlotBooking[];
}

const hours = ['08', '09', '10', '11', '12', '13', '14', '15', '16', '17', '18', '19'];
const dayStart = 8 * 60;
const dayEnd = 20 * 60;
const date = ref(toIsoDate(new Date()));
const dateValue = ref(new Date());
const search = ref('');
const building = ref<string | null>(null);
const roomType = ref<string | null>(null);
const bookingType = ref<string | null>(null);
const buildings = ref<string[]>([]);
const rooms = ref<TimetableRoom[]>([]);
const loading = ref(true);
const pageSize = ref(10);
const offset = ref(0);
const total = ref(0);
const dialogOpen = ref(false);
const detailOpen = ref(false);
const selectedRoom = ref<TimetableRoom | null>(null);
const selectedBooking = ref<SlotBooking | null>(null);
const dialogStart = ref('09:00');
const dialogEnd = ref('10:00');

watch(dateValue, (value) => {
  if (!value) return;
  const next = toIsoDate(value);
  if (next !== date.value) {
    date.value = next;
    offset.value = 0;
    load();
  }
});

onMounted(async () => {
  const meta = await api<{ buildings: string[] }>(http.get('/rooms/meta'));
  buildings.value = meta.buildings;
  await load();
});

function reload() {
  offset.value = 0;
  load();
}

function onPage(event: PageState) {
  pageSize.value = event.rows;
  offset.value = event.first;
  load();
}

async function load() {
  loading.value = true;
  const params: Record<string, string | number> = {
    date: date.value,
    limit: pageSize.value,
    offset: offset.value,
  };
  if (search.value.trim()) params.search = search.value.trim();
  if (building.value) params.building = building.value;
  if (roomType.value) params.roomType = roomType.value;
  if (bookingType.value) params.bookingType = bookingType.value;
  const data = await api<{ rooms: TimetableRoom[]; total: number }>(
    http.get('/rooms/timetable', { params }),
  );
  if (offset.value > 0 && data.rooms.length === 0 && data.total > 0) {
    offset.value = Math.floor((data.total - 1) / pageSize.value) * pageSize.value;
    loading.value = false;
    return load();
  }
  rooms.value = data.rooms;
  total.value = data.total;
  loading.value = false;
}

function shift(days: number) {
  date.value = addDays(date.value, days);
  dateValue.value = parseIsoDate(date.value);
  offset.value = 0;
  load();
}

function goToday() {
  date.value = toIsoDate(new Date());
  dateValue.value = new Date();
  offset.value = 0;
  load();
}

function caption(booking: SlotBooking) {
  if (booking.user) return personName(booking.user);
  return statusLabel[booking.status] || booking.status;
}

function blockStyle(booking: SlotBooking) {
  const start = Math.max(toMinutes(booking.startHour), dayStart);
  const end = Math.min(toMinutes(booking.endHour), dayEnd);
  const span = dayEnd - dayStart;
  return {
    left: `${((start - dayStart) / span) * 100}%`,
    width: `${Math.max(((end - start) / span) * 100, 2)}%`,
  };
}

function openCreate(room: TimetableRoom, start: string, end: string) {
  selectedRoom.value = room;
  dialogStart.value = start;
  dialogEnd.value = end;
  dialogOpen.value = true;
}

function openBooking(booking: SlotBooking) {
  selectedBooking.value = booking;
  detailOpen.value = true;
}

function onTrackClick(event: MouseEvent, room: TimetableRoom) {
  const target = event.currentTarget as HTMLElement;
  const rect = target.getBoundingClientRect();
  const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
  const minute = dayStart + ratio * (dayEnd - dayStart);
  const snapped = Math.max(dayStart, Math.min(dayEnd - 30, Math.floor(minute / 30) * 30));
  const overlaps = room.bookings.some(
    (booking) => toMinutes(booking.startHour) < snapped + 30 && toMinutes(booking.endHour) > snapped,
  );
  if (overlaps) return;
  const next = room.bookings
    .map((booking) => toMinutes(booking.startHour))
    .filter((start) => start > snapped)
    .sort((a, b) => a - b)[0];
  const end = Math.min(snapped + 60, next ?? dayEnd);
  if (end <= snapped) return;
  openCreate(room, formatMinutes(snapped), formatMinutes(end));
}
</script>
