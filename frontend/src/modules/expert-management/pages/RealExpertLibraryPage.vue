<script setup lang="ts">
import ExpertImportDialog from '@/components/app/ExpertImportDialog.vue'
import CatalogMultiSelect from '@/components/app/CatalogMultiSelect.vue'
import ProfileComparison from '../components/ProfileComparison.vue'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'

import PortalLayout from '@/layouts/PortalLayout.vue'
import { portalMenus } from '@/router/menus'
import { useAuthStore } from '@/stores/auth'
import { newPasswordError } from '@/modules/auth/newPassword'
import {
  createExpert, expertOptions, listExperts, replaceConflicts, reviewQualification, reviewProfileChange,
  setServiceStatus, updateExpert,
  type CreateExpert, type ExpertOptions, type ExpertRecord, type ExpertProfile,
} from '@/api/expertOperations'

const router = useRouter()
const auth = useAuthStore()
const handoff = computed(() => {
  const { expert, thesis } = router?.currentRoute?.value.query ?? {}
  if (expert === undefined && thesis === undefined) return null
  return {
    expert: typeof expert === 'string' && /^[\w-]+$/.test(expert) ? expert : '',
    thesis: typeof thesis === 'string' && /^[\w-]+$/.test(thesis) ? thesis : '',
  }
})
const rows = ref<ExpertRecord[]>([])
const options = ref<ExpertOptions>({ schools: [], disciplines: [], provinces: [], titles: [] })
const loading = ref(true)
const error = ref('')
const notice = ref<{ text: string; id?: string; conflict?: boolean }>()
const busy = ref(false)
const mode = ref<'create' | 'edit' | 'conflicts' | 'qualification' | 'status' | 'review' | null>(null)
const selected = ref<ExpertRecord | null>(null)
const blankExpert = (): CreateExpert => ({ username: '', display_name: '', initial_password: '', unit: '', title: '', discipline_codes: [], secondary_disciplines: [] })
const create = ref(blankExpert())
const profile = ref<ExpertProfile>({ unit: '', title: '', discipline_codes: [], secondary_disciplines: [], province_name: null, doctoral_supervisor: null, masters_supervisor: null, research_directions: [], keywords: [], source_url: null, source_note: null })
const editing = computed(() => mode.value === 'create' ? create.value : profile.value)
const confirmProfile = ref(false)
const importing = ref(false)
const filters = ref({ province_name: '', title: '', discipline_code: '', secondary_discipline: '', profile_status: '', doctoral_supervisor: '', masters_supervisor: '', research_direction: '', keyword: '' })
const query = ref(''), qualification = ref(''), service = ref('')
const expanded = ref(''), advanced = ref(false)
const applied = ref<Record<string,string>>({})
const visible = computed(() => {
  if (handoff.value) return rows.value.filter(row => row.id === handoff.value?.expert)
  const needle = query.value.trim().toLowerCase()
  return rows.value.filter(row => (!qualification.value || qualification.value === row.qualification_status)
    && (!service.value || service.value === row.service_status)
    && [row.display_name, row.username, row.unit].some(s => s?.toLowerCase().includes(needle)))
})
const matchedCount = computed(() => Object.keys(applied.value).length)
const filtering = computed(() => Boolean(query.value.trim() || qualification.value || service.value || matchedCount.value))
const inResults = computed(() => visible.value.some(row => row.id === notice.value?.id))
const workspace = ref<HTMLElement>()
const dialog = ref<HTMLElement>()
let opener: HTMLElement | null = null
watch(mode, active => {
  if (active) {
    opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    dialog.value?.querySelector<HTMLElement>('input,textarea,button')?.focus()
  } else {
    create.value.initial_password = ''
    opener?.focus()
    opener = null
  }
}, {flush:'post'})
function canDispatch(row: ExpertRecord) {
  return row.account_status === 'ACTIVE' && row.qualification_status === 'APPROVED' && row.service_status === 'AVAILABLE'
}
const missingLabels: Record<string, string> = {
  UNIT:'单位', TITLE:'职称', PROVINCE:'省份', DOCTORAL:'博导资格', MASTERS:'硕导资格',
  DIRECTIONS:'研究方向', KEYWORDS:'关键词', SOURCE:'资料来源',
}
function missingFields(row: ExpertRecord) {
  return (row.profile_alerts ?? []).map(code => missingLabels[code]).filter(Boolean)
}
function reviewState(row: ExpertRecord) {
  if (row.profile_alerts?.includes('UNCHECKED')) return '未核对'
  if (row.profile_alerts?.includes('STALE')) return '一年未更新'
  return ''
}
function applyFilters() {
  applied.value = Object.fromEntries(Object.entries(filters.value).map(([k,v]) => [k,v.trim()]).filter(([,v]) => v))
  return load()
}
let generation = 0
function tri(value: boolean | null | undefined) { return value == null ? '未知' : value ? '是' : '否' }
const maintenanceDate = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Shanghai' })
function resetFilters() {
  query.value = qualification.value = service.value = ''
  for (const key of Object.keys(filters.value) as (keyof typeof filters.value)[]) filters.value[key] = ''
  if (matchedCount.value) return applyFilters()
}
async function locateExpert() {
  const id = notice.value?.id
  if (!id) return
  if (!inResults.value) await resetFilters()
  if (id !== notice.value?.id || !inResults.value) return
  expanded.value = id
  await nextTick()
  document.getElementById(`manage-${id}`)?.focus()
}
function imported(count: number) {
  importing.value = false
  notice.value = { text: `已更新 ${count} 位专家档案` }
  void load()
}
function invalidate() {
  generation++
  rows.value = []
  mode.value = selected.value = null
  importing.value = false
  notice.value = undefined
  expanded.value = error.value = ''
}
watch([() => auth.user?.id, () => auth.user?.tenantId, () => auth.user?.role, () => auth.sessionVersion,
  () => handoff.value?.expert, () => handoff.value?.thesis], () => {
  invalidate()
  if (auth.user?.role === 'platform_reviewer') {
    if (handoff.value && matchedCount.value) void resetFilters()
    else void load()
  }
})
onBeforeUnmount(invalidate)
const schoolIds = ref<string[]>([])
const supervisors = ref<string[]>([])
const entryFields = computed(() => {
  if (mode.value === 'conflicts') return [
    { label: '回避导师', items: supervisors.value, limit: 100 - schoolIds.value.length, maxLength: 128 },
  ]
  if (mode.value === 'edit') return [
    { label: '研究方向', items: profile.value.research_directions, limit: 20, maxLength: 64 },
    { label: '关键词', items: profile.value.keywords, limit: 20, maxLength: 64 },
  ]
  return []
})
const reason = ref('')
const target = ref<'APPROVED' | 'REJECTED' | 'AVAILABLE' | 'UNAVAILABLE'>('APPROVED')
const qualificationText = { PENDING:'待审核', APPROVED:'已通过', REJECTED:'已驳回' }
const actionText = { APPROVED:'通过资格', REJECTED:'驳回资格', UNAVAILABLE:'暂停接单', AVAILABLE:'恢复接单' }
const dialogTitle = computed(() => {
  if (mode.value === 'create') return '新增专家'
  if (mode.value === 'edit') return '编辑专家资料'
  if (mode.value === 'conflicts') return '编辑回避'
  if (mode.value === 'review') return '审核资料变更'
  return actionText[target.value]
})
let createKey: string | null = null
let reviewKey = ''
const stale = computed(() => selected.value?.pending_change?.base_version !== selected.value?.version)

