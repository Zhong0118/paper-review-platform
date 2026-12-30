<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, ref, watch, onBeforeUnmount } from 'vue'
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter } from 'vue-router'

import BlindRail from '@/components/app/BlindRail.vue'
import PageHeader from '@/components/app/PageHeader.vue'
import { useScenarioService } from '@/demo/serviceProvider'
import { createThesis, getThesis, patchThesis, submitThesis, type ThesisDetail } from '@/api/theses'
import { beijingTime } from '@/api/taskTiming'
import PdfTransformDialog from '@/components/app/PdfTransformDialog.vue'
import RedactionPreview from '../components/RedactionPreview.vue'
import type { RedactionSelection } from '@/api/pdfTransforms'
import SensitiveFindingPanel from '@/components/app/SensitiveFindingPanel.vue'
import MaterialCheckHistory from '../components/MaterialCheckHistory.vue'
import { checkSensitiveThesis } from '@/api/sensitiveChecks'
import { uploadThesisFile } from '@/api/files'
import { draftFeedback, eligibilitySummary, studentFilesFrom, toStudentThesisDetail, type WorkspaceEligibility } from '@/api/adapters'
import { fetchEligibility } from '@/api/auth'
import { apiStatus, isConflict } from '@/api/errors'
import { useReadingAccess } from '@/composables/useReadingAccess'
import type { StudentDraftInput, StudentThesisDetail, ThesisFileMeta } from '@/demo/types'
import PortalLayout from '@/layouts/PortalLayout.vue'
import { portalMenus } from '@/router/menus'
import { useAuthStore } from '@/stores/auth'

import StudentIdentityPanel, {
  type StudentIdentityView,
} from '../components/StudentIdentityPanel.vue'
import { studentPrograms,type ProgramOptions } from '@/api/schoolPrograms'
import { getMyDisciplines, type CatalogOption } from '@/api/catalogs'
import DisciplineSelector from '../components/DisciplineSelector.vue'
import ThesisMaterialEditor, { type ValidationField } from '../components/ThesisMaterialEditor.vue'

const route = useRoute()
const router = useRouter()
const authStore = useAuthStore()
const demoEnabled = import.meta.env.VITE_DEMO_MODE === 'true'
const StudentDemoScenarioController = demoEnabled
  ? defineAsyncComponent(() => import('../components/StudentDemoScenarioController.vue'))
  : null
const service = demoEnabled ? useScenarioService() : null
const pendingUploads = ref<Partial<Record<'SCHOOL_ARCHIVE' | 'EXPERT_REVIEW', File>>>({})
const liveVersion = ref(1)
const realDetail = ref<ThesisDetail | null>(null)
const revisionNote = computed(() => realDetail.value ? draftFeedback(realDetail.value) : '')
const returnedBySchool = computed(() =>
  realDetail.value?.recent_events.filter(event => event.to_stage === 'DRAFT').at(-1)?.action === 'reject_anonymization')
async function recheckReturned() {
  const id = thesisId.value
  await checkDraft()
  await nextTick()
  if (id === thesisId.value && !checkError.value && !paused.value && !concealed.value) {
    document.querySelector<HTMLButtonElement>('[data-run-sensitive]')?.focus()
    document.querySelector('[data-sensitive-report]')?.scrollIntoView?.({ block: 'start' })
  }
}
const checking = ref(false)
const transformOpen = ref(false)
const redaction = ref<{ reportId: string; fileId: string; items: RedactionSelection[] }>()
const replaced = ref('')
const preparingTransform = ref(false)
const checkError = ref('')
let checkGeneration = 0
const editor = ref<InstanceType<typeof ThesisMaterialEditor>>()
const submitOpener = ref<HTMLButtonElement>()
const confirmDialog = ref<HTMLElement>()
const cancelConfirmation = ref<HTMLButtonElement>()
const thesisId = ref('')
const anonymousId = ref('')
const loading = ref(true)
const loadError = ref('')
const disciplineOptions = ref<CatalogOption[]>([])
const programs = ref<ProgramOptions>({catalog_id:null,items:[]})
const localCode = ref('')
const localOptions = computed(()=>programs.value.items.map(item=>({code:item.code,name:`${item.name} · ${item.official_code} ${item.official_name}`})))
const shownProgram = computed(()=>{
  const choice=localOptions.value.find(item=>item.code===localCode.value)
  if(choice)return choice
  const old=realDetail.value?.current_version?.school_program
  return old && old.code===localCode.value ? {code:old.code,name:old.name} : undefined
})
function chooseProgram(value:{code:string;name:string}) {
  const item=programs.value.items.find(p=>p.code===value.code)
  if(!item)return
  localCode.value=item.code
  const official={code:item.official_code,name:item.official_name}
  if(!thesisId.value)newDiscipline.value=official
  else updateForm({...form.value,discipline:official})
}
function selectedProgram(){
  return programs.value.catalog_id && localCode.value ? {program:{catalog_id:programs.value.catalog_id,code:localCode.value}} : {}
}
const createTitle = ref('')
const createKeywordText = ref('')
const createBatch = ref<WorkspaceEligibility>()
const staleBatch = ref('')
const createError = ref('')
const existingId = ref('')
const createKeywords = computed(()=>[...new Set(createKeywordText.value.split(/[,，;；、\n]/).map(x=>x.trim()).filter(Boolean))])
const newDiscipline = ref<{code:string;name:string}>()
const cannotStart = computed(() => createBatch.value && (
  !createBatch.value.eligible || !createBatch.value.batchId || !!createBatch.value.activeThesisId
))
const dirty = ref(false)
const hasPendingFiles = computed(() => !!(pendingUploads.value.SCHOOL_ARCHIVE || pendingUploads.value.EXPERT_REVIEW))
const hasUnsavedChanges = computed(() => dirty.value || hasPendingFiles.value)
const saving = ref(false)
const canCreate = computed(() => !!createBatch.value && !cannotStart.value && !existingId.value &&
  !!newDiscipline.value && !!createTitle.value.trim() && createKeywords.value.length > 0 && createKeywords.value.length <= 5 && !saving.value)
const saveFailed = ref(false)
const contentRevision = ref('')
const saveConflict = ref(false)
const serverCopy = ref<ThesisDetail | null>(null)
async function compareServerCopy() {
  const gen=checkGeneration, id=thesisId.value
  try {
    const copy=await getThesis(id)
    if(gen===checkGeneration && id===thesisId.value) serverCopy.value=copy
  } catch { if(gen===checkGeneration) validationError.value='读取服务器版本失败，请重试。' }
}
const lastSavedAt = ref('')
const formRevision = ref(0)
const validationError = ref('')
const fieldError = ref<{field: ValidationField; message: string}>()
const rejectedFile = ref<{field: 'original' | 'anonymous'; message: string}>()
const submitError = ref('')
let submitAttempt: {snapshot:string; key:string}|undefined
const showConfirmation = ref(false)
const submitting = ref(false)
const refreshingChecklist = ref(false)
const demoDialogOpen = ref(false)
const form = ref<StudentDraftInput>({
  title: '',
  abstract: '',
  discipline: { code: '', name: '' },
  keywords: [],
  files: [],
})
const filePurposes = [['SCHOOL_ARCHIVE','original'], ['EXPERT_REVIEW','anonymous']] as const
const clearedMaterials = computed(() => realDetail.value
  ? studentFilesFrom(realDetail.value).filter(saved => !form.value.files.some(file => file.purpose === saved.purpose))
  : [])

