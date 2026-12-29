<script setup lang="ts">
import { beijingTime } from '@/api/taskTiming'
import type { PublicationInfo, ReviewOutcome, SchoolCorrectionState } from '@/api/results'

defineProps<{
  audience: 'student' | 'school' | 'supervisor'
  outcome: ReviewOutcome
  ruleVersion: string
  publication?: (Partial<PublicationInfo> & { correction_state?: SchoolCorrectionState }) | null
  correctionPending?: boolean
  historical?: boolean
}>()

const revisionAdvice = {
  student: '请对照主要问题和修改建议修订，并按学校安排在线下提交修改稿。',
  school: '请告知学生线下提交修改稿的要求和验收安排。',
  supervisor: '请对照评阅意见指导学生修改，并按学校安排线下办理。',
}
const failureAdvice = {
  student: '请核对评阅意见，并向学校确认后续安排。',
  school: '请核对评阅意见，并告知学生后续安排。',
  supervisor: '请协助学生核对评阅意见和学校的后续安排。',
}
</script>

<template>
  <section class="outcome" data-outcome aria-label="评分档位">
    <strong>评分档位：{{ outcome.label }}</strong>
    <span v-if="publication?.publication_no || correctionPending" class="edition">
      <b v-if="correctionPending" role="status">{{ audience === 'school' && publication?.correction_state === 'AWAITING_SCHOOL' ? '待确认更正' : '更正处理中' }}，{{ publication?.publication_no ? `第 ${publication.publication_no} 版` : '原发布结果' }}仍有效</b>
      <template v-else>第 {{ publication?.publication_no }} 版</template>
      <time v-if="publication?.published_at" :datetime="publication.published_at">{{ beijingTime(publication.published_at) }} 发布（北京时间）</time>
    </span>
    <details><summary>评分规则版本</summary><span>{{ruleVersion}}</span></details>
    <small v-if="!historical && outcome.code === 'REVISION_REQUIRED'">“修改后通过”是评分档位，不代表平台已验收修改稿。{{ revisionAdvice[audience] }}</small>
    <small v-else-if="!historical && outcome.code === 'FAIL'">{{ failureAdvice[audience] }}该结果不会自动开启新一轮评阅。</small>
    <slot />
  </section>
</template>

<style scoped>
.outcome { display: flex; align-items: baseline; flex-wrap: wrap; gap: .5rem 1rem; padding: .8rem 1rem; border-left: 4px solid #1b4f8a; background: #f3f7fa; }
.outcome strong { color: #173f70; }
.outcome span, .outcome small { color: #52616e; font-size: .75rem; }
.edition { display: flex; align-items: baseline; flex-wrap: wrap; gap: .2rem .65rem; }
.edition b { font-size: .8125rem; color: #814610; font-weight: 600; }
@media (max-width: 640px) {.outcome {gap:.35rem .65rem}.outcome strong {margin-right:auto}.outcome>span {order:1}.outcome small {order:2}}
.outcome details {font-size:.75rem;color:#52616e}
.outcome summary {cursor:pointer}
.outcome small { flex-basis: 100%; }
</style>