function message(value: unknown) {
  return value instanceof Error ? value.message : '操作失败，请稍后重试。'
}

const schoolOptions = computed(() => {
  const counts = new Map<string, number>()
  for (const { name } of options.value.schools) counts.set(name, (counts.get(name) ?? 0) + 1)
  return options.value.schools.map(({ id, code, name }) => ({
    code: id, name: counts.get(name) === 1 ? name : `${name} · ${code}`,
  }))
})

function schoolName(id: string) {
  return schoolOptions.value.find((school) => school.code === id)?.name ?? '历史学校（当前不可用）'
}

function disciplineName(code: string) {
  return options.value.disciplines.find((item) => item.code === code)?.name ?? code
}

async function load() {
  const current = ++generation
  const focusResult = Boolean(notice.value && (busy.value || error.value))
  loading.value = true
  error.value = ''
  try {
    const [experts, choices] = await Promise.all([listExperts(applied.value), expertOptions()])
    if (current !== generation) return
    rows.value = experts
    options.value = choices
    if (handoff.value) expanded.value = handoff.value.expert
  } catch (cause) {
    if (current !== generation) return
    rows.value = []
    error.value = message(cause)
  } finally {
    if (current === generation) {
      loading.value = false
      if (focusResult) {
        await nextTick()
        workspace.value?.querySelector<HTMLButtonElement>('.expert-notice button')?.focus()
      }
    }
  }
}

function openCreate() {
  notice.value = undefined
  create.value = blankExpert()
  createKey = null
  selected.value = null
  mode.value = 'create'
  error.value = ''
}

