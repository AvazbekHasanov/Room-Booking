<template>
  <div class="auth-screen">
    <form class="auth-card stack" @submit.prevent="submit">
      <div class="brand">
        <div class="brand-mark"><i class="pi pi-building"></i></div>
        <div>
          <strong>Room Booking</strong>
          <span>University rooms</span>
        </div>
      </div>
      <div>
        <h1>Sign in</h1>
        <p>Use the email address registered for your account.</p>
      </div>
      <div class="field">
        <label for="email">Email</label>
        <InputText id="email" v-model="email" type="email" autocomplete="username" required />
      </div>
      <div class="field">
        <label for="password">Password</label>
        <Password
          id="password"
          v-model="password"
          :feedback="false"
          toggleMask
          :inputProps="{ autocomplete: 'current-password' }"
          required
        />
      </div>
      <Button type="submit" label="Sign in" :loading="saving" />
      <RouterLink to="/register">Create an account</RouterLink>
    </form>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useToast } from 'primevue/usetoast';
import Button from 'primevue/button';
import InputText from 'primevue/inputtext';
import Password from 'primevue/password';
import { errorMessage } from '../api';
import { useAuthStore } from '../stores/auth';

const email = ref('');
const password = ref('');
const saving = ref(false);
const auth = useAuthStore();
const router = useRouter();
const route = useRoute();
const toast = useToast();

async function submit() {
  saving.value = true;
  try {
    await auth.login(email.value, password.value);
    const redirect = typeof route.query.redirect === 'string' ? route.query.redirect : '/';
    await router.push(redirect);
  } catch (error) {
    toast.add({ severity: 'error', summary: errorMessage(error), life: 4000 });
  } finally {
    saving.value = false;
  }
}
</script>

<style scoped>
.brand strong { color: #162433; }
.brand-mark { border-color: #d5dee8; color: #173651; }
</style>