function selectedFilesMatch(detail: ThesisDetail) {
  return filePurposes.every(([local, purpose]) => {
    const selected = form.value.files.find(file => file.purpose === local)
    if (!selected || pendingUploads.value[local]) return true
    const bound = detail.current_version?.files.find(file => file.purpose === purpose)
    return bound?.file_id === selected.id && bound.filename === selected.name
  })
}

const identity = ref<StudentIdentityView>({
  school: '海岳大学',
  college: '计算机学院',
  studentId: '20260042',
  studentName: '林知远',
  trainingLevel: '硕士研究生',
  degreeType: '工学硕士',
  supervisor: '赵文博教授',
  batch: '2026 年春季硕士论文盲审',
  deadline: '2026-05-20 18:00',
})

function copyFiles(files: ThesisFileMeta[]) {
  return files.map((file) => ({ ...file }))
}

async function loadDraft() {
  const gen=++checkGeneration
  loading.value = true
  loadError.value = ''
  try {
    const requestedId = String(route.query.thesisId ?? (demoEnabled ? 'thesis-main' : 'new'))
    let liveDetail: ThesisDetail | null = null
    let thesis: StudentThesisDetail
    if (demoEnabled && service) {
      thesis = requestedId === 'new'
        ? await service.createStudentDraft()
        : await service.getStudentThesis(requestedId)
    } else {
      if (requestedId === 'new') {
        const batch = eligibilitySummary(await fetchEligibility())
        if (gen !== checkGeneration) return
        createBatch.value = batch
        staleBatch.value = ''
        createError.value = ''
        existingId.value = batch.activeThesisId ?? ''
        thesisId.value = ''
        if (cannotStart.value) return
      }
      const [official,local] = await Promise.all([getMyDisciplines(),studentPrograms(requestedId==='new'?undefined:requestedId)])
      if (gen!==checkGeneration) return
      disciplineOptions.value=official;programs.value=local;localCode.value='';newDiscipline.value=undefined
      if (requestedId === 'new') return
      liveDetail = await getThesis(requestedId)
      if (gen!==checkGeneration) return
      contentRevision.value=liveDetail.current_version?.content_revision ?? ''
      realDetail.value = liveDetail
      localCode.value=liveDetail.current_version?.school_program?.code ?? ''
      thesis = toStudentThesisDetail(liveDetail)
    }
    liveVersion.value = thesis.version ?? 1
    thesisId.value = thesis.id
    anonymousId.value = thesis.anonymousId
    form.value = {
      title: thesis.form.title,
      abstract: thesis.form.abstract,
      discipline: { ...thesis.form.discipline },
      keywords: [...thesis.form.keywords],
      files: copyFiles(thesis.files),
    }
    identity.value = liveDetail ? {
      school: liveDetail.student?.tenant_name || '未提供',
      college: liveDetail.student?.college_name || '未提供',
      studentId: liveDetail.student?.student_no || '未提供',
      studentName: liveDetail.student?.name || '未提供',
      trainingLevel: '未提供',
      degreeType: liveDetail.student?.degree_type || '未提供',
      supervisor: liveDetail.student?.supervisor_name || '未提供',
      batch: liveDetail.review_batch?.name || liveDetail.batch_name || '未提供',
      deadline: liveDetail.review_batch?.end_at || '未设置',
    } : {
      ...identity.value,
      school: thesis.student.tenantName || identity.value.school,
      studentId: thesis.studentId || thesis.student.id,
      studentName: thesis.studentName || thesis.student.name,
      batch: thesis.batchName || identity.value.batch,
    }
    if (requestedId === 'new') {
      await router.replace({ query: { ...route.query, thesisId: thesis.id } })
    }
    dirty.value = false
  } catch (error) {
    if (gen!==checkGeneration) return
    loadError.value = error instanceof Error ? error.message : '论文材料加载失败。'
  } finally {
    if(gen===checkGeneration) loading.value = false
  }
}

async function startDraft() {
  if (!canCreate.value || !newDiscipline.value || !createBatch.value) return
  saving.value=true; createError.value=''
  const generation=checkGeneration
  try {
    const draft=await createThesis({expected_batch_id:createBatch.value.batchId,title:createTitle.value.trim(),abstract:'',keywords:createKeywords.value,
      ...selectedProgram(),discipline_code:newDiscipline.value.code,discipline_name:newDiscipline.value.name})
    if (generation!==checkGeneration) return
    dirty.value = false
    await router.replace({query:{...route.query,thesisId:draft.id}})
  } catch (error) {
    if (generation!==checkGeneration) return
    const body=(error as {response?:{data?:{code?:string;message?:string;data?:{id?:string}}}})?.response?.data
    if (body?.code === 'VERSION_CONFLICT' && body.data?.id) {
      existingId.value = body.data.id
      createError.value = '本批次已有有效论文。'
    } else {
      createError.value = body?.message ?? (error instanceof Error ? error.message : '创建草稿失败，请重试。')
      if (body?.code === 'VERSION_CONFLICT' || body?.code === 'ACCESS_DENIED') {
        staleBatch.value = createBatch.value.batchName
        createBatch.value = undefined
      }
    }
  } finally { if (generation === checkGeneration) saving.value=false }
}

function updateForm(value: StudentDraftInput, field?: keyof StudentDraftInput) {
  replaced.value = ''
  if (field === 'files' && rejectedFile.value) {
    const purpose = rejectedFile.value.field === 'original' ? 'SCHOOL_ARCHIVE' : 'EXPERT_REVIEW'
    const previous = form.value.files.find(f => f.purpose === purpose)
    if (!value.files.some(f => f.id === previous?.id)) rejectedFile.value = undefined
  }
  form.value = value
  for (const purpose of ['SCHOOL_ARCHIVE', 'EXPERT_REVIEW'] as const) {
    if (!value.files.some(file => file.purpose === purpose)) delete pendingUploads.value[purpose]
  }
  formRevision.value += 1
  // 真实模式单独跟踪待上传文件。恢复选用已上传的文件无需再保存论文信息。
  if (demoEnabled || field !== 'files') dirty.value = true
  saveFailed.value = false
  validationError.value = ''
}

function onNativeFile(payload: { purpose: ThesisFileMeta['purpose']; file: File }) {
  if (demoEnabled) return
  if (payload.purpose === 'SCHOOL_ARCHIVE' || payload.purpose === 'EXPERT_REVIEW') {
    pendingUploads.value[payload.purpose] = payload.file
  }
}

function draftSnapshot(): StudentDraftInput {
  return {
    title: form.value.title,
    abstract: form.value.abstract,
    discipline: { ...form.value.discipline },
    keywords: [...form.value.keywords],
    files: copyFiles(form.value.files),
  }
}