function open(row: ExpertRecord, action: NonNullable<typeof mode.value>, value?: typeof target.value) {
  notice.value = undefined
  selected.value = row
  mode.value = action
  error.value = ''
  reason.value = ''
  reviewKey = ''
  if (value) target.value = value
  confirmProfile.value = false
  profile.value = {
    unit: row.unit, title: row.title, discipline_codes: [...row.discipline_codes],
    secondary_disciplines: (row.secondary_disciplines ?? []).map(item => ({ ...item })),
    province_name: row.province_name ?? null, doctoral_supervisor: row.doctoral_supervisor ?? null,
    masters_supervisor: row.masters_supervisor ?? null, research_directions: [...(row.research_directions ?? [])],
    keywords: [...(row.keywords ?? [])], source_url: row.source_url ?? null, source_note: row.source_note ?? null,
  }
  schoolIds.value = row.conflicts.filter((item) => item.kind === 'TENANT_ID').map((item) => item.value)
  supervisors.value = row.conflicts.filter((item) => item.kind === 'SUPERVISOR_NAME').map((item) => item.value)
}

async function addSecondary() {
  const form = editing.value
  form.secondary_disciplines.push({ discipline_code: form.discipline_codes.length === 1 ? form.discipline_codes[0]! : '', name: '' })
  createKey = null
  await nextTick()
  dialog.value?.querySelector<HTMLElement>('.secondary-row:last-child [data-secondary-name]')?.focus()
}

function close() {
  if (busy.value) return
  mode.value = null
  error.value = ''
}

async function addEntry(items: string[], event: MouseEvent) {
  const group = (event.currentTarget as HTMLElement).closest('fieldset')
  items.push('')
  await nextTick()
  group?.querySelector<HTMLInputElement>('.entry-row:last-child input')?.focus()
}

function decide(status: 'APPROVED' | 'REJECTED') {
  if (busy.value || (status === 'APPROVED' && stale.value)) return
  if (target.value !== status) reviewKey = ''
  target.value = status
  void save()
}

async function save() {
  if (busy.value || !mode.value) return
  const current = generation
  busy.value = true
  error.value = ''
  let row = selected.value
  try {
    for (const field of entryFields.value) {
      if (field.items.length > field.limit) {
        error.value = mode.value === 'conflicts' ? '学校和导师回避合计不能超过 100 项。' : `${field.label}最多填写 20 项。`
        return
      }
      if (field.items.some(value => !value.trim())) { error.value = `请填写${field.label}或移除空项。`; return }
      if (mode.value === 'edit' && field.items.some(value => Array.from(value.trim()).length < 2)) {
        error.value = `${field.label}每项至少填写 2 个字。`
        return
      }
    }
    if (mode.value === 'create' || mode.value === 'edit') {
      for (const item of editing.value.secondary_disciplines) {
        if (!editing.value.discipline_codes.includes(item.discipline_code)) {
          error.value = '请为每个二级学科选择已勾选的所属学科，或移除不再使用的条目。'
          return
        }
        if (Array.from(item.name.trim()).length < 2) {
          error.value = '二级学科名称至少填写 2 个字。'
          return
        }
      }
    }
    if (mode.value === 'create') {
      error.value = newPasswordError(create.value.initial_password)
      if (error.value) return
      createKey ??= crypto.randomUUID()
      row = await createExpert(create.value, { idempotencyKey: createKey })
      if (current !== generation) return
      createKey = null
    } else {
      if (!row) return
      if (mode.value === 'edit') {
        await updateExpert(row.id, { ...profile.value,
          version: row.version, ...(confirmProfile.value ? {confirm_profile:true} : {}) })
      } else if (mode.value === 'conflicts') {
        await replaceConflicts(row.id, {
          version: row.version,
          items: [
            ...schoolIds.value.map((value) => ({ kind: 'TENANT_ID' as const, value })),
            ...supervisors.value.map((value) => ({ kind: 'SUPERVISOR_NAME' as const, value })),
          ],
        })
      } else if (mode.value === 'review' && row.pending_change) {
        if (!reason.value.trim()) { error.value = '请填写审核意见。'; return }
        reviewKey ||= crypto.randomUUID()
        await reviewProfileChange(row.pending_change.id, {
          version: row.version, status: target.value as 'APPROVED' | 'REJECTED', reason: reason.value.trim(),
        }, reviewKey)
      } else if (mode.value === 'qualification') {
        if (!reason.value.trim()) { error.value = '请填写审核理由。'; return }
        row = await reviewQualification(row.id, { version: row.version, status: target.value as 'APPROVED' | 'REJECTED', reason: reason.value.trim() })
      } else if (mode.value === 'status') {
        if (!reason.value.trim()) { error.value = '请填写变更理由。'; return }
        row = await setServiceStatus(row.id, { version: row.version, status: target.value as 'AVAILABLE' | 'UNAVAILABLE', reason: reason.value.trim() })
      }
    }
    if (current !== generation) return
    const change = { create:'已新增', edit:confirmProfile.value ? '资料已核对' : '资料已保存', conflicts:'回避已更新',
      review: target.value === 'APPROVED' ? '资料变更已生效' : '资料申请已退回', qualification:'', status:'' }[mode.value]
    const serviceText = row.service_status === 'UNAVAILABLE' ? '已暂停接单' : mode.value === 'status' ? '已恢复接单' : '开放接单'
    notice.value = {
      id: row.id,
      text: [`${row.display_name}（${row.username}）`, change, '资格' + qualificationText[row.qualification_status], serviceText].filter(Boolean).join(' · '),
    }
    mode.value = null
    await load()
  } catch (cause) {
    if (current !== generation) return
    const response = (cause as { response?: { status?: number; data?: { message?: string } } })?.response
    if (response?.status === 409 && row) {
      notice.value = { id: row.id, conflict: true, text: `${row.display_name}（${row.username}）的资料已变更。本次未保存，请核对最新状态后重新确认。` }
      mode.value = null
      await load()
    } else {
      error.value = response?.data?.message || message(cause)
    }
  } finally {
    busy.value = false
  }
}

