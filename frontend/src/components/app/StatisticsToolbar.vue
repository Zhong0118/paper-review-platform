<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import { useRouter } from 'vue-router'
import { CaretRight, Refresh } from '@element-plus/icons-vue'
import type { StatisticsPeriod } from '@/api/dashboard'

const props = defineProps<{ title: string; pending: boolean; failed: boolean; asOf?: string; batches?: Map<string, string>; syncDates?: boolean }>()
const batch = defineModel<string>('batch', { default: '' })
const emit = defineEmits<{ query: [period?: StatisticsPeriod | null] }>()
const router = props.syncDates ? useRouter() : undefined
const start = ref('')
const end = ref('')
// Undefined is a deliberate all-date query. Null invalidates an unusable link.
const applied = shallowRef<StatisticsPeriod | null>()
const invalid = ref('')
const expanded = ref(false)
const missingDate = computed(() => !!start.value !== !!end.value)
const changed = computed(() => applied.value === null || start.value !== (applied.value?.start_date ?? '') || end.value !== (applied.value?.end_date ?? ''))
const scope = computed(() => {
  if (!applied.value) return '全部送出日期'
  const { start_date, end_date } = applied.value
  return (start_date === end_date ? start_date : `${start_date} 至 ${end_date}`) + ' 送出'
})

function query() {
  if (missingDate.value) {
    invalid.value = '请同时填写起止日期，或清空日期查看全部'
    return
  }
  if (start.value > end.value) {
    invalid.value = '送出起始日期不能晚于结束日期'
    return
  }
  invalid.value = ''
  applied.value = start.value ? { start_date: start.value, end_date: end.value } : undefined
  if (router && !matchesRoute()) {
    void router.replace({ query: { ...applied.value } })
  }
  emit('query', applied.value)
}

function matchesRoute() {
  const dates = router?.currentRoute.value.query
  return applied.value !== null && dates?.start_date === applied.value?.start_date && dates?.end_date === applied.value?.end_date
}

function isDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)
    || value < '0001-01-01' || value > '9999-12-30') return false
  const date = new Date(value)
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(value)
}

function loadRange() {
  const { start_date, end_date } = router?.currentRoute.value.query ?? {}
  start.value = isDate(start_date) ? start_date : ''
  end.value = isDate(end_date) ? end_date : ''
  if ((start_date !== undefined || end_date !== undefined) && (!start.value || !end.value || start.value > end.value)) {
    invalid.value = '链接中的送出日期无效，请重新填写起止日期或重置'
    applied.value = null
    emit('query', null)
    return
  }
  query()
}

// Reused route on back/forward. Our own replace already submitted this range.
if (router) watch(router.currentRoute, (route, previous) => {
  if (route.path === previous.path && !matchesRoute()) loadRange()
})

function reset() {
  start.value = end.value = batch.value = ''
  query()
}
defineExpose({ reset })
onMounted(loadRange)
</script>

<template>
  <form class="work-tools" :class="{ 'with-batch': batches }" @submit.prevent="query" @reset.prevent="reset" @input="invalid = ''">
    <h1>{{ title }}</h1>
    <template v-if="batches">
      <label for="statistics-batch" class="batch-label">送审批次</label>
      <select id="statistics-batch" v-model="batch" :disabled="!batches.size" :title="batches.get(batch)">
        <option value="">全部批次</option>
        <option v-for="[id, label] in batches" :key="id" :value="id">{{ label }}</option>
      </select>
    </template>
    <div class="period">
      <span>送出日期</span>
      <input v-model="start" type="date" max="9999-12-30" aria-label="送出起日">
      <span>至</span>
      <input v-model="end" type="date" max="9999-12-30" aria-label="送出止日">
    </div>
    <button type="submit" :class="{ primary: changed }" :disabled="(pending && !changed) || (applied === null && !start && !end)">
      <Refresh v-if="!changed" aria-hidden="true" />{{ changed ? '查询' : '刷新' }}
    </button>
    <button type="reset">重置</button>
  </form>
  <p v-if="invalid" role="alert" class="notice work-note danger">{{ invalid }}</p>
  <p v-else-if="missingDate" role="status" class="notice work-note warning">请补齐送出{{ start ? '止日' : '起日' }}，或清空日期查看全部</p>
  <p v-else-if="changed" role="status" class="notice work-note">日期尚未查询<template v-if="applied !== null">，当前范围为{{ scope }}</template></p>
  <p v-if="pending" role="status" class="work-empty">正在汇总数据…</p>
  <p v-else-if="failed" role="alert" class="work-empty">
    {{ title }}加载失败 <button type="button" @click="emit('query', applied)">重新加载</button>
  </p>
  <div v-else-if="asOf" class="metadata">
    <span><span class="dates">{{ scope }} · </span>截至 {{ new Date(asOf).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) }} 北京时间</span>
    <div v-if="$slots.actions" class="actions"><slot name="actions" :changed="changed" :period="applied" /></div>
    <button class="toggle" type="button" :aria-expanded="expanded" @click="expanded = !expanded" @keydown.esc="expanded = false">
      <CaretRight aria-hidden="true" />统计口径
    </button>
    <div v-if="expanded" class="definition"><slot /></div>
  </div>
