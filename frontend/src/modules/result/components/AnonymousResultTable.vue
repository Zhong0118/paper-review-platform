<script setup lang="ts">
import type { DemoPublishedResult } from '@/demo/types'
import { computed } from 'vue'
const props = defineProps<{ rows: DemoPublishedResult[]; summarized?: boolean }>()
const single = computed(() => props.summarized && props.rows.length === 1 ? props.rows[0] : null)
const hasTime = computed(() => props.rows.some(row => row.submittedAt))
function advice(row: DemoPublishedResult) {
  return row.revisionAdvice === null ? '该发布版本未收录修改建议' : row.revisionAdvice || '未填写'
}
</script>
<template>
  <section v-if="single" class="review-text" data-result-row aria-label="匿名评阅意见">
    <header><h2>评阅意见</h2><span>匿名专家 {{ single.expertAlias }}</span></header>
    <dl>
      <dt>总体评价</dt><dd>{{ single.comment || '未填写' }}</dd>
      <template v-if="single.issues !== undefined">
        <dt>主要问题</dt><dd>{{ single.issues || '未填写' }}</dd>
      </template>
      <template v-if="single.revisionAdvice !== undefined">
        <dt>修改建议</dt><dd>{{ advice(single) }}</dd>
      </template>
    </dl>
  </section>
  <div v-else class="result-table-wrap">
    <table class="result-table">
      <thead>
        <tr>
          <th>匿名专家序号</th>
          <th>分数</th>
          <th>专家建议</th>
          <th>获准公开的评语</th>
          <th v-if="hasTime">提交时间</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="row.expertAlias" data-result-row>
          <td>
            <strong>{{ row.expertAlias }}</strong>
          </td>
          <td>
            <b>{{ row.score }}</b>
          </td>
          <td>{{ row.recommendation }}</td>
          <td>
            <div>{{ row.comment }}</div>
            <div v-if="row.issues !== undefined"><strong>主要问题：</strong>{{ row.issues || '未填写' }}</div>
            <div v-if="row.revisionAdvice !== undefined"><strong>修改建议：</strong>{{ advice(row) }}</div>
          </td>
          <td v-if="hasTime">
            <time>{{ row.submittedAt }}</time>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
<style scoped>
.review-text { border:1px solid var(--color-border); border-radius:var(--radius-md); background:var(--color-bg); }
.review-text header { display:flex; align-items:baseline; justify-content:space-between; gap:.5rem; padding:.75rem 1rem; border-bottom:1px solid var(--color-border); }
.review-text h2 { color:var(--color-text-strong); font-size:1rem; font-weight:600; }
.review-text span { color:var(--color-text-secondary); font-size:.8125rem; }
.review-text dl { display:grid; grid-template-columns:auto minmax(0,1fr); gap:1rem 1.5rem; padding:1rem; font-size:.9375rem; line-height:1.7; }
.review-text dt { color:var(--color-text-secondary); font-weight:550; }
.review-text dd { max-width:42em; color:var(--color-text-primary); white-space:pre-wrap; overflow-wrap:anywhere; }
@media(max-width:640px) {
  .review-text dl { grid-template-columns:minmax(0,1fr); gap:.25rem; }
  .review-text dt { color:var(--color-text-strong); }
  .review-text dt:not(:first-child) { margin-top:.75rem; }
}

.result-table-wrap { overflow-x:auto; border:1px solid var(--color-border); border-radius:var(--radius-md); background:var(--color-bg); }
.result-table { width:100%; table-layout:fixed; border-collapse:collapse; font-size:.875rem; font-variant-numeric:tabular-nums; overflow-wrap:anywhere; }
.result-table th { padding:.625rem .75rem; border-bottom:1px solid var(--color-border); background:var(--color-surface-header); color:var(--color-text-secondary); font-size:.8125rem; font-weight:500; text-align:left; }
.result-table th:nth-child(1), .result-table th:nth-child(3) { width:8rem; }
.result-table th:nth-child(2) { width:5rem; }
.result-table th:nth-child(5) { width:11rem; }
.result-table td { padding:.75rem; border-bottom:1px solid var(--color-border-subtle); color:var(--color-text-body); line-height:1.7; vertical-align:top; }
.result-table tr:last-child td { border-bottom:0; }
.result-table strong { color:var(--color-text-strong); font-weight:600; }
.result-table b { color:var(--color-primary); font-size:1.0625rem; font-weight:600; }
.result-table time { color:var(--color-text-secondary); font-size:.8125rem; }
@media (max-width: 800px) {
  .result-table, .result-table tbody { display:block; }
  .result-table thead { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); }
  .result-table tr { display:grid; grid-template-columns:1fr auto 1fr; align-items:center; gap:.5rem; padding:.875rem; }
  .result-table tr + tr { border-top:1px solid var(--color-border); }
  .result-table td { padding:0; border:0; }
  .result-table td:nth-child(2)::after { content:' 分'; }
  .result-table td:nth-child(3) { text-align:right; }
  .result-table td:nth-child(n+4) { grid-column:1 / -1; }
}
</style>
