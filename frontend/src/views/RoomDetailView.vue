<template>
  <section>
    <div class="page-head">
      <div>
        <h1>{{ room ? roomName(room) : 'Room' }}</h1>
        <p>Room details and booking rules.</p>
      </div>
      <div class="actions">
        <Button v-if="room && auth.can('ROOM_UPDATE')" label="Edit" @click="router.push(`/rooms/${room.id}/edit`)" />
        <Button label="Timetable" severity="secondary" @click="router.push('/timetable')" />
      </div>
    </div>
    <div v-if="room" class="panel">
      <dl class="definition">
        <dt>Building</dt>
        <dd>{{ room.building }}</dd>
        <dt>Room number</dt>
        <dd>{{ room.roomNumber }}</dd>
        <dt>Type</dt>
        <dd>{{ roomTypeLabel[room.roomType] }}</dd>
        <dt>Booking</dt>
        <dd>{{ bookingTypeLabel[room.bookingType] }}</dd>
        <dt>Approval</dt>
        <dd>{{ approvalLabel[room.bookingApproval || ''] || 'Approval required' }}</dd>
        <dt>State</dt>
        <dd>{{ room.state === 1 ? 'Active' : 'Inactive' }}</dd>
        <dt>Description</dt>
        <dd>{{ room.description || '—' }}</dd>
      </dl>
    </div>
  </section>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import Button from 'primevue/button';
import { api, http } from '../api';
import { approvalLabel, bookingTypeLabel, roomName, roomTypeLabel } from '../format';
import { useAuthStore } from '../stores/auth';

interface Room {
  id: string;
  building: string;
  roomNumber: string;
  roomType: string;
  bookingType: string;
  bookingApproval: string | null;
  description: string | null;
  state: number;
}

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const room = ref<Room | null>(null);

onMounted(async () => {
  room.value = await api<Room>(http.get(`/rooms/${route.params.id}`));
});
</script>
