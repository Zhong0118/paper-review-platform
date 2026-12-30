<script setup lang="ts">
import { useRoute, useRouter } from 'vue-router'
import TimeScopeSelect from '@/components/app/TimeScopeSelect.vue'
import ColumnPreferences from '@/components/app/ColumnPreferences.vue'
import { useColumnPreferences } from '@/composables/useColumnPreferences'
import { useTimeScope } from '@/composables/useTimeScope'
import { batchLabels } from '@/modules/school/batches'
import { schoolBackLabel } from '@/modules/school/queueNavigation'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import BlindRail from '@/components/app/BlindRail.vue'
import PageHeader from '@/components/app/PageHeader.vue'
import { useScenarioService } from '@/demo/serviceProvider'
import {
  downloadPublishedReview, getSchoolResults, listSchoolResultQueue, publishThesis,
  type SchoolResults, type SchoolResultChoice,
} from '@/api/results'
import { selectSchoolResultQueue, toAnonymousResult } from '@/api/adapters'
import { isConflict } from '@/api/errors'
import type { DemoPublishedResult } from '@/demo/types'
import PortalLayout from '@/layouts/PortalLayout.vue'
import { portalMenus } from '@/router/menus'
import { useAuthStore } from '@/stores/auth'
import AnonymousResultTable from '../components/AnonymousResultTable.vue'
import ReviewCheckSummary from '@/components/app/ReviewCheckSummary.vue'
import { checkLabels } from '@/modules/review/checkLabels'
import StudentScoreDimensions, { publicationDimensions } from '../components/StudentScoreDimensions.vue'
import ResultSummaryPanel from '../components/ResultSummaryPanel.vue'
import RealCorrectionPanel from '../components/RealCorrectionPanel.vue'
import ReviewOutcomeNotice from '../components/ReviewOutcomeNotice.vue'
import ResultQualityPanel from '../components/ResultQualityPanel.vue'
import { qualityLabel, qualityMatches, type QualityFilter } from '../quality'

