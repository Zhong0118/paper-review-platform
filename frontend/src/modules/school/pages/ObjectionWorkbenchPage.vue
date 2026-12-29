<script setup lang="ts">
import { useRoute, useRouter } from 'vue-router'
import { schoolBackLabel } from '../queueNavigation'
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { beijingTime } from '@/api/taskTiming'
import BlindRail from '@/components/app/BlindRail.vue'
import PageHeader from '@/components/app/PageHeader.vue'
import PortalLayout from '@/layouts/PortalLayout.vue'
import ObjectionPublication from '@/modules/result/components/ObjectionPublication.vue'
import ResultSummaryPanel from '@/modules/result/components/ResultSummaryPanel.vue'
import ReviewOutcomeNotice from '@/modules/result/components/ReviewOutcomeNotice.vue'
import AnonymousResultTable from '@/modules/result/components/AnonymousResultTable.vue'
import StudentScoreDimensions, { publicationDimensions } from '@/modules/result/components/StudentScoreDimensions.vue'
import { toAnonymousResult } from '@/api/adapters'
import { portalMenus } from '@/router/menus'
import { useAuthStore } from '@/stores/auth'
import { getObjectionPublication, listSchoolObjections, resolveObjection, startObjection, type ObjectionRow, type ObjectionSnapshot } from '@/api/objections'

const demoEnabled = import.meta.env.VITE_DEMO_MODE === 'true'
const authStore = useAuthStore()
const rows = ref<ObjectionRow[]>([])
const route = useRoute(), router = useRouter()
const backLabel = schoolBackLabel(router)
const target = computed(() => route?.query.objection)
const targeted = computed(() => target.value !== undefined)
const invalidTarget = computed(() => targeted.value && (typeof target.value !== 'string' || !/^[\w-]+$/.test(target.value)))
const query = ref('')
const status = ref('')
const states = ['', 'SUBMITTED', 'PROCESSING', 'RESOLVED']
const matches = computed(() => {
  if (targeted.value) return invalidTarget.value ? [] : rows.value.filter(row => row.id === target.value)
  const q = query.value.trim().toLowerCase()
  return rows.value.filter(row => !q || [row.student_name,row.thesis_title,row.thesis_id,row.id].some(t => t?.toLowerCase().includes(q)))
})
const visible = computed(() => targeted.value || !status.value ? matches.value : matches.value.filter(row => row.status === status.value))
const feedback = ref('')
watch(target, () => { status.value = ''; query.value = ''; feedback.value = '' })
const loading = ref(false)
const failed = ref(false)
const replies = reactive<Record<string, string>>({})
const pending = ref('')
const failedId = ref('')

const expanded = ref<ObjectionRow>()
const publication = ref<ObjectionSnapshot>()
const sourceError = ref(false)
const retry = ref(0)
watch(visible, list => {
  if (expanded.value && !list.includes(expanded.value)) expanded.value = undefined
})
watch([expanded, retry], async ([row], _, cleanup) => {
  publication.value = undefined
  sourceError.value = false
  if (!row?.publication_no) return
  const controller = new AbortController()
  cleanup(() => controller.abort())
  try {
    const data = await getObjectionPublication(row.id, controller.signal)
    if (controller.signal.aborted) return
    if (data.objection_id !== row.id || data.thesis_id !== row.thesis_id || data.publication_no !== row.publication_no) {
      sourceError.value = true
      return
    }
    publication.value = data
  } catch {
    if (!controller.signal.aborted) sourceError.value = true
  }
})

const dirty = computed(() => Object.values(replies).some(text => text.trim()))
const removeGuard = !demoEnabled && router?.beforeEach((to, from) =>
  to.path === from.path || (!pending.value && (!dirty.value || window.confirm('有尚未提交的办理结论，确定放弃并离开吗？'))),
)
function beforeUnload(event: BeforeUnloadEvent) {
  if (pending.value || dirty.value) { event.preventDefault(); event.returnValue = '' }
}
onBeforeUnmount(() => {
  if (removeGuard) removeGuard()
  window.removeEventListener('beforeunload', beforeUnload)
})
async function openReply(id: string) {
  replies[id] = ''
  await nextTick()
  document.getElementById('reply-' + id)?.focus()
}

const demoRows: ObjectionRow[] = [
  { id: 'OBJ-2026-019', thesis_id: '', created_at: '2026-09-01T08:00:00Z', reason: '对评语中实验数据判断存在疑问', request: '', status: 'SUBMITTED', channel: null, conclusion: null, student_name: '苏雨桐' },
  { id: 'OBJ-2026-014', thesis_id: '', created_at: '2026-09-01T08:00:00Z', reason: '申请核对评分项汇总过程', request: '', status: 'PROCESSING', channel: null, conclusion: null, student_name: '叶承宇' },
  { id: 'OBJ-2026-006', thesis_id: '', created_at: '2026-09-01T08:00:00Z', reason: '补充说明已由学校回填', request: '', status: 'RESOLVED', channel: 'OFFLINE', conclusion: '已办结', student_name: '唐思远' },
]

