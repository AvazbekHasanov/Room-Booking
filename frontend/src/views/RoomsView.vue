<template>
  <section>
    <div class="page-head">
      <div>
        <h1>Rooms</h1>
        <p>Buildings, room types, and booking rules.</p>
      </div>
      <Button v-if="auth.can('ROOM_CREATE')" label="New room" icon="pi pi-plus" @click="router.push('/rooms/new')" />
    </div>
    <div class="filters">
      <InputText v-model="search" class="grow" placeholder="Search" @keyup.enter="reload" />
      <Select v-model="building" :options="buildings" placeholder="Building" showClear />
      <Select v-model="roomType" :options="roomTypeOptions" optionLabel="label" optionValue="value" placeholder="Room type" showClear />
      <Select v-model="bookingType" :options="bookingTypeOptions" optionLabel="label" optionValue="value" placeholder="Booking type" showClear />
      <Button label="Search" @click="reload" />
    </div>
    <div class="panel">
      <DataTable
        :value="rooms"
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
        <Column header="Room">
          <template #body="{ data }">{{ roomName(data) }}</template>
        </Column>
        <Column header="Type">
          <template #body="{ data }">{{ roomTypeLabel[data.roomType] }}</template>
        </Column>
        <Column header="Booking">
          <template #body="{ data }">{{ bookingTypeLabel[data.bookingType] }}</template>
        </Column>
        <Column header="Capacity">
          <template #body="{ data }">{{ data.capacity }}</template>
        </Column>
        <Column header="Approval">
          <template #body="{ data }">{{ approvalLabel[data.bookingApproval] || 'Approval required' }}</template>
        </Column>
        <Column header="State">
          <template #body="{ data }">{{ data.state === 1 ? 'Active' : 'Inactive' }}</template>
        </Column>
        <Column header="">
          <template #body="{ data }">
            <div class="actions">
              <Button label="View" text @click="router.push(`/rooms/${data.id}`)" />
              <Button v-if="auth.can('ROOM_UPDATE')" label="Edit" text @click="router.push(`/rooms/${data.id}/edit`)" />
              <Button
                v-if="auth.can('ROOM_DELETE') && data.state === 1"
                label="Deactivate"
                text
                severity="danger"
                @click="deactivate(data)"
              />
            </div>
          </template>
        </Column>
        <template #empty>No rooms found.</template>
      </DataTable>
    </div>
  </section>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useConfirm } from 'primevue/useconfirm';
import { useToast } from 'primevue/usetoast';
import Button from 'primevue/button';
import Column from 'primevue/column';
import DataTable, { type DataTablePageEvent } from 'primevue/datatable';
import InputText from 'primevue/inputtext';
import Select from 'primevue/select';
import { api, errorMessage, http } from '../api';
import { pageReportTemplate, pageSizeOptions, paginatorTemplate } from '../pagination';
import {
  approvalLabel,
  bookingTypeLabel,
  bookingTypeOptions,
  roomName,
  roomTypeLabel,
  roomTypeOptions,
} from '../format';
import { useAuthStore } from '../stores/auth';

interface Room {
  id: string;
  building: string;
  roomNumber: string;
  roomType: string;
  bookingType: string;
  capacity: number;
  bookingApproval: string | null;
  state: number;
}

const auth = useAuthStore();
const router = useRouter();
const confirm = useConfirm();
const toast = useToast();
const rooms = ref<Room[]>([]);
const buildings = ref<string[]>([]);
const search = ref('');
const building = ref<string | null>(null);
const roomType = ref<string | null>(null);
const bookingType = ref<string | null>(null);
const loading = ref(false);
const pageSize = ref(10);
const offset = ref(0);
const total = ref(0);

onMounted(async () => {
  const meta = await api<{ buildings: string[] }>(http.get('/rooms/meta'));
  buildings.value = meta.buildings;
  await load();
});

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
  const params: Record<string, string | number | boolean> = {
    limit: pageSize.value,
    offset: offset.value,
    includeInactive: true,
  };
  if (search.value.trim()) params.search = search.value.trim();
  if (building.value) params.building = building.value;
  if (roomType.value) params.roomType = roomType.value;
  if (bookingType.value) params.bookingType = bookingType.value;
  const data = await api<{ items: Room[]; total: number }>(http.get('/rooms', { params }));
  if (offset.value > 0 && data.items.length === 0 && data.total > 0) {
    offset.value = Math.floor((data.total - 1) / pageSize.value) * pageSize.value;
    loading.value = false;
    return load();
  }
  rooms.value = data.items;
  total.value = data.total;
  loading.value = false;
}

function deactivate(room: Room) {
  confirm.require({
    header: 'Deactivate room',
    message: `${roomName(room)} will no longer accept new bookings.`,
    acceptLabel: 'Deactivate',
    rejectLabel: 'Keep active',
    accept: async () => {
      try {
        await api(http.delete(`/rooms/${room.id}`));
        toast.add({ severity: 'success', summary: 'Room deactivated', life: 2500 });
        await load();
      } catch (error) {
        toast.add({ severity: 'error', summary: errorMessage(error), life: 4000 });
      }
    },
  });
}
</script>