async function persistDraft(revision: number, mode: 'all' | 'check' = 'all') {
  if (saving.value || !thesisId.value) return false
  if (rejectedFile.value && (mode === 'all' || rejectedFile.value.field === 'anonymous')) {
    await focusIssue(rejectedFile.value.field, rejectedFile.value.message)
    return false
  }
  const gen=checkGeneration
  const snapshot = draftSnapshot()
  saving.value = true
  saveFailed.value = false
  try {
    const saved =
      demoEnabled && service
        ? await service.saveStudentDraft(thesisId.value, snapshot)
        : await patchThesis(thesisId.value, {
            expected_content_revision:contentRevision.value,
            ...(localCode.value !== (realDetail.value?.current_version?.school_program?.code ?? '') ? selectedProgram() :
              {discipline_code:snapshot.discipline.code,discipline_name:snapshot.discipline.name}),
            title: snapshot.title,
            abstract: snapshot.abstract,
            keywords: snapshot.keywords,
          })
    if (gen!==checkGeneration) return false
    if (!demoEnabled) {
      // 元数据已独立提交。即使后续上传失败，重试也须与这次保存的专业比较。
      realDetail.value = saved as ThesisDetail
      contentRevision.value = realDetail.value.current_version?.content_revision ?? ''
      let uploaded = false
      for (const [local, purpose] of filePurposes) {
        if (revision !== formRevision.value) return false
        if (mode === 'check' && purpose === 'original') continue
        const file = pendingUploads.value[local]
        if (!file) continue
        if (!authStore.accessToken) throw new Error('会话已失效，请重新登录')
        const fileId = await uploadBoundFile(purpose, file)
        if (pendingUploads.value[local] === file) {
          const selected = form.value.files.find(item => item.purpose === local)
          if (selected) selected.id = fileId
          delete pendingUploads.value[local]
        }
        if (revision !== formRevision.value) return false
        uploaded = true
      }
      if (uploaded || mode === 'check') {
        const detail = await getThesis(thesisId.value)
        if (gen !== checkGeneration || revision !== formRevision.value) return false
        if ((detail.current_version?.content_revision ?? '') !== contentRevision.value) {
          saveConflict.value = true
          return false
        }
        realDetail.value = detail
      }
      if (!selectedFilesMatch(realDetail.value)) {
        saveConflict.value = true
        return false
      }
    }
    saveConflict.value=false; serverCopy.value=null
    if (!demoEnabled) liveVersion.value = realDetail.value?.version ?? liveVersion.value
    if (formRevision.value === revision) dirty.value = false
    lastSavedAt.value =
      demoEnabled && saved && 'updatedAt' in saved
        ? String(saved.updatedAt)
        : beijingTime(realDetail.value?.updated_at ?? new Date().toISOString()) + ' 北京时间'
    return true
  } catch(error) {
    if(gen!==checkGeneration) return false
    saveConflict.value = isConflict(error)
    saveFailed.value = true
    return false
  } finally {
    if(gen===checkGeneration) saving.value=false
  }
}

async function uploadBoundFile(purpose: 'original' | 'anonymous', file: File) {
  const gen = checkGeneration
  const result = await uploadThesisFile({ thesisId: thesisId.value, purpose, file, revision: contentRevision.value })
    .catch(async error => {
      const local = purpose === 'original' ? 'SCHOOL_ARCHIVE' : 'EXPERT_REVIEW'
      const status = apiStatus(error)
      if (gen === checkGeneration && pendingUploads.value[local] === file && (status === 413 || status === 422)) {
        const message = status === 413
          ? '文件超过上传大小限制，请选择较小的 PDF。'
          : '文件校验失败，请选择完整、未加密的 PDF。'
        rejectedFile.value = { field: purpose, message }
        if (!showConfirmation.value) await focusIssue(purpose, message)
      }
      throw error
    })
  const detail = realDetail.value
  const version = detail?.current_version
  if (gen !== checkGeneration || !detail || !version || !result?.file_id || !result.content_revision) {
    throw new Error('材料版本已变化，请核对后重试')
  }
  // 每份上传独立生效，下一份失败时仍须能恢复刚绑定的文件。
  const files = version.files.filter(item => item.purpose !== purpose)
  files.push({ purpose, file_id: result.file_id, filename: file.name })
  realDetail.value = { ...detail, current_version: { ...version, content_revision: result.content_revision, files } }
  contentRevision.value = result.content_revision
  return result.file_id
}

async function checkDraft() {
  if (checking.value || saving.value || submitting.value || preparingTransform.value || !thesisId.value) return
  if (!form.value.files.some(file => file.purpose === 'EXPERT_REVIEW')) {
    checkError.value = ''
    return focusIssue('anonymous', '请先选择匿名 PDF 材料')
  }
  const request = ++checkGeneration
  const revision = formRevision.value
  checking.value = true; checkError.value = ''; replaced.value = ''
  try {
    if (!await persistDraft(revision, 'check')) return
    if (request !== checkGeneration || revision !== formRevision.value) return
    const detail = realDetail.value
    if (!detail) return
    const anonymous = detail.current_version?.files.find(f=>f.purpose === 'anonymous')
    if (!anonymous) { checkError.value = '请先选择匿名 PDF 材料'; return }
    const report = await checkSensitiveThesis(detail.id,{expected_version:detail.version,file_id:anonymous.file_id})
    if (request !== checkGeneration || revision !== formRevision.value) return
    realDetail.value = {...detail,anonymization:report}
  } catch(e) { if (request === checkGeneration) checkError.value = e instanceof Error ? e.message : '检测失败，请重试' }
  finally { if (request === checkGeneration) checking.value = false }
}
function clearEditor() {
  submitAttempt=undefined; checkGeneration++; dirty.value=false; pendingUploads.value={}; formRevision.value++
  fieldError.value=undefined; rejectedFile.value=undefined; validationError.value=''
  checkError.value=''; transformOpen.value=false; redaction.value=undefined; replaced.value=''
  thesisId.value=''; realDetail.value=null; serverCopy.value=null; contentRevision.value=''; saveConflict.value=false
  createBatch.value=undefined; newDiscipline.value=undefined; staleBatch.value=''
  form.value={title:'',abstract:'',keywords:[],discipline:{code:'',name:''},files:[]}
  createTitle.value=''; createKeywordText.value=''; createError.value=''; existingId.value=''; lastSavedAt.value='';saveFailed.value=false
  saving.value=false; submitting.value=false; showConfirmation.value=false; checking.value=false
}
watch(()=>route.query.thesisId, (id,old)=>{
  if(demoEnabled || id===old || route.path!=='/student/thesis/edit') return
  clearEditor(); void loadDraft()
})
function confirmLeave() {
  return !hasUnsavedChanges.value || window.confirm('当前修改尚未保存，确认离开吗？')
}
function warnBeforeUnload(event: BeforeUnloadEvent) {
  event.preventDefault()
  event.returnValue = true
}
watch(hasUnsavedChanges, (unsaved, _, onCleanup) => {
  if (!unsaved) return
  window.addEventListener('beforeunload', warnBeforeUnload)
  onCleanup(() => window.removeEventListener('beforeunload', warnBeforeUnload))
})
onBeforeRouteUpdate((to,from)=> from.query.thesisId===to.query.thesisId || confirmLeave())
watch(() => [authStore.user?.id,authStore.user?.tenantId,authStore.user?.role], () => {
  clearEditor(); loading.value=true
  if(authStore.user && !demoEnabled) void loadDraft()
})
onBeforeUnmount(()=>{checkGeneration++})

