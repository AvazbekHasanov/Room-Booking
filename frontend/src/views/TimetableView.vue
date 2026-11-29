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
      <span><i class="swatch noshow"></i>Possible no-show</span>
      <span><i class="swatch early"></i>May have finished early</span>
      <span><i class="swatch released"></i>Released early</span>
    </div>
    <p v-if="!autoRelease" class="muted">A possible no-show stays reserved until an administrator turns on automatic release or finishes the booking.</p>
    <div v-if="loading" class="panel">Loading timetable…</div>
    <div v-else-if="!rooms.length" class="panel empty">No rooms match these filters.</div>
    <div v-else class="timetable">
      <article v-for="(room, index) in rooms" :key="room.id" class="room-row">
        <div class="room-label">
          <span class="row-no">{{ offset + index + 1 }}</span>
          <strong>{{ roomName(room) }}</strong>
          <span>{{ roomTypeLabel[room.roomType] }}</span>
          <em>{{ bookingTypeLabel[room.bookingType] }}</em>
          <span>{{ room.capacity }} seats</span>
          <Button
            label="Request this room"
            size="small"
            @click="openCreate(room, '09:00', '10:00')"
          />
        </div>
        <div class="track-wrap">
          <div class="hours">
            <span v-for="hour in hours" :key="hour">{{ hour }}</span>
          </div>
          <div class="track" :style="{ height: trackHeight(room) }" @click="onTrackClick($event, room)">
            <button
              v-for="item in placedBookings(room)"
              :key="item.booking.id"
              type="button"
              class="block"
              :class="[item.booking.status, blockTone(item.booking)]"
              :title="blockTitle(item.booking)"
              :style="blockStyle(item.booking, item.lane)"
              @click.stop="openBooking(item.booking)"
            >
              {{ item.booking.startHour }}–{{ item.booking.endHour }}
              <small>{{ caption(item.booking) }}</small>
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
        <p v-if="selectedBooking.participantsCount" style="margin: 0">
          {{ selectedBooking.participantsCount }} people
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
  bookingDayEnd,
  bookingDayStart,
  bookingHourLabels,
  bookingSlotMinutes,
  formatLongDate,
  formatMinutes,
  occupiedAt,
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
  participantsCount: number | null;
  occupancyLifecycle?: string | null;
  released?: boolean;
  user: { firstName: string; lastName: string } | null;
}

interface TimetableRoom {
  id: string;
  building: string;
  roomNumber: string;
  roomType: string;
  bookingType: string;
  bookingApproval: string | null;
  capacity: number;
  bookings: SlotBooking[];
}

const hours = bookingHourLabels();
const dayStart = bookingDayStart;
const dayEnd = bookingDayEnd;
const date = ref(toIsoDate(new Date()));
const dateValue = ref(new Date());
const search = ref('');
const building = ref<string | null>(null);
const roomType = ref<string | null>(null);
const bookingType = ref<string | null>(null);
const buildings = ref<string[]>([]);
const rooms = ref<TimetableRoom[]>([]);
const autoRelease = ref(false);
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
  const data = await api<{ rooms: TimetableRoom[]; total: number; autoNoShowReleaseEnabled?: boolean }>(
    http.get('/rooms/timetable', { params }),
  );
  if (offset.value > 0 && data.rooms.length === 0 && data.total > 0) {
    offset.value = Math.floor((data.total - 1) / pageSize.value) * pageSize.value;
    loading.value = false;
    return load();
  }
  autoRelease.value = Boolean(data.autoNoShowReleaseEnabled);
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
  const people = booking.participantsCount ? `${booking.participantsCount} people` : '';
  const tone = blockTone(booking);
  const state =
    tone === 'noshow' ? 'No-show' : tone === 'early' ? 'Left early' : tone === 'released' ? 'Released' : '';
  if (booking.user) return [personName(booking.user), people, state].filter(Boolean).join(' · ');
  return [people, state || statusLabel[booking.status] || booking.status].filter(Boolean).join(' · ');
}

function blockTone(booking: SlotBooking) {
  if (booking.released) return 'released';
  if (booking.occupancyLifecycle === 'POSSIBLE_NO_SHOW') return 'noshow';
  if (booking.occupancyLifecycle === 'POSSIBLY_FINISHED_EARLY') return 'early';
  return '';
}

function blockTitle(booking: SlotBooking) {
  if (booking.occupancyLifecycle === 'POSSIBLE_NO_SHOW' && !autoRelease.value) {
    return `${booking.startHour}–${booking.endHour}. Nobody has arrived. The room stays reserved because automatic release is off.`;
  }
  if (booking.occupancyLifecycle === 'POSSIBLE_NO_SHOW') {
    return `${booking.startHour}–${booking.endHour}. Nobody has arrived. Requesting this time finishes the empty reservation.`;
  }
  if (booking.occupancyLifecycle === 'POSSIBLY_FINISHED_EARLY') {
    return `${booking.startHour}–${booking.endHour}. A person was detected and then left. An administrator must confirm before the rest of the time can be booked.`;
  }
  if (booking.released) {
    return `${booking.startHour}–${booking.endHour} was released. The time after this block is open.`;
  }
  return `${booking.startHour}–${booking.endHour}`;
}

function placedBookings(room: TimetableRoom) {
  const sorted = [...room.bookings].sort(
    (a, b) => toMinutes(a.startHour) - toMinutes(b.startHour) || toMinutes(a.endHour) - toMinutes(b.endHour),
  );
  const laneEnds: number[] = [];
  return sorted.map((booking) => {
    const start = toMinutes(booking.startHour);
    const end = toMinutes(booking.endHour);
    let lane = laneEnds.findIndex((laneEnd) => laneEnd <= start);
    if (lane < 0) {
      lane = laneEnds.length;
      laneEnds.push(end);
    } else {
      laneEnds[lane] = end;
    }
    return { booking, lane };
  });
}

function trackHeight(room: TimetableRoom) {
  const lanes = placedBookings(room).reduce((max, item) => Math.max(max, item.lane + 1), 1);
  return `${26 + lanes * 52 + 8}px`;
}

function blockStyle(booking: SlotBooking, lane: number) {
  const start = Math.max(toMinutes(booking.startHour), dayStart);
  const end = Math.min(toMinutes(booking.endHour), dayEnd);
  const span = dayEnd - dayStart;
  return {
    left: `${((start - dayStart) / span) * 100}%`,
    width: `${Math.max(((end - start) / span) * 100, 2)}%`,
    top: `${26 + lane * 52}px`,
    height: '46px',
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
  const snapped = Math.max(
    dayStart,
    Math.min(dayEnd - bookingSlotMinutes, Math.floor(minute / bookingSlotMinutes) * bookingSlotMinutes),
  );
  if (room.bookingType === 'FULLY') {
    const taken = room.bookings.some((booking) => {
      if (!['APPROVED', 'UNDER_REVIEW'].includes(booking.status)) return false;
      if (autoRelease.value && booking.occupancyLifecycle === 'POSSIBLE_NO_SHOW') return false;
      return toMinutes(booking.startHour) <= snapped && snapped < toMinutes(booking.endHour);
    });
    if (taken) return;
  } else if (occupiedAt(room.bookings, snapped) >= room.capacity) return;
  const end = Math.min(snapped + 60, dayEnd);
  if (end <= snapped) return;
  openCreate(room, formatMinutes(snapped), formatMinutes(end));
}
</script>