</template>

<style scoped>
.notice { margin-top:.75rem; }
.work-empty[role=alert] { color:var(--color-danger); }
.metadata { display:flex; flex-wrap:wrap; align-items:center; gap:.5rem 1rem; margin:.7rem 0; font-size:.8125rem; color:var(--color-text-secondary); font-variant-numeric:tabular-nums; }
.metadata > span { margin-right:auto; }
.actions { display:flex; align-items:center; flex-wrap:wrap; gap:.65rem; }
.actions :slotted(:is(button,a)) { display:inline-flex; gap:.4rem; align-items:center; min-height:2rem; padding:0 .75rem; background:var(--color-bg); border:1px solid var(--color-border-strong); color:var(--color-primary); border-radius:var(--radius-sm); font-weight:550; cursor:pointer; transition:background-color var(--duration-fast),border-color var(--duration-fast); }
.actions :slotted(:enabled:hover), .actions :slotted(a:hover) { background:var(--color-surface-hover); border-color:var(--color-border-hover); }
.actions :slotted(:disabled) { opacity:.55; cursor:not-allowed; }
.actions :deep(svg) { width:1rem; height:1rem; }
.definition { flex:1 0 100%; padding:.75rem 1rem; border:1px solid var(--color-border); border-radius:var(--radius-sm); background:var(--color-surface-header); }
.metadata :slotted(p) { max-width:60rem; line-height:1.7; }
.metadata :slotted(p + p) { margin-top:.375rem; }
.toggle, .work-empty button { color:var(--color-primary); cursor:pointer; }
.toggle { display:flex; align-items:center; min-height:2rem; font-weight:550; }
.toggle:hover { color:var(--color-primary-active); }
.toggle svg { width:1em; transition:transform var(--duration-fast) var(--ease-standard); }
.toggle[aria-expanded=true] svg { transform:rotate(90deg); }
.work-empty button { margin-left:.6rem; }
.batch-label { position:absolute; clip-path:inset(50%); width:1px; height:1px; overflow:hidden; }
.work-tools select { width:clamp(12rem,19vw,18rem); text-overflow:ellipsis; }
.period, .work-tools button { display:flex; align-items:center; gap:.5rem; }
.period input { background:var(--color-bg); min-width:0; width:9rem; height:var(--control-height); padding:0 .55rem; border-radius:var(--radius-sm); border:1px solid var(--color-border-strong); color:var(--color-text-body); font-variant-numeric:tabular-nums; transition:border-color var(--duration-fast); }
.period input:hover { border-color:var(--color-border-hover); }
.period input:focus-visible { border-color:var(--color-focus); outline-offset:0; }
.work-tools button[type=submit] { min-width:5rem; }
.work-tools svg { width:1rem; }
.work-tools button { justify-content:center; }
@media(max-width:1160px) {
  .with-batch { display:grid; grid-template-columns:1fr auto auto; }
  .work-tools select { grid-column:2/-1; width:min(48vw,18rem); justify-self:end; }
  .period input { flex:1; max-width:13rem; }
}
@media(max-width:760px) {
  .work-tools { display:grid; grid-template-columns:auto minmax(0,1fr) auto auto; }
  .work-tools h1 { grid-column:1/3; }
  .work-tools button[type=submit] { grid-column:3; grid-row:1; }
  .work-tools button[type=reset] { grid-column:4; grid-row:1; }
  .batch-label { position:static; clip-path:none; width:auto; height:auto; }
  .work-tools select { grid-column:2/-1; width:100%; }
  .period { grid-column:1/-1; gap:.35rem; }
  .period input { padding-inline:.25rem; font-size:.8125rem; }
}
@media(max-width:365px) {
  .period { display:grid; grid-template-columns:1fr auto 1fr; }
  .period input { width:100%; }
  .period span:first-child { grid-column:1/-1; }
}
@media(max-width:650px) {
  .metadata { font-size:.75rem; }
  .metadata :slotted(:is(button,a)), .toggle { min-height:2.5rem; }
}
</style>
