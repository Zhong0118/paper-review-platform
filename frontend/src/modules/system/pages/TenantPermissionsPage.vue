<script setup lang="ts">
import OfficialCatalogImport from '@/components/app/OfficialCatalogImport.vue'
import InstitutionSelector from '@/components/app/InstitutionSelector.vue'
import type { InstitutionOption } from '@/api/catalogs'
import { isUnconfirmedWrite } from '@/api/errors'
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue'
import {
  createReviewer, createTenant, disableReviewer, enableReviewer, listReviewers, listTenants,
  resetReviewerPassword, resumeTenant, suspendTenant, listTenantColleges, createTenantCollege,
  type SchoolReviewer, type TenantSummary, type TenantCollege,
} from '@/api/systemOperations'
import BlindRail from '@/components/app/BlindRail.vue'
import PageHeader from '@/components/app/PageHeader.vue'
import PortalLayout from '@/layouts/PortalLayout.vue'
import { portalMenus } from '@/router/menus'
import { useAuthStore } from '@/stores/auth'
import { newPasswordError } from '@/modules/auth/newPassword'

const demoEnabled = import.meta.env.VITE_DEMO_MODE === 'true'
const authStore = useAuthStore()
const rows = ref<TenantSummary[]>([])
const reviewers = ref<SchoolReviewer[]>([])
const colleges = ref<TenantCollege[]>([])
const collegeView = ref(false)
const selectedId = ref<string | null>(null)
const search = ref('')
const state = ref('')
const catalogOpen = ref(false)
const filtered = computed(() => {
  const q = search.value.trim().toLowerCase()
  return rows.value.filter(row => (!state.value || state.value === row.status) &&
    [row.name, row.code, row.root_organization.name].join(' ').toLowerCase().includes(q))
})
const selected = computed(() => filtered.value.find(row => row.id === selectedId.value))
const tenantList = ref<HTMLElement>()
const detailHeading = ref<HTMLElement>()
const enabledCount = computed(() => reviewers.value.filter(isEnabled).length)
watch([search, state], () => {
  if (selected.value || !selectedId.value) return
  detailGeneration++
  selectedId.value = null
  reviewers.value = []
  colleges.value = []
  detailLoading.value = false
  actionError.value = feedback.value = ''
  closeForm()
}, { flush: 'sync' })
const loading = ref(!demoEnabled)
const detailLoading = ref(false)
const saving = ref(false)
const reviewerLocked = computed(() => saving.value || selected.value?.status !== 'ACTIVE')
const listError = ref('')
const detailError = ref('')
const actionError = ref('')
const feedback = ref('')
const titles = { tenant: '新增学校', reviewer: '新增管理员', college: '新增学院', reset: '重置密码', suspend: '暂停学校', disable: '停用管理员' }
const formMode = ref<keyof typeof titles | null>(null)
const resetTarget = ref<SchoolReviewer | null>(null)
const dialog = ref<HTMLElement>()
let opener: HTMLElement | null = null
watch(formMode, mode => {
  if (mode) {
    // 暂停与停用没有输入框，焦点落在「取消」
    dialog.value?.querySelector<HTMLElement>('input,button')?.focus()
  } else {
    opener?.focus()
    opener = null
  }
}, { flush: 'post' })
const password = ref('')
const institution = ref<InstitutionOption|null>(null)
const tenantForm = reactive({ orgId: '', orgName: '', username: '', reviewerName: '', reviewerId: '' })
const reviewerForm = reactive({ username: '', displayName: '', externalId: '' })
const collegeForm = reactive({ externalId: '', name: '' })
let collegeAttempt: { external_id: string; name: string; options: ReturnType<typeof writeOptions> } | null = null
let detailGeneration = 0
const demoRows = [
  { code: 'HYU', name: '海岳大学', status: '正常', admins: 3 },
  { code: 'DJUT', name: '东江理工大学', status: '试用', admins: 2 },
]

function writeOptions() {
  return { idempotencyKey: crypto.randomUUID(), handlesConflict: true }
}

function errorText(error: unknown) {
  const response = (error as { response?: { status?: number; data?: { message?: string } } })?.response
  if (response?.status === 409) return response.data?.message || '数据已变更，请刷新后重试。'
  return error instanceof Error ? error.message : '操作未完成，请重试。'
}