function materialsUnavailable() {
  if (hasUnsavedChanges.value) {
    // 单独检测匿名稿时，原稿可能还在等待上传。
    saveConflict.value = true
    serverCopy.value = null
    return
  }
  const id = thesisId.value
  clearEditor()
  thesisId.value = id
  loadError.value = '草稿已变化或无法访问，已关闭材料预览。请重新加载后核对。'
}

// 转换弹窗和检测报告共用一次草稿复核，不用后台响应回填正在编辑的表单。
const reportInvalidated = computed(() => dirty.value || saveConflict.value || !!pendingUploads.value.EXPERT_REVIEW ||
  !form.value.files.some(file => file.purpose === 'EXPERT_REVIEW'))
const { paused, concealed, retry } = useReadingAccess(
  () => {
    const detail = realDetail.value
    if (detail?.stage !== 'DRAFT' || loading.value || saving.value || checking.value ||
        submitting.value || refreshingChecklist.value) return null
    return transformOpen.value || (!reportInvalidated.value && detail.anonymization.source_metadata && !detail.anonymization.stale)
      ? detail : null
  },
  async (detail, signal, readingCheck) => {
    const fresh = await getThesis(detail.id, { signal, readingCheck })
    if (fresh.id !== detail.id || fresh.stage !== 'DRAFT' || fresh.version !== detail.version ||
        !fresh.current_version?.is_editable || fresh.current_version.id !== detail.current_version?.id ||
        fresh.current_version.content_revision !== detail.current_version?.content_revision) return false
    if (transformOpen.value) return true
    if (redaction.value && fresh.anonymization.report_id !== redaction.value.reportId) return false
    const source = detail.anonymization.source_metadata
    const next = fresh.anonymization.source_metadata
    return !!source && !!next && !fresh.anonymization.stale && next.file_id === source.file_id &&
      next.terms_version === source.terms_version && next.detector_version === source.detector_version &&
      next.input_sha256 === source.input_sha256
  },
  materialsUnavailable,
)

function closeTransform(reason?: 'unavailable' | 'cancelFailed') {
  transformOpen.value = false
  if (reason === 'unavailable') materialsUnavailable()
  else if (reason === 'cancelFailed') checkError.value = '已关闭预览，未能确认服务器取消结果。请重新打开论文核对材料。'
}

async function openTransform() {
  if (saving.value || submitting.value || checking.value || preparingTransform.value) return
  preparingTransform.value = true; checkError.value = ''
  const revision = formRevision.value
  const identity = authStore.user?.id
  try {
    if (!await persistDraft(revision)) return
    if (revision !== formRevision.value || identity !== authStore.user?.id) return
    if (!loadError.value && realDetail.value?.stage === 'DRAFT') transformOpen.value = true
  } catch(e) { checkError.value = e instanceof Error ? e.message : 'PDF 材料准备失败' }
  finally { preparingTransform.value = false }
}
async function appliedTransform() { transformOpen.value = false; await loadDraft() }

const canReplace = computed(() => !!realDetail.value?.anonymization.report_id && !hasUnsavedChanges.value &&
  !reportInvalidated.value && !clearedMaterials.value.length && !rejectedFile.value)
function previewReplacement(indexes: number[]) {
  const report = realDetail.value?.anonymization
  if (!canReplace.value || !report?.report_id || !report.source_metadata || report.stale || !indexes.length) return
  const items = indexes.map(index => {
    const finding = report.findings[index]!
    return { index, page: finding.page_number!, term: finding.matched_text }
  })
  checkError.value = ''
  redaction.value = { reportId: report.report_id, fileId: report.source_metadata.file_id, items }
}

// 有待预览的勾选时，底栏提交降为次按钮，仍可直接提交。
const findingPanel = ref<InstanceType<typeof SensitiveFindingPanel>>()
const redactCount = computed(() => findingPanel.value?.selectedCount ?? 0)
function closeReplacement(reason?: 'unavailable' | 'cancelFailed') {
  redaction.value = undefined
  closeTransform(reason)
}

async function recheckReplacement(fileId: string) {
  redaction.value = undefined
  const reload = loadDraft()
  const request = checkGeneration
  await reload
  if (request !== checkGeneration) return
  if (loadError.value) {
    loadError.value = '匿名版已替换，草稿未能重新加载。请重新加载后检测匿名版。'
    return
  }
  const detail = realDetail.value
  if (!detail || detail.stage !== 'DRAFT' ||
      !detail.current_version?.files.some(f => f.purpose === 'anonymous' && f.file_id === fileId)) {
    checkError.value = '当前稿件已变化，请核对材料后重新检测。'
    return
  }
  const revision = formRevision.value
  checking.value = true
  replaced.value = '已替换匿名版，正在复检…'
  try {
    const report = await checkSensitiveThesis(detail.id, { expected_version:detail.version, file_id:fileId })
    if (request !== checkGeneration || revision !== formRevision.value) return
    realDetail.value = { ...detail, anonymization:report }
    replaced.value = '匿名版已替换并复检'
  } catch {
    if (request !== checkGeneration) return
    replaced.value = ''
    checkError.value = '匿名版已替换，未能确认复检结果。请点击「保存并检测匿名版」重试。'
  } finally {
    if (request === checkGeneration) {
      checking.value = false
      await nextTick()
      document.querySelector<HTMLElement>('[data-sensitive-report]')?.scrollIntoView?.({block:'center'})
    }
  }
}

async function saveDraft() {
  if (checking.value || submitting.value || preparingTransform.value || refreshingChecklist.value) return
  await persistDraft(formRevision.value)
}

const issues = computed(() => {
  const items: Array<{field: ValidationField | null; message: string}> = []
  const add = (field: ValidationField | null, message: string) => items.push({field, message})
  if (!demoEnabled && !realDetail.value?.draft_eligibility_status)
    add(null, '缺少原批次资格记录，请联系学校审核员')
  if (!form.value.title.trim()) add('title', '请填写论文题目。')
  if (!form.value.abstract.trim()) add('abstract', '请填写论文摘要。')
  if (!form.value.discipline.code) add('discipline', '请选择学科专业。')
  else if (!demoEnabled && !disciplineOptions.value.some(d => d.code === form.value.discipline.code && d.name === form.value.discipline.name))
    add('discipline', '所选专业不在本校开放目录，请重选或联系学校审核员。')
  if (localCode.value && !programs.value.items.some(p=>p.code===localCode.value))
    add('discipline','校内专业当前不可选择，请重选或联系学校审核员。')
  if (!form.value.keywords.length) add('keywords', '请至少填写 1 个关键词。')
  if (rejectedFile.value) items.push(rejectedFile.value)
  if (!form.value.files.some(f => f.purpose === 'SCHOOL_ARCHIVE' && f.validationStatus === 'VALID'))
    add('original', clearedMaterials.value.some(f => f.purpose === 'SCHOOL_ARCHIVE') ? '请恢复使用或替换原始版论文。' : '请上传原始版论文。')
  if (!form.value.files.some(f => f.purpose === 'EXPERT_REVIEW' && ['VALID','REVIEW_REQUIRED'].includes(f.validationStatus)))
    add('anonymous', clearedMaterials.value.some(f => f.purpose === 'EXPERT_REVIEW') ? '请恢复使用或替换匿名版论文。' : '请上传匿名版论文。')
  return items
})

