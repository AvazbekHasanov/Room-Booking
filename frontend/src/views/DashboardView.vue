<template>
  <section>
    <div class="page-head">
      <div>
        <h1>Good day, {{ auth.user?.firstName }}</h1>
        <p>Find a room that fits your group, or check a booking you already have.</p>
      </div>
      <div class="actions">
        <Button label="Find an available room" icon="pi pi-search" @click="router.push('/find')" />
        <Button label="Find an item" icon="pi pi-box" severity="secondary" @click="router.push('/items')" />
      </div>
    </div>
    <div v-if="loading" class="panel">Loading your campus view…</div>
    <template v-else>
      <div class="cards">
        <RouterLink class="stat" to="/find">
          <span>Rooms free to book now</span>
          <strong>{{ freeNow.length }}</strong>
        </RouterLink>
        <RouterLink class="stat" to="/bookings">
          <span>My upcoming bookings</span>
          <strong>{{ summary.myUpcomingBookings }}</strong>
        </RouterLink>
        <RouterLink class="stat" to="/bookings">
          <span>Waiting for approval</span>
          <strong>{{ pendingMine }}</strong>
        </RouterLink>
        <RouterLink v-if="summary.pendingApprovals !== null" class="stat" to="/approvals">
          <span>Requests to review</span>
          <strong>{{ summary.pendingApprovals }}</strong>
        </RouterLink>
      </div>
      <div class="split">
        <article class="panel">
          <div class="occ-top">
            <h2>Rooms you can book now</h2>
            <RouterLink to="/find">See all</RouterLink>
          </div>
          <p v-if="!freeNow.length" class="muted">No monitored room is both unreserved and confirmed empty right now. You can still search for a later time.</p>
          <button v-for="room in freeNow.slice(0, 4)" :key="room.id" type="button" class="room-link" @click="router.push(`/rooms/${room.id}`)">
            <strong>{{ room.building }} · {{ room.roomNumber }}</strong>
            <span>{{ room.situationText }}</span>
          </button>
        </article>
        <article class="panel">
          <div class="occ-top">
            <h2>Your bookings</h2>
            <RouterLink to="/bookings">Open bookings</RouterLink>
          </div>
          <p v-if="!bookings.length" class="muted">You have no upcoming bookings.</p>
          <button v-for="booking in bookings" :key="booking.id" type="button" class="room-link" @click="router.push(`/bookings/${booking.id}`)">
            <strong>{{ booking.room ? `${booking.room.building} · ${booking.room.roomNumber}` : 'Room' }}</strong>
            <span>{{ booking.date }} · {{ booking.startHour }}–{{ booking.endHour }} · {{ statusLabel[booking.status] || booking.status }}</span>
          </button>
        </article>
      </div>
      <article v-if="notices.length" class="panel">
        <h2>Needs attention</h2>
        <p v-for="notice in notices" :key="notice" class="muted">{{ notice }}</p>
      </article>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import Button from 'primevue/button';
import { api, http } from '../api';
import { statusLabel } from '../format';
import { useAuthStore } from '../stores/auth';

interface AssistantRoom {
  id: string;
  building: string;
  roomNumber: string;
  situation: string;
  situationText: string;
  bookableNow: boolean;
  booking: { lifecycle: string | null } | null;
}

interface MineBooking {
  id: string;
  date: string;
  startHour: string;
  endHour: string;
  status: string;
  room?: { building: string; roomNumber: string } | null;
}

const router = useRouter();
const auth = useAuthStore();
const loading = ref(true);
const rooms = ref<AssistantRoom[]>([]);
const bookings = ref<MineBooking[]>([]);
const summary = reactive({
  myUpcomingBookings: 0,
  pendingApprovals: null as number | null,
});

const freeNow = computed(() => rooms.value.filter((room) => room.situation === 'AVAILABLE' && room.bookableNow));
const pendingMine = computed(() => bookings.value.filter((booking) => booking.status === 'UNDER_REVIEW').length);
const notices = computed(() => {
  const lines: string[] = [];
  const noShows = rooms.value.filter((room) => room.situation === 'POSSIBLE_NO_SHOW');
  const early = rooms.value.filter((room) => room.situation === 'POSSIBLY_FINISHED_EARLY');
  const offline = rooms.value.filter((room) => room.situation === 'DEVICE_OFFLINE');
  const unexpected = rooms.value.filter((room) => room.situation === 'OCCUPIED_WITHOUT_BOOKING' || room.situation === 'POSSIBLE_OVERSTAY');
  if (auth.can('OCCUPANCY_VIEW') || auth.can('OCCUPANCY_MANAGE')) {
    if (noShows.length) lines.push(`${noShows.length} reservation${noShows.length === 1 ? '' : 's'} may be a no-show. Open occupancy to review them.`);
    if (early.length) lines.push(`${early.length} booking${early.length === 1 ? '' : 's'} may have finished early and need confirmation.`);
    if (unexpected.length) lines.push(`${unexpected.length} room${unexpected.length === 1 ? ' shows' : 's show'} a person outside an active reservation.`);
    if (offline.length) lines.push(`${offline.length} camera${offline.length === 1 ? ' is' : 's are'} offline. Those rooms are not marked empty.`);
  }
  return lines;
});

onMounted(async () => {
  const [dash, assistant, mine] = await Promise.all([
    api<typeof summary>(http.get('/dashboard')),
    api<{ rooms: AssistantRoom[] }>(http.get('/rooms/assistant')),
    api<{ items: MineBooking[] }>(http.get('/bookings/my', { params: { limit: 5 } })),
  ]);
  Object.assign(summary, dash);
  rooms.value = assistant.rooms;
  bookings.value = mine.items.filter((booking) => booking.status === 'APPROVED' || booking.status === 'UNDER_REVIEW');
  loading.value = false;
});
</script>
