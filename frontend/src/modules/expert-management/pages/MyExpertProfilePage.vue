<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { myExpertProfile, proposeProfileChange, type MatchingFields, type MyExpertProfile } from '@/api/expertOperations'
import CatalogMultiSelect from '@/components/app/CatalogMultiSelect.vue'
import PortalLayout from '@/layouts/PortalLayout.vue'
import { portalMenus } from '@/router/menus'
import { useAuthStore } from '@/stores/auth'
import ProfileComparison from '../components/ProfileComparison.vue'

const auth = useAuthStore()
const profile = ref<MyExpertProfile>()
const latest = computed(() => profile.value?.latest_change)
const pending = computed(() => latest.value?.status === 'PENDING')
const draft = ref<MatchingFields>()
const busy = ref(false)
const error = ref('')
const notice = ref('')
const editor = ref<HTMLFormElement>()
const editButton = ref<HTMLButtonElement>()
const stateLabel = { PENDING: '待审核', APPROVED: '已通过', REJECTED: '已退回' }
const stateTone = { PENDING: 'warning', APPROVED: 'success', REJECTED: 'danger' }
const tags = [{ field: 'research_directions', label: '研究方向' }, { field: 'keywords', label: '关键词' }] as const
let generation = 0
let requestKey = ''

function message(e: unknown) {
  const response = (e as {response?: {data?: {message?: string}}})?.response
  return response?.data?.message || '暂时无法确认资料状态，请重新加载后核对'
}

async function load() {
  const current = ++generation
  busy.value = true
  error.value = ''
  draft.value = undefined
  profile.value = undefined
  try {
    const data = await myExpertProfile()
    if (current === generation) profile.value = data
  } catch (e) {
    if (current === generation) error.value = message(e)
  } finally {
    if (current === generation) busy.value = false
  }
}

async function edit() {
  if (!profile.value || pending.value) return
  const last = latest.value
  const reuse = last?.status === 'REJECTED' && last.base_version === profile.value.version
  const source = reuse ? last.proposed : profile.value.current
  draft.value = {
    discipline_codes: [...source.discipline_codes],
    secondary_disciplines: source.secondary_disciplines.map(item => ({...item})),
    research_directions: [...source.research_directions],
    keywords: [...source.keywords],
  }
  error.value = notice.value = requestKey = ''
  await nextTick()
  editor.value?.querySelector<HTMLInputElement>('input[type=search]')?.focus()
}
async function cancel() {
  draft.value = undefined
  error.value = ''
  await nextTick()
  editButton.value?.focus()
}
async function append(field: 'research_directions' | 'keywords' | 'secondary_disciplines') {
  const form = draft.value
  if (!form) return
  if (field === 'secondary_disciplines') {
    form.secondary_disciplines.push({discipline_code: form.discipline_codes.length === 1 ? form.discipline_codes[0]! : '', name: ''})
  } else form[field].push('')
  await nextTick()
  editor.value?.querySelector<HTMLInputElement>(`[data-group="${field}"] .entry:last-child input`)?.focus()
}

async function submit() {
  if (!draft.value || !profile.value || busy.value) return
  const fields = draft.value
  if (!fields.discipline_codes.length || fields.discipline_codes.length > 20) {
    error.value = '请选择 1 至 20 个一级学科或专业学位类别'
    return
  }
  if (fields.secondary_disciplines.some(item => !fields.discipline_codes.includes(item.discipline_code))) {
    error.value = '请为二级学科选择所属学科，或移除不再使用的条目'
    return
  }
  const labels = [...fields.research_directions, ...fields.keywords, ...fields.secondary_disciplines.map(i => i.name)]
  if (labels.some(value => Array.from(value.trim()).length < 2)) {
    error.value = '每项至少填写 2 个字，空项请移除'
    return
  }
  const current = generation
  busy.value = true
  error.value = ''
  try {
    requestKey ||= crypto.randomUUID()
    await proposeProfileChange({...fields, version: profile.value.version}, requestKey)
    if (current !== generation) return
    notice.value = '变更申请已提交'
    await load()
  } catch (e) {
    if (current === generation) error.value = message(e)
  } finally {
    if (current === generation) busy.value = false
  }
}

watch(draft, () => { requestKey = '' }, {deep:true, flush:'sync'})
watch(() => auth.sessionVersion, () => {
  notice.value = ''
  if (auth.user?.role === 'expert') void load()
  else { generation++; profile.value = draft.value = undefined; error.value = '' }
})
onBeforeUnmount(() => { generation++ })
void load()
</script>

