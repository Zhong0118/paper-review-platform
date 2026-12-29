// Reviewers and anonymous receipts must describe a check code the same way.
export const checkLabels: Record<string, string> = {
  PHONE_CANDIDATE: '疑似手机号',
  ID_NUMBER_CANDIDATE: '疑似身份证号',
  EMAIL_CANDIDATE: '疑似邮箱地址',
  PRIVATE_CONTACT_REQUEST: '私下联系提示',
  EXPLICIT_CONCLUSION_CONFLICT: '结论不一致',
  REVIEW_TOPIC_MISMATCH: '评语主题待核对',
  INAPPROPRIATE_WORDING: '措辞待核对',
  SUSPECTED_TYPO: '疑似错别字',
  REPEATED_SENTENCE: '长句重复',
  OWN_HISTORY_SIMILARITY: '本人历史评语相似片段',
  SHORT_OVERALL: '总体评价偏短',
  SHORT_ISSUES: '主要问题偏短',
}
