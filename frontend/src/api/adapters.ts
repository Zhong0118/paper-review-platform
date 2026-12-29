import type { Eligibility } from './auth'
import type { PreparationItem } from './schoolReview'
import { beijingTime } from './taskTiming'
import type { PublishedItem } from '@/api/results'
import type { ThesisDetail } from '@/api/theses'
import type {
  DemoPublishedResult,
  DemoThesisSummary,
  StudentEligibility,
  StudentThesisDetail,
  StudentVisibleStage,
  ThesisFileMeta,
} from '@/demo/types'

export function studentVisibleStage(stage: string): StudentVisibleStage {
  if (stage === 'DRAFT') return 'MATERIALS'
  if (stage === 'SUBMITTED' || stage === 'PREPARING' || stage === 'READY_FOR_DISPATCH') return 'SCHOOL_REVIEW'
  if (stage === 'UNDER_REVIEW') return 'EXPERT_REVIEW'
  if (stage === 'RESULT_PROCESSING') return 'RESULT_PROCESSING'
  if (stage === 'TERMINATED') return 'TERMINATED'
  return 'COMPLETED'
}

const eventLabels: Record<string, string> = {
  submit: '论文已提交', start_anonymization: '学校正在核验匿名材料',
  anonymization_failed: '匿名检测未通过', reject_anonymization: '学校已退回材料',
  confirm_anonymization: '匿名核验通过，待派单', withdraw: '已撤回',
  assign_first_task: '已派单', results_ready: '评阅已完成，待学校发布',
  publish: '学校已发布结果', terminate: '流程已终止',
}

export function studentFilesFrom(detail: ThesisDetail): ThesisFileMeta[] {
  return (detail.current_version?.files ?? []).filter(f => f.purpose === 'original' || f.purpose === 'anonymous').map((file) => ({
    id: file.file_id,
    name: file.filename,
    size: 0,
    mimeType: 'application/pdf',
    purpose: file.purpose === 'original' ? 'SCHOOL_ARCHIVE' : 'EXPERT_REVIEW',
    validationStatus: 'VALID',
  }))
}

function displayDiscipline(version: PreparationItem['current_version'] | ThesisDetail['current_version']) {
  const local=version?.school_program
  const official=version?.discipline_name ?? ''
  return {code:version?.discipline_code ?? '',name:local ? `${official} · 校内 ${local.code} ${local.name}` : official}
}

export function draftFeedback(detail: ThesisDetail, audience: 'student' | 'school' = 'student') {
  if (detail.stage !== 'DRAFT' || !detail.return_reason) return ''
  const action = detail.recent_events.filter(event => event.to_stage === 'DRAFT').at(-1)?.action
  if (action === 'anonymization_failed' || detail.return_reason === 'ANONYMIZATION_FAILED') {
    if (audience === 'school') return '匿名检测未通过，等待学生修改匿名版'
    return '匿名检测未通过，请检查匿名版，修改后重新检测并提交。'
  }
  if (action === 'withdraw') {
    const label = audience === 'school' ? '学生已撤回论文' : '你已撤回论文'
    return detail.return_reason === 'withdraw' ? label : label + ' · ' + detail.return_reason
  }
  if (action === 'reject_anonymization') return '学校已退回材料 · ' + detail.return_reason
  return detail.return_reason
}

export function toStudentThesisDetail(detail: ThesisDetail): StudentThesisDetail {
  const version = detail.current_version
  const files = studentFilesFrom(detail)
  return {
    id: detail.id,
    contentRevision: version?.content_revision,
    anonymousId: detail.id.slice(0, 8),
    publication: detail.publication ? {
      number: detail.publication.publication_no,
      correctionPending: detail.publication.correction_pending,
    } : undefined,
    title: version?.title || '未命名论文',
    abstract: version?.abstract ?? '',
    studentId: detail.student?.student_no ?? '',
    studentName: detail.student?.name ?? '',
    batchId: detail.review_batch?.id ?? '',
    batchName: detail.batch_name ?? '',
    discipline: displayDiscipline(version),
    keywords: version?.keywords ?? [],
    originalFileName: files.find((file) => file.purpose === 'SCHOOL_ARCHIVE')?.name ?? '',
    anonymousFileName: files.find((file) => file.purpose === 'EXPERT_REVIEW')?.name ?? '',
    stage: detail.stage as StudentThesisDetail['stage'],
    studentVisibleStage: studentVisibleStage(detail.stage),
    allowedActions: detail.allowed_actions as StudentThesisDetail['allowedActions'],
    timeline: detail.recent_events.map((event, index) => ({
      id: `${event.action}-${index}`,
      kind: event.action === 'withdraw' ? 'THESIS_WITHDRAWN'
        : event.to_stage === 'DRAFT' ? 'THESIS_RETURNED' : 'THESIS_SUBMITTED',
      occurredAt: beijingTime(event.created_at) || '时间未提供',
      message: [
        eventLabels[event.action] || '论文状态已更新',
        ['withdraw', 'reject_anonymization', 'terminate'].includes(event.action) && event.reason !== event.action
          ? event.reason : null,
      ].filter(Boolean).join(' · '),
    })),
    publicReason: detail.stage === 'DRAFT' ? draftFeedback(detail) || undefined : detail.return_reason ?? undefined,
    submissionSource: 'STUDENT',
    student: {
      id: detail.student?.student_no ?? '',
      name: detail.student?.name ?? '',
      tenantName: detail.student?.tenant_name ?? '',
    },
    form: {
      title: version?.title ?? '',
      abstract: version?.abstract ?? '',
      discipline: { code: version?.discipline_code ?? '', name: version?.discipline_name ?? '' },
      keywords: version?.keywords ?? [],
    },
    files,
    updatedAt: beijingTime(detail.updated_at) || '时间未提供',
    version: detail.version,
  }
}

