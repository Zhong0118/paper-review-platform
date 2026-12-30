<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { dispatchRules, saveDispatchRule, type DispatchRule } from '@/api/dispatch'
import { isConflict, isUnconfirmedWrite } from '@/api/errors'
import DisciplineSelector from '@/modules/thesis/components/DisciplineSelector.vue'

const emit = defineEmits<{ close: [refresh: boolean, saved?: DispatchRule] }>()
const dialog = ref<HTMLDialogElement>()
const rules = ref<DispatchRule[]>()
const options = computed(() => rules.value?.map(row => ({ code: row.discipline_code, name: row.discipline_name })))
const selected = ref<DispatchRule>()
const waitMinutes = ref(0)
const requireMatch = ref(false)
const valid = computed(() => Number.isInteger(waitMinutes.value) && waitMinutes.value >= 0 && waitMinutes.value <= 10080)
const changed = computed(() => selected.value &&
  (selected.value.wait_minutes !== waitMinutes.value || selected.value.require_match !== requireMatch.value))
const loading = ref(false)
const saving = ref(false)
const error = ref('')
let needsRefresh = false

function choose(code?: string) {
  selected.value = rules.value?.find(row => row.discipline_code === code)
  waitMinutes.value = selected.value?.wait_minutes ?? 0
  requireMatch.value = selected.value?.require_match ?? false
  error.value = ''
}

async function load(notice = '') {
  loading.value = true
  rules.value = undefined
  choose()
  try {
    rules.value = await dispatchRules()
    error.value = notice
  } catch {
    error.value = '匹配设置加载失败，请重试'
  } finally {
    loading.value = false
    await nextTick()
    dialog.value?.querySelector<HTMLButtonElement>('[data-action=open-discipline]')?.focus()
  }
}

async function save() {
  const row = selected.value
  if (!row || !valid.value || !changed.value || saving.value) return
  saving.value = true
  error.value = ''
  try {
    const saved = await saveDispatchRule({
      discipline_code: row.discipline_code, expected_version: row.version,
      wait_minutes: waitMinutes.value, require_match: requireMatch.value,
    })
    emit('close', true, saved)
  } catch (failure) {
    if (!dialog.value) return
    if (isConflict(failure) || isUnconfirmedWrite(failure)) {
      needsRefresh = true
      saving.value = false
      const reason = isConflict(failure) ? '匹配设置已变更' : '未收到保存回执'
      await load(`${reason}，已读取最新设置，请重新选择学科核对`)
    } else {
      error.value = '未能保存匹配设置，请核对输入和操作权限'
    }
  } finally {
    saving.value = false
  }
}

function close() {
  if (!saving.value) emit('close', needsRefresh)
}

onMounted(() => {
  dialog.value?.showModal?.()
  void load()
})
</script>

<template>
  <dialog ref="dialog" role="dialog" aria-modal="true" aria-labelledby="rules-title" @cancel.prevent="close">
    <h2 id="rules-title">匹配设置</h2>
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-if="loading" role="status">正在读取学科设置…</p>
    <button v-else-if="!rules" type="button" @click="load()">重新加载</button>
    <p v-else-if="!rules.length" role="status">当前没有可配置的学科</p>
    <fieldset v-else :disabled="saving">
      <DisciplineSelector :options="options" :model-value="selected && { code: selected.discipline_code, name: selected.discipline_name }"
        hint="按代码或名称搜索，设置适用于所有学校的该学科" @update:model-value="choose($event.code)" />
      <label for="dispatch-wait">首次推送等待时间（分钟）</label>
      <input id="dispatch-wait" v-model.number="waitMinutes" :disabled="!selected" type="number" min="0" max="10080"
        step="1" required :aria-invalid="!valid" aria-describedby="wait-help" />
      <small id="wait-help" :class="{ invalid: !valid }">0 至 10080 分钟，0 表示无需等待</small>
      <label class="match"><input v-model="requireMatch" type="checkbox" :disabled="!selected" />
        至少匹配一项研究方向或关键词</label>
      <small>仅限同学科且资格、回避和接单状态符合要求的专家</small>
      <p>首次邀请从学校确认送出时起算，到期后由运营人员确认派单。拒邀后再派和改派按新规则匹配，无需等待。</p>
    </fieldset>
    <footer>
      <button type="button" :disabled="saving" @click="close">取消</button>
      <button type="button" data-save-rule :disabled="saving || !valid || !changed" @click="save">
        {{ saving ? '保存中…' : '保存设置' }}
      </button>
    </footer>
  </dialog>
