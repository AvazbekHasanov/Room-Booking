<template>
  <section>
    <div class="page-head">
      <div>
        <h1>{{ isEdit ? 'Edit room' : 'New room' }}</h1>
        <p>Whole room gives one group the selected hours. Other hours that day stay open. Shared seats lets several groups book the same time when they fit the capacity.</p>
      </div>
    </div>
    <form class="panel stack" @submit.prevent="submit">
      <div class="form-grid">
        <div class="field">
          <label for="building">Building</label>
          <InputText id="building" v-model="form.building" required />
        </div>
        <div class="field">
          <label for="room-number">Room number</label>
          <InputText id="room-number" v-model="form.roomNumber" required />
        </div>
        <div class="field">
          <label for="room-type">Room type</label>
          <Select id="room-type" v-model="form.roomType" :options="roomTypeOptions" optionLabel="label" optionValue="value" />
        </div>
        <div class="field">
          <label for="booking-type">Booking type</label>
          <Select id="booking-type" v-model="form.bookingType" :options="bookingTypeOptions" optionLabel="label" optionValue="value" />
        </div>
        <div class="field">
          <label for="capacity">Capacity</label>
          <InputNumber id="capacity" v-model="form.capacity" :min="1" :max="5000" />
        </div>
        <div class="field">
          <label for="approval">Approval</label>
          <Select id="approval" v-model="form.bookingApproval" :options="approvalOptions" optionLabel="label" optionValue="value" />
        </div>
        <div v-if="isEdit" class="field">
          <label for="state">State</label>
          <Select id="state" v-model="form.state" :options="stateOptions" optionLabel="label" optionValue="value" />
        </div>
        <div class="field span-2">
          <label for="description">Description</label>
          <Textarea id="description" v-model="form.description" rows="4" autoResize />
        </div>
      </div>
      <div class="actions">
        <Button type="submit" :label="isEdit ? 'Save changes' : 'Create room'" :loading="saving" />
        <Button type="button" label="Back" severity="secondary" text @click="router.back()" />
      </div>
    </form>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useToast } from 'primevue/usetoast';
import Button from 'primevue/button';
import InputNumber from 'primevue/inputnumber';
import InputText from 'primevue/inputtext';
import Select from 'primevue/select';
import Textarea from 'primevue/textarea';
import { api, errorMessage, http } from '../api';
import { approvalOptions, bookingTypeOptions, roomTypeOptions } from '../format';

const route = useRoute();
const router = useRouter();
const toast = useToast();
const isEdit = computed(() => Boolean(route.params.id));
const saving = ref(false);
const stateOptions = [
  { value: 1, label: 'Active' },
  { value: 0, label: 'Inactive' },
];
const form = reactive({
  building: '',
  roomNumber: '',
  roomType: 'SEMINAR',
  bookingType: 'PARTIAL',
  capacity: 20,
  bookingApproval: 'REQUIRED',
  description: '',
  state: 1,
});

onMounted(async () => {
  if (!isEdit.value) return;
  const room = await api<{
    building: string;
    roomNumber: string;
    roomType: string;
    bookingType: string;
    capacity: number;
    bookingApproval: string | null;
    description: string | null;
    state: number;
  }>(http.get(`/rooms/${route.params.id}`));
  form.building = room.building;
  form.roomNumber = room.roomNumber;
  form.roomType = room.roomType;
  form.bookingType = room.bookingType;
  form.capacity = room.capacity;
  form.bookingApproval = room.bookingApproval || 'REQUIRED';
  form.description = room.description || '';
  form.state = room.state;
});

async function submit() {
  saving.value = true;
  const payload = {
    building: form.building.trim(),
    roomNumber: form.roomNumber.trim(),
    roomType: form.roomType,
    bookingType: form.bookingType,
    capacity: form.capacity,
    bookingApproval: form.bookingApproval,
    description: form.description.trim(),
    ...(isEdit.value ? { state: form.state } : {}),
  };
  try {
    if (isEdit.value) {
      await api(http.patch(`/rooms/${route.params.id}`, payload));
      toast.add({ severity: 'success', summary: 'Room updated', life: 2500 });
      await router.push(`/rooms/${route.params.id}`);
    } else {
      const created = await api<{ id: string }>(http.post('/rooms', payload));
      toast.add({ severity: 'success', summary: 'Room created', life: 2500 });
      await router.push(`/rooms/${created?.id}`);
    }
  } catch (error) {
    toast.add({ severity: 'error', summary: errorMessage(error), life: 4000 });
  } finally {
    saving.value = false;
  }
}
</script>