export type WorkspaceEligibility = StudentEligibility & { activeThesisId?: string | null; hint?: string }

export function eligibilitySummary(elig: Eligibility): WorkspaceEligibility {
  let reason = ''
  let hint = ''
  if (!elig.eligible) {
    if (elig.status === 'UNASSIGNED') {
      reason = '尚未分配送审批次'
      hint = '请联系学校审核员核对学号并分配批次。'
    } else if (elig.batch_status === 'DRAFT') {
      reason = '批次尚未开放'
      hint = '学校开放批次后，请刷新资格。'
    } else if (elig.batch_status === 'SUBMISSION_CLOSED' || elig.batch_status === 'ARCHIVED') {
      reason = elig.batch_status === 'ARCHIVED' ? '批次已归档' : '批次已关闭新增'
      hint = '如需新建论文，请联系学校确认下一批次。'
    } else {
      reason = elig.status === 'SUSPENDED' ? '学校已暂停新建资格' : '暂不能新建论文'
      hint = '请联系学校审核员核实资格，恢复后再刷新。'
    }
  }
  return {
    eligible: elig.eligible, status: elig.status, reason, hint,
    batchId: elig.batch_id ?? '', batchName: [elig.batch_name, elig.batch_code].filter(Boolean).join(' · '),
    activeThesisId: elig.active_thesis_id,
    deadline: elig.deadline ? beijingTime(elig.deadline) + ' 北京时间' : '',
  }
}

export function fallbackEligibility(): StudentEligibility {
  return {
    eligible: true,
    status: 'ELIGIBLE',
    reason: '',
    batchId: 'seed-batch',
    batchName: '2026 年春季硕士论文盲审',
    deadline: '',
  }
}

export function selectSchoolResultQueue<T extends { stage: string }>(items: T[]): T[] {
  return items.filter((item) => item.stage === 'RESULT_PROCESSING' || item.stage === 'COMPLETED')
}

export type SchoolRow = DemoThesisSummary & {
  dispatchConfirmed?: boolean
  versionNo?: number | null
  checkedVersionNo?: number | null
  autoConclusion?: string | null
  titleNotFound?: boolean
  titleUnchecked?: boolean
  rulesChanged?: boolean
  formatIssueCount?: number
}

const schoolTime = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai', year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit',
})

export function toSchoolRow(detail: ThesisDetail | PreparationItem): SchoolRow {
  const version = detail.current_version
  return {
    id: detail.id,
    anonymousId: detail.id.slice(0, 8),
    title: version?.title || '未命名论文',
    stage: detail.stage as DemoThesisSummary['stage'],
    studentName: detail.student?.name ?? '',
    studentId: detail.student?.student_no ?? '',
    batchId: detail.review_batch?.id ?? '',
    batchName: detail.review_batch?.name ?? '',
    discipline: displayDiscipline(version),
    keywords: version && 'keywords' in version ? version.keywords : [],
    originalFileName: '',
    anonymousFileName: '',
    submissionSource: 'STUDENT',
    updatedAt: 'updated_at' in detail && detail.updated_at ? schoolTime.format(new Date(detail.updated_at)) : '',
    dispatchConfirmed: detail.dispatch_confirmed,
    versionNo: 'version_no' in detail ? detail.version_no : detail.current_version?.version_no,
    checkedVersionNo: 'checked_version_no' in detail ? detail.checked_version_no : null,
    autoConclusion: detail.anonymization?.auto_conclusion,
    titleNotFound: 'title_not_found' in detail && detail.title_not_found,
    titleUnchecked: 'title_unchecked' in detail && detail.title_unchecked,
    rulesChanged: 'rules_changed' in detail && detail.rules_changed,
    formatIssueCount: 'format_issue_count' in detail ? detail.format_issue_count : 0,
    allowedActions: ('allowed_actions' in detail ? detail.allowed_actions : []) as DemoThesisSummary['allowedActions'],
  }
}

/** An absent advice field means the original publication predates the public advice schema. */
export function toAnonymousResult(item: PublishedItem): DemoPublishedResult {
  return { expertAlias: item.alias, score: item.total, recommendation: item.recommendation,
    comment: item.overall_comment, issues: item.issues, revisionAdvice: item.revision_advice ?? null, submittedAt: '' }
}
