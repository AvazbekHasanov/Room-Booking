<template>
  <section>
    <div class="page-head">
      <div>
        <h1>{{ user ? personName(user) : 'User' }}</h1>
        <p v-if="user">{{ user.email }} · {{ user.userType }} · {{ user.state === 1 ? 'Active' : 'Inactive' }}</p>
      </div>
      <Button label="Back to users" severity="secondary" text @click="router.push('/users')" />
    </div>
    <div class="panel stack">
      <p class="muted" style="margin: 0">
        Changes take effect on the user’s next request.
      </p>
      <div v-for="permission in catalog" :key="permission.id" class="perm">
        <Checkbox
          :modelValue="assigned.has(permission.id)"
          binary
          :disabled="saving || selfLocked"
          :inputId="permission.id"
          @update:modelValue="toggle(permission.id, $event)"
        />
        <label :for="permission.id">
          <strong>{{ permission.name }}</strong>
          <span>{{ permissionHelp[permission.code] || permission.code }}</span>
        </label>
      </div>
      <p v-if="selfLocked" class="muted">You cannot change your own permissions.</p>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useToast } from 'primevue/usetoast';
import Button from 'primevue/button';
import Checkbox from 'primevue/checkbox';
import { api, errorMessage, http } from '../api';
import { permissionHelp, personName } from '../format';
import { useAuthStore } from '../stores/auth';

interface Permission {
  id: string;
  code: string;
  name: string;
}
interface UserRecord {
  id: number;
  firstName: string;
  lastName: string;
  email: string;
  userType: string;
  state: number;
  permissions: Permission[];
}

const route = useRoute();
const router = useRouter();
const toast = useToast();
const auth = useAuthStore();
const user = ref<UserRecord | null>(null);
const catalog = ref<Permission[]>([]);
const saving = ref(false);
const assigned = computed(() => new Set((user.value?.permissions || []).map((item) => item.id)));
const selfLocked = computed(
  () => auth.user?.userType !== 'ADMIN' && auth.user?.id === user.value?.id,
);

onMounted(async () => {
  const [record, permissions] = await Promise.all([
    api<UserRecord>(http.get(`/users/${route.params.id}`)),
    api<Permission[]>(http.get('/permissions')),
  ]);
  user.value = record;
  catalog.value = permissions;
});

async function toggle(permissionId: string, enabled: boolean) {
  if (!user.value || selfLocked.value) return;
  saving.value = true;
  try {
    const permissions = enabled
      ? await api<Permission[]>(
          http.post(`/users/${user.value.id}/permissions`, { permissionId }),
        )
      : await api<Permission[]>(
          http.delete(`/users/${user.value.id}/permissions/${permissionId}`),
        );
    user.value = { ...user.value, permissions };
  } catch (error) {
    toast.add({ severity: 'error', summary: errorMessage(error), life: 4000 });
  } finally {
    saving.value = false;
  }
}
</script>

<style scoped>
.perm {
  display: flex;
  gap: 12px;
  align-items: flex-start;
  padding: 8px 0;
  border-bottom: 1px solid #eef2f6;
}
.perm label { display: flex; flex-direction: column; }
.perm span { color: #5d6d7c; font-size: 0.85rem; }
</style>
