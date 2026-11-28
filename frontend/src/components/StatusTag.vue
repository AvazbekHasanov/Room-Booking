<template>
  <Tag :value="statusLabel[status] || status" :severity="statusSeverity(status)" />
</template>

<script setup lang="ts">
import Tag from 'primevue/tag';
import { statusLabel, statusSeverity } from '../format';

defineProps<{ status: string }>();
</script>
