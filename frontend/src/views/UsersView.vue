<template>
  <section>
    <div class="page-head">
      <div>
        <h1>Users</h1>
        <p>Search accounts, change their state, and open permission assignments.</p>
      </div>
    </div>
    <div class="filters">
      <InputText v-model="search" class="grow" placeholder="Name or email" @keyup.enter="reload" />
      <Select v-model="state" :options="states" optionLabel="label" optionValue="value" placeholder="State" showClear />
      <Button label="Search" @click="reload" />
    </div>
    <div class="panel">
      <DataTable
        :value="users"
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
        <Column header="Name">
          <template #body="{ data }">{{ personName(data) }}</template>
        </Column>
        <Column field="email" header="Email" />
        <Column field="userType" header="Type" />
        <Column header="State">
          <template #body="{ data }">{{ data.state === 1 ? 'Active' : 'Inactive' }}</template>
        </Column>
        <Column header="Permissions">
          <template #body="{ data }">{{ data.permissions.length }}</template>
        </Column>
        <Column header="">
          <template #body="{ data }">
            <div class="actions">
              <Button label="Permissions" text @click="router.push(`/users/${data.id}`)" />
              <Button
                :label="data.state === 1 ? 'Deactivate' : 'Activate'"
                text
                :severity="data.state === 1 ? 'danger' : 'secondary'"
                @click="toggleState(data)"
              />
            </div>
          </template>
        </Column>
        <template #empty>No users found.</template>
      </DataTable>
    </div>
  </section>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useToast } from 'primevue/usetoast';
import Button from 'primevue/button';
import Column from 'primevue/column';
import DataTable, { type DataTablePageEvent } from 'primevue/datatable';
import InputText from 'primevue/inputtext';
import Select from 'primevue/select';
import { api, errorMessage, http } from '../api';
import { pageReportTemplate, pageSizeOptions, paginatorTemplate } from '../pagination';
import { personName } from '../format';

interface UserRow {
  id: number;
  firstName: string;
  lastName: string;
  email: string;
  userType: string;
  state: number;
  permissions: { id: string; code: string }[];
}

const router = useRouter();
const toast = useToast();
const users = ref<UserRow[]>([]);
const search = ref('');
const state = ref<number | null>(null);
const loading = ref(false);
const pageSize = ref(10);
const offset = ref(0);
const total = ref(0);
const states = [
  { label: 'Active', value: 1 },
  { label: 'Inactive', value: 0 },
];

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
  if (search.value.trim()) params.search = search.value.trim();
  if (state.value === 0 || state.value === 1) params.state = state.value;
  const data = await api<{ items: UserRow[]; total: number }>(http.get('/users', { params }));
  users.value = data.items;
  total.value = data.total;
  loading.value = false;
}

async function toggleState(user: UserRow) {
  try {
    await api(http.patch(`/users/${user.id}/state`, { state: user.state === 1 ? 0 : 1 }));
    await load();
  } catch (error) {
    toast.add({ severity: 'error', summary: errorMessage(error), life: 4000 });
  }
}
</script>
