<script setup lang="ts">
import { computed, inject, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import { ArrowDown, ArrowLeft, ArrowRight } from '@element-plus/icons-vue'
import { batchStatusLabels, indexEligibilities } from '../batches'
import { routerKey } from 'vue-router'
import {
  createEligibility, createMember, disableMember, enableMember, listBatches, listColleges,
  listEligibilities, listMembers, resetMemberPassword, resumeEligibility,
  suspendEligibility, updateMember,
  type ReviewBatch, type SchoolCollege, type SchoolMember, type StudentEligibility,
} from '@/api/schoolOperations'

import PortalLayout from '@/layouts/PortalLayout.vue'
import { portalMenus } from '@/router/menus'
import { useAuthStore } from '@/stores/auth'
import { newPasswordError } from '@/modules/auth/newPassword'

type Tab = 'STUDENT' | 'SUPERVISOR' | 'ELIGIBILITY'
const authStore = useAuthStore()
const router = inject(routerKey, null)
const tab = ref<Tab>('STUDENT')
const students = shallowRef<SchoolMember[]>([])
const colleges = shallowRef<SchoolCollege[]>([])
const collegeById = computed(() => new Map(colleges.value.map(college => [college.id, college])))
const collegeState = ref<'loading' | 'ready' | 'error'>('ready')
const supervisors = shallowRef<SchoolMember[]>([])
const batches = shallowRef<ReviewBatch[]>([])
const eligibilities = shallowRef<StudentEligibility[]>([])
const loading = ref(true)
const saving = ref(false)
const listError = ref('')
const actionError = ref('')
const feedback = ref('')
const formMode = ref<'create-member' | 'edit-member' | 'reset' | 'disable' | 'eligibility' | null>(null)
const selectedMember = ref<SchoolMember | null>(null)
const password = ref('')
const memberForm = reactive({ username: '', displayName: '', externalId: '', phone: '', email: '', collegeId: '' })
const changedCollege = computed(() => tab.value === 'STUDENT' && collegeState.value === 'ready'
  && !!memberForm.collegeId && memberForm.collegeId !== selectedMember.value?.organization_id)
const eligibilityForm = reactive({ batchId: '', studentId: '', supervisorId: '', degreeType: '' })
const query = ref('')
const unassignedOnly = ref(false)
// 空字符串表示全部批次，链接参数不合法时用 null 保留错误状态。
const rosterBatch = ref<string | null>('')
const rosterStatus = ref('')
const rosterStudentId = ref('')
const rosterStudent = computed(() => students.value.find(row => row.membership_id === rosterStudentId.value))
const batchById = computed(() => new Map(batches.value.map(row => [row.id, row])))
const selectedBatch = computed(() => batchById.value.get(rosterBatch.value ?? ''))
const invalidBatch = computed(() => rosterBatch.value !== '' && !selectedBatch.value)
const closedBatch = computed(() => selectedBatch.value?.status === 'SUBMISSION_CLOSED' || selectedBatch.value?.status === 'ARCHIVED')
const roster = computed(() => {
  if (invalidBatch.value) return []
  const term = query.value.trim().toLowerCase()
  return eligibilities.value.filter(row => {
    if (rosterStudentId.value && row.student_membership_id !== rosterStudentId.value) return false
    if (rosterBatch.value && row.review_batch_id !== rosterBatch.value) return false
    if (rosterStatus.value && row.status !== rosterStatus.value) return false
    if (!term) return true
    const batch = batchById.value.get(row.review_batch_id)
    return [row.student_name, row.student_no, row.supervisor_name, batch?.name, batch?.code]
      .some(value => value?.toLowerCase().includes(term))
  })
})
const modal = ref<HTMLElement>()
const active = (row: SchoolMember) => row.is_active && row.status === 'ACTIVE'
const activeStudents = computed(() => students.value.filter(active))
const activeSupervisors = computed(() => supervisors.value.filter(active))
const availableBatches = computed(() => batches.value.filter(row => row.status === 'DRAFT' || row.status === 'OPEN'))
const index = computed(() => indexEligibilities(batchById.value, eligibilities.value))
const openSeats = computed(() => index.value.openSeats)
function overlapsOpenBatch(batchId: string, studentId: string) {
  return batchById.value.get(batchId)?.status === 'DRAFT' && openSeats.value.has(studentId)
}
const unassigned = computed(() => activeStudents.value.filter(row => !openSeats.value.has(row.membership_id)))
const visibleMembers = computed(() => {
  const rows = tab.value === 'SUPERVISOR' ? supervisors.value : unassignedOnly.value ? unassigned.value : students.value
  const term = query.value.trim().toLowerCase()
  if (!term) return rows
  return rows.filter(row => [row.display_name, row.username, row.external_id].some(text => text.toLowerCase().includes(term)))
})

const page = ref(1)
const pageSize = 10
const studentOrigin = shallowRef<{ id: string; query: string; unassigned: boolean; page: number }>()
const pageStart = computed(() => (page.value - 1) * pageSize)
const total = computed(() => tab.value === 'ELIGIBILITY' ? roster.value.length : visibleMembers.value.length)
const pages = computed(() => Math.max(1, Math.ceil(total.value / pageSize)))
const workspace = ref<HTMLElement>()
const filters = ref<HTMLElement>()
watch([tab, query, unassignedOnly, rosterBatch, rosterStatus, rosterStudentId], () => { page.value = 1 }, { flush: 'sync' })
watch([loading, pages], ([busy, max]) => {
  if (!busy) page.value = Math.min(page.value, max)
})
// 在长名单中使用吸顶筛选栏翻页时，下一页从首条记录开始。
watch([page, tab, unassignedOnly, rosterBatch, rosterStatus], () => {
  const el = workspace.value
  if (el && el.getBoundingClientRect().top < 0) el.scrollIntoView?.({block: 'start'})
}, { flush: 'post' })

function canAssign(studentId: string, batch: ReviewBatch) {
  if (batch.status === 'OPEN' && openSeats.value.has(studentId)) return false
  return !index.value.studentBatches.get(studentId)?.has(batch.id)
}

function choicesFor(member: SchoolMember) {
  return availableBatches.value.filter(batch => canAssign(member.membership_id, batch))
}

const batchOptions = computed(() => selectedMember.value ? choicesFor(selectedMember.value) : availableBatches.value)
const formBatch = computed(() => batchOptions.value.find(row => row.id === eligibilityForm.batchId))
const studentOptions = computed(() => {
  if (selectedMember.value) return [selectedMember.value]
  const batch = formBatch.value
  return batch ? activeStudents.value.filter(row => canAssign(row.membership_id, batch)) : activeStudents.value
})
const canSubmit = computed(() =>
  !!formBatch.value
  && studentOptions.value.some(s => s.membership_id === eligibilityForm.studentId),
)
watch(() => eligibilityForm.batchId, () => {
  if (!studentOptions.value.some(s => s.membership_id === eligibilityForm.studentId)) eligibilityForm.studentId = ''
})
watch(() => eligibilityForm.studentId, (_, previous) => {
  if (!previous) return
  eligibilityForm.supervisorId = ''
  eligibilityForm.degreeType = ''
  if (formMode.value === 'eligibility') actionError.value = ''
}, { flush: 'sync' })

function assignmentLabel(id: string) {
  const seat = openSeats.value.get(id)
  if (!seat) return '未分配开放批次'
  return batchName(seat.review_batch_id) + (seat.status === 'SUSPENDED' ? ' · 已暂停' : '')
}
function batchStatus(id: string) {
  const batch = batchById.value.get(id)
  return batch && batchStatusLabels[batch.status]
}
const allowAdd = computed(() => {
  if (invalidBatch.value || closedBatch.value || !availableBatches.value.length) return false
  if (!rosterStudentId.value) return activeStudents.value.length > 0
  const student = rosterStudent.value
  if (!student || !active(student)) return false
  return selectedBatch.value ? canAssign(student.membership_id, selectedBatch.value) : choicesFor(student).length > 0
})

let opener: HTMLElement | null = null
watch(formMode, mode => {
  if (mode) {
    opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    modal.value?.querySelector<HTMLElement>('input,select,button')?.focus()
  } else {
    opener?.focus()
    opener = null
  }
}, { flush: 'post' })

function errorText(error: unknown) {
  if ((error as { response?: { status?: number } })?.response?.status === 409) return '数据已变更，请刷新后重试。'
  return error instanceof Error ? error.message : '操作未完成，请重试。'
}

async function loadColleges() {
  if (collegeState.value === 'loading') return
  collegeState.value = 'loading'
  try {
    colleges.value = await listColleges()
    collegeState.value = 'ready'
  } catch {
    colleges.value = []
    collegeState.value = 'error'
  }
}

async function loadAll() {
  void loadColleges()
  loading.value = true
  listError.value = ''
  students.value = []
  supervisors.value = []
  batches.value = []
  eligibilities.value = []
  try {
    const [studentRows, supervisorRows, batchRows, seats] = await Promise.all([
      listMembers('STUDENT'), listMembers('SUPERVISOR'), listBatches(), listEligibilities(),
    ])
    students.value = studentRows
    supervisors.value = supervisorRows
    batches.value = batchRows
    eligibilities.value = seats
  } catch (error) {
    listError.value = errorText(error)
  } finally {
    loading.value = false
  }
}

let viewRevision = 0
let activePage = true
onBeforeUnmount(() => { activePage = false })
watch([tab, rosterBatch, rosterStudentId], () => {
  viewRevision++
  feedback.value = ''
  actionError.value = ''
}, {flush:'sync'})

function resetView(value: Tab) {
  tab.value = value
  rosterStudentId.value = ''
  rosterStatus.value = ''
  query.value = ''
  unassignedOnly.value = false
  resetForm()
}

function setRosterBatch(id: string) {
  rosterBatch.value = id
  if (!router || router.currentRoute.value.query.batchId === (id || undefined)) return
  void router.replace({ query: { ...router.currentRoute.value.query, batchId: id || undefined } })
}

async function selectTab(value: Tab) {
  if (saving.value || value === tab.value) return
  const origin = studentOrigin.value
  studentOrigin.value = undefined
  resetView(value)
  setRosterBatch('')
  if (value !== 'STUDENT' || !origin) return
  query.value = origin.query
  unassignedOnly.value = origin.unassigned
  const position = visibleMembers.value.findIndex(row => row.membership_id === origin.id)
  page.value = position < 0 ? Math.min(origin.page, pages.value) : Math.floor(position / pageSize) + 1
  await nextTick()
  const row = workspace.value?.querySelector(`[data-member-id="${origin.id}"]`)
  const target = row?.querySelector<HTMLElement>('[data-action=member-eligibilities], [data-action=edit-member]') ?? filters.value
  target?.focus()
}

function selectStudentRoster(studentId: string, batchId = '') {
  if (tab.value === 'STUDENT') {
    studentOrigin.value = { id: studentId, query: query.value, unassigned: unassignedOnly.value, page: page.value }
  }
  resetView('ELIGIBILITY')
  rosterStudentId.value = studentId
  setRosterBatch(batchId)
}
async function showStudentRoster(row: SchoolMember) {
  selectStudentRoster(row.membership_id)
  await nextTick()
  filters.value?.focus()
}
function clearFilters() {
  studentOrigin.value = undefined
  query.value = rosterStatus.value = rosterStudentId.value = ''
  unassignedOnly.value = false
  setRosterBatch('')
}

watch(() => router?.currentRoute.value.query.batchId, value => {
  const id = value === undefined ? '' : typeof value === 'string' && value ? value : null
  if (id === rosterBatch.value) return
  studentOrigin.value = undefined
  resetView('ELIGIBILITY')
  rosterBatch.value = id
}, { immediate: true })

function resetForm() {
  formMode.value = null
  selectedMember.value = null
  password.value = ''
}

function closeForm() {
  if (!saving.value) resetForm()
}

function openCreateMember() {
  Object.assign(memberForm, { username: '', displayName: '', externalId: '', phone: '', email: '', collegeId: '' })
  actionError.value = ''
  feedback.value = ''
  password.value = ''
  formMode.value = 'create-member'
}

function openEditMember(row: SchoolMember) {
  selectedMember.value = row
  Object.assign(memberForm, {
    username: row.username, displayName: row.display_name, externalId: row.external_id,
    phone: row.contact_phone ?? '', email: row.contact_email ?? '', collegeId: row.organization_id,
  })
  actionError.value = ''
  feedback.value = ''
  formMode.value = 'edit-member'
}

function openAccountAction(row: SchoolMember, mode: 'reset' | 'disable') {
  selectedMember.value = row
  password.value = ''
  actionError.value = ''
  feedback.value = ''
  formMode.value = mode
}

function openEligibility(member: SchoolMember | null = null) {
  if (saving.value || invalidBatch.value || closedBatch.value) return
  selectedMember.value = member
  Object.assign(eligibilityForm, { batchId: selectedBatch.value?.id ?? '', studentId: member?.membership_id ?? '', supervisorId: '', degreeType: '' })
  actionError.value = ''
  feedback.value = ''
  formMode.value = 'eligibility'
}

async function save<T>(message: string, write: () => Promise<T>, locate?: (result: T) => void) {
  if (saving.value) return
  const view = viewRevision
  const mode = formMode.value
  if (mode === 'create-member' || mode === 'reset') {
    actionError.value = newPasswordError(password.value)
    if (actionError.value) return
  }
  saving.value = true
  actionError.value = ''
  feedback.value = ''
  let result: T
  try {
    result = await write()
  } catch (error) {
    if (!activePage || view !== viewRevision) return
    const conflict = (error as {response?: {status?: number}})?.response?.status === 409
    actionError.value = conflict && mode === 'eligibility' ? '资格或批次已变更，请重新核对。' : errorText(error)
    if (conflict && (mode === 'edit-member' || mode === 'eligibility')) {
      resetForm()
      void loadAll()
    }
    return
  } finally {
    password.value = ''
    saving.value = false
  }
  if (!activePage) return
  // 成员与资格共用同一份名单，切换批次后只重读，不把旧操作的定位和提示带过去。
  if (view === viewRevision) {
    resetForm()
    locate?.(result)
    feedback.value = message
  }
  await loadAll()
}

function submitMember() {
  const membership_type = tab.value
  if (membership_type === 'ELIGIBILITY') return
  return save('成员已建立。', () => createMember({
    membership_type, username: memberForm.username.trim(), display_name: memberForm.displayName.trim(),
    external_id: memberForm.externalId.trim(), password: password.value,
    ...(changedCollege.value && { organization_id: memberForm.collegeId }),
  }, { idempotencyKey: crypto.randomUUID() }), created => {
    if (!created?.external_id) return
    unassignedOnly.value = false
    query.value = created.external_id
  })
}

function submitEdit() {
  const member = selectedMember.value
  if (!member) return
  return save('成员信息已更新。', () => updateMember(member.membership_id, {
    display_name: memberForm.displayName.trim(),
    contact_phone: memberForm.phone.trim() || null,
    contact_email: memberForm.email.trim() || null,
    expected_updated_at: member.updated_at,
    ...(changedCollege.value && { organization_id: memberForm.collegeId }),
  }))
}

function submitReset() {
  const member = selectedMember.value
  if (!member) return
  return save('密码已重置。', () => resetMemberPassword(member.membership_id, password.value, { idempotencyKey: crypto.randomUUID() }))
}

function changeMemberStatus(row: SchoolMember) {
  const change = row.is_active ? disableMember : enableMember
  return save('成员状态已更新。', () => change(row.membership_id, {idempotencyKey:crypto.randomUUID()}))
}

function submitEligibility() {
  if (!canSubmit.value) return
  const {batchId, studentId, supervisorId, degreeType} = eligibilityForm
  return save('送审资格已建立。', () => createEligibility(batchId, {
    student_membership_id: studentId, supervisor_membership_id: supervisorId || null,
    degree_type: degreeType.trim() || null,
  }, {idempotencyKey:crypto.randomUUID()}), created => {
    if (created?.review_batch_id !== batchId || created.student_membership_id !== studentId) return
    selectStudentRoster(studentId, batchId)
    query.value = created.student_no
  })
}

function changeEligibilityStatus(row: StudentEligibility) {
  const change = row.status === 'ELIGIBLE' ? suspendEligibility : resumeEligibility
  return save('资格状态已更新。', () => change(row.id, {idempotencyKey:crypto.randomUUID()}))
}

function batchName(id: string) {
  return batchById.value.get(id)?.name ?? '未知批次'
}

onMounted(loadAll)
</script>

<template>
  <PortalLayout :menu-items="portalMenus('school_reviewer', false)" active-path="/school/members" :context-label="'学校端 · ' + (authStore.user?.tenantCode ?? '本校')" :user-name="authStore.user?.displayName ?? '学校管理员'" :background-locked="Boolean(formMode)">
    <section class="members-page" ref="workspace">
      <header class="work-tools">
        <h1>成员与送审资格</h1>
        <input v-model="query" data-field="member-search" type="search" :placeholder="tab === 'ELIGIBILITY' ? '姓名、学号、导师或批次名称与代码' : '姓名、账号或成员编号'" aria-label="查找成员或资格" />
        <button type="button" data-action="reload-members" :disabled="loading || saving" @click="loadAll">刷新</button>
        <button v-if="tab!=='ELIGIBILITY'" class="primary" type="button" :disabled="loading || !!listError || saving" data-action="new-member" @click="openCreateMember">新增{{tab==='STUDENT'?'学生':'导师'}}</button>
        <button v-else-if="!invalidBatch && !closedBatch && (!rosterStudentId || allowAdd)" class="primary" type="button" data-action="new-eligibility" :disabled="saving || !allowAdd" @click="openEligibility(rosterStudent)">建立资格</button>
      </header>
      <div class="work-tabs" role="group" aria-label="成员与资格">
        <button type="button" data-action="tab-student" :aria-pressed="tab==='STUDENT'" @click="selectTab('STUDENT')">学生<b v-if="!loading && !listError">{{students.length}}</b></button>
        <button type="button" data-action="tab-supervisor" :aria-pressed="tab==='SUPERVISOR'" @click="selectTab('SUPERVISOR')">导师<b v-if="!loading && !listError">{{supervisors.length}}</b></button>
        <button type="button" data-action="tab-eligibility" :aria-pressed="tab==='ELIGIBILITY'" @click="selectTab('ELIGIBILITY')">送审资格<b v-if="!loading && !listError">{{eligibilities.length}}</b></button>
      </div>
      <p v-if="actionError && !formMode" class="work-note danger" role="alert">{{actionError}}</p>
      <p v-if="feedback" role="status" class="work-note success">{{feedback}}</p>
      <p v-if="loading" class="work-empty" role="status">正在加载成员与资格…</p>
      <div v-else-if="listError" class="work-note danger" role="alert"><p>{{ feedback ? '名单刷新失败，无需重复提交。' : '名单加载失败。' }}{{ listError }}</p><button type="button" @click="loadAll">重新加载名单</button></div>
      <template v-else>
        <div v-if="!invalidBatch" ref="filters" class="work-filters" tabindex="-1">
          <template v-if="tab === 'ELIGIBILITY'">
            <button v-if="studentOrigin" type="button" data-action="return-students" :disabled="saving" @click="selectTab('STUDENT')">返回学生名单</button>
            <span v-if="rosterStudentId" class="scope">{{ rosterStudent?.display_name }} · {{ rosterStudent?.external_id }}</span>
            <select :value="rosterBatch" data-roster-batch aria-label="按送审批次筛选" @change="setRosterBatch(($event.target as HTMLSelectElement).value)">
              <option value="">全部批次</option><option v-for="batch in batches" :key="batch.id" :value="batch.id">{{batch.name}} · {{batch.code}}</option>
            </select>
            <select v-model="rosterStatus" data-roster-status aria-label="资格状态">
              <option value="">全部状态</option><option value="ELIGIBLE">有效</option><option value="SUSPENDED">已暂停</option>
            </select>
            <span v-if="selectedBatch">{{ batchStatusLabels[selectedBatch.status] }}</span>
            <span>共 {{ total }} 条</span>
          </template>
          <template v-else>
            <span>共 {{ total }} 人</span>
            <label v-if="tab === 'STUDENT'">
              <input v-model="unassignedOnly" type="checkbox" data-field="unassigned" />
              仅看未分配开放批次的启用学生（{{ unassigned.length }}）
            </label>
            <span v-if="tab === 'STUDENT' && collegeState === 'error'" role="status">学院信息加载失败
              <button type="button" data-action="retry-colleges" :disabled="saving" @click="loadColleges">重新加载学院</button>
            </span>
          </template>
          <button v-if="query || unassignedOnly || rosterStatus || rosterBatch || rosterStudentId" type="button" data-clear-roster @click="clearFilters">清除筛选</button>
          <div v-if="pages > 1" class="pager">
            <button type="button" :disabled="page <= 1" aria-label="上一页" @click="page--"><ArrowLeft /></button>
            <select aria-label="名单页码" v-model.number="page">
              <option v-for="n in pages" :key="n" :value="n">{{ n }} / {{ pages }}</option>
            </select>
            <button type="button" :disabled="page >= pages" aria-label="下一页" @click="page++"><ArrowRight /></button>
          </div>
        </div>
        <template v-if="tab !== 'ELIGIBILITY'">
          <p v-if="visibleMembers.length === 0" class="work-empty">{{ query || unassignedOnly ? '没有符合条件的成员' : '暂无成员' }}</p>
          <div v-else class="people" :class="{supervisors:tab==='SUPERVISOR'}">
          <div class="work-columns"><span>姓名 / 成员编号</span><span>{{tab==='STUDENT' ? '账号 / 所属学院' : '账号'}}</span><span v-if="tab==='STUDENT'">开放批次</span><span>状态</span><span>操作</span></div>
          <ul class="rows">
            <li v-for="row in visibleMembers.slice(pageStart, pageStart + pageSize)" :key="row.membership_id" class="work-row" :data-member-id="row.membership_id">
              <div><strong>{{ row.display_name }}</strong><small>{{row.external_id}}</small></div>
              <span data-label="账号">{{ row.username }}
                <small v-if="tab === 'STUDENT' && collegeState === 'ready'" data-label="所属学院">
                  {{ collegeById.get(row.organization_id)?.name ?? '原学院未启用' }}
                </small>
              </span>
              <div v-if="tab==='STUDENT'" data-label="开放批次">
                {{ assignmentLabel(row.membership_id) }}
                <button v-if="index.studentBatches.has(row.membership_id)" type="button" class="student-seats"
                  data-action="member-eligibilities" :disabled="saving" @click="showStudentRoster(row)">
                  查看 {{ index.studentBatches.get(row.membership_id)?.size }} 条资格
                </button>
              </div>
              <span class="work-badge" :class="{active:active(row)}">{{ active(row) ? '启用' : '停用' }}</span>
              <div class="work-actions">
                <button v-if="tab === 'STUDENT' && active(row) && availableBatches.some(b => canAssign(row.membership_id, b))"
                  type="button" data-action="assign-member" :disabled="saving" @click="openEligibility(row)">分配批次</button>
                <button type="button" data-action="edit-member" :disabled="saving" @click="openEditMember(row)">编辑</button>
                <button v-if="row.is_active" type="button" class="caution" data-action="disable-member" :disabled="saving" @click="openAccountAction(row,'disable')">停用</button>
                <button v-else type="button" data-action="enable-member" :disabled="saving" @click="changeMemberStatus(row)">启用</button>
                <button type="button" data-action="reset-member" :disabled="saving" @click="openAccountAction(row,'reset')">重置密码</button>
              </div>
            </li>
          </ul></div>
        </template>
        <div v-else-if="invalidBatch" class="work-note danger" role="alert">
          未找到可查看的批次，请核对链接。
          <button type="button" data-clear-roster @click="setRosterBatch('')">查看全部批次</button>
        </div>
        <template v-else>
          <p v-if="!closedBatch && !availableBatches.length" class="work-note">当前没有可建立资格的批次。</p>
          <p v-if="!roster.length" class="work-empty">{{eligibilities.length?'没有符合条件的资格':'暂无送审资格。'}}</p>
          <div v-else class="roster">
            <div class="work-columns"><span>学生 / 学号</span><span>批次</span><span>导师</span><span>学位类型</span><span>资格 / 批次状态</span><span>操作</span></div>
            <ul class="rows">
              <li v-for="row in roster.slice(pageStart, pageStart + pageSize)" :key="row.id" class="work-row">
                <div><strong>{{row.student_name}}</strong><small>{{row.student_no}}</small></div>
                <span data-label="批次">{{batchName(row.review_batch_id)}}
                  <small>{{batchById.get(row.review_batch_id)?.code}}</small>
                  <small v-if="overlapsOpenBatch(row.review_batch_id, row.student_membership_id)" class="overlap">
                    本批暂不能开放，学生仍在{{assignmentLabel(row.student_membership_id)}}
                  </small>
                </span>
                <span data-label="导师">{{row.supervisor_name || '未指定导师'}}</span>
                <span data-label="学位类型">{{row.degree_type || '未填学位类型'}}</span>
                <span class="work-badge seat-status" :class="{active:row.status==='ELIGIBLE' && batchById.get(row.review_batch_id)?.status==='OPEN'}">
                  {{row.status==='ELIGIBLE'?'资格有效':'资格已暂停'}}
                  <small>{{batchStatus(row.review_batch_id)}}</small>
                </span>
                <div class="work-actions"><button :class="{caution:row.status==='ELIGIBLE'}" type="button" :disabled="saving" @click="changeEligibilityStatus(row)">{{ row.status === 'ELIGIBLE' ? '暂停资格' : '恢复资格' }}</button></div>
              </li>
            </ul>
          </div>
        </template>
      </template>
    </section>
    <template #modal>
      <div v-if="formMode" class="dialog-backdrop" @click.self="closeForm">
        <section ref="modal" class="form-dialog" @keydown.esc="closeForm" role="dialog" aria-modal="true" aria-label="成员与资格操作">
          <h2>{{ formMode === 'create-member' ? '新增成员' : formMode === 'edit-member' ? '编辑成员' : formMode === 'reset' ? '重置密码' : formMode === 'disable' ? '停用账号' : '建立送审资格' }}</h2>
          <div v-if="formMode === 'disable' && selectedMember" id="disable-target" class="reset-target">
            <strong>{{ authStore.user?.tenantCode || '本校' }} · {{ selectedMember.display_name }}（{{ selectedMember.username }}）</strong>
            <p>停用后，该账号在所有设备上的登录将失效，也不能再次登录。论文和送审资格记录保留，可在名单中重新启用。</p>
          </div>
          <div v-if="formMode === 'reset' && selectedMember" id="reset-target" class="reset-target">
            <strong>{{ authStore.user?.tenantCode || '本校' }} · {{ selectedMember.display_name }}（{{ selectedMember.username }}）</strong>
            <p>请先核实成员身份。重置后，该成员在所有设备上的登录将失效，需使用新密码重新登录。</p>
          </div>
          <template v-if="formMode === 'create-member'">
            <label>用户名<input v-model="memberForm.username" data-field="member-username" autocomplete="off"></label>
            <label>姓名<input v-model="memberForm.displayName" data-field="member-name"></label>
            <label>成员编号<input v-model="memberForm.externalId" data-field="member-id"></label>
          </template>
          <template v-if="formMode === 'edit-member'">
            <p>{{ memberForm.username }} · {{ memberForm.externalId }}</p>
            <label>姓名<input v-model="memberForm.displayName" data-field="member-name"></label>
            <label>电话<input v-model="memberForm.phone" data-field="member-phone"></label>
            <label>邮箱<input v-model="memberForm.email" data-field="member-email"></label>
          </template>
          <template v-if="tab === 'STUDENT' && (formMode === 'create-member' || formMode === 'edit-member')">
            <label v-if="collegeState === 'ready' && colleges.length">所属学院
              <select v-model="memberForm.collegeId" data-field="member-college" :disabled="saving">
                <option v-if="selectedMember && !collegeById.has(selectedMember.organization_id)" :value="selectedMember.organization_id">保留当前归属（原学院未启用）</option>
                <option v-for="college in colleges" :key="college.id" :value="!selectedMember && college.is_root ? '' : college.id">
                  {{ college.name }} · {{ college.external_id }}{{ college.is_root ? '（默认）' : '' }}
                </option>
              </select>
            </label>
            <p v-else class="college-note" role="status">
              {{ collegeState === 'loading' ? '学院加载中' : collegeState === 'error' ? '学院加载失败' : '暂无启用学院' }}，{{ selectedMember ? '保存时保留当前归属' : '新增时使用学校默认归属' }}。
              <button v-if="collegeState === 'error'" type="button" data-action="retry-colleges" :disabled="saving" @click="loadColleges">重新加载学院</button>
            </p>
            <p v-if="selectedMember && changedCollege" class="overlap" role="status">保存后，已有送审论文将按新学院统计。</p>
          </template>
          <template v-if="formMode === 'eligibility'">
            <label>批次
              <span class="batch-choice">
                <span aria-hidden="true">
                  <template v-if="formBatch">
                    <strong>{{ formBatch.name }}</strong>
                    <small>{{ batchStatusLabels[formBatch.status] }} · {{ formBatch.code }}</small>
                  </template>
                  <template v-else>请选择</template>
                </span>
                <ArrowDown aria-hidden="true" />
                <select v-model="eligibilityForm.batchId" data-field="eligibility-batch" required :disabled="saving">
                  <option value="">请选择</option>
                  <option v-for="row in batchOptions" :key="row.id" :value="row.id">{{ batchStatusLabels[row.status] }} · {{ row.code }} · {{ row.name }}</option>
                </select>
              </span>
            </label>
            <label>学生<select v-model="eligibilityForm.studentId" data-field="eligibility-student" :disabled="saving || !!selectedMember"><option value="">请选择</option><option v-for="row in studentOptions" :key="row.membership_id" :value="row.membership_id">{{ row.display_name }} · {{ row.external_id }}</option></select></label>
            <p v-if="!studentOptions.length" class="work-note">该批次没有可新增的学生。暂停的资格可在名单中恢复。</p>
            <p v-if="overlapsOpenBatch(eligibilityForm.batchId, eligibilityForm.studentId)" class="overlap" role="status">
              学生仍在{{assignmentLabel(eligibilityForm.studentId)}}。可以预分配，但原批次关闭新增前，本批不能开放。暂停资格不会解除占用。
            </p>
            <label>导师（选填）<select v-model="eligibilityForm.supervisorId" data-field="eligibility-supervisor"><option value="">未指定</option><option v-for="row in activeSupervisors" :key="row.membership_id" :value="row.membership_id">{{ row.display_name }} · {{ row.external_id }}</option></select></label>
            <label>学位类型（选填）<input v-model="eligibilityForm.degreeType" data-field="degree-type"></label>
          </template>
          <label v-if="formMode === 'create-member' || formMode === 'reset'">
            {{ formMode === 'reset' ? '新密码' : '密码' }}（12 至 128 个字符）
            <input v-model="password" data-field="password" type="password" autocomplete="new-password" minlength="12"
              :aria-describedby="formMode === 'reset' ? 'reset-target' : undefined">
          </label>
          <p v-if="actionError" class="work-note danger" role="alert">{{ actionError }}</p>
          <div class="actions">
            <button type="button" :disabled="saving" @click="closeForm">取消</button>
            <button v-if="formMode === 'disable' && selectedMember" type="button" data-action="confirm-disable" :disabled="saving" @click="changeMemberStatus(selectedMember)">停用账号</button>
            <button v-else-if="formMode === 'create-member'" type="button" data-action="submit-member" :disabled="saving" @click="submitMember">建立成员</button>
            <button v-else-if="formMode === 'edit-member'" type="button" data-action="submit-edit" :disabled="saving" @click="submitEdit">保存信息</button>
            <button v-else-if="formMode === 'reset'" type="button" data-action="submit-reset" :disabled="saving" @click="submitReset">确认重置</button>
            <button v-else type="button" data-action="submit-eligibility" :disabled="saving || !canSubmit" @click="submitEligibility">{{ formBatch?.status === 'DRAFT' ? '预分配资格' : '建立资格' }}</button>
          </div>
        </section>
      </div>
    </template>
  </PortalLayout>
</template>

<style scoped>
.members-page { display:grid; grid-template-columns:minmax(0,1fr); gap:1rem; min-width:0; max-width:100%; font-variant-numeric:tabular-nums; }
.people { --columns:1fr 1fr 1.4fr 5rem minmax(16rem,1.45fr); }
.people.supervisors { --columns:1fr 1fr 5rem minmax(13rem,1fr); }
.roster { --columns:1fr 1.6fr 1fr 1fr 6.5rem 6rem; }
.work-badge.seat-status { min-width:5.5rem; text-align:center; }
.seat-status small { margin:0; color:inherit; font-size:.75rem; font-weight:400; }

/* 筛选与翻页吸附在名单上方 */
.work-filters { position:sticky; z-index:1; top:0; padding-block:.35rem; background:var(--color-bg); }
.work-filters label, .pager { display:flex; align-items:center; gap:.45rem; }
.work-filters label { cursor:pointer; }
.work-filters input { accent-color:var(--color-primary); }
.work-filters button { min-height:2rem; color:var(--color-primary); font-weight:550; cursor:pointer; }
.work-filters button:enabled:hover { color:var(--color-primary-active); text-decoration:underline; text-underline-offset:.25em; }
.scope { color:var(--color-text-strong); font-weight:600; }
.pager { margin-left:auto; }
.pager button { display:grid; place-items:center; width:2rem; height:2rem; border:1px solid var(--color-border-strong); border-radius:var(--radius-sm); transition:border-color var(--duration-fast); }
.pager button:enabled:hover { border-color:var(--color-border-hover); }
.pager svg { width:1rem; height:1rem; }
.pager select { height:2rem; padding:0 .45rem; }
.student-seats { display:block; margin-top:.125rem; color:var(--color-primary); font-size:.8125rem; cursor:pointer; }
.student-seats:hover { text-decoration:underline; text-underline-offset:.25em; }
.overlap { color:var(--color-warning); font-size:.8125rem; line-height:1.6; }
.work-row small.overlap { color:var(--color-warning); }
button:disabled { opacity:.55; cursor:not-allowed; }

/* 成员与资格表单 */
.dialog-backdrop { position:fixed; z-index:30; inset:0; display:grid; grid-template-columns:minmax(0,1fr); place-items:center; padding:1rem; background:var(--color-overlay); }
.form-dialog { display:grid; grid-template-columns:minmax(0,1fr); gap:.875rem; width:min(32rem,100%); max-height:90dvh; overflow:auto; padding:1.25rem 1.5rem; border:1px solid var(--color-border); border-radius:var(--radius-md); background:var(--color-bg); box-shadow:var(--shadow-lg); color:var(--color-text-body); font-size:.875rem; font-variant-numeric:tabular-nums; }
.form-dialog h2 { margin:0; color:var(--color-text-strong); font-size:1.125rem; font-weight:600; }
.form-dialog label { display:grid; gap:.375rem; min-width:0; max-width:100%; color:var(--color-text-primary); font-size:.8125rem; font-weight:550; overflow-wrap:anywhere; }
.form-dialog :is(input,label > select) { min-width:0; max-width:100%; min-height:var(--control-height); padding:.375rem .75rem; border:1px solid var(--color-border-strong); border-radius:var(--radius-sm); background:var(--color-bg); color:var(--color-text-primary); font-size:.875rem; font-weight:400; transition:border-color var(--duration-fast); }
.form-dialog :is(input,label > select):enabled:hover { border-color:var(--color-border-hover); }
.form-dialog :is(input,label > select):focus-visible { border-color:var(--color-focus); outline-offset:0; }
.form-dialog :is(input,label > select):disabled { background:var(--color-fill); color:var(--color-text-secondary); opacity:1; }
.college-note { margin:0; color:var(--color-text-secondary); }
.college-note button { color:var(--color-primary); text-decoration:underline; text-underline-offset:.2em; cursor:pointer; }
/* 保留原生选择器，所选批次名称可换行，代码在下一行 */
.batch-choice { position:relative; display:grid; grid-template-columns:minmax(0,1fr) 1rem; gap:.5rem; align-items:center; min-height:var(--control-height); padding:.375rem .75rem; border:1px solid var(--color-border-strong); border-radius:var(--radius-sm); font-size:.875rem; font-weight:400; transition:border-color var(--duration-fast); }
.batch-choice:hover { border-color:var(--color-border-hover); }
.batch-choice:focus-within { border-color:var(--color-focus); outline:2px solid var(--color-focus); }
.batch-choice select { position:absolute; inset:0; width:100%; height:100%; opacity:0; cursor:pointer; }
.batch-choice svg { color:var(--color-text-tertiary); }
.batch-choice strong { color:var(--color-text-primary); font-weight:550; }
.batch-choice small { display:block; margin-top:.125rem; color:var(--color-text-secondary); font-size:.8125rem; }
.reset-target { padding:.75rem 1rem; border:1px solid var(--color-border); border-radius:var(--radius-sm); background:var(--color-surface-header); overflow-wrap:anywhere; }
.reset-target strong { color:var(--color-text-strong); font-weight:600; }
.reset-target p { margin:.375rem 0 0; line-height:1.65; }
.actions { display:flex; flex-wrap:wrap; justify-content:flex-end; gap:.625rem; margin-top:.25rem; }
.actions button { min-height:2.5rem; padding:0 1rem; border:1px solid var(--color-border-strong); border-radius:var(--radius-sm); background:var(--color-bg); color:var(--color-text-body); font-weight:550; cursor:pointer; transition:background-color var(--duration-fast),border-color var(--duration-fast); }
.actions button:enabled:hover { border-color:var(--color-border-hover); background:var(--color-surface-hover); }
.actions button:last-child { border-color:var(--color-primary); background:var(--color-primary); color:var(--color-text-inverse); }
.actions button:last-child:enabled:hover { border-color:var(--color-primary-hover); background:var(--color-primary-hover); }
.actions button[data-action=confirm-disable] { border-color:var(--color-danger); background:var(--color-danger); }
.actions button[data-action=confirm-disable]:enabled:hover { border-color:var(--color-danger-hover); background:var(--color-danger-hover); }
@media(max-width:900px) {
  .rows .work-row:first-child { border-top:1px solid var(--color-border); }
  .work-filters button, .pager :is(button,select) { min-height:2.5rem; }
  .pager button { width:2.5rem; }
  .student-seats { min-height:2.5rem; }
  .roster [data-label] small:not(.overlap) { margin-left:5rem; }
}
@media(max-width:640px) {
  .form-dialog { padding:1rem; }
  .form-dialog :is(input,label > select), .batch-choice { min-height:var(--control-height-touch); font-size:1rem; }
  .actions button { flex:1; }
}
</style>
