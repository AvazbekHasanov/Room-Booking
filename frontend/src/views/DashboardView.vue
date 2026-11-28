<template>
  <section>
    <div class="page-head">
      <div>
        <h1>Good day, {{ auth.user?.firstName }}</h1>
        <p>Choose a free room and send a booking request.</p>
      </div>
      <Button label="Request a room" icon="pi pi-calendar" @click="router.push('/timetable')" />
    </div>
    <div v-if="loading" class="panel">Loading summary…</div>
    <div v-else class="cards">
      <RouterLink v-if="summary.totalRooms !== null" class="stat" to="/timetable">
        <span>Total rooms</span>
        <strong>{{ summary.totalRooms }}</strong>
      </RouterLink>
      <RouterLink v-if="summary.availableRoomsToday !== null" class="stat" to="/timetable">
        <span>Available today</span>
        <strong>{{ summary.availableRoomsToday }}</strong>
      </RouterLink>
      <RouterLink v-if="summary.occupiedRoomsToday !== null" class="stat" to="/timetable">
        <span>Occupied today</span>
        <strong>{{ summary.occupiedRoomsToday }}</strong>
      </RouterLink>
      <RouterLink class="stat" to="/bookings">
        <span>My upcoming bookings</span>
        <strong>{{ summary.myUpcomingBookings }}</strong>
      </RouterLink>
      <RouterLink
        v-if="summary.pendingApprovals !== null"
        class="stat"
        to="/approvals"
      >
        <span>Pending approvals</span>
        <strong>{{ summary.pendingApprovals }}</strong>
      </RouterLink>
    </div>
  </section>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import Button from 'primevue/button';
import { api, http } from '../api';
import { useAuthStore } from '../stores/auth';

const router = useRouter();

const auth = useAuthStore();
const loading = ref(true);
const summary = reactive({
  totalRooms: null as number | null,
  availableRoomsToday: null as number | null,
  occupiedRoomsToday: null as number | null,
  myUpcomingBookings: 0,
  pendingApprovals: null as number | null,
});

onMounted(async () => {
  const data = await api<typeof summary>(http.get('/dashboard'));
  Object.assign(summary, data);
  loading.value = false;
});
</script>