const route = useRoute()
const target = computed(() => typeof route?.query.thesis === 'string' ? route.query.thesis : '')
const router = useRouter()
const backLabel = schoolBackLabel(router)
const correctionTarget = computed(() => typeof route?.query.correction === 'string' ? route.query.correction : undefined)
const timeScope = useTimeScope()
const demoEnabled = import.meta.env.VITE_DEMO_MODE === 'true'
const authStore = useAuthStore()
const preferences = useColumnPreferences('school-results', 1, [
  { id: 'thesis', label: '论文题名 / 编号', required: true, defaultVisible: true },
  { id: 'batch', label: '送审批次', required: false, defaultVisible: true },
  { id: 'discipline', label: '学科', required: false, defaultVisible: true },
  { id: 'stage', label: '当前状态', required: false, defaultVisible: true },
  { id: 'quality', label: '评分 / 评语检查', required: false, defaultVisible: true },
  { id: 'actions', label: '操作', required: true, defaultVisible: true },
], () => demoEnabled ? null : authStore.user)
const { visibleColumns } = preferences
const service = demoEnabled ? useScenarioService() : null
const queue = ref<SchoolResultChoice[]>([])
const tabs = { all:'全部', ready:'待发布', confirm:'待确认更正', processing:'更正处理中', published:'已发布' }
type Tab = keyof typeof tabs
const status = ref<Tab>('all')
const quality = ref<QualityFilter>('all')
const qualityExpanded = ref(false)
const picker = ref<HTMLSelectElement>()
const keyword = ref('')
const batchId = ref('')
const batches = computed(() => batchLabels(queue.value))
const notice = ref('')
const correctionConflict = '更正记录已变化，本次操作未生效，请重新核对'
const publicationConflict = '论文状态或版本已变化，本次未发布，请核对最新结果'
const detail = shallowRef<SchoolResults>()
const correction = computed(() => detail.value?.correction_state)
const paper = ref<HTMLElement>()
const panel = ref<InstanceType<typeof RealCorrectionPanel>>()
const scopeKey = ref(0)
function group(item: SchoolResultChoice): Tab {
  if (item.correction_state === 'AWAITING_SCHOOL') return 'confirm'
  if (item.correction_state === 'IN_PROGRESS') return 'processing'
  return item.stage === 'COMPLETED' ? 'published' : 'ready'
}
function matches(item: SchoolResultChoice, text: string, batch = batchId.value) {
  if (batch && item.review_batch?.id !== batch) return false
  return [item.id, item.current_version.title, item.current_version.discipline_name, item.review_batch?.name, item.review_batch?.code]
    .join(' ').toLowerCase().includes(text.trim().toLowerCase())
}
const matching = computed(() => queue.value.filter(item => matches(item, keyword.value)))
const counts = computed(() => {
  const totals = {all:matching.value.length, ready:0, confirm:0, processing:0, published:0}
  for (const item of matching.value) totals[group(item)]++
  return totals
})
const scopeRows = computed(() => status.value === 'all' ? matching.value : matching.value.filter(item => group(item) === status.value))
const visible = computed(() => scopeRows.value.filter(item => qualityMatches(item, quality.value)))
const demoRows = ref<DemoPublishedResult[]>([])
const demoPublished = ref(false)
const rows = computed(() => demoEnabled ? demoRows.value : detail.value?.items.map(toAnonymousResult) ?? [])
const published = computed(() => demoEnabled ? demoPublished.value : !!detail.value?.published)
const thesisId = ref('')
const loading = ref(true)
const error = ref('')
let generation = 0
const saving = ref(false)
const confirmDialog = ref<HTMLDialogElement>()
const canPublish = computed(
  () =>
    !demoEnabled && !loading.value && !error.value && !published.value && !correction.value && !correctionTarget.value &&
    rows.value.length > 0 && detail.value?.stage === 'RESULT_PROCESSING' &&
    detail.value.version != null && detail.value.summary_total !== null &&
    Boolean(thesisId.value) &&
    visible.value.find((item) => item.id === thesisId.value)?.allowed_actions.includes('PUBLISH_RESULT'),
)
const score = computed(() => demoEnabled ? rows.value[0]?.score ?? null : detail.value?.summary_total ?? null)
const conclusion = computed(() => rows.value[0]?.recommendation?.trim() || '未填写评审建议')
const checkNotice = computed(() => {
  const current = detail.value?.items[0]
  if (!current) return ''
  const summary = current.check_summary
  if (!summary) return '此版本的评语未检测'
  if (!summary.codes.length) return ''
  return '评语提示 · ' + summary.codes.map(code =>
    `${checkLabels[code] ?? '其他提示'} ${summary.counts[code]} 处`).join('、')
})
const selected = computed(() => queue.value.find(item => item.id === thesisId.value))
const selectedTitle = computed(() => selected.value?.current_version.title ?? '')
const awaiting = computed(() => correction.value === 'AWAITING_SCHOOL')
function reference(item: SchoolResultChoice) {
  return [item.id.slice(0,8), batches.value.get(item.review_batch?.id)].filter(Boolean).join(' · ')
}
const paperMeta = computed(() => selected.value
  ? [reference(selected.value), selected.value.current_version.discipline_name].filter(Boolean).join(' · ') : '')
