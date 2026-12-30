<script setup lang="ts">
import {nextTick, ref, watch} from 'vue'
import {getBatchCloseout,type BatchCloseout,type CloseoutItem} from '@/api/schoolOperations'
import {useAuthStore} from '@/stores/auth'
type Group = keyof BatchCloseout
const props=defineProps<{batchId:string; batchName?:string; group?:string}>()
const emit = defineEmits<{ group: [key: Group] }>()
const labels: Record<Group, string> = {
  unpublished: '未发布论文', objections: '未结异议', corrections: '待确认更正', not_started: '有效资格未建稿',
}
const hints: Record<Group, string> = {
  unpublished: '归档前须关闭新增并处理完未发布论文。草稿计入，已终止论文不计入。',
  objections: '未结异议需答复学生，不阻止归档。',
  corrections: '待学校确认的更正需单独处理，不阻止归档。',
  not_started: '仅列资格有效且账号启用的学生，供校内联系。未建稿不阻止归档。',
}
const selected = ref<Group>('unpublished')
const tabs = ref<HTMLElement>()
function selectGroup(key: Group) {
  selected.value = key
  emit('group', key)
}
const stages:Record<string,string>={DRAFT:'草稿',SUBMITTED:'已提交',PREPARING:'学校核验',READY_FOR_DISPATCH:'待送出',
 UNDER_REVIEW:'已派单',RESULT_PROCESSING:'待发布'}
const auth=useAuthStore(), data=ref<BatchCloseout|null>(null), error=ref(false),refresh=ref(0)
watch([() => props.batchId, () => auth.user?.id, () => auth.user?.tenantId, refresh],
  async ([batch, user, tenant], [oldBatch, oldUser, oldTenant], onCleanup) => {
    const resetGroup = !data.value || batch !== oldBatch || user !== oldUser || tenant !== oldTenant
    let current = true
    onCleanup(() => { current = false })
    data.value = null
    error.value = false
    try {
      const result = await getBatchCloseout(batch)
      if (!current) return
      if (resetGroup) {
        const groups = Object.keys(labels) as Group[]
        selectGroup(groups.find(key => key === props.group) ?? groups.find(key => result[key].length) ?? 'unpublished')
      }
      data.value = result
      if (resetGroup && props.group) {
        await nextTick()
        if (!current) return
        const active = tabs.value?.querySelector<HTMLButtonElement>('button[aria-pressed=true]')
        active?.focus({ preventScroll: true })
        active?.scrollIntoView?.({ block: 'center' })
      }
    } catch {
      if (current) error.value = true
    }
  }, { immediate:true })