watch(issues, items => {
  const field = fieldError.value?.field
  if (field && !items.some(issue => issue.field === field)) fieldError.value = undefined
})

async function focusIssue(field: ValidationField, message: string) {
  fieldError.value = { field, message }
  await nextTick()
  editor.value?.focusField(field)
}

async function openSubmitConfirmation() {
  fieldError.value = undefined
  validationError.value = ''
  if (!demoEnabled) {
    if (refreshingChecklist.value || saving.value || checking.value || submitting.value) return
    const id = thesisId.value, generation = checkGeneration
    refreshingChecklist.value = true
    try {
      const [detail, options, local] = await Promise.all([getThesis(id), getMyDisciplines(), studentPrograms(id)])
      if (generation !== checkGeneration || id !== thesisId.value) return
      if (detail.stage !== 'DRAFT' || detail.version !== liveVersion.value ||
          detail.current_version?.id !== realDetail.value?.current_version?.id || (detail.current_version?.content_revision ?? '') !== contentRevision.value) {
        validationError.value = '论文状态或版本已变化，请刷新页面后核对。'; return
      }
      if (!selectedFilesMatch(detail)) {
        validationError.value = '已上传的材料与当前选择不一致，请刷新页面后重新核对。'
        return
      }
      realDetail.value = detail
      disciplineOptions.value = options
      programs.value=local
    } catch {
      validationError.value = '未能核对本批资格和开放专业，请重试。'; return
    } finally { refreshingChecklist.value = false }
  }
  const failure = issues.value[0]
  if (failure) {
    if (failure.field) return focusIssue(failure.field, failure.message)
    validationError.value = failure.message
    return
  }
  showConfirmation.value = true
  await nextTick()
  cancelConfirmation.value?.focus()
}

async function closeSubmitConfirmation() {
  if (submitting.value) return
  showConfirmation.value = false
  submitError.value = ''
  await nextTick()
  submitOpener.value?.focus()
}

function handleConfirmationKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault()
    void closeSubmitConfirmation()
    return
  }
  if (event.key !== 'Tab') return

  const focusable = Array.from(
    confirmDialog.value?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [],
  )
  if (focusable.length === 0) return
  const activeIndex = focusable.indexOf(document.activeElement as HTMLButtonElement)
  const nextIndex = event.shiftKey
    ? activeIndex <= 0
      ? focusable.length - 1
      : activeIndex - 1
    : activeIndex < 0 || activeIndex === focusable.length - 1
      ? 0
      : activeIndex + 1
  event.preventDefault()
  focusable[nextIndex]?.focus()
}

async function confirmSubmit() {
  if (submitting.value || checking.value || !thesisId.value) return
  const generation=checkGeneration
  submitting.value = true
  submitError.value = ''
  try {
    if (hasUnsavedChanges.value) {
      const revision = formRevision.value
      const saved = await persistDraft(revision)
      if (generation !== checkGeneration) return
      if (!saved) {
        submitError.value = rejectedFile.value?.message ?? '提交前保存失败，请重试。'
        return
      }
      if (formRevision.value !== revision) {
        submitError.value = '材料已发生新的修改，请重新确认提交。'
        return
      }
    }
    if (demoEnabled && service) await service.submitStudentThesis(thesisId.value)
    else {
      const snapshot=JSON.stringify([authStore.user?.id,thesisId.value,liveVersion.value,contentRevision.value])
      if(submitAttempt?.snapshot!==snapshot) submitAttempt={snapshot,key:crypto.randomUUID()}
      await submitThesis(thesisId.value, liveVersion.value, contentRevision.value,{idempotencyKey:submitAttempt.key})
    }
    if(generation!==checkGeneration) return
    dirty.value = false
    showConfirmation.value = false
    await router.push('/student/dashboard')
  } catch {
    if(generation!==checkGeneration) return
    submitError.value = demoEnabled ? '提交失败，请重试。' : '提交失败，请关闭确认框，重新核对资格、专业和文件后重试。'
  } finally {
    submitting.value = false
  }
}

onBeforeRouteLeave(confirmLeave)

void loadDraft()
</script>

