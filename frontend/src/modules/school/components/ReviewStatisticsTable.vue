<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ArrowRight } from '@element-plus/icons-vue'
import type { ReviewBreakdown } from '@/api/dashboard'
import { groups, rate, type Axis } from '../reviewStatistics'

const props = defineProps<{ rows: ReviewBreakdown[]; axis: Axis }>()
const expanded = ref('')
watch(() => props.rows, () => { expanded.value = '' })
const blocks = computed(() => groups(props.rows, props.axis).map(group => ({
  group,
  lines: group.key === expanded.value
    ? [group, ...groups(group.items, props.axis === 'college' ? 'discipline' : 'college')]
    : [group],
})))
</script>

<template>
  <div class="frame"><table :aria-label="axis === 'college' ? '学院评审统计' : '学科评审统计'">
    <thead>
      <tr>
        <th scope="col">{{ axis === 'college' ? '学院' : '学科' }}</th>
        <th scope="col">送出</th><th scope="col">交回</th><th scope="col">交回率</th>
        <th scope="col">已发布</th><th scope="col">通过</th><th scope="col">修改后通过</th>
        <th scope="col">不通过</th><th scope="col">通过率</th>
      </tr>
    </thead>
    <tbody v-for="{ group, lines } in blocks" :key="group.key">
      <tr v-for="(line, index) in lines" :key="index ? 'detail-' + line.key : 'total'" :class="{ detail: index, active: !index && lines.length > 1 }">
        <th scope="row">
          <button v-if="!index" :aria-expanded="lines.length > 1" type="button"
            @click="expanded = lines.length > 1 ? '' : group.key">
            <ArrowRight aria-hidden="true" />
            <span>{{ line.label }} <small v-if="line.code">{{ line.code }}</small></span>
          </button>
          <span v-else>{{ line.label }} <small v-if="line.code">{{ line.code }}</small></span>
        </th>
        <td data-label="送出">{{ line.sent }}</td>
        <td data-label="交回">{{ line.submitted }}</td>
        <td data-label="交回率">
          <span class="progress" aria-hidden="true"><i :style="{ width: (line.submitted / line.sent * 100) + '%' }" /></span>
          <span class="returned">{{ rate(line.submitted, line.sent) }}</span>
        </td>
        <td data-label="已发布">{{ line.published }}</td>
        <td data-label="通过">{{ line.passed }}</td>
        <td data-label="修改后通过">{{ line.revision_required }}</td>
        <td data-label="不通过">{{ line.failed }}</td>
        <td data-label="通过率" class="rate">{{ rate(line.passed, line.classified) }}
          <small v-if="line.classified !== line.published">按 {{ line.classified }} 篇计</small>
        </td>
      </tr>
    </tbody>
  </table></div>
</template>

<style scoped>
.frame { overflow:hidden; border:1px solid var(--color-border); border-radius:var(--radius-md); background:var(--color-bg); }
table { width:100%; border-collapse:collapse; text-align:right; }
tr { border-bottom:1px solid var(--color-border); }
tbody:last-child tr:last-child { border-bottom:0; }
th, td { padding:.75rem .6rem; vertical-align:middle; }
th:first-child { width:27%; text-align:left; padding-left:1rem; overflow-wrap:anywhere; }
tr > :last-child { padding-right:1rem; }
thead { color:var(--color-text-secondary); background:var(--color-surface-header); font-size:.8125rem; white-space:nowrap; }
thead th { font-weight:500; }
tbody th { color:var(--color-text-strong); font-weight:600; padding-block:.375rem; }
tbody tr:not(.detail,.active):hover { background:var(--color-surface-hover); }
button { display:flex; align-items:center; gap:.55rem; width:100%; min-height:2.5rem; text-align:left; cursor:pointer; }
button svg { width:.85rem; flex:none; color:var(--color-primary); transition:transform var(--duration-fast) var(--ease-standard); }
button[aria-expanded=true] svg { transform:rotate(90deg); }
button:focus-visible { outline-offset:-2px; }
button:hover, .rate, .active th { color:var(--color-primary); }
.rate { font-weight:600; }
small { font-weight:400; color:var(--color-text-secondary); font-size:.75rem; }
td small { display:block; }
.progress { display:inline-block; width:clamp(2.5rem,5vw,5rem); background:var(--color-data-track); height:.375rem; border-radius:var(--radius-xs); overflow:hidden; vertical-align:middle; margin-right:.35rem; }
.progress i { display:block; height:100%; background:var(--color-data-high); }
.returned { display:inline-block; min-width:3.6rem; }
.active { background:var(--color-surface-selected); }
.detail { background:var(--color-surface-header); font-size:.8125rem; }
.detail th:first-child { padding-left:3.7rem; font-weight:400; }
@media(max-width:1140px) {
  .progress { display:none; }
  .returned { min-width:0; }
  th:first-child { width:auto; }
  th, td { padding-inline:.45rem; }
}
@media(max-width:830px) {
  table, tbody { display:block; }
  thead { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); }
  tr { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:.75rem .25rem; padding:.625rem .875rem 1rem; text-align:left; }
  tr > :last-child, th:first-child, .detail th:first-child, td { padding:0; }
  th:first-child { grid-column:1/-1; }
  td::before { content:attr(data-label); display:block; color:var(--color-text-secondary); font-size:.75rem; font-weight:400; }
  .detail { box-shadow:inset 2px 0 var(--color-border-strong); }
  .detail th:first-child { padding-block:.375rem; font-weight:550; }
}
</style>
