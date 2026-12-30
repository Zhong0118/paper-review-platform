<script setup lang="ts">
import type { ExpertStatistics } from '@/api/dashboard'

defineProps<{ data: ExpertStatistics }>()
const percent = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 1 })
const groups = [
  { key: 'titles', label: '专家职称' },
  { key: 'supervisors', label: '导师级别' },
  { key: 'institutions', label: '专家所在高校类型' },
] as const
</script>

<template>
  <section class="report" aria-label="接评专家结构">
    <div class="summary">
      <span>接评专家 <strong>{{ data.experts }}</strong> 名</span>
      <span>接评任务 <strong>{{ data.tasks }}</strong> 项</span>
      <span v-if="!data.suppressed" class="note">占比按去重专家人数计算</span>
    </div>
    <p v-if="data.suppressed" role="status" class="work-empty">
      接评专家不足 {{ data.minimum }} 名，暂不显示结构明细
      <slot />
    </p>
    <div v-else class="groups">
      <table v-for="group in groups" :key="group.key" :aria-label="group.label">
        <thead>
          <tr><th scope="col">{{ group.label }}</th><th scope="col">人数</th><th scope="col">占比</th></tr>
        </thead>
        <tbody>
          <tr v-for="row in data[group.key]" :key="row.label">
            <th scope="row">{{ row.label }}</th>
            <td>{{ row.count }}</td>
            <td>
              <div class="share">
                <span aria-hidden="true"><i :style="{ width: row.count / data.experts * 100 + '%' }" /></span>
                {{ percent.format(row.count / data.experts) }}
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>

<style scoped>
.note { color:var(--color-text-secondary); font-size:.8125rem; }
.work-empty :slotted(button) { margin-left:.5rem; color:var(--color-primary); font-weight:550; cursor:pointer; }
.work-empty :slotted(button:hover) { text-decoration:underline; text-underline-offset:.25em; }
.report { color:var(--color-text-body); font-size:.875rem; background:var(--color-bg); border:1px solid var(--color-border); border-radius:var(--radius-md); padding:1.25rem; }
.summary { display:flex; align-items:baseline; flex-wrap:wrap; gap:.35rem 2rem; }
strong { margin-inline:.25rem; color:var(--color-text-strong); font-size:1.55rem; font-weight:600; }
.note { margin-left:auto; }
.groups { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:1.5rem; align-items:start; margin-top:1rem; }
table { width:100%; border-collapse:collapse; table-layout:fixed; text-align:right; }
tr { border-bottom:1px solid var(--color-border); }
th, td { padding:.8rem .55rem; }
th { font-weight:500; white-space:nowrap; }
th:first-child { width:41%; text-align:left; white-space:normal; }
th:nth-child(2) { width:16%; }
tbody th { color:var(--color-text-strong); }
thead { color:var(--color-text-secondary); background:var(--color-surface-header); font-size:.8125rem; }
thead th:first-child { color:var(--color-text-strong); font-size:.875rem; font-weight:600; }
.share { display:grid; align-items:center; grid-template-columns:minmax(0,1fr) 4rem; color:var(--color-primary); }
.share span { background:var(--color-data-track); border-radius:var(--radius-xs); overflow:hidden; height:.5rem; }
.share i { display:block; height:100%; background:var(--color-data-high); }
@media(min-width:1100px) {
  .projected { font-size:clamp(1.05rem,1.4vw,1.55rem); padding:2rem; }
  .projected thead th:first-child { font-size:1em; }
  .projected strong { font-size:1.85em; }
  .projected :is(th,td) { padding:1em .35em; }
  .projected :is(thead,.note) { font-size:.9em; }
  .projected .share { grid-template-columns:minmax(0,1fr) 4.1em; }
}
@media(min-width:1001px) and (max-width:1199px) {
  th, td { padding-inline:.2rem; }
  thead th:first-child { font-size:1em; }
}
@media(max-width:1000px) {
  .groups { grid-template-columns:minmax(0,1fr); }
}
@media(max-width:650px) {
  .report { padding:1rem .75rem; }
  .summary { gap:.35rem 1.25rem; }
  strong { margin-inline:0; font-size:1.3rem; }
  .note { width:100%; }
  th, td { padding:.75rem .35rem; }
}
</style>