async function loadTenants() {
  if (demoEnabled) return
  detailGeneration += 1
  detailLoading.value = false
  detailError.value = ''
  loading.value = true
  listError.value = ''
  rows.value = []
  colleges.value = []
  try {
    rows.value = await listTenants()
    if (!selected.value) {
      detailGeneration += 1
      selectedId.value = null
      reviewers.value = []
    } else void loadDetail()
  } catch (error) {
    listError.value = errorText(error)
    detailGeneration += 1
    reviewers.value = []
  } finally {
    loading.value = false
  }
}

async function loadDetail() {
  const school = selected.value
  if (!school) return
  const tenantId = school.id
  if (school.status !== 'ACTIVE') collegeView.value = false
  const generation = ++detailGeneration
  const isCurrent = () => generation === detailGeneration && selectedId.value === tenantId
  detailLoading.value = true
  detailError.value = ''
  reviewers.value = []
  colleges.value = []
  try {
    if (collegeView.value) {
      const loaded = await listTenantColleges(tenantId)
      if (isCurrent()) colleges.value = loaded
    } else {
      const loaded = await listReviewers(tenantId)
      if (isCurrent()) reviewers.value = loaded
    }
  } catch (error) {
    if (isCurrent()) detailError.value = errorText(error)
  } finally {
    if (isCurrent()) detailLoading.value = false
  }
}

function isEnabled(row: SchoolReviewer) {
  return row.is_active && row.status === 'ACTIVE'
}

function canToggleReviewer(row: SchoolReviewer) {
  if (reviewerLocked.value) return false
  return isEnabled(row) ? enabledCount.value > 1 : !row.is_active && row.status === 'DISABLED'
}

function selectTenant(id: string, showColleges = false) {
  if (saving.value || formMode.value) return
  collegeView.value = showColleges
  selectedId.value = id
  actionError.value = ''
  feedback.value = ''
  void loadDetail()
  void nextTick(focusDetail)
}

function focusDetail() {
  tenantList.value?.querySelector('button[aria-pressed="true"]')?.scrollIntoView?.({ block:'nearest' })
  detailHeading.value?.focus()
}

function returnToTenants() {
  tenantList.value?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')?.focus()
}

function closeForm() {
  if (saving.value) return
  formMode.value = null
  resetTarget.value = null
  password.value = ''
  actionError.value = ''
}

function selectInstitution(school: InstitutionOption | null) {
  if (saving.value) return
  if (!school || (institution.value && institution.value.code !== school.code)) {
    Object.assign(tenantForm, { orgId: '', orgName: '', username: '', reviewerName: '', reviewerId: '' })
    password.value = ''
  }
  institution.value = school
  actionError.value = ''
}

function openForm(mode: keyof typeof titles, target: SchoolReviewer | null = null) {
  opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
  password.value = ''
  actionError.value = ''
  feedback.value = ''
  if (mode === 'reviewer') Object.assign(reviewerForm, { username: '', displayName: '', externalId: '' })
  if (mode === 'college') {
    collegeForm.name = collegeForm.externalId = ''
    collegeAttempt = null
  }
  resetTarget.value = target
  if (mode === 'tenant') selectInstitution(null)
  formMode.value = mode
}

async function save(write: () => Promise<string>, refresh = loadTenants) {
  if (saving.value) return
  if (formMode.value === 'tenant' || formMode.value === 'reviewer' || formMode.value === 'reset') {
    actionError.value = newPasswordError(password.value)
    if (actionError.value) return
  }
  saving.value = true
  actionError.value = feedback.value = ''
  try {
    feedback.value = await write()
    formMode.value = null
    resetTarget.value = null
  } catch (error) {
    actionError.value = errorText(error)
    if (formMode.value === 'college' && isUnconfirmedWrite(error)) {
      actionError.value += ' · 新增结果待确认，请保留原名称和编号重试，或取消后刷新学院列表。'
    }
    return
  } finally {
    password.value = ''
    saving.value = false
  }
  await refresh()
  await nextTick(focusDetail)
}

