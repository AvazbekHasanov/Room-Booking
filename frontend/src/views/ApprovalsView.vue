<template>
  <section>
    <div class="page-head">
      <div>
        <h1>Pending approvals</h1>
        <p>Requests waiting for a decision. Approving checks availability again.</p>
      </div>
    </div>
    <div class="panel">
      <DataTable :value="items" dataKey="id" stripedRows :loading="loading">
        <Column field="date" header="Date" />
        <Column header="Time">
          <template #body="{ data }">{{ data.startHour }}–{{ data.endHour }}</template>
        </Column>
        <Column header="Room">
          <template #body="{ data }">{{ roomName(data.room) }}</template>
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
import DataTable from 'primevue/datatable';
import { api, http } from '../api';
import { personName, roomName } from '../format';

interface Row {
  id: string;
  date: string;
  startHour: string;
  endHour: string;
  description: string | null;
  room: { building: string; roomNumber: string };
  user: { firstName: string; lastName: string } | null;
}

const router = useRouter();
const items = ref<Row[]>([]);
const loading = ref(false);

onMounted(async () => {
  loading.value = true;
  const data = await api<{ items: Row[] }>(
    http.get('/bookings', { params: { status: 'UNDER_REVIEW', limit: 100 } }),
  );
  items.value = data.items;
  loading.value = false;
});
</script>
