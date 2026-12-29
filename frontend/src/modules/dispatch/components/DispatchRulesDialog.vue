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
dialog { margin:auto; width:min(32rem,calc(100vw - 2rem)); max-height:90dvh; padding:1.35rem; border:1px solid var(--color-border); border-radius:.75rem; color:var(--color-text-primary); background:var(--color-bg); font-size:.9rem; line-height:1.55 }
dialog::backdrop { background:rgb(15 23 42 / 45%) }
h2 { margin:0 0 1rem; font-size:1.18rem }
fieldset { display:grid; min-width:0; padding:0; border:0; gap:.35rem }
label { margin-top:.6rem; font-weight:550 }
input[type=number], button { min-height:2.5rem; border:1px solid var(--color-border); border-radius:.375rem; padding:.4rem .75rem }
input[type=number] { width:100%; min-width:0; font-size:1rem }
input[type=number]:disabled { background:var(--color-fill); color:var(--color-text-disabled) }
.match { display:flex; gap:.5rem; align-items:baseline }
input[type=checkbox] { accent-color:var(--color-primary) }
small, p { font-size:.82rem; color:var(--color-text-secondary) }
p { margin:.5rem 0; overflow-wrap:anywhere }
.invalid, [role=alert] { color:var(--color-danger) }
footer { display:flex; justify-content:flex-end; gap:.7rem; margin-top:1rem }
button { cursor:pointer }
button:enabled:hover { border-color:var(--color-primary) }
[data-save-rule] { background:var(--color-primary); border-color:var(--color-primary); color:var(--color-bg) }
[data-save-rule]:enabled:hover { background:var(--color-primary-hover) }
button:disabled { cursor:default; opacity:.55 }
@media(min-width:641px) {
  fieldset :deep(.discipline-selector__options) { max-height:14rem }
}
</style>