function submitTenant() {
  const school = institution.value
  if (!school) { actionError.value='请先选择官方院校。'; return }
  const username = tenantForm.username.trim().toLowerCase()
  return save(async () => {
    const created = await createTenant({
      code: school.code,
      institution_code: school.code, name: school.name,
      organization: { external_id: tenantForm.orgId.trim(), name: tenantForm.orgName.trim() },
      reviewer: {
        username, display_name: tenantForm.reviewerName.trim(),
        external_id: tenantForm.reviewerId.trim(), password: password.value,
      },
    }, writeOptions())
    search.value = state.value = ''
    collegeView.value = false
    selectedId.value = created.id
    return `${school.name} · 学校已建立 · 首位管理员 ${username}`
  })
}

function submitCollege() {
  const school = selected.value
  if (!school || school.status !== 'ACTIVE' || saving.value) return
  const body = { external_id: collegeForm.externalId.trim(), name: collegeForm.name.trim() }
  if (!body.name || !body.external_id) {
    actionError.value = '请填写学院名称和编号。'
    return
  }
  if (collegeAttempt?.external_id !== body.external_id || collegeAttempt.name !== body.name) {
    collegeAttempt = { ...body, options: writeOptions() }
  }
  const { options } = collegeAttempt
  return save(async () => {
    const created = await createTenantCollege(school.id, body, { ...options, handlesUnconfirmedWrite:true })
    return `${school.name} · 已新增学院 ${created.name}（${created.external_id}）`
  }, loadDetail)
}

function submitReviewer() {
  const school = selected.value
  if (!school || reviewerLocked.value) return
  return save(async () => {
    const created = await createReviewer(school.id, {
      username: reviewerForm.username.trim(), display_name: reviewerForm.displayName.trim(),
      external_id: reviewerForm.externalId.trim(), password: password.value,
    }, writeOptions())
    return `${school.name} · ${created.username} · 管理员已建立。`
  })
}

function submitReset() {
  const school = selected.value
  const target = resetTarget.value
  if (!school || !target || reviewerLocked.value) return
  return save(async () => {
    await resetReviewerPassword(school.id, target.user_id, password.value, writeOptions())
    return `${school.name} · ${target.username} · 密码已重置。`
  }, loadDetail)
}

function changeTenantStatus(action: 'SUSPEND' | 'RESUME') {
  const school = selected.value
  if (!school?.allowed_actions.includes(action)) return
  return save(async () => {
    const options = writeOptions()
    if (action === 'SUSPEND') await suspendTenant(school.id, options)
    else await resumeTenant(school.id, options)
    return school.name + (action === 'SUSPEND' ? ' · 学校已暂停。' : ' · 学校已恢复。')
  })
}

function changeReviewerStatus(row: SchoolReviewer) {
  const school = selected.value
  if (!school || !canToggleReviewer(row)) return
  return save(async () => {
    const options = writeOptions()
    if (row.is_active) await disableReviewer(school.id, row.user_id, options)
    else await enableReviewer(school.id, row.user_id, options)
    return `${school.name} · ${row.username} · 已${row.is_active ? '停用' : '启用'}`
  })
}

onMounted(loadTenants)
</script>