function canChange() {
  return !saving.value && (panel.value?.canLeave() ?? true)
}
function filter(text: string, tab: Tab, batch = batchId.value, check = quality.value) {
  if (selected.value && (!matches(selected.value,text,batch) || (tab !== 'all' && tab !== group(selected.value))
    || !qualityMatches(selected.value, check))) {
    if (!canChange()) return
    generation++
    clearDetail()
    loading.value = false
  }
  notice.value = ''
  batchId.value = batch
  keyword.value = text
  status.value = tab
  quality.value = check
}
async function filterQuality(check: QualityFilter) {
  filter(keyword.value, status.value, batchId.value, check)
  // The user may have declined to discard an unsaved correction.
  if (quality.value !== check || check === 'all' || !window.matchMedia?.('(max-width: 900px)').matches) return
  qualityExpanded.value = false
  await nextTick()
  picker.value?.focus()
}
function search(event: Event) {
  const input = event.target as HTMLInputElement
  filter(input.value,status.value)
  if (keyword.value !== input.value) input.value = keyword.value
}
function changeBatch(event: Event) {
  const select = event.target as HTMLSelectElement
  filter(keyword.value, status.value, select.value)
  select.value = batchId.value
}
function changeScope(value: string) {
  if (canChange()) timeScope.setScope(value)
  else scopeKey.value++
}
async function choose(id: string, event?: Event) {
  if (id === thesisId.value || !canChange() || !visible.value.some(row => row.id === id)) {
    if (event) (event.target as HTMLSelectElement).value = thesisId.value
    return
  }
  notice.value = ''
  await loadThesis(id)
}
function clearDetail() {
  confirmDialog.value?.close()
  exportError.value = error.value = ''
  thesisId.value = ''
  detail.value = undefined
}
async function loadThesis(id: string) {
  const request = ++generation
  clearDetail()
  thesisId.value = id
  loading.value = true
  error.value = ''
  try {
    const results = await getSchoolResults(id)
    if (request !== generation) return
    if (results.thesis_id !== id) throw new Error('结果与当前论文不匹配，请重新加载')
    if (results.stage === 'TERMINATED') {
      queue.value = queue.value.filter(item => item.id !== id)
      clearDetail()
      notice.value = '论文已终止，已从发布列表移除'
      return
    }
    // A correction may have taken effect between loading the queue and opening this paper.
    const row = selected.value
    if (row && row.quality !== undefined && !target.value) {
      row.quality = {
        total: results.summary_total,
        outcome: results.outcome?.code ?? null,
        check_codes: results.items[0]?.check_summary?.codes ?? null,
      }
      row.stage = results.stage
      row.correction_state = results.correction_state
      if (!visible.value.some(item => item.id === id)) {
        clearDetail()
        notice.value = '结果已更新，已不符合当前筛选。可清除筛选后查看。'
        return
      }
    }
    detail.value = results
  } catch (err) {
    if (request === generation) error.value = err instanceof Error ? err.message : '结果加载失败，请重试。'
  } finally {
    if (request === generation) loading.value = false
  }
}

async function loadQueue() {
  if (route.query.correction !== undefined && (!target.value || !correctionTarget.value || !/^[\w-]+$/.test(correctionTarget.value))) {
    throw new Error('更正链接无效，请返回完整列表')
  }
  if (route.query.thesis === undefined) return selectSchoolResultQueue(await listSchoolResultQueue(undefined, ...timeScope.request()))
  const id = target.value
  if (!/^[\w-]+$/.test(id)) throw new Error('论文链接无效，请返回完整列表')
  const items = selectSchoolResultQueue(await listSchoolResultQueue(id))
  if (items.length !== 1 || items[0]?.id !== id) throw new Error('当前论文没有可核对的结果或不可见，请返回完整列表')
  return items
}

let retryThesisId = ''
async function load(preferred = '', message = '') {
  retryThesisId = ''
  const request = ++generation
  clearDetail()
  notice.value = message
  loading.value = true
  queue.value = []
  try {
    if (demoEnabled && service) {
      const snapshot = await service.loginAs('school_reviewer')
      const results = await service.listReviewResults()
      if (request !== generation) return
      demoRows.value = results
      demoPublished.value = snapshot.thesis.stage === 'COMPLETED'
      return
    }
    const items = await loadQueue()
    if (request !== generation) return
    queue.value = items
    if (!batches.value.has(batchId.value)) batchId.value = ''
    const current = preferred ? visible.value.find(item => item.id === preferred)
      : visible.value.find(item => group(item) === 'confirm') ?? visible.value.find(item => group(item) === 'ready') ?? visible.value[0]
    if (current) await loadThesis(current.id)
  } catch (err) {
    if (request !== generation) return
    retryThesisId = preferred
    const detail = err instanceof Error ? err.message : '结果列表加载失败，请重试。'
    error.value = message ? `${message}，列表刷新失败。请重新加载。${detail}` : detail
    notice.value = ''
  } finally {
    if (request === generation) loading.value = false
  }
}