onMounted(() => { void load() })
</script>

<template>
  <PortalLayout :menu-items="portalMenus('platform_reviewer', false)" active-path="/platform/experts"
    context-label="百杰运营端 · 专家库" :user-name="auth.user?.displayName ?? ''" :background-locked="Boolean(mode) || importing">
    <section ref="workspace" class="real-experts">
      <header class="work-tools">
        <h1>专家库</h1>
        <template v-if="handoff">
          <button type="button" @click="router.push('/platform/experts')">完整名单</button>
          <button type="button" class="primary" data-return-dispatch
            @click="router.push({path:'/platform/dispatch', query:handoff.thesis && handoff.expert ? handoff : {}})">
            {{ handoff.thesis && handoff.expert ? '返回原论文' : '返回送审运营台' }}
          </button>
        </template>
        <template v-else>
        <div class="work-filters">
          <input type="search" v-model="query" placeholder="搜索姓名、账号或单位" aria-label="搜索姓名、账号或单位" />
          <select v-model="qualification" data-filter="qualification" aria-label="资格状态">
            <option value="">全部资格</option><option value="PENDING">待审核</option><option value="APPROVED">已通过</option><option value="REJECTED">已驳回</option>
          </select>
          <select v-model="service" data-filter="service-status" aria-label="接单状态">
            <option value="">全部接单状态</option><option value="AVAILABLE">开放接单</option><option value="UNAVAILABLE">暂停接单</option>
          </select>
          <button :aria-expanded="advanced" @click="advanced = !advanced">{{ advanced ? '收起筛选' : '更多筛选' }}{{ matchedCount ? ' · 已用 '+matchedCount+' 项' : '' }}</button>
          <button v-if="filtering" :disabled="loading" @click="resetFilters">全部重置</button>
          <span v-if="!loading && !error">{{ filtering ? '符合条件' : '共' }} {{ visible.length }} 位</span>
        </div>
        <button type="button" data-action="import-experts" :disabled="loading || !!error" @click="importing = true">导入专家资料</button>
        <button class="primary" type="button" data-action="create-expert" :disabled="loading || !!error" @click="openCreate">新增专家</button>
        </template>
      </header>
      <form v-if="!handoff" v-show="advanced" class="real-experts__filters" @submit.prevent="applyFilters">
        <label class="discipline">一级学科 / 专业学位<select v-model="filters.discipline_code" data-filter="discipline_code"><option value="">全部</option><option v-for="d in options.disciplines" :key="d.code" :value="d.code">{{ d.code }} {{ d.name }}</option></select></label>
        <label>二级学科<input v-model="filters.secondary_discipline" data-filter="secondary_discipline" placeholder="完整名称" maxlength="64" /></label>
        <label>省份<select v-model="filters.province_name" data-filter="province_name"><option value="">全部</option><option v-for="p in options.provinces" :key="p">{{ p }}</option></select></label>
        <label>职称<select v-model="filters.title"><option value="">全部</option><option v-for="t in options.titles" :key="t">{{ t }}</option></select></label>
        <label class="maintenance">资料核对<select v-model="filters.profile_status" data-filter="profile_status">
          <option value="pending">变更待审核</option>
          <option value="">全部</option><option value="missing">资料有缺项</option><option value="unchecked">从未核对</option><option value="stale">满一年未更新</option>
        </select></label>
        <label v-for="item in ([['doctoral_supervisor','博导'],['masters_supervisor','硕导']] as const)" :key="item[0]">{{ item[1] }}<select v-model="filters[item[0]]" :data-filter="item[0]"><option value="">全部</option><option value="true">是</option><option value="false">否</option><option value="unknown">未知</option></select></label>
        <label>研究方向<input v-model="filters.research_direction" placeholder="完整标签" maxlength="64" /></label>
        <label>关键词<input v-model="filters.keyword" placeholder="完整标签" maxlength="64" /></label>
        <div class="work-actions"><button type="button" :disabled="loading" @click="resetFilters">重置</button>
          <button type="submit" data-action="filter-experts" :disabled="loading">应用筛选</button></div>
      </form>
      <div v-if="notice && !(notice.conflict && error)" class="expert-notice" :role="notice.conflict ? 'alert' : 'status'">
        <span>{{ notice.text }}</span>
        <template v-if="notice.id && !loading && !error">
          <button v-if="inResults" type="button" @click="locateExpert">查看专家</button>
          <template v-else-if="filtering">
            <span>当前筛选结果中未找到该专家</span>
            <button type="button" @click="locateExpert">清除筛选并查看</button>
          </template>
          <template v-else>当前名单中未找到该专家 <button type="button" @click="load">重新加载</button></template>
        </template>
      </div>
      <div v-if="error && !mode" role="alert" class="expert-notice">
        <span v-if="notice">{{ notice.conflict ? notice.text : '专家名单刷新失败，无需重复提交。' }}</span>
        {{ error }} <button type="button" @click="load">重新加载</button>
      </div>
      <p v-if="loading" class="work-empty" role="status">正在加载专家库…</p>
      <p v-else-if="!visible.length && !error" class="work-empty">{{ handoff ? '未找到指定专家，请返回派单核对最新候选。' : rows.length || matchedCount ? '没有符合条件的专家' : '暂无专家' }}</p>
      <div v-else-if="visible.length" class="real-experts__list">
        <div class="work-columns"><span>专家 / 账号</span><span>单位 / 职称</span><span>学科</span><span>资料核对</span><span>资格</span><span>服务状态</span><span>操作</span></div>
        <article v-for="row in visible" :key="row.id" :data-expert-id="row.id">
          <div class="work-row">
            <div><strong>{{row.display_name}}</strong><small>{{row.username}}</small></div>
            <div data-label="单位">{{row.unit || '未填写'}}<small v-if="row.title">{{row.title}}</small></div>
            <div data-label="学科">{{row.discipline_codes.map(disciplineName).join('、') || '未填写'}}
              <small v-if="row.secondary_disciplines?.length">{{ row.secondary_disciplines[0]?.name }}{{ row.secondary_disciplines.length > 1 ? ' 等' + row.secondary_disciplines.length + '项' : '' }}</small>
            </div>
            <div data-label="资料核对">
              <button v-if="row.pending_change" class="review-link" data-review-change
                :aria-label="'审核资料变更 ' + row.username" @click="open(row,'review')">变更待审核</button>
              <template v-else>
              {{ reviewState(row) || (row.source_checked_at ? '已维护' : '未核对') }}
              <small v-if="missingFields(row).length">缺 {{ missingFields(row).length }} 项</small>
              </template>
            </div>
            <span class="work-badge" :class="{active:row.qualification_status==='APPROVED'}">{{qualificationText[row.qualification_status]}}</span>
            <div data-label="服务">{{row.service_status==='AVAILABLE' ? '开放接单' : '暂停接单'}}
              <small v-if="!canDispatch(row)" class="blocked">不可派单{{row.account_status!=='ACTIVE' ? ' · 账号：'+(row.account_status==='DISABLED'?'停用':'不可用') : ''}}</small>
            </div>
            <div class="work-actions">
              <button :id="'manage-'+row.id" :aria-expanded="expanded===row.id" :aria-label="(expanded===row.id?'收起':'管理')+row.display_name+' '+row.username" @click="expanded=expanded===row.id?'':row.id">{{ expanded===row.id ? '收起' : '管理' }}</button>
              <button v-if="row.service_status === 'AVAILABLE'" class="caution" data-action="pause-expert" :aria-label="'暂停接单 '+row.username" @click="open(row, 'status', 'UNAVAILABLE')">暂停接单</button>
              <button v-else :aria-label="'恢复接单 '+row.username" @click="open(row, 'status', 'AVAILABLE')">恢复接单</button>
            </div>
          </div>
          <div v-if="expanded===row.id" class="expert-detail">
            <div>
              <p>
                <template v-if="row.province_name">{{ row.province_name }} · </template>
                博导：{{ tri(row.doctoral_supervisor) }} · 硕导：{{ tri(row.masters_supervisor) }}
                <small>（平台人工维护）</small>
              </p>
              <p v-for="d in row.secondary_disciplines" :key="d.discipline_code + d.name">二级学科　{{ disciplineName(d.discipline_code) }} / {{ d.name }}</p>
              <p v-if="row.research_directions?.length">研究方向　{{ row.research_directions.join('、') }}</p>
              <p v-if="row.keywords?.length">关键词　{{ row.keywords.join('、') }}</p>
              <p v-if="!row.conflicts.length">未设置学校或导师回避</p>
              <template v-else>
                <p>回避学校　{{ row.conflicts.filter(item => item.kind === 'TENANT_ID').map(item => schoolName(item.value)).join('、') || '无' }}</p>
                <p>回避导师　{{ row.conflicts.filter(item => item.kind === 'SUPERVISOR_NAME').map(item => item.value).join('、') || '无' }}</p>
              </template>
            </div>
            <div>
              <p>资料来源　{{ row.source_note || (row.source_url ? '' : '未填写') }} <a v-if="row.source_url" :href="row.source_url" target="_blank" rel="noopener noreferrer">查看来源</a></p>
              <p v-if="row.source_checked_at">最近维护　{{ maintenanceDate.format(new Date(row.source_checked_at)) }}</p>
              <p v-if="reviewState(row)" class="attention">{{ reviewState(row) === '未核对' ? '尚未记录核对时间' : '距上次维护已满一年，建议核对资料' }}</p>
              <p v-if="missingFields(row).length" data-missing-profile>待补充　{{ missingFields(row).join('、') }}</p>
            </div>
            <div class="work-actions">
              <button type="button" @click="open(row, 'edit')">编辑资料</button>
              <button type="button" @click="open(row, 'conflicts')">编辑回避</button>
              <button v-if="row.qualification_status!=='APPROVED'" @click="open(row,'qualification','APPROVED')">通过资格</button>
              <button v-if="row.qualification_status!=='REJECTED'" class="caution" @click="open(row,'qualification','REJECTED')">驳回资格</button>
              <button v-if="!handoff && canDispatch(row)" @click="router.push({path:'/platform/dispatch', query:{expert:row.id}})">前往派单</button>
            </div>
          </div>
        </article>
      </div>
    </section>
    <template #modal>
      <Transition name="expert"><ExpertImportDialog v-if="importing" @close="importing = false" @applied="imported" /></Transition>
      <Transition name="expert"><div v-if="mode" class="real-experts__backdrop" @click.self="close">
        <section ref="dialog" @keydown.esc="close" role="dialog" aria-modal="true" aria-labelledby="expert-title" :aria-describedby="selected ? 'expert-subject' : undefined" class="real-experts__dialog">
          <h2 id="expert-title">{{ dialogTitle }}</h2>
          <p v-if="selected" id="expert-subject" class="subject">{{selected.display_name}} · {{selected.username}}<template v-if="selected.unit"> · {{selected.unit}}</template></p>
          <template v-if="mode === 'create'">
            <label>登录名<input v-model="create.username" data-field="username" @input="createKey = null" /></label>
            <label>姓名<input v-model="create.display_name" data-field="display_name" @input="createKey = null" /></label>
            <label>初始密码（12 至 128 个字符）<input v-model="create.initial_password" type="password" autocomplete="new-password" data-field="initial_password" @input="createKey = null" /></label>
          </template>
          <template v-if="mode === 'create' || mode === 'edit'">
            <div class="profile-fields">
              <label>单位<input v-model="editing.unit" data-field="unit" @input="createKey = null" /></label>
              <label>职称<input v-model="editing.title" data-field="title" @input="createKey = null" /></label>
            </div>
            <details class="primary-disciplines" :open="mode === 'create' || !selected?.discipline_codes.length">
              <summary>一级学科 / 专业学位类别
                <span>{{ editing.discipline_codes.map(code => code + ' ' + disciplineName(code)).join('、') || '请选择' }}</span>
              </summary>
              <CatalogMultiSelect v-model="editing.discipline_codes" :options="options.disciplines" label="学科目录" data-field="discipline_codes" @update:model-value="createKey = null" />
            </details>
            <div class="secondary">
              <div class="work-actions">
                <span>二级学科（选填）</span>
                <button type="button" data-add-secondary :disabled="!editing.discipline_codes.length || editing.secondary_disciplines.length >= 20" @click="addSecondary">添加二级学科</button>
              </div>
              <div v-for="(item, i) in editing.secondary_disciplines" :key="i" class="secondary-row">
                <select v-model="item.discipline_code" :aria-label="'所属学科 ' + (i+1)" @change="createKey = null">
                  <option value="" disabled>选择所属学科</option>
                  <option v-if="item.discipline_code && !editing.discipline_codes.includes(item.discipline_code)" :value="item.discipline_code" disabled>{{ disciplineName(item.discipline_code) }}（已取消）</option>
                  <option v-for="code in editing.discipline_codes" :key="code" :value="code">{{ code }} {{ disciplineName(code) }}</option>
                </select>
                <input v-model="item.name" data-secondary-name :aria-label="'二级学科名称 ' + (i+1)" maxlength="64" placeholder="二级学科名称" @input="createKey = null" />
                <button type="button" :aria-label="'移除二级学科 ' + (i+1)" @click="editing.secondary_disciplines.splice(i,1); createKey = null">移除</button>
              </div>
            </div>
            <p v-if="mode === 'create'">新专家需资格审核通过后才能派单。</p>
          </template>
          <template v-if="mode === 'edit'">
            <div class="profile-fields">
              <label>省份<select v-model="profile.province_name"><option :value="null">未填写</option><option v-for="p in options.provinces" :key="p">{{ p }}</option></select></label>
              <label v-for="item in ([['doctoral_supervisor','博导'],['masters_supervisor','硕导']] as const)" :key="item[0]">{{ item[1] }}<select v-model="profile[item[0]]"><option :value="null">未知</option><option :value="true">是</option><option :value="false">否</option></select></label>
            </div>
          </template>
          <CatalogMultiSelect v-if="mode === 'conflicts'" v-model="schoolIds" :options="schoolOptions" :disabled="busy" hide-code label="回避学校" />
          <fieldset v-for="field in entryFields" :key="field.label" :aria-label="field.label" :disabled="busy" class="secondary">
            <div class="work-actions">
              <span>{{ field.label }}（{{ field.items.length }}）</span>
              <button type="button" :disabled="field.items.length >= field.limit" @click="addEntry(field.items, $event)">添加{{ field.label }}</button>
            </div>
            <div v-for="(_, i) in field.items" :key="i" class="entry-row">
              <input v-model.trim="field.items[i]" :aria-label="field.label + ' ' + (i+1)" :maxlength="field.maxLength"
                :placeholder="mode === 'conflicts' ? '填写一位导师的完整姓名' : '填写一项，2–64 字'" />
              <button type="button" :aria-label="'移除' + field.label + ' ' + (i+1)" @click="field.items.splice(i, 1)">移除</button>
            </div>
          </fieldset>
          <template v-if="mode === 'edit'">
            <label>来源链接<input v-model="profile.source_url" type="url" maxlength="2048" placeholder="https:// 仅记录 不自动读取" /></label>
            <label>来源说明<textarea v-model="profile.source_note" maxlength="1000" /></label>
            <label class="confirm-profile"><input v-model="confirmProfile" type="checkbox" data-field="confirm_profile" />已核对资料，即使内容不变也更新维护时间</label>
          </template>
          <template v-if="mode === 'review' && selected?.pending_change">
            <p v-if="stale" role="alert">提交后资料已变更，请退回申请，让专家按最新资料重新核对。</p>
            <ProfileComparison :current="selected" :proposed="selected.pending_change.proposed" :disciplines="options.disciplines" />
            <label>审核意见（必填，专家可见）<textarea v-model="reason" required maxlength="500"
              :disabled="busy" @input="reviewKey = ''" /></label>
          </template>
          <template v-if="mode === 'qualification' || mode === 'status'">
            <p v-if="target === 'AVAILABLE' && selected?.account_status !== 'ACTIVE'">账号未启用，恢复接单后仍不可派单。已分配的任务不变。</p>
            <p v-else-if="target === 'AVAILABLE' && selected?.qualification_status !== 'APPROVED'">恢复接单后仍需通过资格审核才能派单。已分配的任务不变。</p>
            <p v-else>变更只影响新派单，已分配的任务不变。</p>
            <label>理由（必填）<textarea v-model="reason" required data-field="reason" /></label>
          </template>
          <p v-if="error" role="alert">{{ error }}</p>
          <footer><button type="button" :disabled="busy" @click="close">取消</button>
            <template v-if="mode === 'review'">
              <button type="button" :disabled="busy" data-review-return @click="decide('REJECTED')">退回修改</button>
              <button type="button" :disabled="busy || stale" data-review-approve @click="decide('APPROVED')">通过并生效</button>
            </template>
            <button v-else type="button" :disabled="busy" :data-action="mode === 'status' ? 'save-status' : 'save-expert'" @click="save">{{ busy ? '保存中…' : mode === 'status' || mode === 'qualification' ? '确认' + dialogTitle : '确认保存' }}</button></footer>
        </section>
      </div></Transition>
    </template>
  </PortalLayout>
