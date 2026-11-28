<template>
  <div class="auth-screen">
    <form class="auth-card stack" @submit.prevent="submit">
      <div>
        <h1>Create an account</h1>
        <p>New accounts can request a room immediately. An administrator assigns extra permissions.</p>
      </div>
      <div class="form-grid">
        <div class="field">
          <label for="first-name">First name</label>
          <InputText id="first-name" v-model="form.firstName" required />
        </div>
        <div class="field">
          <label for="last-name">Last name</label>
          <InputText id="last-name" v-model="form.lastName" required />
        </div>
      </div>
      <div class="field">
        <label for="email">Email</label>
        <InputText id="email" v-model="form.email" type="email" autocomplete="username" required />
      </div>
      <div class="field">
        <label for="password">Password</label>
        <Password id="password" v-model="form.password" toggleMask :feedback="false" required />
        <small class="muted">At least 8 characters, with a letter and a number.</small>
      </div>
      <div class="field">
        <label for="confirm">Confirm password</label>
        <Password
          id="confirm"
          v-model="form.passwordConfirmation"
          toggleMask
          :feedback="false"
          required
        />
      </div>
      <Button type="submit" label="Create account" :loading="saving" />
      <RouterLink to="/login">Already registered? Sign in</RouterLink>
    </form>
  </div>
</template>

<script setup lang="ts">
import { reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useToast } from 'primevue/usetoast';
import Button from 'primevue/button';
import InputText from 'primevue/inputtext';
import Password from 'primevue/password';
import { errorMessage } from '../api';
import { useAuthStore } from '../stores/auth';

const form = reactive({
  firstName: '',
  lastName: '',
  email: '',
  password: '',
  passwordConfirmation: '',
});
const saving = ref(false);
const auth = useAuthStore();
const router = useRouter();
const toast = useToast();

async function submit() {
  if (form.password !== form.passwordConfirmation) {
    toast.add({ severity: 'warn', summary: 'Passwords do not match', life: 2500 });
    return;
  }
  saving.value = true;
  try {
    await auth.register(form);
    toast.add({
      severity: 'success',
      summary: 'Account created. An administrator can now assign permissions.',
      life: 4000,
    });
    await router.push('/');
  } catch (error) {
    toast.add({ severity: 'error', summary: errorMessage(error), life: 4000 });
  } finally {
    saving.value = false;
  }
}
</script>