async function publish() {
  confirmDialog.value?.close()
  if (saving.value) return
  if (!demoEnabled && !canPublish.value) return
  const id = thesisId.value
  const expectedVersion = detail.value?.version
  const request = generation
  saving.value = true
  error.value = ''
  try {
    if (demoEnabled && service) {
      await service.publishResult()
      demoRows.value = await service.listPublishedResults()
      demoPublished.value = true
      return
    }
    if (expectedVersion == null) return
    await publishThesis(id, expectedVersion, { idempotencyKey: crypto.randomUUID(), handlesConflict: true })
    if (request !== generation) return
    await load(id, '发布成功')
  } catch (err) {
    if (request !== generation) return
    if (!demoEnabled && isConflict(err)) await load(id, publicationConflict)
    else error.value = err instanceof Error ? err.message : '发布失败，请刷新后重试。'
  } finally {
    saving.value = false
  }
}

const downloading = ref(false)
const exportError = ref('')
async function exportPdf() {
  if (!published.value || downloading.value) return
  const request = generation, identity = authStore.user?.id
  downloading.value = true
  exportError.value = ''
  try {
    const {file, filename} = await downloadPublishedReview(thesisId.value)
    if (request !== generation || identity !== authStore.user?.id) return
    const url = URL.createObjectURL(file)
    const link = document.createElement('a')
    link.href = url; link.download = filename; link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  } catch {
    if (request === generation) exportError.value = '匿名评阅书下载失败，请重试。'
  } finally { downloading.value = false }
}