<template>
  <PortalLayout :menu-items="portalMenus('system_admin', demoEnabled)" active-path="/system/tenants" context-label="系统管理端" :user-name="authStore.user?.displayName ?? '系统管理员'" :background-locked="Boolean(formMode)">
    <section class="tenant-page">
      <PageHeader v-if="demoEnabled" eyebrow="PAGE-017 · TENANT & RBAC" title="租户与权限" description="建立学校及首个管理员，维护学校状态与管理员账号。" />
      <BlindRail v-if="demoEnabled" audience="学校与管理员账号元数据" hidden-from="论文正文、学生材料和评审内容" stage="组织隔离 · RBAC" />
      <section v-if="demoEnabled" class="tenant-list">
        <article v-for="item in demoRows" :key="item.code"><strong>{{ item.name }}</strong><code>{{ item.code }}</code><span>{{ item.status }}</span><span>{{ item.admins }} 名管理员</span></article>
      </section>
      <template v-else>
        <header class="work-tools">
          <h1>租户与权限</h1>
          <input type="search" v-model="search" aria-label="搜索学校" placeholder="学校、代码或根组织" :disabled="saving" />
          <select v-model="state" aria-label="学校状态" :disabled="saving"><option value="">全部状态</option><option value="ACTIVE">正常</option><option value="SUSPENDED">已暂停</option></select>
          <button type="button" data-action="reload-tenants" :disabled="loading || saving" @click="loadTenants">刷新</button>
          <button type="button" aria-controls="official-catalog" :aria-expanded="catalogOpen" @click="catalogOpen = !catalogOpen">官方目录</button>
          <button type="button" data-action="new-tenant" class="primary" :disabled="loading || saving" @click="openForm('tenant')">新增学校</button>
        </header>
        <OfficialCatalogImport v-show="catalogOpen" id="official-catalog" />
        <p v-if="feedback" role="status" class="feedback work-note success">{{ feedback }}</p>
        <p v-if="loading" role="status" class="work-empty">正在加载学校租户…</p>
        <p v-else-if="listError" role="alert" class="work-note danger">{{ feedback ? '学校列表刷新失败，无需重复提交。' : '' }}{{ listError }}
          <button type="button" @click="loadTenants">重新加载学校</button>
        </p>
        <p v-else-if="rows.length === 0" class="empty">尚无学校租户，可建立首个学校。若还没有院校数据，请先从「官方目录」导入。</p>
        <p v-else-if="!filtered.length" class="work-empty">未找到符合条件的学校</p>
        <section v-else ref="tenantList" class="tenant-list" aria-label="学校租户">
          <div class="work-columns"><span>学校 / 代码</span><span>根组织</span><span>启用管理员</span><span>学校状态</span><span>操作</span></div>
          <article v-for="item in filtered" :key="item.id" class="work-row" :class="{ selected: selectedId === item.id }">
            <div><strong>{{ item.name }}</strong><small class="code">{{ item.code }}</small></div>
            <span data-label="根组织">{{ item.root_organization.name }}</span>
            <span data-label="启用管理员">{{ item.reviewer_count ? `${item.reviewer_count} 名` : '暂无启用账号' }}</span>
            <span class="work-badge" :class="{active:item.status === 'ACTIVE'}">{{ item.status === 'ACTIVE' ? '正常' : '已暂停' }}</span>
            <div class="work-actions" role="group" :aria-label="item.name">
              <button type="button" data-action="select-tenant" :disabled="saving" :aria-pressed="selectedId===item.id && !collegeView" @click="selectTenant(item.id)">管理员</button>
              <button v-if="item.status === 'ACTIVE'" type="button" data-action="select-colleges" :disabled="saving"
                :aria-pressed="selectedId===item.id && collegeView" @click="selectTenant(item.id, true)">学院</button>
            </div>
          </article>
        </section>
        <section v-if="selected" class="reviewer-panel">
          <header class="work-tools">
            <h2 ref="detailHeading" tabindex="-1">{{ selected.name }} · {{ collegeView ? '学院' : '学校管理员' }}</h2>
            <button type="button" data-action="return-tenants" :disabled="saving" @click="returnToTenants">返回学校列表</button>
            <button v-if="selected.allowed_actions.includes('SUSPEND')" class="danger" type="button" data-action="suspend-tenant" :disabled="saving" @click="openForm('suspend')">暂停学校</button>
            <button v-if="selected.allowed_actions.includes('RESUME')" type="button" class="primary" data-action="resume-tenant" :disabled="saving" @click="changeTenantStatus('RESUME')">恢复学校</button>
            <button v-if="collegeView" type="button" class="primary" data-action="new-college" :disabled="saving || detailLoading || !!detailError" @click="openForm('college')">新增学院</button>
            <button v-else type="button" :class="{ primary: selected.status === 'ACTIVE' }" data-action="new-reviewer" :disabled="reviewerLocked" @click="openForm('reviewer')">新增管理员</button>
          </header>
          <p v-if="selected.status === 'SUSPENDED'" class="account-note work-note warning">学校已暂停，本校账号暂时无法登录。恢复学校后可管理账号，已停用的账号仍需单独启用。</p>
          <p v-if="detailLoading" class="work-empty" role="status">正在加载{{ collegeView ? '学院' : '管理员' }}…</p>
          <p v-else-if="detailError" class="work-note danger" role="alert">
            <template v-if="feedback">{{ collegeView ? '学院列表' : '管理员名单' }}刷新失败，无需重复提交。</template>
            {{ detailError }} <button type="button" @click="detailHeading?.focus(); loadDetail()">重试</button>
          </p>
          <div v-else-if="collegeView" class="college-list">
            <p v-if="!colleges.length" class="empty">暂无启用的学院</p>
            <ul v-else aria-label="已启用学院">
              <li v-for="item in colleges" :key="item.id" class="work-row">
                <div><strong>{{ item.name }}</strong> <span v-if="item.is_root" class="work-badge">根组织</span></div>
                <span>学院编号 <span class="code">{{ item.external_id }}</span></span>
              </li>
            </ul>
          </div>
          <p v-else-if="reviewers.length === 0" class="empty">尚无管理员。<template v-if="selected.status === 'ACTIVE'">点击「新增管理员」开通首个账号。</template></p>
          <div v-else class="reviewer-list">
            <div class="work-columns"><span>姓名</span><span>用户名</span><span>管理员编号</span><span>账号状态</span><span>操作</span></div>
            <ul>
              <li v-for="reviewer in reviewers" :key="reviewer.user_id" class="work-row">
                <strong>{{ reviewer.display_name }}</strong>
                <span data-label="用户名">{{ reviewer.username }}</span>
                <span data-label="管理员编号"><span class="code">{{ reviewer.external_id }}</span></span>
                <span class="work-badge" :class="{ active:isEnabled(reviewer) }">{{ isEnabled(reviewer) ? '启用' : '停用' }}</span>
                <div class="work-actions" role="group" :aria-label="reviewer.display_name + ' · ' + reviewer.username">
                  <button type="button" data-action="reset-reviewer" :disabled="reviewerLocked" @click="openForm('reset', reviewer)">重置密码</button>
                  <button v-if="isEnabled(reviewer)" type="button" class="caution" data-action="disable-reviewer" :disabled="!canToggleReviewer(reviewer)" :aria-describedby="selected.status === 'ACTIVE' && enabledCount === 1 ? 'last-reviewer' : undefined" @click="openForm('disable',reviewer)">停用</button>
                  <button v-else type="button" data-action="enable-reviewer" :disabled="!canToggleReviewer(reviewer)" @click="changeReviewerStatus(reviewer)">启用</button>
                </div>
                <small v-if="selected.status === 'ACTIVE' && isEnabled(reviewer) && enabledCount === 1" id="last-reviewer">至少保留一名启用管理员，请先新增或启用其他管理员。</small>
              </li>
            </ul>
          </div>
        </section>
        <p v-if="actionError && !formMode" class="work-note danger" role="alert">{{ actionError }}</p>
      </template>
    </section>
    <template #modal>
      <div v-if="formMode" class="dialog-backdrop" @click.self="closeForm">
        <section ref="dialog" class="form-dialog" role="dialog" aria-modal="true" :aria-label="titles[formMode]" @keydown.esc="closeForm">
          <h2>{{ titles[formMode] }}</h2>
          <div v-if="formMode !== 'tenant'" class="target">
            <p v-if="resetTarget"><strong>{{ resetTarget.display_name }}</strong>（{{ resetTarget.username }} · {{ resetTarget.external_id }}）</p>
            <p><component :is="resetTarget ? 'span' : 'strong'">{{ selected?.name }}</component>（{{ selected?.code }}）</p>
          </div>
          <p v-if="formMode==='reset'">请先核实本人身份。重置后，该管理员的旧密码和所有登录会话将失效。</p>
          <p v-if="formMode==='suspend'">暂停后，该校所有用户将无法使用本校身份访问平台。各账号的启用状态保持不变，之后可恢复学校。</p>
          <p v-if="formMode==='disable'">停用后，该管理员的登录会话将失效，无法再使用本校管理权限。其他账号不受影响，之后可重新启用。</p>
          <template v-if="formMode === 'tenant'">
            <InstitutionSelector :model-value="institution" :disabled="saving" @update:model-value="selectInstitution" />
            <label>根组织编号<input v-model="tenantForm.orgId" data-field="organization-id"></label>
            <label>根组织名称<input v-model="tenantForm.orgName" data-field="organization-name"></label>
            <label>管理员用户名<input v-model="tenantForm.username" data-field="reviewer-username" autocomplete="off"></label>
            <label>管理员姓名<input v-model="tenantForm.reviewerName" data-field="reviewer-name"></label>
            <label>管理员编号<input v-model="tenantForm.reviewerId" data-field="reviewer-id"></label>
          </template>
          <template v-if="formMode === 'reviewer'">
            <label>用户名<input v-model="reviewerForm.username" autocomplete="off"></label>
            <label>姓名<input v-model="reviewerForm.displayName"></label>
            <label>成员编号<input v-model="reviewerForm.externalId"></label>
          </template>
          <form v-if="formMode === 'college'" id="college-form" @submit.prevent="submitCollege">
            <label>学院名称<input v-model="collegeForm.name" data-field="college-name" maxlength="128" :disabled="saving" required></label>
            <label>学院编号<input v-model="collegeForm.externalId" data-field="college-id" maxlength="64" :disabled="saving" required></label>
          </form>
          <label v-else-if="formMode !== 'suspend' && formMode !== 'disable'">
            {{ formMode === 'reset' ? '新密码' : '初始密码' }}（12 至 128 个字符）
            <input v-model="password" data-field="password" type="password" autocomplete="new-password" minlength="12">
          </label>
          <p v-if="actionError" class="work-note danger" role="alert">{{ actionError }}</p>
          <div class="dialog-actions">
            <button type="button" :disabled="saving" @click="closeForm">取消</button>
            <button v-if="formMode==='suspend'" type="button" class="danger" data-action="confirm-suspend" :disabled="saving" @click="changeTenantStatus('SUSPEND')">确认暂停学校</button>
            <button v-else-if="formMode==='disable'" type="button" class="danger" data-action="confirm-disable" :disabled="saving" @click="resetTarget && changeReviewerStatus(resetTarget)">确认停用管理员</button>
            <button v-else-if="formMode === 'tenant'" type="button" data-action="submit-tenant" :disabled="saving" @click="submitTenant">{{ saving ? '提交中…' : '建立学校' }}</button>
            <button v-else-if="formMode === 'reviewer'" type="button" data-action="submit-reviewer" :disabled="saving" @click="submitReviewer">{{ saving ? '提交中…' : '建立管理员' }}</button>
            <button v-else-if="formMode === 'college'" type="submit" form="college-form" data-action="submit-college" :disabled="saving">{{ saving ? '提交中…' : '新增学院' }}</button>
            <button v-else type="button" data-action="submit-reset" :disabled="saving" @click="submitReset">{{ saving ? '提交中…' : '确认重置' }}</button>
          </div>
        </section>
      </div>
    </template>
  </PortalLayout>
