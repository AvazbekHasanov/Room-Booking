<template>
  <div class="app-shell">
    <aside class="sidebar">
      <div class="brand">
        <div class="brand-mark"><i class="pi pi-building"></i></div>
        <div>
          <strong>Campus rooms</strong>
          <span>Find a usable room</span>
        </div>
      </div>
      <nav class="nav">
        <RouterLink v-for="item in items" :key="item.to" :to="item.to">
          <i :class="item.icon"></i>
          {{ item.label }}
        </RouterLink>
      </nav>
    </aside>
    <div class="workspace">
      <header class="topbar">
        <div style="display: flex; align-items: center; gap: 8px">
          <Button class="menu-button" icon="pi pi-bars" text @click="menuOpen = true" />
          <span class="topbar-title">{{ title }}</span>
        </div>
        <div class="who">
          <span>{{ personName(auth.user) }}</span>
          <Button label="Sign out" severity="secondary" text @click="signOut" />
        </div>
      </header>
      <main class="content">
        <RouterView />
      </main>
    </div>
    <Drawer v-model:visible="menuOpen" header="Menu">
      <nav class="nav drawer-nav" @click="menuOpen = false">
        <RouterLink v-for="item in items" :key="item.to" :to="item.to">
          <i :class="item.icon"></i>
          {{ item.label }}
        </RouterLink>
      </nav>
    </Drawer>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import Button from 'primevue/button';
import Drawer from 'primevue/drawer';
import { personName } from '../format';
import { useAuthStore } from '../stores/auth';

const auth = useAuthStore();
const route = useRoute();
const router = useRouter();
const menuOpen = ref(false);

const titles: Record<string, string> = {
  dashboard: 'Dashboard',
  find: 'Find a room',
  items: 'Find an item',
  timetable: 'Timetable',
  rooms: 'Rooms',
  'room-create': 'New room',
  'room-edit': 'Edit room',
  'room-detail': 'Room',
  bookings: 'Bookings',
  'booking-detail': 'Booking',
  approvals: 'Approvals',
  users: 'Users',
  'user-detail': 'User',
  occupancy: 'Room occupancy',
  'occupancy-room': 'Room occupancy',
};

const title = computed(() => titles[String(route.name)] || 'Room Booking');

const items = computed(() =>
  [
    { to: '/', label: 'Dashboard', icon: 'pi pi-home', show: true },
    { to: '/find', label: 'Find a room', icon: 'pi pi-search', show: true },
    { to: '/items', label: 'Find an item', icon: 'pi pi-box', show: true },
    {
      to: '/timetable',
      label: 'Timetable',
      icon: 'pi pi-calendar',
      show: true,
    },
    {
      to: '/rooms',
      label: 'Rooms',
      icon: 'pi pi-building',
      show: ['ROOM_VIEW', 'ROOM_CREATE', 'ROOM_UPDATE', 'ROOM_DELETE'].some((code) =>
        auth.can(code),
      ),
    },
    { to: '/bookings', label: 'Bookings', icon: 'pi pi-book', show: true },
    {
      to: '/approvals',
      label: 'Approvals',
      icon: 'pi pi-check-square',
      show: ['BOOKING_APPROVE', 'BOOKING_REJECT', 'BOOKING_MANAGE'].some((code) =>
        auth.can(code),
      ),
    },
    { to: '/users', label: 'Users', icon: 'pi pi-users', show: auth.can('USER_MANAGE') },
    {
      to: '/occupancy',
      label: 'Room occupancy',
      icon: 'pi pi-eye',
      show: auth.can('OCCUPANCY_VIEW') || auth.can('OCCUPANCY_MANAGE'),
    },
  ].filter((item) => item.show),
);

function signOut() {
  auth.logout();
  router.push({ name: 'login' });
}
</script>