<template>
  <PortalLayout :menu-items="portalMenus('expert', false)" active-path="/expert/profile" context-label="专家端 · 双盲评阅">
    <section class="profile">
      <header class="work-tools">
        <h1>个人资料与资格</h1>
        <button v-if="!draft" :disabled="busy" @click="load">重新加载</button>
        <button v-if="profile && !draft && !pending" ref="editButton" class="primary" data-edit-profile @click="edit">
          {{ latest?.status === 'REJECTED' ? '修改后重提' : '申请变更' }}
        </button>
      </header>
      <p v-if="notice" class="notice" role="status">{{ notice }}</p>
      <p v-if="error && !draft" role="alert">{{ error }}</p>
      <p v-if="busy && !profile" class="sheet loading" role="status">正在读取资料…</p>
      <template v-if="profile">
        <div class="sheet">
          <div class="identity">
            <strong>{{ profile.unit || '单位未填写' }} · {{ profile.title || '职称未填写' }}</strong>
            <span class="tag" :class="stateTone[profile.qualification_status]">资格{{ stateLabel[profile.qualification_status] }}</span>
            <span class="tag" :class="{ success: profile.service_status === 'AVAILABLE' }">{{ profile.service_status === 'AVAILABLE' ? '开放接单' : '已暂停接单' }}</span>
          </div>
          <p v-if="latest" class="decision" :class="stateTone[latest.status]">
            <strong>资料申请{{ stateLabel[latest.status] }}</strong><template v-if="pending">，审核通过前沿用当前资料</template>
            <template v-else> · {{ latest.reason }}</template>
          </p>
          <ProfileComparison :current="profile.current" :disciplines="profile.disciplines"
            :proposed="latest && latest.status !== 'APPROVED' ? latest.proposed : undefined" />
        </div>
        <form v-if="draft" ref="editor" class="sheet" aria-labelledby="profile-change-title" @submit.prevent="submit">
          <h2 id="profile-change-title">申请变更</h2>
          <p class="hint">提交后由平台审核，通过前沿用当前资料。</p>
          <fieldset :disabled="busy">
            <CatalogMultiSelect v-model="draft.discipline_codes" :options="profile.disciplines" label="一级学科 / 专业学位" />
            <div data-group="secondary_disciplines">
              <div class="work-actions">
                <strong>二级学科</strong>
                <button type="button" :disabled="!draft.discipline_codes.length || draft.secondary_disciplines.length >= 20" @click="append('secondary_disciplines')">添加二级学科</button>
              </div>
              <div v-for="(item,i) in draft.secondary_disciplines" :key="i" class="entry">
                <select v-model="item.discipline_code" :aria-label="'所属学科 ' + (i+1)">
                  <option value="" disabled>选择所属学科</option>
                  <option v-for="code in draft.discipline_codes" :key="code" :value="code">{{ code }} {{ profile.disciplines.find(d=>d.code===code)?.name }}</option>
                </select>
                <input v-model="item.name" :aria-label="'二级学科名称 ' + (i+1)" maxlength="64" placeholder="二级学科名称" />
                <button type="button" :aria-label="'移除二级学科 ' + (i+1)" @click="draft.secondary_disciplines.splice(i,1)">移除</button>
              </div>
            </div>
            <div v-for="{field,label} in tags" :key="field" :data-group="field">
              <div class="work-actions"><strong>{{ label }}</strong>
                <button type="button" :disabled="draft[field].length >= 20" @click="append(field)">添加{{ label }}</button>
              </div>
              <div v-for="(_,i) in draft[field]" :key="i" class="entry">
                <input v-model="draft[field][i]" :aria-label="label + ' ' + (i+1)" maxlength="64" placeholder="填写一项，2–64 字" />
                <button type="button" :aria-label="'移除' + label + ' ' + (i+1)" @click="draft[field].splice(i,1)">移除</button>
              </div>
            </div>
          </fieldset>
          <p v-if="error" role="alert">{{ error }}</p>
          <footer class="work-tools">
            <button type="button" :disabled="busy" @click="cancel">取消</button>
            <button class="primary" :disabled="busy">{{ busy ? '正在提交…' : '提交审核' }}</button>
          </footer>
        </form>
      </template>
    </section>
  </PortalLayout>
</template>

