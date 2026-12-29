import { httpApi } from './request'
import type { CheckAck } from './reviewChecks'
import type { ReviewRuleDimension, ReviewScoreDraft, ReviewScoreInput } from '@/modules/review/scoring'

export interface ReviewRule {
  version: string
  required_experts: number
  mode: string
  dimensions: ReviewRuleDimension[]
  bands: { min: number; max: number; code: string; label: string }[]
}

export function getReviewRules(taskId: string) {
  return httpApi.get<ReviewRule>(`/expert/tasks/${taskId}/rules`)
}

export type SavedReviewDraft = Partial<ReviewScoreDraft> & { revision: number }

export function getReviewDraft(taskId: string) {
  return httpApi.get<SavedReviewDraft>(`/expert/tasks/${taskId}/draft`)
}

export function saveReviewDraft(taskId: string, payload: ReviewScoreDraft, expectedRevision: number) {
  return httpApi.put<SavedReviewDraft>(`/expert/tasks/${taskId}/draft`, { ...payload, expected_revision: expectedRevision }, {
    handlesConflict: true,
    timeoutErrorMessage: '草稿保存超时，请检查网络后重试',
  })
}

export function submitFinalReview(taskId: string, payload: ReviewScoreInput, checkAck: CheckAck | undefined, expectedRevision: number, idempotencyKey: string) {
  return httpApi.post(`/expert/tasks/${taskId}:submit-final`, { ...payload, expected_revision: expectedRevision, ...(checkAck ? { check_ack: checkAck } : {}) }, {
    idempotencyKey,
    handlesConflict: true,
    timeoutErrorMessage: '提交超时，尚未收到确认。请在本页重试或返回任务列表核对结果。',
  })
}

export function getReviewResult(taskId: string) {
  return httpApi.get<ReviewScoreInput>(`/expert/tasks/${taskId}/result`)
}