</template>

<style scoped>
.tenant-page { display:grid; grid-template-columns:minmax(0,1fr); gap:1rem; color:var(--color-text-body); font-size:.875rem; font-variant-numeric:tabular-nums; }
.tenant-list,.reviewer-panel { border:1px solid var(--color-border); border-radius:var(--radius-md); background:var(--color-bg); }
.tenant-list { --columns:1.6fr 1fr 1fr 6rem 7rem; max-height:42vh; overflow:auto; scroll-padding-top:3rem; }
.tenant-list .work-columns { position:sticky; top:0; }
.tenant-list .work-row:last-child { border-bottom:0; }
.tenant-list .selected { background:var(--color-surface-selected); box-shadow:inset 2px 0 var(--color-primary); }
.tenant-list button[aria-pressed=true] { text-decoration:underline; text-underline-offset:.35rem; }
.tenant-list button:focus-visible { outline-offset:-2px; }
.code { font-family:var(--font-data); font-size:.8125rem; }

/* 所选学校的管理员与学院 */
.reviewer-panel { display:grid; grid-template-columns:minmax(0,1fr); gap:.75rem; padding:1rem; }
.reviewer-panel h2 { min-width:0; margin-right:auto; color:var(--color-text-strong); font-size:1.125rem; font-weight:600; overflow-wrap:anywhere; }
.reviewer-list { --columns:1fr 1.4fr 1fr 6rem 9rem; }
.college-list { --columns:minmax(0,1fr) minmax(0,1fr); }
.reviewer-panel li:last-child { border-bottom:0; }
.work-actions button:disabled { color:var(--color-text-disabled); opacity:1; }
#last-reviewer { grid-column:1/-1; }
@media(min-width:901px) {
  #last-reviewer { margin-top:-.4rem; text-align:right; }
}
.work-tools button.danger { border-color:var(--color-status-danger-border); color:var(--color-danger); }
.work-tools button.danger:enabled:hover { border-color:var(--color-danger); background:var(--color-status-danger-bg); }
.empty { padding:1.5rem 1rem; color:var(--color-text-secondary); text-align:center; line-height:1.7; }

