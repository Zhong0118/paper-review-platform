<script setup lang="ts">
import type { Dashboard, StatusFilter } from '@/api/dashboard'
defineProps<{
  waiting?: number; reviewing?: number; completed?: number; overdue?: number
  data?: Dashboard | null; loading?: boolean; error?: string; live?: boolean
  active?: StatusFilter; allLabel?: string
  listCount?: number | null; listAsOf?: string; changed?: boolean; matches?: number
}>()
defineEmits<{ filter: [status: StatusFilter]; retry: [] }>()
const cards = [
  { key: 'waiting_theses', label: '待派论文', status: 'WAITING' },
  { key: 'invited_tasks', label: '邀请中任务', status: 'INVITED' },
  { key: 'in_review_tasks', label: '评阅中任务', status: 'IN_REVIEW' },
  { key: 'submitted_tasks', label: '已提交任务', status: 'SUBMITTED' },
] as const
const updated = (value: string) => new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
</script>

<template>
  <section v-if="!live" class="progress-summary" aria-label="评审任务统计">
    <div><span>待平台派单</span><strong>{{ waiting }}</strong></div>
    <div><span>评阅中</span><strong>{{ reviewing }}</strong></div>
    <div><span>已完成</span><strong>{{ completed }}</strong></div>
    <div><span>已逾期</span><strong>{{ overdue }}</strong></div>
  </section>
  <section v-else class="dashboard" aria-label="评审运营指标" :aria-busy="loading">
    <div class="work-tabs tabs">
      <button type="button" :aria-pressed="active==='ALL'" @click="$emit('filter','ALL')">
        {{ allLabel ?? '全部送出论文' }} <b v-if="active==='ALL' && listCount != null">{{ listCount }}</b>
      </button>
      <template v-if="data">
        <button v-for="card in cards" :key="card.key" type="button" :aria-pressed="active===card.status" :data-dashboard-card="card.key" @click="$emit('filter',card.status)">
          {{card.label}} <b>{{data.cards[card.key]}}</b>
        </button>
      </template>
      <span v-if="loading" role="status">正在加载指标…</span>
      <span v-else-if="error" class="failed" role="alert">{{ error }} <button type="button" data-retry-dashboard @click="$emit('retry')">重试指标</button></span>
    </div>
    <details v-if="data" @keydown.esc="($event.currentTarget as HTMLDetailsElement).open = false">
      <summary>统计详情</summary>
      <div class="info">
        <div class="scope-note">
          <p>{{ data.time_scope === 'all' ? '全部论文' : '近一年创建的论文' }} · 统计更新于 {{ updated(data.as_of) }} 北京时间</p>
          <p v-if="listAsOf">列表更新于 {{ updated(listAsOf) }} 北京时间</p>
          <p>逾期任务：{{ data.cards.overdue_tasks == null ? '当前范围无已配置截止的活动任务，暂不统计' : data.cards.overdue_tasks+' 个（仅统计设有当前截止的任务）' }}</p>
          <slot />
        </div>
        <section v-if="data.published_score_bands" class="distribution" data-score-distribution aria-label="已发布论文评分分布">
          <h3>已发布论文 {{ data.published_count }} 篇</h3>
          <p>按有效发布统计，每篇计一次，更正后采用新分值</p>
          <div v-for="band in data.published_score_bands" :key="band.code" :data-score-band="band.code" class="band">
            <span>{{ band.code }} 分</span><meter min="0" :max="Math.max(data.published_count ?? 0, 1)" :value="band.count" :aria-label="`${band.code}分 ${band.count}篇`"/><strong>{{ band.count }} 篇</strong>
          </div>
          <p v-if="!data.published_count">当前范围暂无已发布论文</p>
        </section>
      </div>
    </details>
    <div v-if="changed || matches != null || data?.cards.overdue_tasks" role="status" class="list-note">
      <span v-if="changed">数据已更新 · 当前 {{ listCount }} {{ active === 'WAITING' ? '篇论文' : '个任务' }}</span>
      <span v-if="matches != null">匹配 {{ matches }} 篇论文</span>
      <span v-if="data?.cards.overdue_tasks" class="overdue">{{ matches != null || active !== 'ALL' ? '筛选前共 ' : '' }}{{ data.cards.overdue_tasks }} 个逾期任务</span>
    </div>
  </section>
</template>

<style scoped>
.dashboard { position:relative; border-bottom:1px solid var(--color-border); font-variant-numeric:tabular-nums; }
.tabs { margin-right:6rem; border:0; }
.tabs button { white-space:nowrap; cursor:pointer; }
.tabs .failed { color:var(--color-danger); }
.tabs .failed button { min-height:2rem; margin-left:.35rem; color:var(--color-primary); font-weight:550; text-decoration:underline; text-underline-offset:.2em; }
.list-note { display:flex; flex-wrap:wrap; gap:.25rem 1rem; padding:.5rem 0; color:var(--color-text-secondary); font-size:.8125rem; }
.overdue { color:var(--color-warning); font-weight:550; white-space:nowrap; }
details { color:var(--color-text-secondary); font-size:.8125rem; }
summary { position:absolute; top:.85rem; right:0; cursor:pointer; transition:color var(--duration-fast); }
summary:hover { color:var(--color-primary); }
.info { display:grid; grid-template-columns:minmax(16rem,2fr) 3fr; align-items:start; gap:1rem 1.5rem; padding-block:1rem; border-top:1px solid var(--color-border-subtle); }
.scope-note { line-height:1.8; }
.distribution { padding:1rem; border:1px solid var(--color-border); border-radius:var(--radius-md); background:var(--color-bg); }
h3 { margin:0; color:var(--color-text-strong); font-size:1rem; font-weight:600; }
.band { display:grid; grid-template-columns:5rem 1fr 3.5rem; align-items:center; gap:1rem; margin-top:.625rem; color:var(--color-text-body); }
.band strong { font-weight:600; text-align:right; }
/* 分数段只有一种颜色，低分不作警示 */
meter { width:100%; height:.75rem; }
meter::-webkit-meter-bar { height:.5rem; border:0; border-radius:var(--radius-xs); background:var(--color-border-subtle); }
meter::-webkit-meter-optimum-value { background:var(--color-primary); }
meter::-moz-meter-bar { background:var(--color-primary); }
@media(max-width:900px) {
  .tabs { margin-right:0; display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:0; }
  .tabs button { font-size:.8125rem; }
  .tabs b { margin-left:.15rem; padding-inline:.25rem; }
  .tabs > span { grid-column:1/-1; }
  .info { grid-template-columns:minmax(0,1fr); }
  summary { top:2.75rem; width:33.33%; text-align:center; line-height:2.75rem; }
}
@media(max-width:359px) {
  .tabs { grid-template-columns:repeat(2,minmax(0,1fr)); }
  summary { top:5.5rem; width:50%; }
}

/* 仅演示模式 */
.progress-summary { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); border:1px solid var(--color-border); border-radius:var(--radius-md); background:var(--color-bg); font-variant-numeric:tabular-nums; }
.progress-summary > div { padding:.9rem 1rem; border-right:1px solid var(--color-border); }
.progress-summary > :last-child { border-right:0; }
.progress-summary :is(span,strong) { display:block; }
.progress-summary span { color:var(--color-text-secondary); font-size:.75rem; }
.progress-summary strong { margin:.15rem 0; color:var(--color-text-strong); font-size:1.5rem; }
@media (max-width:620px) { .progress-summary { grid-template-columns:repeat(2,1fr); } }
</style>
