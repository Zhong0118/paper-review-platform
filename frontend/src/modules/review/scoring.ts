// 未指定快照的演示表单使用此模板。真实评阅和更正均传入轮次冻结的维度。
export const REVIEW_SCORE_TEMPLATE = [
  { key: 'topicValue', label: '选题价值', max_score: 15, guide: '问题意义与研究价值' },
  { key: 'literatureTheory', label: '文献与理论基础', max_score: 15, guide: '综述充分性与理论依据' },
  { key: 'methodology', label: '研究设计与方法', max_score: 20, guide: '方案合理性与方法严谨性' },
  { key: 'innovation', label: '研究内容与创新', max_score: 25, guide: '工作量与创新贡献' },
  { key: 'writingStandards', label: '写作规范', max_score: 10, guide: '结构与规范' },
  { key: 'resultsWorkload', label: '综合学术水平', max_score: 15, guide: '整体学术水准' },
] as const

export type ReviewDimensionKey = (typeof REVIEW_SCORE_TEMPLATE)[number]['key']

export interface ReviewRuleDimension {
  key: ReviewDimensionKey
  label: string
  max_score: number
  guide?: string
}

export interface ReviewScoreDraft extends Record<ReviewDimensionKey, number | null> {
  evaluations?: Partial<Record<ReviewDimensionKey, string>>
  recommendation: string
  strengths: string
  issues: string
  revisionAdvice: string
  overallComment: string
}

export type ReviewScoreInput = ReviewScoreDraft & Record<ReviewDimensionKey, number>

export function hasAllScores(draft: ReviewScoreDraft): draft is ReviewScoreInput {
  return REVIEW_SCORE_TEMPLATE.every(({ key }) => draft[key] != null)
}

export function scoreRangeError(value: number, max: number) {
  if (!Number.isFinite(value)) return '分值必须填写。'
  if (value < 0 || value > max) return `分值应在 0–${max} 之间（满分 ${max}）。`
  return ''
}

export function scoreInputError(value: number, max: number) {
  return Number.isInteger(value) ? scoreRangeError(value, max) : '分值必须为整数'
}

const requiredComments = [
  ['overallComment', '总体评价'],
  ['issues', '主要问题'],
  ['revisionAdvice', '修改建议'],
] as const

export function validateReviewInput(
  input: ReviewScoreDraft,
  dimensions: readonly ReviewRuleDimension[],
  checkScore: (value: number, max: number) => string = scoreInputError,
) {
  const errors: { field: string; message: string }[] = []
  for (const { key, label, max_score } of dimensions) {
    const value = input[key]
    const error = value == null ? '尚未评分' : checkScore(value, max_score)
    if (error) errors.push({ field: key, message: label + error })
  }
  for (const [field, label] of requiredComments) {
    const text = input[field]
    if (typeof text !== 'string' || !text.trim()) {
      errors.push({ field, message: `${label}为必填项。` })
    }
  }
  return errors
}