function retry() {
  if (thesisId.value) void loadThesis(thesisId.value)
  else void load(retryThesisId)
}
function reload() {
  if (canChange()) void load(thesisId.value || retryThesisId)
}
function reloadChangedCorrection() {
  // The same paper may have moved out of the pending tab after a competing decision.
  status.value = 'all'
  quality.value = 'all'
  void load(thesisId.value, correctionConflict)
}
async function openDetail(id: string) {
  await choose(id)
  await nextTick()
  if (thesisId.value !== id) return
  paper.value?.focus({ preventScroll: true })
  paper.value?.scrollIntoView?.({ block: 'start' })
}
const removeGuard = !demoEnabled && router?.beforeEach(() => canChange())
onMounted(() => load())
onBeforeUnmount(() => {
  generation++
  if (removeGuard) removeGuard()
})
watch([timeScope.scope, timeScope.identity, () => route.query.thesis, () => route.query.correction], () => {
  if (demoEnabled) return
  keyword.value = ''
  batchId.value = ''
  status.value = 'all'
  quality.value = 'all'
  if (authStore.user) void load()
  else { generation++; clearDetail(); queue.value = []; notice.value = '' }
})
</script>
<template>
  <PortalLayout :menu-items="portalMenus('school_reviewer', demoEnabled)" active-path="/school/results" :context-label="demoEnabled ? '学校端 · 海岳大学' : '学校端 · ' + (authStore.user?.tenantCode ?? '本校')" :user-name="authStore.user?.displayName ?? '王老师'">
    <div class="result-page">
      <PageHeader v-if="demoEnabled" eyebrow="PAGE-011 · RESULT PROCESSING" title="结果处理" description="核对匿名评阅意见和汇总结论后统一发布；学校侧只显示任务化名，不显示专家身份。">
        <template #actions>
          <button data-action="publish-results" type="button" :disabled="published || !rows.length || saving" @click="publish">
            {{ published ? '结果已发布' : '确认并发布结果' }}
          </button>
        </template>
      </PageHeader>
      <template v-else>
        <header class="work-tools">
          <h1>结果处理</h1>
          <button v-if="target && backLabel" type="button" :disabled="saving" @click="router.back()">{{ backLabel }}</button>
          <RouterLink v-else-if="route.query.thesis !== undefined || route.query.correction !== undefined" class="work-link" to="/school/results">返回完整列表</RouterLink>
          <template v-else>
            <input type="search" :value="keyword" :disabled="saving" aria-label="搜索评审结果" placeholder="题名、论文编号、批次或学科" @input="search" />
            <select v-if="batches.size > 1" class="batch" aria-label="送审批次" :value="batchId" :disabled="saving" @change="changeBatch">
              <option value="">全部批次</option>
              <option v-for="[id, name] in batches" :key="id" :value="id">{{name}}</option>
            </select>
            <TimeScopeSelect :key="scopeKey" compact :disabled="saving" :model-value="timeScope.scope.value" :meta="timeScope.meta.value" @update:model-value="changeScope" />
            <ColumnPreferences v-if="authStore.user" :preferences="preferences" label="结果处理" />
          </template>
          <button :disabled="saving || loading" @click="reload">刷新</button>
        </header>
        <p v-if="route.query.thesis === undefined && timeScope.meta.value?.earlierPending" class="earlier-papers" role="status">
          本校一年前创建的论文中，还有 {{ timeScope.meta.value.earlierPending }} 篇待发布或待确认更正
          <button type="button" :disabled="saving" @click="changeScope('all')">查看全部时间和状态</button>
        </p>
        <template v-if="!target && queue.length">
          <nav class="work-tabs" aria-label="结果状态">
            <button v-for="(label,tab) in tabs" :key="tab" :aria-pressed="status===tab" :disabled="saving" @click="filter(keyword,tab)">
              {{label}}<b>{{counts[tab]}}</b>
            </button>
          </nav>
          <ResultQualityPanel v-model:expanded="qualityExpanded" :items="scopeRows" :active="quality" :disabled="saving"
            @filter="filterQuality" />
          <div v-if="visible.length" class="result-queue">
            <table aria-label="学校评审结果">
              <thead><tr>
                <th v-for="column in visibleColumns" :key="column.id" scope="col" :data-column-header="column.id">{{ column.label }}</th>
              </tr></thead>
              <tbody>
                <tr v-for="item in visible" :key="item.id" :data-result-id="item.id" :class="{current:thesisId===item.id}">
                  <td v-for="column in visibleColumns" :key="column.id" :data-column-cell="column.id">
                    <template v-if="column.id==='thesis'">
                      <button :disabled="saving" :aria-pressed="thesisId===item.id" @click="choose(item.id)">{{item.current_version.title || '未填写题名'}}</button>
                      <small :title="item.id">{{item.id.slice(0,8)}}</small>
                    </template>
                    <template v-else-if="column.id==='batch'">{{batches.get(item.review_batch?.id) || '—'}}</template>
                    <template v-else-if="column.id==='discipline'">{{item.current_version.discipline_name || '—'}}</template>
                    <span v-else-if="column.id==='stage'" class="work-badge" :class="{active:group(item)==='published',attention:group(item)==='confirm',processing:group(item)==='ready'||group(item)==='processing'}">{{tabs[group(item)]}}</span>
                    <template v-else-if="column.id==='quality'">
                      <b class="total">{{ item.quality?.total ?? '—' }}</b>
                      <small :class="{'check-hint':item.quality?.check_codes?.length}">{{ qualityLabel(item) }}</small>
                    </template>
                    <button v-else-if="column.id==='actions'" :disabled="saving" @click="openDetail(item.id)">{{group(item)==='published' ? '查看' : '核对'}}</button>
                  </td>
                </tr>
              </tbody>
            </table>
            <div class="picker">
              <span aria-hidden="true">{{selected ? tabs[group(selected)]+' · '+selectedTitle : '请选择论文'}}</span>
              <select ref="picker" aria-label="选择论文" :value="thesisId" :disabled="saving" @change="choose(($event.target as HTMLSelectElement).value,$event)">
                <option value="" disabled>请选择论文</option>
                <option v-for="item in visible" :key="item.id" :value="item.id">{{reference(item)}} · {{tabs[group(item)]}} · {{qualityLabel(item)}} · {{item.current_version.title}}</option>
              </select>
            </div>
          </div>
          <p v-else class="work-empty">没有匹配的结果 <button v-if="!scopeRows.length" @click="filter('', 'all', '', 'all')">清除全部筛选</button></p>
        </template>
        <p v-if="notice === correctionConflict || notice === publicationConflict" role="alert" class="work-note warning">{{notice}}</p>
        <p v-else-if="notice" role="status" class="work-note" :class="{success:notice==='发布成功'||notice==='更正处理完成'}">{{notice}}</p>
      </template>
      <dialog v-if="!demoEnabled && canPublish" ref="confirmDialog" role="dialog" aria-labelledby="publish-title">
        <h2 id="publish-title">确认发布评审结果？</h2>
        <div class="publish-target">
          <h3>{{ selectedTitle }}</h3>
          <small>{{paperMeta}}</small>
          <strong>综合总分 {{ score }} · {{ detail?.outcome?.label }}</strong>
          <p>专家建议　{{ conclusion }}</p>
        </div>
        <p v-if="checkNotice" class="check-hint">{{ checkNotice }}</p>
        <p>发布后，学生和关联导师可查看匿名评阅意见。后续更正需要重新审批。</p>
        <footer>
          <button type="button" autofocus @click="confirmDialog?.close()">返回核对</button>
          <button type="button" class="primary" data-action="confirm-publish" @click="publish">确认发布</button>
        </footer>
      </dialog>
      <BlindRail v-if="demoEnabled" audience="本校论文、匿名任务序号与评阅汇总" hidden-from="专家姓名、联系方式和专家库档案" stage="单专家结果核对与发布" />
      <div v-else-if="thesisId" ref="paper" class="paper" :class="{single:target}" tabindex="-1" aria-label="所选论文">
        <div><h2 v-if="selectedTitle" class="selected" :class="{compact:!target}">{{ selectedTitle }}</h2>
          <small>{{paperMeta}}</small>
          <small v-if="checkNotice" class="check-hint">{{ checkNotice }}</small>
        </div>
        <div v-if="!loading || !notice" class="paper-actions">
          <button v-if="published && rows.length" data-export-pdf type="button" :disabled="downloading"
            :class="{secondary:awaiting}" @click="exportPdf">
            {{downloading ? '正在下载…' : '下载已发布匿名评阅书'}}
          </button>
          <RouterLink v-else-if="correctionTarget" replace :to="{path:'/school/results',query:{thesis:thesisId}}">返回本篇结果</RouterLink>
          <button v-else data-action="publish-results" type="button" :disabled="!canPublish || saving"
            :class="{secondary:awaiting}" @click="confirmDialog?.showModal()">
            {{saving ? '正在发布…' : '确认并发布结果'}}
          </button>
          <button v-if="awaiting && rows.length" type="button" data-open-correction @click="panel?.focusCorrection()">
            {{correctionTarget ? '查看更正记录' : '核对更正'}}
          </button>
        </div>
      </div>
      <p v-else-if="!queue.length && !loading && !error" class="work-empty">暂无待发布或已发布结果。</p>
      <p v-else-if="visible.length" class="work-empty">请选择一篇论文查看结果</p>
      <p v-if="loading" class="work-empty" role="status">正在加载结果…</p>
      <section v-else-if="error" class="work-note danger" role="alert">
        {{ error }}
        <button data-action="retry-results" type="button" @click="retry">重新加载</button>
      </section>
      <template v-else-if="rows.length">
        <p v-if="!published && correction === 'IN_PROGRESS'" role="status" class="work-note warning">更正处理中，暂不能发布，请在更正结束后刷新核对</p>
        <h3 v-else-if="!published && awaiting" class="version-label">原评阅结果（尚未发布）</h3>
        <p v-if="exportError" class="work-note danger" role="alert">{{exportError}}</p>
        <ResultSummaryPanel :average="score" :conclusion="conclusion" :published="published">
          <template v-if="detail?.outcome" #default>
            <ReviewOutcomeNotice audience="school" :outcome="detail.outcome" :rule-version="detail.rule_snapshot?.version ?? ''"
              :publication="detail" :correction-pending="published && !!correction" />
          </template>
        </ResultSummaryPanel>
        <AnonymousResultTable :rows="rows" :summarized="!demoEnabled" />
        <StudentScoreDimensions v-if="detail" :dimensions="publicationDimensions(detail.rule_snapshot, detail.items)" />
        <section v-if="!demoEnabled" aria-label="匿名评语检查摘要">
          <div v-for="item in detail?.items" :key="item.alias">
            <strong v-if="rows.length > 1">{{ item.alias }}</strong>
            <ReviewCheckSummary :summary="item.check_summary" :label="published && detail?.publication_no ? '第 ' + detail.publication_no + ' 版评语检查' : '评阅意见检查'" />
          </div>
        </section>
        <RealCorrectionPanel v-if="!demoEnabled && thesisId && (published || correction==='AWAITING_SCHOOL' || correctionTarget)"
          :key="thesisId" ref="panel" mode="school" :thesis-id="thesisId" :initial-correction-id="correctionTarget" :unpublished="!published"
          :paper-title="selectedTitle" :school-result="detail"
          :focus-pending="route?.hash === '#correction' && target === thesisId && awaiting"
          @changed="load(thesisId,'更正处理完成')" @conflict="reloadChangedCorrection" />
      </template>
      <p v-else-if="demoEnabled || thesisId" class="work-empty">尚未收到有效评阅意见，暂不能发布结果。</p>
    </div>
  </PortalLayout>