<template>
  <PortalLayout
    :menu-items="portalMenus('student', demoEnabled)"
    active-path="/student/dashboard"
    :context-label="demoEnabled ? '学生端 · 海岳大学' : '学生端 · ' + (authStore.user?.tenantCode ?? '本校')"
    :user-name="authStore.user?.displayName ?? '林知远'"
    :background-locked="showConfirmation || demoDialogOpen"
  >
    <div class="edit-page">
      <PageHeader v-if="demoEnabled"
        title="论文信息与材料提交"
        description="提交前请同时核对原始论文与匿名版。匿名版不得包含姓名、导师、致谢及可识别个人身份的信息。"
      >
        <template #actions>
          <button
            class="button button--quiet"
            type="button"
            @click="router.push('/student/dashboard')"
          >
            返回工作台
          </button>
        </template>
      </PageHeader>

      <header v-else class="work-tools">
        <h1>{{ thesisId ? (revisionNote ? '修改并重新提交' : '论文信息与材料提交') : '新建送审论文' }}</h1>
        <button type="button" @click="router.push('/student/dashboard')">返回我的论文</button>
      </header>
      <BlindRail v-if="demoEnabled"
        audience="本人论文信息与学校审核状态"
        hidden-from="评审专家只能看到匿名论文号和匿名版材料"
        stage="提交准备"
      />

      <p v-if="loading" class="page-state">正在加载论文草稿…</p>
      <p v-else-if="loadError" class="page-state page-state--error" role="alert">{{ loadError }} <button type="button" @click="loadDraft">重试加载</button></p>

      <section v-else-if="!demoEnabled && !thesisId && createBatch && cannotStart" class="paper-form new-draft">
        <p v-if="createBatch.batchName" class="draft-batch">{{ createBatch.batchName }}</p>
        <p role="status">{{ existingId ? '本批次已有论文，不能重复创建。' : (createBatch.reason || '暂不能新建论文') + '。' + (createBatch.hint ?? '') }}</p>
        <div>
          <button v-if="existingId" class="button button--primary" type="button" data-open-existing @click="router.replace({query:{...route.query,thesisId:existingId}})">打开已有论文</button>
          <button v-else class="button button--quiet" type="button" data-refresh-batch @click="loadDraft">刷新资格</button>
        </div>
      </section>
      <fieldset v-else-if="!demoEnabled && !thesisId" class="paper-form new-draft" :disabled="saving">
        <p class="draft-batch">
          <span>{{ staleBatch ? '原送审批次（已失效）' : '送审批次' }}</span>
          <strong>{{ staleBatch || createBatch?.batchName }}</strong>
        </p>
        <label>论文题目
          <input v-model="createTitle" data-create-title maxlength="255" required placeholder="请输入完整论文题目" @input="dirty = true">
        </label>
        <label>关键词
          <input v-model="createKeywordText" data-create-keywords required placeholder="用逗号分隔关键词" @input="dirty = true"
            aria-describedby="keyword-count" :aria-invalid="createKeywords.length > 5">
          <small v-if="createKeywords.length > 5" id="keyword-count" role="alert">已填写 {{ createKeywords.length }} 个关键词，请精简至 5 个以内</small>
          <small v-else id="keyword-count">1 至 5 个，用逗号分隔{{ createKeywords.length ? ' · 已填写 ' + createKeywords.length + ' 个' : '' }}</small>
        </label>
        <template v-if="createBatch && !existingId">
          <template v-if="programs.catalog_id">
            <p>从本批固定的校内目录选择，校码后显示对应官方学科。</p>
            <DisciplineSelector :model-value="shownProgram" :options="localOptions" @update:model-value="chooseProgram"/>
            <p v-if="!localOptions.length">本批暂无开放的校内专业，请联系学校审核员。</p>
          </template>
          <DisciplineSelector v-else v-model="newDiscipline" :options="disciplineOptions" />
          <p v-if="!programs.catalog_id && !disciplineOptions.length">本校暂无可选学科，请联系学校审核员。</p>
        </template>
        <p v-if="createError" role="alert">{{ createError }}
          <button v-if="existingId" type="button" data-open-existing @click="router.replace({query:{...route.query,thesisId:existingId}})">打开已有论文</button>
          <button v-else type="button" data-refresh-batch @click="loadDraft">刷新资格与专业</button>
        </p>
        <footer>
          <span>创建后可填写摘要并上传论文，提交前可继续编辑</span>
          <button type="button" class="button button--primary" data-action="create-selected-draft" :disabled="!canCreate" @click="startDraft">{{saving ? '正在创建…' : '创建论文草稿'}}</button>
        </footer>
      </fieldset>
      <section v-else-if="!demoEnabled && realDetail && (realDetail.stage!=='DRAFT' || !realDetail.current_version?.is_editable)" class="paper-form">
        <h2>{{ realDetail.current_version?.title || '已有论文' }}</h2>
        <p>本批次已有这篇论文，当前版本不可编辑。请返回工作台查看进度和可执行操作。</p>
        <RouterLink to="/student/dashboard">查看我的论文</RouterLink>
      </section>
      <form v-else class="paper-form" @submit.prevent>
        <aside v-if="revisionNote" class="revision-note" :class="{ returned:returnedBySchool }" aria-label="重新提交前请核对">
          <span>{{ revisionNote }}</span>
          <button type="button" data-jump-anonymous @click="editor?.focusField('anonymous')">前往匿名稿</button>
          <button v-if="returnedBySchool" type="button" data-recheck-returned
            :disabled="checking || saving || submitting || preparingTransform || refreshingChecklist || paused || concealed || transformOpen || !!redaction"
            @click="recheckReturned">保存并复检匿名稿</button>
        </aside>
        <StudentIdentityPanel v-if="demoEnabled" :identity="identity" />
        <details v-else class="identity-summary">
          <summary>核对学籍与批次 · {{ identity.studentName }} · {{ identity.batch }}</summary>
          <StudentIdentityPanel :identity="identity" />
        </details>
        <ThesisMaterialEditor
          ref="editor"
          :pending-uploads="demoEnabled ? undefined : pendingUploads"
          :cleared-materials="clearedMaterials"
          :field-error="fieldError ?? rejectedFile"
          :model-value="form"
          :discipline-options="demoEnabled ? undefined : disciplineOptions"
          :identity-tokens="[identity.studentName, identity.studentId]"
          @update:model-value="updateForm"
          @native-file="onNativeFile">
          <template v-if="!demoEnabled && programs.catalog_id" #discipline="{error}">
            <div><p>校内专业 · 本批固定目录</p>
            <p v-if="!localCode">原稿已选官方学科 {{form.discipline.code}} {{form.discipline.name}}；可保留原稿，或主动改选校内专业。</p>
            <DisciplineSelector :model-value="shownProgram" :options="localOptions" :error="error" @update:model-value="chooseProgram"/>
            <p v-if="!localOptions.length">当前无可选项，请联系学校审核员。</p></div>
          </template>
          <template v-if="!demoEnabled && realDetail?.stage === 'DRAFT'" #file-actions>
            <button type="button" data-open-pdf-transform :disabled="saving || submitting || checking || preparingTransform || refreshingChecklist || !!clearedMaterials.length"
              @click="openTransform">{{ preparingTransform ? '正在保存材料…' : '保存并处理 PDF 材料' }}</button>
          </template>
          <template v-if="!demoEnabled && realDetail && !transformOpen" #inspection>
            <p v-if="paused" role="alert">暂时无法核对草稿，已暂停预览。<button type="button" @click="retry">重新核对</button></p>
            <p v-if="replaced" role="status" data-replaced>{{ replaced }}</p>
            <SensitiveFindingPanel v-if="!paused" ref="findingPanel" v-show="!concealed"
              :detail="realDetail" :busy="checking" @unavailable="materialsUnavailable"
              :allow-redact="canReplace" @redact="previewReplacement"
              :disabled="saving || submitting || preparingTransform || refreshingChecklist" :invalidated="reportInvalidated" @check="checkDraft" />
            <p v-if="hasPendingFiles && !reportInvalidated && realDetail.anonymization.report_id">先保存待上传的原始论文，再处理匿名版。</p>
            <p v-if="checkError" role="alert">{{checkError}}</p>
            <MaterialCheckHistory v-if="!paused && !concealed" :thesis-id="realDetail.id"
              :latest="realDetail.anonymization" :invalidated="reportInvalidated || realDetail.anonymization.stale" />
          </template>
        </ThesisMaterialEditor>
        <RedactionPreview v-if="redaction && realDetail" :thesis-id="realDetail.id" :version="realDetail.version"
          :content-revision="contentRevision" v-bind="redaction" :paused="paused || concealed"
          @retry="retry" @close="closeReplacement" @applied="recheckReplacement" />
        <Transition name="confirmation"><PdfTransformDialog v-if="transformOpen && realDetail" :thesis-id="realDetail.id" :version="realDetail.version" :content-revision="contentRevision"
          :files="realDetail.current_version?.files ?? []" :paused="paused || concealed"
          @retry="retry" @close="closeTransform" @applied="appliedTransform" /></Transition>
        <p v-if="validationError" class="validation-error" data-validation-error role="alert">
          {{ validationError }}
        </p>

        <section v-if="!demoEnabled && realDetail?.stage === 'DRAFT'" data-submit-checklist class="checklist">
          <h2>送审前核对</h2>
          <p v-if="realDetail.draft_eligibility_status === 'SUSPENDED'">原批次资格已暂停，仅限制新建论文；已有草稿仍可提交。</p>
          <p v-else-if="realDetail.draft_eligibility_status">已核对本论文的原批次资格记录</p>
          <ul v-if="issues.length" class="issues"><li v-for="issue in issues" :key="issue.message">
            {{issue.message}} <button v-if="issue.field" type="button" @click="focusIssue(issue.field, issue.message)">去填写</button>
          </li></ul>
          <p v-else class="ready">当前表单没有缺项，提交时将再次核验专业和文件。</p>
          <p v-if="hasPendingFiles">保存草稿或确认提交时会上传所选文件。</p>
        </section>
        <footer class="paper-form__footer">
          <div>
            <p v-if="demoEnabled">系统将在学校确认匿名检测结果后，才允许进入专家匹配环节。</p>
            <div v-if="saveConflict" data-save-status class="conflict" role="alert">其他页面已改动内容或材料。本页输入已保留，请核对服务器版本。
              <button type="button" @click="compareServerCopy">查看服务器版本</button>
              <dl v-if="serverCopy?.current_version"><dt>服务器题目和摘要</dt><dd>{{serverCopy.current_version.title}} · {{serverCopy.current_version.abstract}}</dd>
                <dt>专业与关键词</dt><dd>{{serverCopy.current_version.discipline_name}} {{serverCopy.current_version.school_program?.code}} · {{serverCopy.current_version.keywords.join('、')}}</dd>
                <dt>服务器材料</dt><dd>{{serverCopy.current_version.files.map(f=>f.filename).join('、') || '无'}}</dd></dl>
              <p>请另存所需输入后，重新打开论文进行合并。</p></div>
            <small v-else-if="rejectedFile" data-save-status>请更换{{ rejectedFile.field === 'original' ? '原始' : '匿名版' }}论文，或取消本次选择</small>
            <small v-else-if="saveFailed" data-save-status class="failed" role="alert">{{ hasPendingFiles ? '材料未全部保存，待上传文件已保留，请重试。' : '保存失败，请重试。' }}</small>
            <small v-else-if="dirty" data-save-status>
              草稿有未保存修改<span v-if="lastSavedAt"> · 上次保存 {{ lastSavedAt }}</span>
            </small>
            <small v-else-if="hasPendingFiles" data-save-status>草稿信息已保存，仍有文件待上传</small>
            <small v-else-if="clearedMaterials.length" data-save-status>草稿已保存，已上传的文件仍保留</small>
            <small v-else data-save-status class="saved">{{ demoEnabled && !lastSavedAt ? '暂无修改' : '草稿已保存' }}<span v-if="lastSavedAt"> · {{ lastSavedAt }}</span></small>
          </div>
          <div class="paper-form__actions">
            <button
              class="button button--quiet"
              data-action="save-draft"
              type="button"
              :disabled="!!rejectedFile || saving || checking || submitting || preparingTransform || refreshingChecklist"
              @click="saveDraft"
            >
              {{ saving ? '保存中…' : saveFailed && !rejectedFile ? '重新保存' : '保存草稿' }}
            </button>
            <button
              ref="submitOpener"
              class="button"
              :class="redactCount ? 'button--secondary' : 'button--primary'"
              data-action="open-submit-confirmation"
              type="button"
              :disabled="refreshingChecklist || saving || checking || submitting || preparingTransform"
              @click="openSubmitConfirmation"
            >
              提交学校审核
            </button>
          </div>
        </footer>
      </form>
    </div>

    <StudentDemoScenarioController
      v-if="StudentDemoScenarioController"
      :enabled="demoEnabled"
      @changed="loadDraft"
      @reset-dialog-change="demoDialogOpen = $event"
    />

    <template #modal>
      <div v-if="showConfirmation" class="dialog-backdrop">
        <section
          ref="confirmDialog"
          class="confirm-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-title"
          @keydown="handleConfirmationKeydown"
        >
          <h2 id="confirm-title">确认提交论文？</h2>
          <p>
            提交后将进入学校材料审核，已提交的文件不能直接替换。首次派单前，可在“我的论文”中撤回，修改后需重新提交。
          </p>
          <p v-if="submitError" class="confirm-dialog__error" data-submit-error role="alert">
            {{ submitError }}
          </p>
          <dl>
            <div>
              <dt>论文题目</dt>
              <dd>{{ form.title }}</dd>
            </div>
            <div>
              <dt>{{ demoEnabled ? '匿名论文号' : '论文编号' }}</dt>
              <dd>{{ anonymousId }}</dd>
            </div>
            <template v-if="!demoEnabled">
              <div v-for="[local, purpose] in filePurposes" :key="local">
                <dt>{{ purpose === 'original' ? '原始论文' : '匿名版论文' }}</dt>
                <dd>{{ form.files.find(file => file.purpose === local)?.name }}</dd>
              </div>
            </template>
          </dl>
          <footer>
            <button
              ref="cancelConfirmation"
              class="button button--quiet"
              data-action="close-submit-confirmation"
              type="button"
              @click="closeSubmitConfirmation"
            >
              继续检查
            </button>
            <button
              class="button button--primary"
              data-action="confirm-submit"
              type="button"
              :disabled="submitting"
              @click="confirmSubmit"
            >
              {{ submitting ? '正在提交…' : '确认提交' }}
            </button>
          </footer>
        </section>
      </div>
    </template>
  </PortalLayout>