</template>

<style scoped>
.real-experts {display:grid;grid-template-columns:minmax(0,1fr);gap:1rem;--columns:1.25fr 1.25fr 1.45fr .88fr .75fr 1fr 9rem;color:#344960;font-size:.9rem}
.work-filters button,.expert-detail a,.expert-notice button {color:var(--color-primary);cursor:pointer}
.expert-notice {display:flex;align-items:center;flex-wrap:wrap;gap:.35rem .85rem;overflow-wrap:anywhere}
.expert-notice button {font-weight:600}
.work-tools .work-filters button {border:none;padding:0;background:transparent}
.work-tools .work-filters {gap:.6rem}
@media (min-width:1241px){
  .work-tools .work-filters {flex:1;justify-content:flex-end;white-space:nowrap}
  .work-filters > * {flex-shrink:0}
}
.work-filters span {color:#52677f}
@media (max-width:1240px){.work-tools .work-filters {order:1;flex-basis:100%}.work-filters span{margin-left:auto}}
@media (max-width:640px){.work-tools .work-filters input[type=search] {order:0}.work-tools .work-filters {gap:.45rem}}
.real-experts__list {background:white;border:1px solid #dce4ee;border-radius:.5rem;overflow:hidden}
.expert-detail {padding:.8rem 1rem;background:#f8fbff;line-height:1.8;font-size:.86rem;overflow-wrap:anywhere;border-bottom:1px solid #dce4ee}
.expert-detail .work-actions {grid-column:1/-1;justify-content:flex-start;margin-top:.5rem}
.expert-detail small {font-size:.8rem;color:var(--color-text-secondary)}
.expert-detail .attention {color:#87451d}
@media (min-width:901px) {
  .expert-detail {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:1.5rem}
}
.work-row .blocked,[role=alert] {color:#993e21}
.review-link {color:var(--color-primary);cursor:pointer;font-weight:600;text-decoration:underline;text-underline-offset:.2em}
.real-experts__dialog footer button:disabled {opacity:.5}
.real-experts__dialog h2 {font-size:1.2rem;font-weight:600}
.real-experts__dialog .subject {color:var(--color-primary);margin:.5rem 0;overflow-wrap:anywhere}
.real-experts__dialog footer button {border:1px solid #cfd9e5;border-radius:.4rem;padding:.45rem .85rem}
.real-experts__dialog footer button:last-child {color:white;background:var(--color-primary)}
@media(max-width:900px){.work-row {padding-inline:.85rem}.work-row small{display:inline;margin-left:.5rem}}
.real-experts__backdrop { position: fixed; inset: 0; background: #0008; display: grid; grid-template-columns:minmax(0,1fr); place-items: center; z-index: 100; padding: 20px; }
.real-experts__dialog { background: white; color: #162725; width: min(100%, 560px); max-height: min(90dvh,calc(100dvh - 40px)); overflow: auto; border-radius: 12px; padding: 24px; }
.real-experts__dialog label { display: grid; gap: 4px; margin: 12px 0; }
.real-experts__dialog input, .real-experts__dialog select, .real-experts__dialog textarea { width: 100%; min-height: 38px; border:1px solid #cfd9e5;border-radius:.4rem;padding:.45rem;box-sizing: border-box; }
.profile-fields {display:flex;gap:.8rem}
.profile-fields label {flex:1;min-width:0}
.profile-fields select,.secondary-row select,.secondary-row input {min-width:0}
.primary-disciplines summary {padding:.55rem .75rem;background:var(--color-primary-50);border-radius:.4rem;cursor:pointer;overflow-wrap:anywhere}
.primary-disciplines summary span {display:inline-block;margin-left:.5rem;color:var(--color-primary)}
.secondary .work-actions {justify-content:space-between}
fieldset.secondary {min-width:0;margin:.75rem 0}
.entry-row {display:grid;grid-template-columns:minmax(0,1fr) auto;gap:.5rem;margin-top:.5rem}
.secondary-row {display:grid;grid-template-columns:1fr 1fr auto;gap:.5rem;margin-bottom:.5rem}
.secondary button {color:var(--color-primary);cursor:pointer}
.secondary button:disabled {color:var(--color-text-secondary);cursor:default}
.real-experts__dialog .confirm-profile {display:flex;align-items:center;gap:.5rem}
.confirm-profile input[type=checkbox] {width:1rem;min-height:1rem;flex-shrink:0;accent-color:var(--color-primary)}
.real-experts__dialog footer { display: flex; justify-content: flex-end; gap: 12px; }
.real-experts__filters {display:grid;grid-template-columns:repeat(5,minmax(0,1fr));align-items:end;gap:.85rem;padding:1rem;background:white;border:1px solid #dce4ee;border-radius:.5rem}
.real-experts__filters label {display:grid;gap:.35rem;min-width:0}
.real-experts__filters input,.real-experts__filters select {min-width:0;min-height:2.4rem;padding:.45rem;width:100%;border:1px solid #cfd9e5;border-radius:.4rem}
@media (max-width:900px) {
  .real-experts__filters {grid-template-columns:repeat(2,minmax(0,1fr));gap:.6rem;padding:.75rem}
  .real-experts__filters .discipline {grid-column:1/-1}
  .real-experts__filters .work-actions {grid-column:1/-1;justify-content:flex-end}
}
@media (max-width:520px) {
  .real-experts__dialog {padding:1rem}
  .secondary-row {grid-template-columns:1fr auto}
  .secondary-row select {grid-column:1/-1}
}
.expert-enter-active, .expert-leave-active, .expert-move { transition: opacity .2s, transform .2s; }
.expert-enter-from, .expert-leave-to { opacity: 0; transform: translateY(8px); }
@media (prefers-reduced-motion: reduce) { .expert-enter-active, .expert-leave-active, .expert-move, .real-experts button { transition: none; } }
</style>