</template>

<style scoped>
dialog { margin:auto; width:min(32rem,calc(100vw - 2rem)); max-height:90dvh; padding:1.25rem 1.5rem; border:1px solid var(--color-border); border-radius:var(--radius-md); background:var(--color-bg); box-shadow:var(--shadow-lg); color:var(--color-text-body); font-size:.875rem; line-height:1.55; }
dialog::backdrop { background:var(--color-overlay); }
h2 { margin:0 0 1rem; color:var(--color-text-strong); font-size:1.125rem; font-weight:600; }
fieldset { display:grid; min-width:0; padding:0; border:0; gap:.35rem; }
label { margin-top:.75rem; color:var(--color-text-primary); font-weight:550; }
input[type=number],dialog > button,footer button { min-height:var(--control-height); padding:0 .75rem; border:1px solid var(--color-border-strong); border-radius:var(--radius-sm); background:var(--color-bg); transition:border-color var(--duration-fast),background-color var(--duration-fast); }
input[type=number] { width:100%; min-width:0; font-size:.875rem; font-variant-numeric:tabular-nums; }
input[type=number]:enabled:hover { border-color:var(--color-border-hover); }
input[type=number]:focus-visible { border-color:var(--color-focus); outline-offset:0; }
input[type=number]:disabled { background:var(--color-fill); color:var(--color-text-disabled); }
input[type=number][aria-invalid=true] { border-color:var(--color-danger); }
.match { display:flex; gap:.5rem; align-items:baseline; cursor:pointer; }
.match:has(:disabled) { color:var(--color-text-disabled); cursor:default; }
input[type=checkbox] { accent-color:var(--color-primary); }
small,p { color:var(--color-text-secondary); font-size:.8125rem; }
p { margin:.5rem 0; overflow-wrap:anywhere; }
fieldset > p { margin:.75rem 0 0; padding-top:.75rem; border-top:1px solid var(--color-border); }
.invalid { color:var(--color-danger); }
[role=alert] { padding:.5rem .75rem; border:1px solid var(--color-status-danger-border); border-radius:var(--radius-sm); background:var(--color-status-danger-bg); color:var(--color-status-danger-fg); font-size:.875rem; }
footer { display:flex; justify-content:flex-end; gap:.625rem; margin-top:1.25rem; }
footer button { padding-inline:1rem; font-weight:550; }
dialog > button,footer button { cursor:pointer; }
:is(dialog > button,footer button):enabled:hover { border-color:var(--color-border-hover); background:var(--color-surface-hover); }
[data-save-rule],[data-save-rule]:disabled { border-color:var(--color-primary); background:var(--color-primary); color:var(--color-text-inverse); }
footer [data-save-rule]:enabled:hover { border-color:var(--color-primary-hover); background:var(--color-primary-hover); }
footer [data-save-rule]:disabled { border-color:var(--color-border); background:var(--color-fill); color:var(--color-text-disabled); }
footer button:disabled { cursor:not-allowed; }
@media(min-width:641px) {
  fieldset :deep(.discipline-selector__options) { max-height:14rem; }
}
@media(max-width:640px) {
  dialog { padding:1rem; }
  input[type=number] { font-size:1rem; }
  input[type=number],dialog > button,footer button { min-height:var(--control-height-touch); }
  .match { min-height:2.5rem; align-items:center; }
  footer button { flex:1; }
}
</style>
