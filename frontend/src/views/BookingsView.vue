<template>
  <section>
    <div class="page-head">
      <div>
        <h1>Bookings</h1>
        <p>{{ scope === 'mine' ? 'Requests you have submitted.' : 'All booking requests.' }}</p>
      </div>
      <div class="actions">
        <Button label="Request a room" icon="pi pi-plus" @click="router.push('/timetable')" />
        <SelectButton v-if="canSeeAll" v-model="scope" :options="scopes" optionLabel="label" optionValue="value" @change="reload" />
      </div>
    </div>
    <div class="filters">
      <Select v-model="status" :options="statusOptions" optionLabel="label" optionValue="value" placeholder="Status" showClear />
      <DatePicker v-model="dateFrom" dateFormat="yy-mm-dd" placeholder="From" showIcon />
      <DatePicker v-model="dateTo" dateFormat="yy-mm-dd" placeholder="To" showIcon />
      <InputText v-model="search" class="grow" placeholder="Search" @keyup.enter="reload" />
      <Button label="Apply" @click="reload" />
    </div>
    <div class="panel">
      <DataTable
        :value="items"
        dataKey="id"
        lazy
        paginator
        stripedRows
        :rows="pageSize"
        :first="offset"
        :totalRecords="total"
        :loading="loading"
        alwaysShowPaginator
        :rowsPerPageOptions="pageSizeOptions"
        :paginatorTemplate="paginatorTemplate"
        :currentPageReportTemplate="pageReportTemplate"
        @page="onPage"
      >
        <Column header="No." style="width: 4.5rem">
          <template #body="{ index }">{{ offset + index + 1 }}</template>
        </Column>
        <Column header="Date">
          <template #body="{ data }">{{ data.date }}</template>
        </Column>
        <Column header="Time">
          <template #body="{ data }">{{ data.startHour }}–{{ data.endHour }}</template>
        </Column>
        <Column header="Room">
          <template #body="{ data }">{{ roomName(data.room) }}</template>
        </Column>
        <Column header="Status">
          <template #body="{ data }"><StatusTag :status="data.status" /></template>
        </Column>
        <Column v-if="scope === 'all'" header="Requested by">
          <template #body="{ data }">{{ data.user ? personName(data.user) : '—' }}</template>
        </Column>
        <Column header="">
          <template #body="{ data }">
            <Button label="Details" text @click="router.push(`/bookings/${data.id}`)" />
          </template>
        </Column>
        <template #empty>No bookings found.</template>
      </DataTable>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import Button from 'primevue/button';
import Column from 'primevue/column';
import DataTable, { type DataTablePageEvent } from 'primevue/datatable';
import DatePicker from 'primevue/datepicker';
import InputText from 'primevue/inputtext';
import Select from 'primevue/select';
import SelectButton from 'primevue/selectbutton';
import StatusTag from '../components/StatusTag.vue';
import { api, http } from '../api';
import { pageReportTemplate, pageSizeOptions, paginatorTemplate } from '../pagination';
import { personName, roomName, statusOptions, toIsoDate } from '../format';
import { useAuthStore } from '../stores/auth';

interface BookingRow {
  id: string;
  date: string;
  startHour: string;
  endHour: string;
  status: string;
  room: { building: string; roomNumber: string };
  user: { firstName: string; lastName: string } | null;
}

const auth = useAuthStore();
const router = useRouter();
const canSeeAll = computed(() =>
  ['BOOKING_VIEW', 'BOOKING_APPROVE', 'BOOKING_REJECT', 'BOOKING_MANAGE'].some((code) =>
    auth.can(code),
  ),
);
const scopes = [
  { label: 'Mine', value: 'mine' },
  { label: 'All', value: 'all' },
];
const scope = ref<'mine' | 'all'>('mine');
const status = ref<string | null>(null);
const search = ref('');
const dateFrom = ref<Date | null>(null);
const dateTo = ref<Date | null>(null);
const items = ref<BookingRow[]>([]);
const total = ref(0);
const pageSize = ref(10);
const offset = ref(0);
const loading = ref(false);

onMounted(load);

function reload() {
  offset.value = 0;
  load();
}

function onPage(event: DataTablePageEvent) {
  pageSize.value = event.rows;
  offset.value = event.first;
  load();
}

async function load() {
  loading.value = true;
  const params: Record<string, string | number> = { limit: pageSize.value, offset: offset.value };
  if (status.value) params.status = status.value;
  if (search.value.trim()) params.search = search.value.trim();
  if (dateFrom.value) params.dateFrom = toIsoDate(dateFrom.value);
  if (dateTo.value) params.dateTo = toIsoDate(dateTo.value);
  const path = scope.value === 'all' ? '/bookings' : '/bookings/my';
  const data = await api<{ items: BookingRow[]; total: number }>(http.get(path, { params }));
  items.value = data.items;
  total.value = data.total;
  loading.value = false;
}
</script>
