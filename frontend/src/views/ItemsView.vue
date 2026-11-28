<template>
  <section>
    <div class="page-head">
      <div>
        <h1>Find an item</h1>
        <p>Choose something the camera has already seen. The page shows the room and the last time it appeared. It does not know who it belongs to, and a sighting is not proof that the item is lost.</p>
      </div>
    </div>
    <div class="panel stack">
      <label for="item-search">Search the items the camera knows</label>
      <InputText id="item-search" v-model="search" placeholder="For example, cup, backpack, laptop" />
      <div v-if="loading" class="muted">Loading items…</div>
      <p v-else-if="!filtered.length" class="muted">No portable item matches that search in the last 7 days.</p>
      <div v-else class="item-choices">
        <button
          v-for="item in filtered"
          :key="item.label"
          type="button"
          class="item-choice"
          :class="{ selected: item.label === selected }"
          @click="choose(item.label)"
        >
          <strong>{{ item.label }}</strong>
          <span>{{ item.building }} · {{ item.roomNumber }}</span>
        </button>
      </div>
    </div>

    <div v-if="detailLoading" class="panel">Looking up the last sighting…</div>
    <article v-else-if="selected && places.length" class="panel item-result">
      <p class="muted">Last camera sighting</p>
      <h2>{{ selected }}</h2>
      <p class="item-where">{{ latest.building }} · {{ latest.roomNumber }}</p>
      <p class="item-when">{{ when(latest.lastSeen) }}</p>
      <p>{{ statusText(latest) }}</p>
      <p v-if="places.length > 1" class="muted">Also seen in {{ places.length - 1 }} other room{{ places.length - 1 === 1 ? '' : 's' }} during the last 7 days.</p>
      <ul class="object-list">
        <li v-for="place in places" :key="place.roomId">
          <strong>{{ place.building }} · {{ place.roomNumber }}</strong>
          <span>{{ place.latestType === 'GONE' ? 'No longer in view' : 'Still in view at the last check' }}</span>
          <small>{{ when(place.firstSeen) }} – {{ when(place.lastSeen) }}</small>
        </li>
      </ul>
      <h3>Recent times</h3>
      <ul class="object-list">
        <li v-for="sighting in recent" :key="sighting.detectedAt + sighting.roomNumber">
          <strong>{{ when(sighting.detectedAt) }}</strong>
          <span>{{ sighting.building }} · {{ sighting.roomNumber }}</span>
          <small>{{ sighting.sightingType === 'GONE' ? 'Left the view' : 'Seen' }}</small>
        </li>
      </ul>
    </article>
    <article v-else-if="selected" class="panel empty">The camera has no record of a {{ selected }} in the last 7 days.</article>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import InputText from 'primevue/inputtext';
import { api, http } from '../api';

interface CatalogItem {
  label: string;
  places: number;
  lastSeen: string;
  latestType: string;
  building: string;
  roomNumber: string;
}

interface Place {
  roomId: string;
  building: string;
  roomNumber: string;
  firstSeen: string;
  lastSeen: string;
  latestType: string;
}

interface Sighting {
  detectedAt: string;
  sightingType: string;
  building: string;
  roomNumber: string;
}

const search = ref('');
const loading = ref(true);
const detailLoading = ref(false);
const catalog = ref<CatalogItem[]>([]);
const selected = ref('');
const places = ref<Place[]>([]);
const recent = ref<Sighting[]>([]);

const filtered = computed(() => {
  const query = search.value.trim().toLowerCase();
  if (!query) return catalog.value;
  return catalog.value.filter((item) => item.label.includes(query));
});
const latest = computed(() => places.value[0]);

onMounted(load);

async function load() {
  loading.value = true;
  const data = await api<{ catalog: CatalogItem[] }>(http.get('/occupancy/v1/items'));
  catalog.value = data.catalog;
  loading.value = false;
  if (!selected.value && catalog.value.length) await choose(catalog.value[0].label);
}

async function choose(label: string) {
  selected.value = label;
  detailLoading.value = true;
  const data = await api<{ places: Place[]; recent: Sighting[] }>(
    http.get('/occupancy/v1/items', { params: { label } }),
  );
  places.value = data.places;
  recent.value = data.recent;
  detailLoading.value = false;
}

function when(value: string) {
  return new Date(value).toLocaleString('en-GB', {
    timeZone: 'Europe/Vienna',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function statusText(place: Place) {
  const room = `${place.building} · ${place.roomNumber}`;
  if (place.latestType === 'GONE') {
    return `The camera last saw this in ${room}, then it left the view. That does not mean it was lost.`;
  }
  return `The camera last saw this still in view in ${room}.`;
}
</script>