onMounted(() => {
  window.addEventListener('beforeunload', beforeUnload)
  void load()
})

watch(() => authStore.sessionVersion, () => {
  rows.value = []
  for (const id of Object.keys(replies)) delete replies[id]
  expanded.value = undefined
  feedback.value = pending.value = failedId.value = ''
  if (authStore.user?.role === 'school_reviewer') void load()
})

async function load() {
  const identity = authStore.sessionVersion
  expanded.value = undefined
  loading.value = true
  feedback.value = ''
  failed.value = false
  try {
    const result = demoEnabled ? demoRows : await listSchoolObjections()
    if (identity !== authStore.sessionVersion) return
    rows.value = result
    failedId.value = ''
    for (const row of rows.value) {
      if (row.status === 'RESOLVED') delete replies[row.id]
    }
  } catch {
    if (identity === authStore.sessionVersion) failed.value = true
  } finally {
    if (identity === authStore.sessionVersion) loading.value = false
  }
}

async function handle(row: ObjectionRow, action: 'start' | 'resolve') {
  const conclusion = replies[row.id]?.trim() ?? ''
  if (pending.value || (action === 'resolve' && !conclusion)) return
  const identity = authStore.sessionVersion
  pending.value = row.id
  failedId.value = ''
  try {
    const updated = action === 'start'
      ? await startObjection(row.id)
      : await resolveObjection(row.id, { channel: 'OFFLINE', conclusion })
    if (identity !== authStore.sessionVersion) return
    Object.assign(row, updated)
    const student = row.student_name || row.id.slice(0, 8)
    const edition = row.publication_no ? `第 ${row.publication_no} 版` : ''
    feedback.value = `${student} · ${edition}异议` + (action === 'resolve' ? '已办结，学生可查看答复' : '已受理')
    if (status.value && status.value !== row.status) status.value = row.status
    if (action === 'resolve') delete replies[row.id]
  } catch {
    if (identity === authStore.sessionVersion) failedId.value = row.id
  } finally {
    if (identity === authStore.sessionVersion) pending.value = ''
  }
}

function label(status: string) {
  if (!status) return '全部异议'
  if (status === 'PROCESSING') return '处理中'
  if (status === 'RESOLVED') return '已办结'
  return '已提交'
}
</script>