function link(group:Group,row:CloseoutItem) {
  if(group==='objections')return {path:'/school/objections',query:{objection:row.id}}
  if(group==='corrections')return {path:'/school/results',query:{thesis:row.thesis_id,correction:row.id}}
  if(row.status==='RESULT_PROCESSING')return {path:'/school/results',query:{thesis:row.thesis_id}}
  return {path:'/school/preparation',query:{thesis:row.thesis_id}}
}
function actionLabel(group: Group, row: CloseoutItem) {
  if (group === 'objections') return '处理异议'
  if (group === 'corrections') return '确认更正'
  return row.dispatch_confirmed ? '已送出，待平台派单' : stages[row.status] ?? row.status
}
</script>
<template><section class="closeout" aria-label="批次收尾核对" data-closeout>
  <header>
    <h3>{{ batchName || '批次收尾核对' }} <small>全部年份</small></h3>
    <button v-if="data" type="button" @click="refresh++">刷新清单</button>
  </header>
  <p v-if="error" class="work-note danger" role="alert">清单加载失败 <button type="button" @click="refresh++">重试</button></p>
  <p v-else-if="!data" role="status">正在核对本批事项…</p>
  <template v-else>
    <div ref="tabs" class="work-tabs" role="group" aria-label="收尾事项">
      <button v-for="(label,key) in labels" :key="key" type="button"
        :aria-pressed="selected === key" @click="selectGroup(key)">{{ label }}<span class="sr-only"> · </span><b>{{ data[key].length }}</b></button>
    </div>
    <p :class="{ blocking: selected === 'unpublished' && data.unpublished.length }">{{ hints[selected] }}</p>
    <p v-if="!data[selected].length" class="none" role="status">{{ selected === 'not_started' ? '没有尚未建稿的有效学生' : '没有' + labels[selected] }}</p>
    <ul v-else-if="selected === 'not_started'">
      <li v-for="student in data.not_started" :key="student.student_no" class="entry">
        <span>{{ student.student_name }} · {{ student.student_no }}</span>
        <span>{{ student.supervisor_name ? '导师 ' + student.supervisor_name : '未指定导师' }}</span>
      </li>
    </ul>
    <ul v-else>
      <li v-for="row in data[selected]" :key="row.id">
        <RouterLink class="entry" :to="link(selected,row)">
          <span>{{ row.title || '未填写题名' }} <small :title="row.thesis_id">{{ row.thesis_id.slice(0,8) }}</small></span>
          <span>{{ actionLabel(selected,row) }}</span>
        </RouterLink>
      </li>
    </ul>
  </template>
</section></template>
<style scoped>
.closeout { grid-column:1/-1; min-width:0; padding:.875rem 1rem 1rem; border-bottom:1px solid var(--color-border); background:var(--color-surface-header); box-shadow:inset 2px 0 var(--color-primary); font-variant-numeric:tabular-nums; overflow-wrap:anywhere; }
.closeout header, .entry { display:flex; align-items:center; justify-content:space-between; gap:.75rem; }
.closeout h3 { margin:0; color:var(--color-text-strong); font-size:.9375rem; font-weight:600; }
.closeout :is(small,p:not(.work-note)) { color:var(--color-text-secondary); font-size:.8125rem; font-weight:400; }
.closeout small { margin-left:.35rem; white-space:nowrap; }
.closeout header button { flex:none; min-height:2rem; padding:0 .75rem; border:1px solid var(--color-border-strong); border-radius:var(--radius-sm); background:var(--color-bg); color:var(--color-primary); font-size:.8125rem; font-weight:550; cursor:pointer; transition:border-color var(--duration-fast); }
.closeout header button:hover { border-color:var(--color-border-hover); }
.closeout p { margin:.625rem 0; line-height:1.6; }
.closeout p.blocking { color:var(--color-warning); font-weight:550; }
.closeout p.none, .closeout ul { margin:0; border:1px solid var(--color-border); border-radius:var(--radius-sm); background:var(--color-bg); }
.closeout p.none { padding:.875rem; text-align:center; }
.closeout ul { padding:0; list-style:none; }
.closeout li + li { border-top:1px solid var(--color-border-subtle); }
.entry { padding:.625rem .875rem; font-size:.875rem; }
.entry small { font-family:var(--font-data); font-size:.75rem; }
.entry span:last-child { flex-shrink:0; max-width:42%; color:var(--color-text-secondary); text-align:right; }
a.entry { color:var(--color-text-strong); font-weight:550; }
a.entry span:last-child { color:var(--color-primary); }
a.entry:hover { background:var(--color-surface-hover); }
a.entry:hover span:last-child { text-decoration:underline; text-underline-offset:.25em; }
a.entry:focus-visible { outline-offset:-2px; }
@media(max-width:760px) {
  .closeout { padding:.75rem; }
  .closeout .work-tabs { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:0 .5rem; margin-top:.25rem; }
  .closeout .work-tabs button { font-size:.8125rem; text-align:left; }
  .entry { flex-direction:column; align-items:flex-start; gap:.25rem; }
  .entry span:last-child { max-width:none; font-size:.8125rem; text-align:left; }
}
</style>
