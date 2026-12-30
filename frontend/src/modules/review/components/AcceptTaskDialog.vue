<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue'
import { isAccessDenied, isConflict } from '@/api/errors'
import { acceptTask } from '@/api/expertTasks'
import { reviewPeriod } from '@/api/taskTiming'
import { useScenarioService } from '@/demo/serviceProvider'
import type { ExpertTaskItem } from '../task'

const props = defineProps<{ task: ExpertTaskItem }>()
const emit = defineEmits<{ cancel: []; accepted: [id: string]; unavailable: [] }>()
const demoEnabled = import.meta.env.VITE_DEMO_MODE === 'true'
const service = demoEnabled ? useScenarioService() : null
const pending = ref(false)
const error = ref('')
const opener = document.activeElement
const cancelButton = ref<HTMLButtonElement>()
const confirmButton = ref<HTMLButtonElement>()
onMounted(() => cancelButton.value?.focus())

async function cancel() {
  if (pending.value) return
  emit('cancel')
  await nextTick()
  if (opener instanceof HTMLElement) opener.focus()
}

function moveFocus() {
  if (document.activeElement === cancelButton.value) confirmButton.value?.focus()
  else cancelButton.value?.focus()
}

async function confirm() {
  if (pending.value) return
  const id = props.task.id
  pending.value = true
  error.value = ''
  try {
    if (service) await service.acceptExpertTask(id)
    else await acceptTask(id)
    emit('accepted', id)
  } catch (failure) {
    if (!demoEnabled && (isConflict(failure) || isAccessDenied(failure))) {
      emit('unavailable')
      return
    }
    pending.value = false
    error.value = failure instanceof Error ? failure.message : '接受任务失败，请稍后重试。'
  }
}
</script>

<template>
  <div class="dialog-backdrop">
    <section class="action-dialog" role="dialog" aria-modal="true" aria-labelledby="accept-dialog-title"
      @keydown.esc.prevent="cancel" @keydown.tab.prevent="moveFocus">
      <h2 id="accept-dialog-title">确认接受评审任务？</h2>
      <div class="dialog-subject">
        <span>匿名任务 <code>{{ task.anonymousId }}</code></span>
        <strong>{{ task.anonymousTitle }}</strong>
        <span v-if="demoEnabled">
          评阅截止 <time>{{ task.dueAt || '未配置' }}</time>
          <template v-if="task.fee != null"> · 费用 ¥ {{ task.fee.toFixed(2) }}</template>
        </span>
        <template v-else>
          <span>接单截止（北京时间） <time>{{ task.acceptBy || '未配置' }}</time>
            <em v-if="task.overdue">已逾期，仍可接受</em></span>
          <span>评阅期限 · {{ reviewPeriod(task.reviewDays) }}</span>
        </template>
      </div>
      <p>接受即确认不存在应回避的关系，并同意遵守双盲评阅约定。仅可阅读匿名版论文，不得披露评审内容或联系作者。</p>
      <p v-if="error" class="action-dialog__error" role="alert">{{ error }}</p>
      <footer>
        <button ref="cancelButton" type="button" data-action="cancel-accept" :disabled="pending" @click="cancel">取消</button>
        <button ref="confirmButton" type="button" data-action="confirm-accept-task" :disabled="pending" @click="confirm">
          {{ pending ? '正在接受…' : '确认接受并进入评阅' }}
        </button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.dialog-backdrop {
  position: fixed;
  z-index: 70;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 1rem;
  background: var(--color-overlay);
}
.action-dialog {
  display: grid;
  width: min(30rem, 100%);
  min-width: 0;
  max-height: calc(100dvh - 2rem);
  overflow: auto;
  overflow-wrap: anywhere;
  gap: .875rem;
  padding: 1.25rem 1.5rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-bg);
  box-shadow: var(--shadow-lg);
}
.action-dialog :is(h2, p) { margin: 0; }
.action-dialog h2 {
  color: var(--color-text-strong);
  font-size: 1.125rem;
  font-weight: 600;
  line-height: 1.5;
}
.action-dialog p {
  color: var(--color-text-body);
  font-size: .875rem;
  line-height: 1.65;
}
.action-dialog .action-dialog__error {
  padding: .5rem .75rem;
  border: 1px solid var(--color-status-danger-border);
  border-radius: var(--radius-sm);
  background: var(--color-status-danger-bg);
  color: var(--color-status-danger-fg);
}
.action-dialog footer {
  display: flex;
  flex-wrap: wrap;
  gap: .5rem;
  justify-content: flex-end;
  margin-top: .25rem;
}
.action-dialog button {
  min-height: var(--control-height);
  padding: 0 .875rem;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
  color: var(--color-text-body);
  font-size: .875rem;
  font-weight: 550;
  cursor: pointer;
  transition: border-color var(--duration-fast), background-color var(--duration-fast);
}
.action-dialog button:enabled:hover { border-color: var(--color-border-hover); }

.dialog-subject {
  display: grid;
  gap: .25rem;
  padding: .75rem .875rem;
  border-radius: var(--radius-sm);
  background: var(--color-fill);
  color: var(--color-text-body);
  font-size: .875rem;
  line-height: 1.55;
  font-variant-numeric: tabular-nums;
}
.dialog-subject strong { color: var(--color-text-strong); font-weight: 600; }
.dialog-subject code { font-family: var(--font-data); font-size: .8125rem; }
.dialog-subject em { margin-left: .5rem; color: var(--color-warning); font-style: normal; font-weight: 550; }

.action-dialog button[data-action='confirm-accept-task'] {
  border-color: var(--color-primary);
  background: var(--color-primary);
  color: var(--color-text-inverse);
}
.action-dialog button[data-action='confirm-accept-task']:enabled:hover {
  border-color: var(--color-primary-hover);
  background: var(--color-primary-hover);
}

.action-dialog button:disabled {
  border-color: var(--color-border);
  background: var(--color-fill);
  color: var(--color-text-disabled);
  cursor: not-allowed;
}
@media (max-width: 640px) {
  .action-dialog { padding: 1rem; }
  .action-dialog footer button { flex: 1 1 auto; min-height: var(--control-height-touch); }
}
</style>
