<script setup lang="ts">
withDefaults(
  defineProps<{
    compact?: boolean
    subtitle?: string
  }>(),
  {
    compact: false,
    subtitle: '论文双盲评审管理平台',
  },
)
</script>

<template>
  <div class="brand" :class="{ 'brand--compact': compact }" aria-label="百杰论文盲审平台">
    <span class="brand__seal" aria-hidden="true">审</span>
    <span class="brand__copy">
      <strong>百杰盲审</strong>
      <small v-if="!compact">{{ subtitle }}</small>
    </span>
  </div>
</template>

<style scoped>
.brand {
  display: inline-flex;
  flex: none;
  gap: 0.75rem;
  align-items: center;
  color: var(--color-primary-active);
}

.brand__seal {
  display: grid;
  width: 2.5rem;
  height: 2.5rem;
  flex: none;
  place-items: center;
  border-radius: 0.625rem 0.25rem;
  background: var(--color-primary);
  color: var(--color-text-inverse);
  font-family: var(--font-display);
  font-size: 1.25rem;
  font-weight: 600;
  line-height: 1;
}

.brand__copy {
  display: grid;
  gap: 0.125rem;
}

.brand__copy strong {
  font-family: var(--font-display);
  font-size: 1.25rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  line-height: 1.3;
  white-space: nowrap;
}

.brand__copy small {
  color: var(--color-text-secondary);
  font-size: 0.75rem;
  line-height: 1.5;
}

.brand--compact {
  gap: 0.625rem;
}

.brand--compact .brand__seal {
  width: 2rem;
  height: 2rem;
  border-radius: 0.5rem 0.2rem;
  font-size: 1.0625rem;
}

.brand--compact .brand__copy strong {
  font-size: 1.125rem;
}
</style>