</template>
<style scoped>
.result-page { display:grid; grid-template-columns:minmax(0,1fr); gap:1rem; color:var(--color-text-body); font-variant-numeric:tabular-nums; }
.result-page button { cursor:pointer; }
.result-page button:disabled { opacity:.55; cursor:default; }
.work-tools :deep(.compact) { display:contents; }
.work-tools :deep(.compact p) { order:3; flex-basis:100%; max-width:none; margin:0; }
.work-tools select.batch { max-width:min(15rem,100%); text-overflow:ellipsis; }
@media(min-width:901px) {
  .work-tools :deep(.compact p) { text-align:right; }
  .work-tools .column-preferences { margin-left:0; }
  .work-tools input[type=search] { flex:0 1 15rem; }
}
.work-empty button { color:var(--color-primary); font-weight:550; text-decoration:underline; text-underline-offset:.2em; }

/* 队列 */
.result-queue { max-height:max(13rem,37dvh); overflow:auto; border:1px solid var(--color-border); border-radius:var(--radius-md); background:var(--color-bg); }
.picker { display:none; }
table { width:100%; table-layout:fixed; border-collapse:collapse; font-size:.875rem; }
th, td { padding:.65rem .9rem; border-bottom:1px solid var(--color-border-subtle); line-height:1.5; overflow-wrap:anywhere; text-align:left; }
th { position:sticky; top:0; border-bottom-color:var(--color-border); background:var(--color-surface-header); color:var(--color-text-secondary); font-size:.8125rem; font-weight:500; }
th[data-column-header=batch] { width:21%; }
th[data-column-header=discipline] { width:15%; }
th[data-column-header=stage] { width:8rem; }
th[data-column-header=quality] { width:8.5rem; }
th[data-column-header=actions], td[data-column-cell=actions] { width:5rem; text-align:right; }
td[data-column-cell=batch], td[data-column-cell=discipline] { text-wrap:balance; }
@media(min-width:901px) and (max-width:1280px) { th, td { padding-inline:.65rem; } }
tr:last-child td { border-bottom:0; }
tbody tr { transition:background-color var(--duration-fast); }
tbody tr:hover { background:var(--color-surface-hover); }
tbody tr.current { background:var(--color-surface-selected); box-shadow:inset 2px 0 var(--color-primary); }
td .work-badge { display:inline-block; white-space:nowrap; }
td button { color:var(--color-primary); font-weight:550; overflow-wrap:anywhere; text-align:left; }
td[data-column-cell=thesis] button { color:var(--color-text-strong); font-weight:600; }
td[data-column-cell=thesis] small { font-family:var(--font-data); font-size:.75rem; }
td button:enabled:hover { color:var(--color-primary); text-decoration:underline; text-underline-offset:.25em; }
td button:focus-visible { outline-offset:-1px; }
.total { color:var(--color-text-strong); font-weight:600; }
small { display:block; margin-top:.125rem; color:var(--color-text-secondary); font-size:.8125rem; }
td small.check-hint { color:var(--color-warning); font-weight:550; }