</template>

<style scoped>
.edit-page, .paper-form { display:grid; grid-template-columns:minmax(0,1fr); gap:1rem; }
.edit-page { color:var(--color-text-body); font-size:.875rem; }
.edit-page:has(.new-draft) { width:min(100%,50rem); margin-inline:auto; }
.edit-page p { margin:0; line-height:1.65; }

.button {
  min-height:2.5rem;
  padding:0 1rem;
  border:1px solid transparent;
  border-radius:var(--radius-sm);
  font-size:.875rem;
  font-weight:550;
  cursor:pointer;
  transition:color var(--duration-fast),background-color var(--duration-fast),border-color var(--duration-fast);
}
.button:disabled { opacity:.55; cursor:default; }
.button--quiet { border-color:var(--color-border-strong); background:var(--color-bg); color:var(--color-text-body); }
.button--secondary { border-color:var(--color-primary-border); background:var(--color-bg); color:var(--color-primary); }
.button:is(.button--quiet,.button--secondary):hover:enabled { border-color:var(--color-border-hover); background:var(--color-surface-hover); }
.button--primary { border-color:var(--color-primary); background:var(--color-primary); color:var(--color-text-inverse); }
.button--primary:hover:enabled { border-color:var(--color-primary-hover); background:var(--color-primary-hover); }
.button--primary:active:enabled { border-color:var(--color-primary-active); background:var(--color-primary-active); }

/* 说明中的文字操作 */
.page-state button,
.new-draft [role=alert] button,
.checklist button,
.conflict button,
.edit-page :deep(.material-editor__inspection > p button) { color:var(--color-primary); font-weight:550; text-decoration:underline; text-underline-offset:.2em; cursor:pointer; }

