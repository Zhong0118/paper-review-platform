<script lang="ts">
import type { PublishedItem } from '@/api/results'
import type { ReviewRule } from '@/api/review'

export function publicationDimensions(rule: ReviewRule | null, items: PublishedItem[]) {
  const scores = items.length === 1 ? items[0]?.scores : undefined
  return (rule?.dimensions ?? []).map(({ key, label, max_score }) => ({
    key, label, maxScore: max_score, score: scores?.[key] ?? null,
  }))
}
</script>

<script setup lang="ts">
import { useId } from 'vue'

defineProps<{ dimensions: ReturnType<typeof publicationDimensions> }>()
const headingId = useId()
</script>

<template>
  <section v-if="dimensions.length" class="score-dimensions" :aria-labelledby="headingId">
    <header>
      <h2 :id="headingId">{{ dimensions.length === 6 ? '六维评分' : '分项评分' }}</h2>
    </header>
    <div class="score-dimensions__grid">
      <article v-for="dimension in dimensions" :key="dimension.key" data-score-dimension>
        <span>{{ dimension.label }}</span>
        <strong v-if="dimension.score !== null">{{ dimension.score.toFixed(1) }}</strong>
        <strong v-else class="missing">未收录</strong>
        <small>/ {{ dimension.maxScore }}</small>
      </article>
    </div>
  </section>
</template>

<style scoped>
.score-dimensions {
  container-type: inline-size;
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-bg);
}

.score-dimensions > header {
  padding: 0.75rem 1rem;
  border-bottom: 1px solid var(--color-border);
}

.score-dimensions h2 {
  margin: 0;
  color: var(--color-text-strong);
  font-size: 1rem;
  font-weight: 600;
}

/* 窄栏逐行列分，数字右对齐成列 */
.score-dimensions article {
  display: flex;
  gap: 0.375rem;
  align-items: baseline;
  padding: 0.625rem var(--score-inset, 1rem);
  font-variant-numeric: tabular-nums;
}

.score-dimensions article + article {
  border-top: 1px solid var(--color-border-subtle);
}

.score-dimensions article span {
  flex: 1;
  min-width: 0;
  color: var(--color-text-body);
  font-size: 0.875rem;
  overflow-wrap: anywhere;
}

.score-dimensions article strong {
  color: var(--color-text-strong);
  font-size: 1rem;
  font-weight: 600;
}

.score-dimensions article small {
  min-width: 2.25rem;
  color: var(--color-text-secondary);
  font-size: 0.8125rem;
}

.score-dimensions strong.missing {
  color: var(--color-text-secondary);
  font-size: 0.875rem;
  font-weight: 400;
}

@container (min-width: 34rem) {
  .score-dimensions__grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 1px;
    background: var(--color-border-subtle);
  }

  .score-dimensions article,
  .score-dimensions article + article {
    flex-wrap: wrap;
    align-content: start;
    padding: 0.75rem 1rem;
    border: 0;
    background: var(--score-surface, var(--color-bg));
  }

  .score-dimensions article span {
    flex-basis: 100%;
    color: var(--color-text-secondary);
    font-size: 0.8125rem;
  }

  .score-dimensions article strong:not(.missing) {
    font-size: 1.25rem;
  }
}

@container (min-width: 49rem) {
  .score-dimensions__grid {
    grid-template-columns: repeat(6, minmax(0, 1fr));
  }
}
</style>
