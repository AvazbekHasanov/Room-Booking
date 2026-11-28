<template>
  <section>
    <div class="page-head">
      <div>
        <h1>{{ roomTitle }}</h1>
        <p>Scheduled bookings and detected presence for {{ date }}.</p>
      </div>
      <div class="actions">
        <Button icon="pi pi-chevron-left" text @click="shift(-1)" />
        <DatePicker v-model="dateValue" dateFormat="yy-mm-dd" showIcon />
        <Button icon="pi pi-chevron-right" text @click="shift(1)" />
        <Button label="Back" severity="secondary" text @click="router.push('/occupancy')" />
      </div>
    </div>
    <p v-if="timeline" class="slot-note">{{ timeline.inferenceNote }}</p>
    <div v-if="timeline" class="panel">
      <div class="lane">
        <span>Booked</span>
        <div class="lane-track">
          <i
            v-for="booking in timeline.bookings"
            :key="booking.id"
            class="seg booking"
            :style="segmentStyle(booking.start, booking.end)"
            :title="`${booking.startHour}–${booking.endHour}`"
          ></i>
        </div>
      </div>
      <div class="lane">
        <span>Detected</span>
        <div class="lane-track">
          <i
            v-for="(slice, index) in timeline.slices"
            :key="index"
            class="seg"
            :class="slice.occupancyStatus"
            :style="segmentStyle(slice.start, slice.end)"
            :title="sliceTitle(slice)"
          ></i>
        </div>
      </div>
      <div class="hours">
        <span v-for="hour in hours" :key="hour">{{ hour }}</span>
      </div>
    </div>
    <div class="panel">
      <h2>History</h2>
      <DataTable :value="items" dataKey="id" lazy paginator :rows="pageSize" :first="offset" :totalRecords="total" alwaysShowPaginator :rowsPerPageOptions="pageSizeOptions" :paginatorTemplate="paginatorTemplate" :currentPageReportTemplate="pageReportTemplate" @page="onPage">
        <Column header="No." style="width: 4.5rem"><template #body="{ index }">{{ offset + index + 1 }}</template></Column>
        <Column header="Time"><template #body="{ data }">{{ formatWhen(data.detectedAt) }}</template></Column>
        <Column header="Occupancy"><template #body="{ data }">{{ occupancyStatusLabel[data.occupancyStatus] }}</template></Column>
        <Column header="Booking context"><template #body="{ data }">{{ occupancyClassLabel[data.bookingContext] || data.bookingContext }}</template></Column>
        <Column header="Reading"><template #body="{ data }">{{ occupancyClassLabel[data.classification] || data.classification }}</template></Column>
        <Column header="Confidence"><template #body="{ data }">{{ data.confidence == null ? '—' : `${Math.round(Number(data.confidence) * 100)}%` }}</template></Column>
        <Column header="Source"><template #body="{ data }">{{ sourceLabel(data) }}</template></Column>
        <template #empty>No observations for this date.</template>
      </DataTable>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import Button from 'primevue/button';
import Column from 'primevue/column';
import DataTable, { type DataTablePageEvent } from 'primevue/datatable';
import DatePicker from 'primevue/datepicker';
import { api, http } from '../api';
import { addDays, occupancyClassLabel, occupancyStatusLabel, parseIsoDate, toIsoDate } from '../format';
import { pageReportTemplate, pageSizeOptions, paginatorTemplate } from '../pagination';

interface Slice {
  start: string;
  end: string;
  occupancyStatus: string;
  bookingContext: string | null;
}
interface Timeline {
  inferenceNote: string;
  bookings: { id: string; start: string; end: string; startHour: string; endHour: string }[];
  slices: Slice[];
}

const route = useRoute();
const router = useRouter();
const date = ref(toIsoDate(new Date()));
const dateValue = ref(new Date());
const timeline = ref<Timeline | null>(null);
const items = ref<any[]>([]);
const total = ref(0);
const offset = ref(0);
const pageSize = ref(10);
const roomTitle = ref('Room');
const hours = ['00', '03', '06', '09', '12', '15', '18', '21'];

const roomId = computed(() => String(route.params.roomId));

watch(dateValue, (value) => {
  if (!value) return;
  const next = toIsoDate(value);
  if (next === date.value) return;
  date.value = next;
  offset.value = 0;
  load();
});

onMounted(async () => {
  const room = await api<{ building: string; roomNumber: string }>(http.get(`/rooms/${roomId.value}`));
  roomTitle.value = [room.building, room.roomNumber].filter(Boolean).join(' · ');
  await load();
});

async function load() {
  const [history, line] = await Promise.all([
    api<{ items: any[]; total: number }>(http.get(`/occupancy/v1/rooms/${roomId.value}/history`, {
      params: { date: date.value, limit: pageSize.value, offset: offset.value },
    })),
    api<Timeline>(http.get(`/occupancy/v1/rooms/${roomId.value}/timeline`, { params: { date: date.value } })),
  ]);
  items.value = history.items;
  total.value = history.total;
  timeline.value = line;
}

function onPage(event: DataTablePageEvent) {
  pageSize.value = event.rows;
  offset.value = event.first;
  load();
}

function shift(days: number) {
  date.value = addDays(date.value, days);
  dateValue.value = parseIsoDate(date.value);
  offset.value = 0;
  load();
}

function dayStart() {
  return parseIsoDate(date.value).getTime();
}

function segmentStyle(start: string, end: string) {
  const origin = dayStart();
  const span = 24 * 60 * 60 * 1000;
  const left = Math.max(0, ((new Date(start).getTime() - origin) / span) * 100);
  const right = Math.min(100, ((new Date(end).getTime() - origin) / span) * 100);
  return { left: `${left}%`, width: `${Math.max(right - left, 0.4)}%` };
}

function sliceTitle(slice: Slice) {
  return `${occupancyStatusLabel[slice.occupancyStatus] || slice.occupancyStatus} · ${occupancyClassLabel[slice.bookingContext || ''] || 'No context'}`;
}

function formatWhen(value: string) {
  return new Date(value).toLocaleString();
}

function sourceLabel(row: { source: string; modelName?: string | null; inferenceMode?: string }) {
  if (row.source === 'MACBOOK_CAMERA') return `MacBook camera · ${row.modelName || 'YOLO'}`;
  if (row.source === 'SIMULATOR') return 'Simulator signal';
  return 'Device';
}
</script>