<template>
  <PortalLayout :menu-items="portalMenus('school_reviewer', demoEnabled)" active-path="/school/objections" :context-label="demoEnabled ? '学校端 · 海岳大学' : '学校端 · ' + (authStore.user?.tenantCode ?? '本校')" :user-name="authStore.user?.displayName ?? (demoEnabled ? '王老师' : '学校审核员')">
    <div class="objection-page">
      <template v-if="demoEnabled">
      <PageHeader eyebrow="PAGE-019 · OBJECTIONS" title="异议处理" description="受理学生对已发布结果提出的异议，记录处理过程和结论；异议不直接修改专家原始分数或评语。" />
      <BlindRail audience="本校学生身份、异议材料与处理记录" hidden-from="专家真实身份与其他学校异议" stage="独立流程 · 不回退论文状态" />
      </template>
      <header v-else class="work-tools">
        <h1>异议处理</h1>
        <button v-if="targeted && backLabel" type="button" :disabled="!!pending" @click="router.back()">{{ backLabel }}</button>
        <RouterLink v-else-if="targeted" class="work-link" to="/school/objections">返回完整列表</RouterLink>
        <input v-else v-model="query" data-objection-search type="search" placeholder="题名、学生、论文或异议编号" aria-label="查找异议">
        <button type="button" :disabled="loading || !!pending" @click="load">刷新</button>
      </header>
      <nav v-if="!demoEnabled && !targeted && !loading && !failed" class="work-tabs" aria-label="异议状态">
        <button v-for="s in states" :key="s" :aria-pressed="s===status" @click="status=s">{{label(s)}}<b>{{s ? matches.filter(r=>r.status===s).length : matches.length}}</b></button>
      </nav>
      <p v-if="feedback" role="status">{{ feedback }}</p>
      <section class="objection-table" aria-label="异议登记">
        <div class="work-columns" v-if="visible.length && !failed && !loading"><span>论文 / 学生</span><span>异议内容</span><span>状态</span><span>操作</span></div>
        <p v-if="loading" role="status">正在加载异议…</p>
        <p v-else-if="failed" role="alert">无法加载异议 <button type="button" @click="load">重试</button></p>
        <p v-else-if="invalidTarget" role="alert">异议链接无效，请返回完整列表</p>
        <p v-else-if="!visible.length" class="work-empty">{{ targeted ? '该异议不存在或不可见' : query || status ? '没有符合条件的异议' : '暂无异议' }}</p>
        <article v-for="row in (loading || failed ? [] : visible)" :key="row.id" class="work-row" :data-objection-status="row.status">
          <div>
            <RouterLink v-if="!demoEnabled" title="查看当前生效的评审结果" :to="{ path: '/school/results', query: { thesis: row.thesis_id } }">
              {{ row.thesis_title || '查看论文结果' }}
            </RouterLink>
            <small>{{ row.student_name }}<template v-if="row.thesis_id"> · 论文 {{ row.thesis_id.slice(0, 8) }}</template> · 异议 {{ row.id.slice(0, 8) }}</small>
            <div v-if="!demoEnabled" class="edition">
              <ObjectionPublication :number="row.publication_no" :current="row.current_publication_no" />
              <button v-if="row.publication_no" type="button" data-objection-publication
                :aria-expanded="expanded === row" :aria-controls="expanded === row ? 'source-' + row.id : undefined"
                @click="expanded = expanded === row ? undefined : row">{{ expanded === row ? '收起' : '核对' }}第 {{ row.publication_no }} 版</button>
            </div>
            <small><time :datetime="row.created_at">{{ beijingTime(row.created_at) }}</time></small>
          </div>
          <div>
            <p><strong>理由</strong> {{ row.reason }}</p>
            <p v-if="row.request"><strong>诉求</strong> {{ row.request }}</p>
            <p v-if="row.conclusion"><strong>结论</strong> {{ row.conclusion }}</p>
          </div>
          <mark class="work-badge" :class="{active:row.status==='RESOLVED'}">{{ label(row.status) }}</mark>
          <div class="work-actions" v-if="!demoEnabled && row.status !== 'RESOLVED'">
            <button v-if="row.status === 'SUBMITTED'" type="button" class="primary" :disabled="!!pending" @click="handle(row, 'start')">受理</button>
            <button v-if="!(row.id in replies)" type="button" :disabled="!!pending" @click="openReply(row.id)">办结</button>
          </div>
          <section v-if="expanded === row" :id="'source-' + row.id" class="source" data-source-preview aria-label="异议对应的发布结果">
            <p v-if="sourceError" role="alert">无法核对该版结果 <button type="button" @click="retry++">重试</button></p>
            <p v-else-if="!publication" role="status">正在读取异议对应的第 {{ row.publication_no }} 版…</p>
            <template v-else>
              <ResultSummaryPanel :average="publication.total" :conclusion="publication.items[0]?.recommendation?.trim() || '未填写评审建议'" published>
                <ReviewOutcomeNotice audience="school" historical :outcome="publication.outcome"
                  :rule-version="publication.rule_snapshot.version" :publication="publication" />
              </ResultSummaryPanel>
              <AnonymousResultTable :rows="publication.items.map(toAnonymousResult)" summarized />
              <StudentScoreDimensions :dimensions="publicationDimensions(publication.rule_snapshot, publication.items)" />
            </template>
          </section>
          <form v-if="row.id in replies" @submit.prevent="handle(row, 'resolve')">
            <label><span>线下处理结论 · <ObjectionPublication :number="row.publication_no" /> · 确认办结后将向 {{ row.student_name || '该学生' }} 公开</span>
              <textarea :id="'reply-' + row.id" v-model="replies[row.id]" rows="3" required :disabled="pending === row.id" />
            </label>
            <button type="button" :disabled="!!pending" @click="delete replies[row.id]">取消</button>
            <button type="submit" :disabled="!!pending || !replies[row.id]?.trim()">确认办结</button>
          </form>
          <p v-if="failedId === row.id" role="alert">提交失败，请核对最新状态后重试 <button type="button" @click="load">刷新列表</button></p>
        </article>
      </section>
    </div>
  </PortalLayout>
</template>

<style scoped>
.objection-page { display:grid; grid-template-columns:minmax(0,1fr); gap:1rem; }
.objection-table { --columns:minmax(0,2fr) minmax(0,3fr) 5rem 8rem; }
.objection-table a,.objection-table button {color:var(--color-primary);font-weight:550;cursor:pointer}
.objection-table .primary { color:white; padding-inline:.8rem; border-radius:.35rem; }
.edition { display:flex; flex-wrap:wrap; align-items:center; gap:0 .65rem; }
.edition button { min-height:1.85rem; font-size:.8125rem; text-decoration:underline; text-underline-offset:.2em; }
.source { grid-column:1/-1; display:grid; min-width:0; grid-template-columns:minmax(0,1fr); gap:.65rem; }
article p { white-space:pre-wrap; line-height:1.7; }
article p+p {margin-top:.3rem}
.objection-table [role=alert] {padding:.8rem;color:#994426}
.objection-page > [role=status] { color:#166c50; }
form, [role='alert'] { grid-column: 1 / -1; }
form { padding: .875rem; background: #f6f8fa; text-align: right; }
label { display: grid; gap: .5rem; text-align: left; }
textarea { padding:.6rem; font:inherit; resize:vertical; border:1px solid #c1d1e1; border-radius:.4rem; background:white; min-width:0; }
form button { min-height:2.5rem; padding:0 .75rem; }
.objection-table button[type='submit'] { margin-top:.5rem; background:var(--color-primary); color:white; border-radius:.35rem; }
button:disabled { opacity: .55; cursor: default; }
@media(max-width:900px){.objection-table {--columns:1fr auto}}
</style>
