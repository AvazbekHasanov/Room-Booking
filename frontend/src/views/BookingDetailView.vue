<template>
  <section>
    <div class="page-head">
      <div>
        <h1>Booking</h1>
        <p v-if="booking">{{ roomName(booking.room) }} · {{ booking.date }}</p>
      </div>
      <div v-if="booking" class="actions">
        <Button
          v-if="canApprove"
          label="Approve"
          :loading="working"
          @click="approve"
        />
        <Button v-if="canReject" label="Reject" severity="danger" @click="rejectOpen = true" />
        <Button v-if="canCancel" label="Cancel booking" severity="secondary" @click="cancelOpen = true" />
      </div>
    </div>
    <div v-if="booking" class="panel">
      <dl class="definition">
        <dt>Status</dt>
        <dd><StatusTag :status="booking.status" /></dd>
        <dt>When</dt>
        <dd>{{ booking.date }} · {{ booking.startHour }}–{{ booking.endHour }}</dd>
        <dt>Room</dt>
        <dd>{{ roomName(booking.room) }}</dd>
        <dt>Requested by</dt>
        <dd>{{ booking.user ? `${personName(booking.user)} (${booking.user.email})` : 'Hidden' }}</dd>
        <dt>Participants</dt>
        <dd>{{ booking.participantsCount ?? '—' }}</dd>
        <dt>Description</dt>
        <dd>{{ booking.description || '—' }}</dd>
        <dt>Rejection note</dt>
        <dd>{{ booking.rejectedNote || '—' }}</dd>
        <dt>Cancellation note</dt>
        <dd>{{ booking.cancellationNote || '—' }}</dd>
        <dt>Attachment</dt>
        <dd>
          <Button
            v-if="booking.attachment"
            :label="booking.attachment.originalName || 'Download'"
            link
            @click="download"
          />
          <span v-else>—</span>
        </dd>
      </dl>
    </div>
    <Dialog v-model:visible="rejectOpen" modal header="Reject request" :style="{ width: '28rem' }">
      <div class="stack">
        <div class="field">
          <label for="reject-note">Reason</label>
          <Textarea id="reject-note" v-model="rejectedNote" rows="4" autoResize />
        </div>
        <Button label="Reject request" severity="danger" :loading="working" @click="reject" />
      </div>
    </Dialog>
    <Dialog v-model:visible="cancelOpen" modal header="Cancel booking" :style="{ width: '28rem' }">
      <div class="stack">
        <div class="field">
          <label for="cancel-note">Note</label>
          <Textarea id="cancel-note" v-model="cancellationNote" rows="3" autoResize />
        </div>
        <Button label="Cancel booking" :loading="working" @click="cancel" />
      </div>
    </Dialog>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { useToast } from 'primevue/usetoast';
import Button from 'primevue/button';
import Dialog from 'primevue/dialog';
import Textarea from 'primevue/textarea';
import StatusTag from '../components/StatusTag.vue';
import { api, errorMessage, http } from '../api';
import { personName, roomName } from '../format';
import { useAuthStore } from '../stores/auth';

interface Booking {
  id: string;
  date: string;
  startHour: string;
  endHour: string;
  status: string;
  own: boolean;
  description: string | null;
  participantsCount: number | null;
  rejectedNote: string | null;
  cancellationNote: string | null;
  attachment: { originalName: string | null } | null;
  room: { building: string; roomNumber: string };
  user: { id: number; firstName: string; lastName: string; email: string } | null;
}

const route = useRoute();
const toast = useToast();
const auth = useAuthStore();
const booking = ref<Booking | null>(null);
const working = ref(false);
const rejectOpen = ref(false);
const cancelOpen = ref(false);
const rejectedNote = ref('');
const cancellationNote = ref('');

const canDecide = computed(() => {
  if (!booking.value || booking.value.status !== 'UNDER_REVIEW') return false;
  if (booking.value.own && auth.user?.userType !== 'ADMIN') return false;
  return true;
});
const canApprove = computed(
  () => canDecide.value && (auth.can('BOOKING_APPROVE') || auth.can('BOOKING_MANAGE')),
);
const canReject = computed(
  () =>
    canDecide.value &&
    (auth.can('BOOKING_REJECT') || auth.can('BOOKING_APPROVE') || auth.can('BOOKING_MANAGE')),
);
const canCancel = computed(() => {
  if (!booking.value) return false;
  if (!['UNDER_REVIEW', 'APPROVED'].includes(booking.value.status)) return false;
  return booking.value.own || auth.can('BOOKING_MANAGE');
});

onMounted(load);

async function load() {
  booking.value = await api<Booking>(http.get(`/bookings/${route.params.id}`));
}

async function approve() {
  working.value = true;
  try {
    booking.value = await api<Booking>(http.post(`/bookings/${route.params.id}/approve`));
    toast.add({ severity: 'success', summary: 'Booking approved', life: 2500 });
  } catch (error) {
    toast.add({ severity: 'error', summary: errorMessage(error), life: 4000 });
  } finally {
    working.value = false;
  }
}

async function reject() {
  if (!rejectedNote.value.trim()) {
    toast.add({ severity: 'warn', summary: 'A rejection reason is required', life: 2500 });
    return;
  }
  working.value = true;
  try {
    booking.value = await api<Booking>(
      http.post(`/bookings/${route.params.id}/reject`, { rejectedNote: rejectedNote.value.trim() }),
    );
    rejectOpen.value = false;
    toast.add({ severity: 'success', summary: 'Booking rejected', life: 2500 });
  } catch (error) {
    toast.add({ severity: 'error', summary: errorMessage(error), life: 4000 });
  } finally {
    working.value = false;
  }
}

async function cancel() {
  working.value = true;
  try {
    booking.value = await api<Booking>(
      http.patch(`/bookings/${route.params.id}/cancel`, {
        cancellationNote: cancellationNote.value.trim() || undefined,
      }),
    );
    cancelOpen.value = false;
    toast.add({ severity: 'success', summary: 'Booking canceled', life: 2500 });
  } catch (error) {
    toast.add({ severity: 'error', summary: errorMessage(error), life: 4000 });
  } finally {
    working.value = false;
  }
}

async function download() {
  const response = await http.get(`/bookings/${route.params.id}/attachment`, {
    responseType: 'blob',
  });
  const url = URL.createObjectURL(response.data);
  const link = document.createElement('a');
  link.href = url;
  link.download = booking.value?.attachment?.originalName || 'attachment';
  link.click();
  URL.revokeObjectURL(url);
}
</script>
