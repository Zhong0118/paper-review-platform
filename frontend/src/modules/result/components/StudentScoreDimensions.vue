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
  border: 1px solid var(--color-border);
  background: var(--color-bg);
  border-radius: .4rem;
  overflow: hidden;
}

.score-dimensions > header {
  padding: .75rem 1rem;
  border-bottom: 1px solid var(--color-border);
}

.score-dimensions h2 {
  margin: 0.15rem 0 0;
  font-weight: 600;
  font-size: 1rem;
}

.score-dimensions__grid {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 1px;
  background: var(--color-border);
}

.score-dimensions article {
  min-width: 0;
  padding: .75rem 1rem;
  overflow-wrap: anywhere;
  background: var(--color-bg);
}

.score-dimensions article span {
  display: block;
  margin-bottom: .3rem;
}

.score-dimensions article span,
.score-dimensions article small {
  color: var(--color-text-secondary);
  font-size: .8rem;
}

.score-dimensions article strong {
  margin-right: .35rem;
  color: var(--color-primary);
  font-family: var(--font-data);
  font-size: 1.35rem;
}

.score-dimensions strong.missing {
  font-size: .875rem;
  color: var(--color-text-secondary);
}
@container (max-width: 49rem) {
  .score-dimensions__grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
@container (max-width: 25rem) {
  .score-dimensions__grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>