/* 弹窗 */
.dialog-backdrop { position:fixed; z-index:30; inset:0; display:grid; grid-template-columns:minmax(0,1fr); place-items:center; padding:1rem; background:var(--color-overlay); }
.form-dialog { display:grid; grid-template-columns:minmax(0,1fr); gap:.875rem; width:min(34rem,100%); max-height:90dvh; overflow:auto; padding:1.25rem 1.5rem; border:1px solid var(--color-border); border-radius:var(--radius-md); background:var(--color-bg); box-shadow:var(--shadow-lg); color:var(--color-text-body); font-size:.875rem; line-height:1.65; font-variant-numeric:tabular-nums; }
.form-dialog h2 { color:var(--color-text-strong); font-size:1.125rem; font-weight:600; }
.form-dialog p { overflow-wrap:anywhere; }
.target { padding:.75rem 1rem; border:1px solid var(--color-border); border-radius:var(--radius-sm); background:var(--color-surface-header); }
.target strong { color:var(--color-text-strong); font-weight:600; }
#college-form { display:grid; gap:.875rem; }
.form-dialog label { display:grid; gap:.375rem; min-width:0; color:var(--color-text-primary); font-size:.8125rem; font-weight:550; }
.form-dialog label > input { min-width:0; min-height:var(--control-height); padding:.375rem .75rem; border:1px solid var(--color-border-strong); border-radius:var(--radius-sm); background:var(--color-bg); color:var(--color-text-primary); font-size:.875rem; font-weight:400; transition:border-color var(--duration-fast); }
.form-dialog label > input:enabled:hover { border-color:var(--color-border-hover); }
.form-dialog label > input:focus-visible { border-color:var(--color-focus); outline-offset:0; }
.form-dialog label > input:disabled { background:var(--color-fill); color:var(--color-text-secondary); }
.dialog-actions { display:flex; flex-wrap:wrap; justify-content:flex-end; gap:.625rem; margin-top:.25rem; }
.dialog-actions button { min-height:var(--control-height); padding:0 1rem; border:1px solid var(--color-border-strong); border-radius:var(--radius-sm); background:var(--color-bg); color:var(--color-text-body); font-weight:550; cursor:pointer; transition:background-color var(--duration-fast),border-color var(--duration-fast); }
.dialog-actions button:enabled:hover { border-color:var(--color-border-hover); background:var(--color-surface-hover); }
.dialog-actions button:last-child { border-color:var(--color-primary); background:var(--color-primary); color:var(--color-text-inverse); }
.dialog-actions button:last-child:enabled:hover { border-color:var(--color-primary-hover); background:var(--color-primary-hover); }
.dialog-actions button.danger { border-color:var(--color-danger); background:var(--color-danger); }
.dialog-actions button.danger:enabled:hover { border-color:var(--color-danger-hover); background:var(--color-danger-hover); }
.dialog-actions button:disabled { opacity:.55; cursor:not-allowed; }
@media(max-width:900px) {
  .work-row { padding-inline:.875rem; }
  .reviewer-panel .work-row { padding-inline:0; }
}
@media(max-width:640px) {
  /* 标题与新增同行，搜索独占一行，其余工具随后 */
  .tenant-page > .work-tools > :is(select,button):not([data-action=new-tenant]) { order:3; }
  .reviewer-panel h2 { flex-basis:100%; }
  .form-dialog { padding:1rem; }
  .form-dialog label > input { min-height:var(--control-height-touch); font-size:1rem; }
  .dialog-actions button { flex:1; min-height:2.5rem; }
}
</style>
