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
      <p>任务 <strong>{{ task.anonymousId }}</strong> · {{ task.anonymousTitle }}</p>
      <p v-if="demoEnabled">
        评阅截止 <time>{{ task.dueAt || '未配置' }}</time>
        <template v-if="task.fee != null"> · 费用 <strong>¥ {{ task.fee.toFixed(2) }}</strong></template>
      </p>
      <p v-else>
        接单截止（北京时间） <time>{{ task.acceptBy || '未配置' }}</time>
        <span v-if="task.overdue">（已逾期，仍可接受）</span><br>
        评阅期限 · {{ reviewPeriod(task.reviewDays) }}
      </p>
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
  background: color-mix(in srgb, #0d2b47 50%, transparent);
}

.action-dialog {
  display: grid;
  width: min(30rem, 100%);
  max-height: calc(100dvh - 2rem);
  overflow: auto;
  overflow-wrap: anywhere;
  gap: 1rem;
  padding: 1.25rem;
  border-radius: 0.5rem;
  background: #fff;
  box-shadow: 0 0.5rem 2rem rgb(13 43 71 / 35%);
}

.action-dialog h2,
.action-dialog p {
  margin: 0;
}

.action-dialog h2 {
  color: #1f2d3a;
  font-family: var(--font-display);
  font-size: 1.125rem;
}

.action-dialog p {
  color: #4b5966;
  font-size: 0.875rem;
  line-height: 1.65;
}

.action-dialog__error {
  color: #b03232 !important;
}

.action-dialog footer {
  display: flex;
  gap: 0.5rem;
  justify-content: flex-end;
  flex-wrap: wrap;
}

.action-dialog button {
  padding: 0.5rem 0.875rem;
  border: 1px solid var(--color-border);
  border-radius: 0.3rem;
  background: #fff;
  color: #3a4a58;
  font-weight: 650;
  cursor: pointer;
}

.action-dialog button[data-action='confirm-accept-task'] {
  border-color: var(--color-primary);
  background: var(--color-primary);
  color: #fff;
}

.action-dialog button:disabled {
  border-color: #d8dee3;
  background: #f2f4f6;
  color: #a3adb6;
  cursor: not-allowed;
}
</style>
