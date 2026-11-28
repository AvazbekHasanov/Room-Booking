<template>
  <section>
    <div class="page-head">
      <div>
        <h1>Pending approvals</h1>
        <p>Requests waiting for a decision. Approving checks availability again.</p>
      </div>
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
        <Column field="date" header="Date" />
        <Column header="Time">
          <template #body="{ data }">{{ data.startHour }}–{{ data.endHour }}</template>
        </Column>
        <Column header="Room">
          <template #body="{ data }">{{ roomName(data.room) }}</template>
        </Column>
        <Column header="People">
          <template #body="{ data }">{{ data.participantsCount ?? '—' }}</template>
        </Column>
        <Column header="Requested by">
          <template #body="{ data }">{{ data.user ? personName(data.user) : '—' }}</template>
        </Column>
        <Column header="Description">
          <template #body="{ data }">{{ data.description || '—' }}</template>
        </Column>
        <Column header="">
          <template #body="{ data }">
            <Button label="Review" text @click="router.push(`/bookings/${data.id}`)" />
          </template>
        </Column>
        <template #empty>No requests are waiting for approval.</template>
      </DataTable>
    </div>
  </section>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import Button from 'primevue/button';
import Column from 'primevue/column';
import DataTable, { type DataTablePageEvent } from 'primevue/datatable';
import { api, http } from '../api';
import { pageReportTemplate, pageSizeOptions, paginatorTemplate } from '../pagination';
import { personName, roomName } from '../format';

interface Row {
  id: string;
  date: string;
  startHour: string;
  endHour: string;
  description: string | null;
  participantsCount: number | null;
  room: { building: string; roomNumber: string };
  user: { firstName: string; lastName: string } | null;
}

const router = useRouter();
const items = ref<Row[]>([]);
const loading = ref(false);
const pageSize = ref(10);
const offset = ref(0);
const total = ref(0);

onMounted(load);

function onPage(event: DataTablePageEvent) {
  pageSize.value = event.rows;
  offset.value = event.first;
  load();
}

async function load() {
  loading.value = true;
  const data = await api<{ items: Row[]; total: number }>(
    http.get('/bookings', {
      params: { status: 'UNDER_REVIEW', limit: pageSize.value, offset: offset.value },
    }),
  );
  items.value = data.items;
  total.value = data.total;
  loading.value = false;
}
</script>
