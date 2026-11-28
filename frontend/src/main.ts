import { createApp } from 'vue';
import { createPinia } from 'pinia';
import PrimeVue from 'primevue/config';
import Aura from '@primevue/themes/aura';
import { definePreset } from '@primevue/themes';
import ToastService from 'primevue/toastservice';
import ConfirmationService from 'primevue/confirmationservice';
import 'primeicons/primeicons.css';
import './styles.css';
import App from './App.vue';
import router from './router';

const preset = definePreset(Aura, {
  semantic: {
    primary: {
      50: '#f3f7fb',
      100: '#e4edf5',
      200: '#c5d7e8',
      300: '#94b4d2',
      400: '#5d8cb6',
      500: '#24527a',
      600: '#1d4466',
      700: '#173651',
      800: '#12293d',
      900: '#0d1d2c',
      950: '#09141e',
    },
  },
});

const app = createApp(App);
app.use(createPinia());
app.use(router);
app.use(PrimeVue, {
  theme: {
    preset,
    options: {
      darkModeSelector: false,
    },
  },
});
app.use(ToastService);
app.use(ConfirmationService);
app.mount('#app');
