import { createRouter, createWebHistory } from 'vue-router';
import { useAuthStore } from './stores/auth';
import LoginView from './views/LoginView.vue';
import RegisterView from './views/RegisterView.vue';
import AppLayout from './layouts/AppLayout.vue';
import DashboardView from './views/DashboardView.vue';
import FindView from './views/FindView.vue';
import ItemsView from './views/ItemsView.vue';
import TimetableView from './views/TimetableView.vue';
import RoomsView from './views/RoomsView.vue';
import RoomFormView from './views/RoomFormView.vue';
import RoomDetailView from './views/RoomDetailView.vue';
import BookingsView from './views/BookingsView.vue';
import BookingDetailView from './views/BookingDetailView.vue';
import ApprovalsView from './views/ApprovalsView.vue';
import UsersView from './views/UsersView.vue';
import UserDetailView from './views/UserDetailView.vue';
import OccupancyView from './views/OccupancyView.vue';
import OccupancyRoomView from './views/OccupancyRoomView.vue';

const roomReaders = [
  'ROOM_VIEW',
  'ROOM_CREATE',
  'ROOM_UPDATE',
  'ROOM_DELETE',
  'BOOKING_CREATE',
  'BOOKING_VIEW',
  'BOOKING_APPROVE',
  'BOOKING_REJECT',
  'BOOKING_MANAGE',
];

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/login', name: 'login', component: LoginView, meta: { guest: true } },
    {
      path: '/register',
      name: 'register',
      component: RegisterView,
      meta: { guest: true },
    },
    {
      path: '/',
      component: AppLayout,
      meta: { requiresAuth: true },
      children: [
        { path: '', name: 'dashboard', component: DashboardView },
        { path: 'find', name: 'find', component: FindView },
        { path: 'items', name: 'items', component: ItemsView },
        {
          path: 'timetable',
          name: 'timetable',
          component: TimetableView,
        },
        {
          path: 'rooms',
          name: 'rooms',
          component: RoomsView,
          meta: { permissions: ['ROOM_VIEW', 'ROOM_CREATE', 'ROOM_UPDATE', 'ROOM_DELETE'] },
        },
        {
          path: 'rooms/new',
          name: 'room-create',
          component: RoomFormView,
          meta: { permissions: ['ROOM_CREATE'] },
        },
        {
          path: 'rooms/:id/edit',
          name: 'room-edit',
          component: RoomFormView,
          meta: { permissions: ['ROOM_UPDATE'] },
        },
        {
          path: 'rooms/:id',
          name: 'room-detail',
          component: RoomDetailView,
          meta: { permissions: roomReaders },
        },
        { path: 'bookings', name: 'bookings', component: BookingsView },
        { path: 'bookings/:id', name: 'booking-detail', component: BookingDetailView },
        {
          path: 'approvals',
          name: 'approvals',
          component: ApprovalsView,
          meta: { permissions: ['BOOKING_APPROVE', 'BOOKING_REJECT', 'BOOKING_MANAGE'] },
        },
        {
          path: 'users',
          name: 'users',
          component: UsersView,
          meta: { permissions: ['USER_MANAGE'] },
        },
        {
          path: 'users/:id',
          name: 'user-detail',
          component: UserDetailView,
          meta: { permissions: ['USER_MANAGE'] },
        },
        {
          path: 'occupancy',
          name: 'occupancy',
          component: OccupancyView,
          meta: { permissions: ['OCCUPANCY_VIEW', 'OCCUPANCY_MANAGE'] },
        },
        {
          path: 'occupancy/:roomId',
          name: 'occupancy-room',
          component: OccupancyRoomView,
          meta: { permissions: ['OCCUPANCY_VIEW', 'OCCUPANCY_MANAGE'] },
        },
      ],
    },
  ],
});

router.beforeEach(async (to) => {
  const auth = useAuthStore();
  if (auth.token && !auth.user) {
    try {
      await auth.fetchMe();
    } catch {
      auth.logout();
    }
  }
  if (to.meta.guest && auth.user) return { name: 'dashboard' };
  if (to.meta.requiresAuth && !auth.user && to.name !== 'login') {
    return { name: 'login', query: { redirect: to.fullPath } };
  }
  const needed = to.matched
    .flatMap((record) => (record.meta.permissions as string[] | undefined) ?? []);
  if (needed.length && auth.user && !needed.some((code) => auth.can(code))) {
    return { name: 'dashboard' };
  }
  return true;
});

export default router;
