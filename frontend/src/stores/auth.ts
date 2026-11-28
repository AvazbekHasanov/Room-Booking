import { defineStore } from 'pinia';
import { api, http } from '../api';
import type { SessionUser } from '../format';

interface SessionResponse {
  accessToken: string;
  user: SessionUser;
}

export const useAuthStore = defineStore('auth', {
  state: () => ({
    token: localStorage.getItem('rb_token') || '',
    user: null as SessionUser | null,
  }),
  getters: {
    can: (state) => (code: string) => {
      if (!state.user) return false;
      if (state.user.userType === 'ADMIN') return true;
      return state.user.permissions.includes(code);
    },
  },
  actions: {
    async login(email: string, password: string) {
      const session = await api<SessionResponse>(
        http.post('/auth/login', { email, password }),
      );
      this.apply(session);
    },
    async register(payload: {
      firstName: string;
      lastName: string;
      email: string;
      password: string;
      passwordConfirmation: string;
    }) {
      const session = await api<SessionResponse>(http.post('/auth/register', payload));
      this.apply(session);
    },
    async fetchMe() {
      if (!this.token) return;
      const user = await api<SessionUser>(http.get('/auth/me'));
      this.user = user;
    },
    apply(session: SessionResponse) {
      this.token = session.accessToken;
      this.user = session.user;
      localStorage.setItem('rb_token', session.accessToken);
    },
    logout() {
      this.token = '';
      this.user = null;
      localStorage.removeItem('rb_token');
    },
  },
});