/* 单篇核对：与上方队列以分隔线区分 */
.paper { display:flex; align-items:center; justify-content:space-between; gap:.75rem 1rem; margin-top:.5rem; padding-top:1.25rem; border-top:1px solid var(--color-border); scroll-margin-top:1rem; }
.paper.single { margin-top:0; padding-top:0; border-top:0; }
.paper > div:first-child { min-width:0; overflow-wrap:anywhere; }
.selected { color:var(--color-text-strong); font-family:var(--font-display); font-size:1.25rem; font-weight:600; line-height:1.45; text-wrap:balance; overflow-wrap:anywhere; }
.paper .check-hint, dialog .check-hint { width:fit-content; margin-top:.5rem; padding:.125rem .5rem; border:1px solid var(--color-status-warning-border); border-radius:var(--radius-xs); background:var(--color-status-warning-bg); color:var(--color-status-warning-fg); font-size:.8125rem; font-weight:550; line-height:1.5; }
.paper-actions { display:flex; flex-shrink:0; align-items:center; gap:.6rem; }
.paper-actions > :is(button,a), dialog footer button { display:inline-flex; flex-shrink:0; align-items:center; justify-content:center; min-height:2.5rem; padding:.375rem .875rem; border:1px solid var(--color-primary); border-radius:var(--radius-sm); background:var(--color-primary); color:var(--color-text-inverse); font-size:.875rem; font-weight:550; transition:background-color var(--duration-fast),border-color var(--duration-fast); }
.paper-actions > button:enabled:hover, dialog footer button.primary:hover { border-color:var(--color-primary-hover); background:var(--color-primary-hover); }
.paper-actions > :is(a,button.secondary), dialog footer button:not(.primary) { border-color:var(--color-border-strong); background:var(--color-bg); color:var(--color-primary); }
.paper-actions > :is(a,button.secondary:enabled):hover, dialog footer button:not(.primary):hover { border-color:var(--color-border-hover); background:var(--color-surface-hover); }
.version-label { margin-bottom:-.4rem; color:var(--color-text-strong); font-weight:600; }