<style scoped>
.profile { max-width:56rem; margin:auto; color:var(--color-text-body); font-size:.875rem; line-height:1.6; }
.sheet { margin-top:.875rem; padding:1.25rem 1.5rem; border:1px solid var(--color-border); border-radius:var(--radius-md); background:var(--color-bg); }
.loading,.hint { color:var(--color-text-secondary); }
h2 { color:var(--color-text-strong); font-size:1.125rem; font-weight:600; }
.identity,.entry { display:flex; flex-wrap:wrap; align-items:center; gap:.5rem; overflow-wrap:anywhere; }
.identity { margin-bottom:.875rem; }
.identity strong { margin-right:auto; color:var(--color-text-strong); font-size:1rem; font-weight:600; }
.tag { padding:.0625rem .5rem; border:1px solid var(--color-status-neutral-border); border-radius:var(--radius-xs); background:var(--color-status-neutral-bg); color:var(--color-status-neutral-fg); font-size:.75rem; font-weight:550; line-height:1.25rem; white-space:nowrap; }
.notice,.decision { padding:.625rem .875rem; border:1px solid var(--color-status-info-border); border-radius:var(--radius-sm); background:var(--color-status-info-bg); color:var(--color-status-info-fg); overflow-wrap:anywhere; }
.notice { margin-top:.875rem; }
.decision { margin-bottom:.875rem; }
.decision strong { font-weight:600; }
:is(.tag,.decision).warning { border-color:var(--color-status-warning-border); background:var(--color-status-warning-bg); color:var(--color-status-warning-fg); }
:is(.tag,.decision).success { border-color:var(--color-status-success-border); background:var(--color-status-success-bg); color:var(--color-status-success-fg); }
:is(.tag,.decision).danger { border-color:var(--color-status-danger-border); background:var(--color-status-danger-bg); color:var(--color-status-danger-fg); }

/* 变更表单：各组用分隔线区分，不在面板里再套框 */
fieldset { min-width:0; }
.sheet :deep(.catalog-multi) { margin-top:.875rem; padding:0; border:0; }
.sheet :deep(.catalog-multi legend) { margin-bottom:.5rem; color:var(--color-text-strong); font-weight:600; }
.sheet :deep(.catalog-multi__list) { max-height:12rem; padding:.25rem; border:1px solid var(--color-border); border-radius:var(--radius-sm); }
.sheet :deep(.catalog-multi__list label) { border-radius:var(--radius-xs); cursor:pointer; }
.sheet :deep(.catalog-multi__list label:hover) { background:var(--color-surface-hover); }
.sheet :deep(input[type=checkbox]) { accent-color:var(--color-primary); }
[data-group] { margin-top:1rem; padding-top:.5rem; border-top:1px solid var(--color-border-subtle); }
.work-actions { justify-content:space-between; }
.work-actions strong { color:var(--color-text-strong); font-weight:600; }
.work-actions button:disabled { color:var(--color-text-disabled); cursor:default; }
.entry { margin-top:.5rem; }
.entry :is(select,input),.sheet :deep(.catalog-multi > input) { min-width:0; max-width:100%; height:var(--control-height); padding:0 .75rem; border:1px solid var(--color-border-strong); border-radius:var(--radius-sm); background:var(--color-bg); color:var(--color-text-primary); transition:border-color var(--duration-fast); }
.entry :is(select,input) { flex:1 1 12rem; }
.entry :is(select,input):hover,.sheet :deep(.catalog-multi > input:hover) { border-color:var(--color-border-hover); }
.entry :is(select,input):focus-visible,.sheet :deep(.catalog-multi > input:focus-visible) { border-color:var(--color-focus); outline-offset:0; }
.entry input::placeholder,.sheet :deep(.catalog-multi > input::placeholder) { color:var(--color-text-tertiary); opacity:1; }
.entry button { min-height:2rem; padding:0 .25rem; border-radius:var(--radius-xs); color:var(--color-primary); cursor:pointer; }
.entry button:enabled:hover { text-decoration:underline; text-underline-offset:.25em; }
[role=alert] { margin-top:.875rem; padding:.625rem .875rem; border:1px solid var(--color-status-danger-border); border-radius:var(--radius-sm); background:var(--color-status-danger-bg); color:var(--color-status-danger-fg); }
footer { justify-content:flex-end; margin-top:1.25rem; padding-top:1rem; border-top:1px solid var(--color-border); }
@media(max-width:640px) {
  .sheet { padding:1rem; }
  .identity strong { flex-basis:100%; }
  .entry :is(select,input),.sheet :deep(.catalog-multi > input) { height:var(--control-height-touch); font-size:1rem; }
  .entry select { flex-basis:100%; }
  .entry button { min-height:2.5rem; }
  footer button { flex:1; min-height:var(--control-height-touch); }
}
</style>