/* 新建草稿 */
.new-draft { min-width:0; margin:0; padding:clamp(1rem,3vw,1.5rem); border:1px solid var(--color-border); border-radius:var(--radius-md); background:var(--color-bg); }
.new-draft > label { display:grid; gap:.375rem; color:var(--color-text-body); font-weight:550; }
.new-draft > label input { min-width:0; min-height:2.625rem; padding:.5rem .75rem; border:1px solid var(--color-border-strong); border-radius:var(--radius-sm); background:var(--color-bg); color:var(--color-text-primary); font-weight:400; transition:border-color var(--duration-fast); }
.new-draft > label input::placeholder { color:var(--color-text-tertiary); opacity:1; }
.new-draft > label input:hover { border-color:var(--color-border-hover); }
.new-draft > label input:focus-visible { border-color:var(--color-focus); outline-offset:0; }
.new-draft > label input[aria-invalid=true] { border-color:var(--color-danger); }
.new-draft small, .new-draft footer span { color:var(--color-text-secondary); font-size:.8125rem; font-weight:400; }
.new-draft [role=alert] { color:var(--color-danger); }
.draft-batch { display:flex; align-items:baseline; flex-wrap:wrap; gap:.25rem .75rem; padding-bottom:1rem; border-bottom:1px solid var(--color-border); color:var(--color-text-secondary); overflow-wrap:anywhere; }
.draft-batch strong { color:var(--color-text-strong); font-weight:600; }
.new-draft footer { display:flex; align-items:center; flex-wrap:wrap; gap:.75rem; justify-content:space-between; margin-top:.25rem; padding-top:1rem; border-top:1px solid var(--color-border); }

/* 退回或撤回说明 */
.revision-note { display:flex; align-items:center; flex-wrap:wrap; gap:.625rem 1rem; padding:.75rem 1rem; border:1px solid var(--color-status-warning-border); border-radius:var(--radius-md); background:var(--color-status-warning-bg); }
.revision-note.returned { border-color:var(--color-status-danger-border); background:var(--color-status-danger-bg); }
.revision-note span { flex:1 1 20rem; color:var(--color-text-strong); line-height:1.65; white-space:pre-line; overflow-wrap:anywhere; }
.revision-note button { min-height:var(--control-height); padding:0 .75rem; border:1px solid var(--color-border-strong); border-radius:var(--radius-sm); background:var(--color-bg); color:var(--color-primary); font-weight:550; white-space:nowrap; cursor:pointer; transition:border-color var(--duration-fast); }
.revision-note button:hover:enabled { border-color:var(--color-border-hover); }
.revision-note button:disabled { color:var(--color-text-disabled); cursor:default; }

.identity-summary summary { width:fit-content; max-width:100%; color:var(--color-primary); cursor:pointer; overflow-wrap:anywhere; }
.identity-summary[open] summary { margin-bottom:.625rem; }

[data-open-pdf-transform] { min-height:2rem; margin-left:auto; color:var(--color-primary); font-weight:550; cursor:pointer; }
[data-open-pdf-transform]:enabled:hover { text-decoration:underline; text-underline-offset:.25em; }
[data-open-pdf-transform]:disabled { color:var(--color-text-disabled); cursor:default; }
.edit-page [data-replaced] { margin-bottom:.5rem; padding:.5rem .75rem; border:1px solid var(--color-status-info-border); border-radius:var(--radius-sm); background:var(--color-status-info-bg); color:var(--color-status-info-fg); }

.page-state, .validation-error { padding:.75rem 1rem; border:1px solid var(--color-border); border-radius:var(--radius-md); background:var(--color-bg); color:var(--color-text-secondary); }
.page-state--error, .validation-error { border-color:var(--color-status-danger-border); background:var(--color-status-danger-bg); color:var(--color-status-danger-fg); }

.checklist { padding:.875rem 1rem; border:1px solid var(--color-border); border-radius:var(--radius-md); background:var(--color-bg); }
.checklist h2 { margin:0 0 .25rem; color:var(--color-text-strong); font-size:1rem; font-weight:600; }
.checklist p { color:var(--color-text-secondary); }
.checklist .ready { color:var(--color-success); }
.issues { margin:.375rem 0; padding:0; list-style:none; }
.issues li { padding:.375rem 0; border-top:1px solid var(--color-border-subtle); }

/* 底栏始终可达：左侧保存状态，右侧保存与提交 */
.paper-form__footer { position:sticky; z-index:3; bottom:0; display:flex; gap:.75rem 1rem; align-items:center; justify-content:space-between; padding:.75rem 1rem; border:1px solid var(--color-border); border-radius:var(--radius-md) var(--radius-md) 0 0; background:var(--color-bg); box-shadow:var(--shadow-sm); }
.paper-form__footer > div:first-child { min-width:0; overflow-wrap:anywhere; }
.paper-form__footer small, .paper-form__footer p { display:block; color:var(--color-text-secondary); font-size:.8125rem; font-variant-numeric:tabular-nums; }
.paper-form__footer .saved { color:var(--color-success); }
.paper-form__footer :is(.failed,.conflict) { color:var(--color-danger); }
.conflict { max-height:40dvh; overflow:auto; font-size:.8125rem; line-height:1.65; }
.conflict dl { margin:.5rem 0; color:var(--color-text-body); }
.conflict dt { color:var(--color-text-secondary); }
.conflict dd { margin:0 0 .375rem; }
.paper-form__actions { display:flex; flex:none; gap:.5rem; }

/* 提交确认 */
.dialog-backdrop { position:fixed; z-index:100; inset:0; display:grid; place-items:center; padding:1rem; background:var(--color-overlay); }
.confirm-dialog { width:min(30rem,100%); min-width:0; max-height:calc(100dvh - 2rem); overflow:auto; overflow-wrap:anywhere; padding:1.25rem 1.5rem; border-radius:var(--radius-md); background:var(--color-bg); box-shadow:var(--shadow-lg); color:var(--color-text-body); font-size:.875rem; }
.confirm-dialog h2 { margin:0; color:var(--color-text-strong); font-size:1.125rem; font-weight:600; }
.confirm-dialog p { margin:.5rem 0 0; color:var(--color-text-secondary); line-height:1.65; }
.confirm-dialog .confirm-dialog__error { padding:.5rem .75rem; border:1px solid var(--color-status-danger-border); border-radius:var(--radius-sm); background:var(--color-status-danger-bg); color:var(--color-status-danger-fg); }
.confirm-dialog dl { margin:1rem 0 0; padding:.75rem 1rem; border:1px solid var(--color-border); border-radius:var(--radius-sm); background:var(--color-paper); }
.confirm-dialog dl div { display:grid; grid-template-columns:5.5rem minmax(0,1fr); gap:.75rem; }
.confirm-dialog dl div + div { margin-top:.5rem; }
.confirm-dialog dt { color:var(--color-text-secondary); }
.confirm-dialog dd { margin:0; color:var(--color-text-strong); }
.confirm-dialog footer { display:flex; gap:.5rem; justify-content:flex-end; margin-top:1.25rem; }

@media (max-width:680px) {
  .new-draft .button { width:100%; }
  .revision-note button { flex:1 1 auto; min-height:2.5rem; }
  .paper-form__footer { align-items:stretch; flex-direction:column; gap:.5rem; margin-inline:-1rem; padding:.625rem 1rem max(.625rem,env(safe-area-inset-bottom)); border-inline:0; border-radius:0; }
  .paper-form__actions .button { flex:1; }
  .confirm-dialog footer .button { flex:1; }
}
</style>