/* 发布确认 */
dialog { width:min(30rem,calc(100vw - 2rem)); max-height:90dvh; margin:auto; padding:1.25rem 1.5rem; border:1px solid var(--color-border); border-radius:var(--radius-md); background:var(--color-bg); box-shadow:var(--shadow-lg); color:var(--color-text-body); font-size:.875rem; line-height:1.65; }
dialog::backdrop { background:var(--color-overlay); }
dialog h2 { color:var(--color-text-strong); font-size:1.125rem; font-weight:600; }
dialog p { margin:.75rem 0 0; overflow-wrap:anywhere; }
dialog .check-hint { margin-top:.75rem; }
.publish-target { margin-top:1rem; padding:.75rem 1rem; border:1px solid var(--color-border); border-radius:var(--radius-sm); background:var(--color-paper); overflow-wrap:anywhere; }
.publish-target h3 { color:var(--color-text-strong); font-family:var(--font-display); font-size:1rem; font-weight:600; }
.publish-target strong { display:block; margin-top:.625rem; color:var(--color-text-strong); font-weight:600; }
.publish-target p { margin:0; }
dialog footer { display:flex; justify-content:flex-end; gap:.625rem; margin-top:1.25rem; }

@media(max-width:900px) {
  .paper { flex-wrap:wrap; gap:.75rem; }
  .paper:not(.single) { margin-top:0; padding-top:0; border-top:0; }
  .work-tools .column-preferences, .result-queue table { display:none; }
  .result-queue { max-height:none; }
  .picker { position:relative; display:block; padding:.65rem 2rem .65rem .85rem; color:var(--color-text-strong); font-size:.9375rem; font-weight:550; overflow-wrap:anywhere; }
  .picker span { display:block; text-wrap:balance; }
  .picker::after { content:''; position:absolute; top:calc(50% - .3rem); right:1rem; width:.45rem; height:.45rem; border:solid currentColor; border-width:0 1.5px 1.5px 0; transform:rotate(45deg); pointer-events:none; }
  .picker:focus-within { outline:2px solid var(--color-focus); outline-offset:-2px; }
  .picker select { position:absolute; inset:0; width:100%; height:100%; opacity:0; cursor:pointer; }
  .selected { font-size:1.125rem; }
  .selected.compact { display:none; }
  .paper-actions { flex-wrap:wrap; width:100%; }
  .paper-actions > :is(button,a) { flex:auto; }
  .work-tabs { display:grid; grid-template-columns:repeat(5,minmax(0,1fr)); gap:0; }
  .work-tabs button { display:flex; flex-direction:column-reverse; align-items:center; justify-content:center; gap:.15rem; min-height:3.75rem; font-size:clamp(.75rem,3vw,.875rem); }
  .work-tabs button b { margin:0; }
}
/* 标题与刷新一行，搜索与筛选依次向下 */
@media(max-width:640px) {
  .work-tools select.batch, .work-tools :deep(.compact select) { order:3; flex:1 1 8rem; }
  dialog { padding:1rem; }
  dialog footer button { flex:1; }
}
</style>
