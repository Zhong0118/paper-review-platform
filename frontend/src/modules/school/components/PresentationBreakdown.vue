<script setup lang="ts">
import { computed, ref } from 'vue'
import { ArrowLeft, ArrowRight } from '@element-plus/icons-vue'
import type { ReviewBreakdown } from '@/api/dashboard'
import { groups, rate, type Axis } from '../reviewStatistics'

const props = defineProps<{ rows: ReviewBreakdown[]; axis: Axis }>()
const label = computed(() => props.axis === 'college' ? '学院' : '学科')
const entries = computed(() => groups(props.rows, props.axis))
const pageSize = 3
const start = ref(0)
const visible = computed(() => entries.value.slice(start.value, start.value + pageSize))
</script>

<template>
  <section>
    <header>
      <h2>{{ label }}进度</h2>
      <div v-if="entries.length > pageSize" class="pages">
        <span aria-live="polite">{{ start + 1 }}–{{ start + visible.length }} / {{ entries.length }}</span>
        <button type="button" :aria-label="label + '上一页'" :disabled="!start" @click="start -= pageSize">
          <ArrowLeft aria-hidden="true" />
        </button>
        <button type="button" :aria-label="label + '下一页'" :disabled="start + pageSize >= entries.length" @click="start += pageSize">
          <ArrowRight aria-hidden="true" />
        </button>
      </div>
    </header>
    <table :aria-label="label + '进度'">
      <thead>
        <tr>
          <th scope="col">{{ label }}</th>
          <th scope="col">交回 / 送出</th><th scope="col">交回率</th>
          <th scope="col">通过 / 明确结论</th><th scope="col">通过率</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="entry in visible" :key="entry.key">
          <th scope="row">{{ entry.label }} <small v-if="entry.code">{{ entry.code }}</small></th>
          <td data-label="交回 / 送出">{{ entry.submitted }} / {{ entry.sent }}</td>
          <td data-label="交回率">{{ rate(entry.submitted, entry.sent) }}</td>
          <td data-label="通过 / 明确结论">{{ entry.passed }} / {{ entry.classified }}</td>
          <td data-label="通过率">{{ rate(entry.passed, entry.classified) }}</td>
        </tr>
      </tbody>
    </table>
  </section>
</template>

<style scoped>
header, .pages { display:flex; align-items:center; justify-content:space-between; gap:.4em; }
header { min-height:2em; margin-bottom:.4em; }
h2 { color:var(--color-text-strong); font-size:1.1em; font-weight:600; }
.pages span, small, thead { color:var(--color-text-secondary); font-size:.9em; }
button { transition:background-color var(--duration-fast); width:2em; height:2em; display:grid; place-items:center; border:1px solid var(--color-border); border-radius:var(--radius-sm); color:var(--color-primary); cursor:pointer; }
button:disabled { color:var(--color-text-disabled); cursor:default; }
button:enabled:hover { background:var(--color-primary-soft); }
svg { width:1em; }
table { width:100%; text-align:right; }
thead { background:var(--color-surface-header); }
th, td { padding:.4em .5em; border-bottom:1px solid var(--color-border); }
th { font-weight:500; }
th:first-child { text-align:left; overflow-wrap:anywhere; }
th:not(:first-child), td { white-space:nowrap; }
td:last-child { font-weight:600; color:var(--color-primary); }
@media(max-width:560px) {
  thead { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); }
  table, tbody { display:block; }
  tr { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:.4em; padding-block:.65em; border-top:1px solid var(--color-border); }
  th, td { padding:0; border:0; }
  th { grid-column:1/-1; }
  td { text-align:left; }
  td::before { display:block; content:attr(data-label); color:var(--color-text-secondary); font-weight:400; font-size:.9em; }
}
</style>
