import { createPinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import { httpApi } from '@/api/request'
vi.mock('@/api/catalogs', () => ({ getDisciplines: async () => [{code:'0812',name:'计算机科学与技术'},{code:'0101',name:'哲学'}] }))
const api = vi.hoisted(() => ({ dispatchCandidates: vi.fn(), dispatchQueue: vi.fn(), assignExpert: vi.fn(), reassignExpert: vi.fn() }))
vi.mock('@/api/dispatch', async (original) => ({ ...await original<typeof import('@/api/dispatch')>(), ...api }))
vi.mock('@/composables/useTimeScope', () => ({ useTimeScope: () => ({ scope: ref('ALL'), identity: ref('platform'), meta: ref(null), request: () => [undefined, () => {}], setScope: vi.fn() }) }))
vi.mock('@/composables/useOperationsDashboard', () => ({ useOperationsDashboard: () => ({ status: ref('ALL'), data: ref(null), loading: ref(false), error: ref(''), listCount: ref(null), changed: ref(false), listAsOf: ref(''), load: vi.fn(), resetList: vi.fn(), receiveList: vi.fn(), drill: vi.fn() }) }))
import DispatchWorkbenchPage from '../pages/DispatchWorkbenchPage.vue'
import CandidateExpertTable, { type ExpertCandidate } from '../components/CandidateExpertTable.vue'
const ranked = { expert_id:'one', username:'one', display_name:'零分专家', discipline_codes:['0812'], direction_mismatch:false, avoided:false, service_status:'AVAILABLE', qualification_status:'APPROVED', candidate_version:7, thesis_version:3, match_score:0, match_rule_version:'expert-rank-v1', match_reasons:[], hard_allowed:true, allowed_actions:['ASSIGN_EXPERT'], unavailable_reasons:[], unit:'测试大学', title:'教授', research_directions:[] }
beforeEach(() => {
 vi.stubEnv('VITE_DEMO_MODE','false'); vi.resetAllMocks()
 api.dispatchQueue.mockResolvedValue([{ thesis_id:'thesis',thesis_version:3,title:'虚构论文',student_name:'虚构学生',discipline_code:'0812',stage:'READY_FOR_DISPATCH',allowed_actions:['ASSIGN_EXPERT'] }])
 api.dispatchCandidates.mockResolvedValue([ranked]); api.assignExpert.mockResolvedValue({})
})
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks() })
async function page(router?: Router) {
 const w=mount(DispatchWorkbenchPage,{global:{plugins:[createPinia(),...(router ? [router] : [])],stubs:{PortalLayout:{template:'<div><slot/><slot name="modal"/></div>'},TaskProgressSummary:true,PlatformDemoScenarioController:true}}})
 await flushPromises();return w
}
async function linkedPage() {
 const router=createRouter({ history:createMemoryHistory(), routes:[{ path:'/platform/dispatch', component:DispatchWorkbenchPage }] })
 await router.push('/platform/dispatch?expert=two&status_filter=WAITING')
 return { router, w:await page(router) }
}
const matching = { version:2, wait_minutes:30, require_match:true, waiting:false, ready_at:null }
const configuredPaper = { thesis_id:'paper', thesis_version:3, title:'匹配论文', student_name:'学生', discipline_code:'0812',
 stage:'READY_FOR_DISPATCH', allowed_actions:['ASSIGN_EXPERT'], matching }

it('uses the server waiting state, shows Beijing time and does not load waiting candidates', async () => {
 api.dispatchQueue.mockResolvedValue([{ ...configuredPaper, title:'待推论文', thesis_id:'later', allowed_actions:[],
  matching:{ ...matching, ready_at:'2026-11-19T08:05:00Z', waiting:true } }, configuredPaper])
 api.dispatchCandidates.mockResolvedValue([{...ranked,matching_version:2}])
 const w = await page()
 expect(api.dispatchCandidates).toHaveBeenCalledExactlyOnceWith('paper')
 expect(w.text()).toContain('16:05:00')
 expect(w.find('[data-thesis-id="later"]').exists()).toBe(false)
 const filter = w.get('[aria-label="跟进情况"]')
 await filter.setValue('waiting')
 expect(w.text()).toContain('待推论文')
 expect(w.text()).not.toContain('匹配论文')
 expect(w.find('[data-action="assign-experts"]').exists()).toBe(false)
 await filter.setValue('ready')
 expect(w.text()).not.toContain('待推论文')
 expect(w.get('[data-thesis-id="paper"]').text()).toContain('匹配专家')
})

it('reloads at the first server deadline without sending an invitation', async () => {
 vi.useFakeTimers({toFake:['setTimeout', 'clearTimeout']})
 try {
  api.dispatchQueue.mockImplementationOnce(async (_scope, report) => {
   report({asOf:'2026-12-28T10:59:59Z'})
   return [{...configuredPaper,allowed_actions:[],matching:{...matching,waiting:true,ready_at:'2026-12-28T11:00:00Z'}}]
  }).mockResolvedValueOnce([configuredPaper])
  api.dispatchCandidates.mockResolvedValue([{ ...ranked, matching_version:2 }])
  const w = await page()
  expect(api.dispatchCandidates).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1100)
  await flushPromises()
  expect(api.dispatchQueue).toHaveBeenCalledTimes(2)
  expect(api.dispatchCandidates).toHaveBeenCalledExactlyOnceWith('paper')
  expect(api.assignExpert).not.toHaveBeenCalled()
  w.unmount()
 } finally {
  vi.useRealTimers()
 }
})

it('requires a deliberate discipline selection, reloads on a version conflict and refreshes after saving', async () => {
 const row = {discipline_code:'0812',discipline_name:'计算机',version:0,wait_minutes:0,require_match:false}
 const get = vi.spyOn(httpApi,'get').mockResolvedValueOnce([row]).mockResolvedValueOnce([{...row,version:1,wait_minutes:30}])
 const put = vi.spyOn(httpApi,'put').mockRejectedValueOnce({ response:{ status:409 } }).mockResolvedValueOnce({...row,version:2,wait_minutes:30,require_match:true})
 const w = await page()
 expect(get).not.toHaveBeenCalled()
 await w.get('[data-dispatch-rules]').trigger('click'); await flushPromises()
 expect(get).toHaveBeenCalledWith('/platform-review/dispatch-rules')
 const save = () => w.get('[data-save-rule]')
 expect(save().attributes('disabled')).toBeDefined()
 async function choose() {
  await w.get('[data-action="open-discipline"]').trigger('click')
  await w.get('dialog input[type=search]').setValue('计算机')
  await w.get('[data-discipline="0812"]').trigger('click')
 }
 await choose()
 await w.get('dialog input[type=number]').setValue('10081')
 expect(save().attributes('disabled')).toBeDefined()
 await w.get('dialog input[type=number]').setValue('5')
 await save().trigger('click'); await flushPromises()
 expect(w.get('dialog [role=alert]').text()).toContain('重新选择')
 expect(save().attributes('disabled')).toBeDefined()
 await choose()
 expect(w.get<HTMLInputElement>('dialog input[type=number]').element.value).toBe('30')
 await w.get('dialog input[type=checkbox]').setValue(true)
 await save().trigger('click'); await flushPromises()
 expect(put).toHaveBeenLastCalledWith('/platform-review/dispatch-rules',
  {discipline_code:'0812',expected_version:1,wait_minutes:30,require_match:true},expect.objectContaining({idempotencyKey:expect.any(String)}))
 expect(w.find('dialog').exists()).toBe(false)
 expect(api.dispatchQueue).toHaveBeenCalledTimes(2)
 expect(api.dispatchCandidates).toHaveBeenCalledTimes(2)
})

it('discards stale candidates and reassigns with the matching version after a fresh lookup', async () => {
 api.dispatchQueue.mockResolvedValue([{...configuredPaper,allowed_actions:['REASSIGN_EXPERT'],reassignable_task:{id:'old',expert_id:'two'}}])
 const candidate = {...ranked, match_score:3, allowed_actions:['REASSIGN_EXPERT']}
 api.dispatchCandidates.mockResolvedValueOnce([{...candidate,matching_version:1}]).mockResolvedValue([{...candidate,matching_version:2}])
 const w = await page()
 expect(w.find('[data-expert-id]').exists()).toBe(false)
 await w.get('[data-refresh-paper]').trigger('click'); await flushPromises()
 await w.get('[data-expert-id="one"] input').setValue(true)
 await w.get('[data-action="reassign-selected"]').trigger('click')
 await w.get('[data-action="confirm-reassign"]').trigger('click'); await flushPromises()
 expect(api.reassignExpert).toHaveBeenCalledExactlyOnceWith('old','one',expect.anything(),7,2)
})
it('returns to the reviewed paper and expert, with secondary evidence separate from the score', async () => {
 const router=createRouter({history:createMemoryHistory(), routes:[
  {path:'/platform/dispatch', component:DispatchWorkbenchPage}, {path:'/platform/experts', component:{template:'<div/>'}},
 ]})
 await router.push('/platform/dispatch?expert=one&thesis=second')
 const row={...configuredPaper,matching:undefined}
 api.dispatchQueue.mockResolvedValue([row,{...row,thesis_id:'second'}])
 api.dispatchCandidates.mockResolvedValue([{...ranked,secondary_disciplines:['计算机应用技术'],
  secondary_matches:['计算机应用技术'],direction_keyword_matches:['图像分割'],profile_alerts:['STALE'],
  doctoral_supervisor:true,masters_supervisor:null,province_name:'江苏省'}])
 const w=await page(router)
 expect(api.dispatchCandidates).toHaveBeenCalledExactlyOnceWith('second')
 const candidate=w.get('[data-expert-id=one]')
 expect(candidate.text()).toContain('江苏省')
 expect(candidate.text()).toContain('博导')
 expect(candidate.text()).not.toContain('硕导')
 expect(candidate.text()).toContain('二级学科 · 计算机应用技术')
 expect(candidate.text()).toContain('方向与关键词 · 图像分割')
 expect(candidate.get('[data-column-cell=ranking]').text()).not.toContain('缺少匹配线索')
 expect(candidate.get<HTMLInputElement>('input').element.checked).toBe(false)
 await candidate.get('[data-open-expert]').trigger('click');await flushPromises()
 expect(router.currentRoute.value.fullPath.split('?')[0]).toBe('/platform/experts')
 expect(router.currentRoute.value.query).toEqual({thesis:'second',expert:'one'})
})
it('never substitutes the first paper for an unavailable or ambiguous return link',async()=>{
 const router=createRouter({history:createMemoryHistory(),routes:[{path:'/platform/dispatch',component:DispatchWorkbenchPage}]})
 await router.push('/platform/dispatch?expert=one&thesis=missing')
 const w=await page(router)
 expect(w.text()).toContain('原论文')
 await router.push('/platform/dispatch?expert=one&thesis=thesis&thesis=missing')
 await flushPromises()
 expect(api.dispatchCandidates).not.toHaveBeenCalled()
 expect(w.find('[data-expert-id]').exists()).toBe(false)
})
it('filters candidates by their secondary field without retaining a hidden selection', async () => {
 api.dispatchCandidates.mockResolvedValue([ranked,{...ranked,expert_id:'two',secondary_disciplines:['软件与理论']}])
 const w=await page()
 await w.get('[data-expert-id=one] input').setValue(true)
 await w.get('[data-candidate-search]').setValue('one')
 expect(w.get<HTMLInputElement>('[data-expert-id=one] input').element.checked).toBe(true)
 await w.get('[data-candidate-search]').setValue('软件与理论')
 expect(w.find('[data-expert-id=one]').exists()).toBe(false)
 expect(w.get('[data-action=assign-experts]').attributes('disabled')).toBeDefined()
 await w.get('[data-candidate-search]').setValue('')
 expect(w.get<HTMLInputElement>('[data-expert-id=one] input').element.checked).toBe(false)
})
it('expert link narrows namesakes by ID without selecting, and invalidates confirmation on navigation',async()=>{
 api.dispatchCandidates.mockResolvedValue([ranked,{...ranked,expert_id:'two',username:'trial.two'}])
 const {w,router}=await linkedPage()
 expect(w.findAll('[data-expert-id]')).toHaveLength(1)
 const box=w.get<HTMLInputElement>('[data-expert-id="two"] input')
 expect(box.element.checked).toBe(false)
 await box.setValue(true)
 await w.get('[data-action="assign-experts"]').trigger('click')
 expect(w.get('[role="dialog"]').text()).toContain('trial.two')
 for(const expert of ['unknown', ['one','two'], '']) {
  await router.push({query:{...router.currentRoute.value.query,expert}})
  await flushPromises()
  expect(w.find('[role="dialog"]').exists()).toBe(false)
  expect(w.find('[data-expert-id]').exists()).toBe(false)
  expect(w.text()).toContain('未找到指定专家')
 }
 await w.get('[data-clear-expert]').trigger('click');await flushPromises()
 expect(router.currentRoute.value.query).toEqual({status_filter:'WAITING'})
 expect(w.findAll('[data-expert-id]')).toHaveLength(2)
 expect(w.get('[data-action="assign-experts"]').attributes('disabled')).toBeDefined()
 expect(api.assignExpert).not.toHaveBeenCalled()
})
it('expert link shows a blocked match and its reason without hiding it behind the general toggle',async()=>{
 api.dispatchCandidates.mockResolvedValue([ranked,{...ranked,expert_id:'two',discipline_codes:['0101','9999'],hard_allowed:false,allowed_actions:[],unavailable_reasons:['学科不匹配']}])
 const {w}=await linkedPage()
 expect(w.get('.candidate-section header').text()).toContain('计算机科学与技术（0812）')
 expect(w.get('[data-expert-id="two"]').text()).toContain('哲学（0101）、9999')
 expect(w.get('[data-expert-id="two"] input').attributes('disabled')).toBeDefined()
 expect(w.get('[data-expert-id="two"]').text()).toContain('学科不匹配')
 expect(w.get('.dispatch-footer').text()).toContain('查看全部候选')
 expect(w.get('.dispatch-footer').text()).not.toContain('请选择一位专家')
 expect(w.find('[data-toggle-unavailable]').exists()).toBe(false)
 expect(w.find('[data-candidate-exclusions]').exists()).toBe(false)
})
it('selects a single candidate by radio and clears it without assigning', async () => {
 api.dispatchCandidates.mockResolvedValue([ranked,{...ranked,expert_id:'two',username:'second',display_name:'另一位专家'}])
 const w = await page()
 const radios = w.findAll<HTMLInputElement>('[data-expert-id] input[type=radio]')
 expect(radios).toHaveLength(2)
 expect(radios[0]!.element.name).toBeTruthy()
 expect(radios[1]!.element.name).toBe(radios[0]!.element.name)
 await radios[0]!.setValue(true)
 expect(w.get('.dispatch-footer').text()).toContain('零分专家')
 await radios[1]!.setValue(true)
 expect(radios.map(r => r.element.checked)).toEqual([false,true])
 expect(w.get('.dispatch-footer').text()).toContain('另一位专家')
 await w.get('[data-action=clear-candidate]').trigger('click')
 expect(radios.some(r => r.element.checked)).toBe(false)
 expect(w.get('[data-action=assign-experts]').attributes('disabled')).toBeDefined()
 expect(api.assignExpert).not.toHaveBeenCalled()
})
it('shows score as a rule, preserves a selectable zero, sends the reviewed thesis and expert versions',async()=>{
 const w=await page();expect(w.text()).toContain('expert-rank-v1');expect(w.text()).toContain('规则排序分');expect(w.text()).toContain('缺少匹配线索')
 await w.get('[data-expert-id="one"] input').setValue(true)
 await w.get('[data-action="assign-experts"]').trigger('click');await w.get('[data-action="confirm-assign"]').trigger('click');await flushPromises()
 expect(api.assignExpert).toHaveBeenCalledWith('thesis',ranked,expect.any(Object))
 expect(w.get('.dispatch-page__feedback').text()).toContain('虚构论文')
 expect(w.get('.dispatch-page__feedback').text()).toContain('one')
})
it('requires a fresh queue title when the selected paper changed before matching',async()=>{
 api.dispatchCandidates.mockResolvedValueOnce([{...ranked,thesis_version:5}])
 const w=await page()
 expect(w.find('[data-expert-id]').exists()).toBe(false)
 expect(w.get('[data-action="assign-experts"]').attributes('disabled')).toBeDefined()
 await w.get('[data-refresh-paper]').trigger('click');await flushPromises()
 expect(api.dispatchQueue).toHaveBeenCalledTimes(2)
 expect(w.get<HTMLInputElement>('[data-expert-id="one"] input').element.checked).toBe(false)
})
it('refreshes on 409 and requires selection and confirmation again',async()=>{
 api.assignExpert.mockRejectedValue({response:{status:409}})
 const w=await page();await w.get('[data-expert-id="one"] input').setValue(true)
 await w.get('[data-action="assign-experts"]').trigger('click');await w.get('[data-action="confirm-assign"]').trigger('click');await flushPromises()
 expect(api.dispatchCandidates).toHaveBeenCalledTimes(2);expect(api.assignExpert).toHaveBeenCalledTimes(1)
 expect(w.text()).toContain('重新选择');expect(w.get('[data-action="assign-experts"]').attributes('disabled')).toBeDefined()
})
it('checks the original task after a lost reassignment receipt without resending or assuming failure', async () => {
 const active = {
  thesis_id:'paper', thesis_version:3, title:'改派论文', student_name:'学生', discipline_code:'0812',
  stage:'UNDER_REVIEW', allowed_actions:['REASSIGN_EXPERT'], reassignable_task:{id:'old', expert_id:'previous'},
 }
 api.dispatchQueue.mockResolvedValueOnce([active]).mockRejectedValueOnce(new Error('队列读取失败')).mockResolvedValue([
  { ...active, thesis_id:'other' },
  { ...active, reassignable_task:{id:'new',expert_id:'one'} },
 ])
 api.dispatchCandidates.mockResolvedValue([{ ...ranked, allowed_actions:['REASSIGN_EXPERT'] }])
 api.reassignExpert.mockRejectedValue(new Error('timeout'))
 const w = await page()
 await w.get('[data-expert-id="one"] input').setValue(true)
 await w.get('[data-action="reassign-selected"]').trigger('click')
 await w.get('[data-action="confirm-reassign"]').trigger('click')
 await flushPromises()
 expect(api.dispatchQueue).toHaveBeenCalledTimes(2)
 expect(w.text()).not.toContain('未执行')
 expect(w.text()).toContain('未收到改派回执')
 expect(w.find('[data-action="reassign-selected"]').exists()).toBe(false)
 await w.get('.dispatch-page__error button').trigger('click')
 await flushPromises()
 expect(api.reassignExpert).toHaveBeenCalledExactlyOnceWith('old','one',expect.anything(),7)
 expect(w.text()).not.toContain('未收到改派回执')
 expect(w.get('.dispatch-page__feedback').text()).toContain('改派论文')
 expect(w.get('.dispatch-page__feedback').text()).toContain('one')
 expect(w.get('[data-thesis-id="paper"]').attributes('aria-pressed')).toBe('true')
 expect(w.get('[data-action="reassign-selected"]').attributes('disabled')).toBeDefined()
})
it('reuses a key only for a manually reconfirmed assignment with the original payload', async () => {
 api.dispatchCandidates.mockResolvedValue([ranked, { ...ranked, expert_id:'two', username:'two' }])
 api.assignExpert.mockRejectedValue({ response:{ status:504 } })
 const w = await page()
 async function assign(id: string) {
  await w.get(`[data-expert-id="${id}"] input`).setValue(true)
  await w.get('[data-action="assign-experts"]').trigger('click')
  await w.get('[data-action="confirm-assign"]').trigger('click')
  await flushPromises()
 }
 await assign('one')
 expect(api.assignExpert).toHaveBeenCalledTimes(1)
 expect(w.text()).toContain('未收到派单回执')
 expect(w.get('[data-action="assign-experts"]').attributes('disabled')).toBeDefined()
 await assign('one')
 api.dispatchCandidates.mockResolvedValue([{ ...ranked, expert_id:'two', username:'two', candidate_version:8 }])
 await assign('two')
 await assign('two')
 const keys = api.assignExpert.mock.calls.map(call => call[2].idempotencyKey)
 expect(keys).toHaveLength(4)
 expect(keys[0]).toBeTruthy()
 expect(keys[1]).toBe(keys[0])
 expect(keys[2]).not.toBe(keys[0])
 expect(keys[3]).not.toBe(keys[2])
})
it('shows only supplied real dispatch details without empty demo fields or duplicate discipline codes',async()=>{
 const w=await page();const detail=w.get('table[aria-label="派单论文"]')
 expect(detail.findAll('th').map(row=>row.text())).toEqual(['论文题名','学生','学科代码','任务状态','任务期限','操作'])
 const selected=detail.get('tr[aria-current=true]')
 const id=selected.get('[data-thesis-id]').attributes('data-thesis-id')!
 expect(id).toBe('thesis')
 expect(selected.get('td small').attributes('title')).toBe(id)
 expect(selected.findAll('td').slice(0,3).map(cell=>cell.text())).toEqual([`虚构论文 ${id.slice(0,8)}`,'虚构学生','0812'])
 expect(selected.text().match(/0812/g)).toHaveLength(1)
 expect(detail.text()).not.toContain('第 轮')
})
it('folds ineligible rows by default and keeps high scoring conflicts disabled',async()=>{
 const base:ExpertCandidate={id:'zero',alias:'E-01',rowType:'eligible',name:'零分',unit:'',title:'',discipline:{code:'0812',name:'计算机'},fields:[],keywordHits:[],conflictHit:false,activeTasks:0,acceptanceRate:'—',onTimeRate:'—',avgCompletionDays:0,feeStandard:0,matchReason:'可派'}
 const w=mount(CandidateExpertTable,{props:{rows:[{...base,matchScore:0},{...base,id:'blocked',name:'高分回避',conflictHit:true,conflictReason:'回避',rowType:'conflicted',matchScore:25,matchReasons:[{kind:'keyword',tag:'机器学习',points:2}]}],modelValue:[],showRanking:true}})
 expect(w.find('[data-expert-id="blocked"]').exists()).toBe(false)
 await w.get('[data-toggle-unavailable]').trigger('click')
 expect(w.get('[data-expert-id="blocked"] input').attributes('disabled')).toBeDefined();expect(w.get('[data-expert-id="blocked"]').text()).toContain('机器学习 +2')
 expect(w.get('[data-expert-id="blocked"] [data-column-cell="ranking"]').attributes('data-label')).toBe('规则排序分')
})

it('counts excluded people separately from overlapping reasons even when rows are expanded',async()=>{
 const blocked={...ranked,hard_allowed:false,allowed_actions:[],unavailable_reasons:['回避','回避','资格未通过']}
 api.dispatchCandidates.mockResolvedValue([blocked,{...blocked,expert_id:'two',unavailable_reasons:['资格未通过']}])
 const w=await page()
 expect(w.find('[aria-label="候选专家"]').exists()).toBe(false)
 expect(w.get('.dispatch-footer').text()).not.toContain('请选择一位专家')
 const note=()=>w.get('[data-candidate-exclusions]')
 expect(note().text()).toContain('2 位候选均不可派')
 expect(note().findAll('li').map(x=>x.text())).toEqual(expect.arrayContaining(['回避：1 人','资格未通过：2 人']))
 expect(note().text()).not.toContain(ranked.display_name)
 await w.get('[data-toggle-unavailable]').trigger('click')
 expect(note().findAll('li')).toHaveLength(2)
 expect(w.findAll('[data-expert-id]')).toHaveLength(2)
 expect(w.get('[data-action="assign-experts"]').attributes('disabled')).toBeDefined()
})

it('distinguishes a successful empty response from loading, errors, and eligible zero-score candidates',async()=>{
 let finish!:(v:unknown[])=>void
 const w=await page()
 api.dispatchCandidates.mockReturnValueOnce(new Promise(r=>{finish=r}))
 await w.get('[data-thesis-id="thesis"]').trigger('click')
 const expectNoChoices=()=>{
  expect(w.find('[aria-label="候选专家"]').exists()).toBe(false)
  expect(w.find('[aria-label="候选表格与推荐规则"] details').exists()).toBe(false)
  expect(w.get('.dispatch-footer').text()).not.toContain('请选择一位专家')
  expect(w.get('[data-action="assign-experts"]').attributes('disabled')).toBeDefined()
 }
 expect(w.get('.candidate-section [role="status"]').text()).toContain('正在匹配候选专家')
 expectNoChoices()
 expect(w.text()).not.toContain('当前没有可选候选')
 expect(w.find('[data-candidate-exclusions]').exists()).toBe(false)
 finish([]);await flushPromises()
 expect(w.get('[data-candidate-exclusions]').text()).toContain('本次查询未返回候选')
 expectNoChoices()
 api.dispatchCandidates.mockRejectedValueOnce(new Error('候选请求失败'))
 await w.get('[data-thesis-id="thesis"]').trigger('click');await flushPromises()
 expect(w.text()).toContain('候选请求失败')
 expect(w.find('[data-candidate-exclusions]').exists()).toBe(false)
 expectNoChoices()
 await w.get('[data-retry-candidates]').trigger('click');await flushPromises()
 expect(api.dispatchQueue).toHaveBeenCalledOnce()
 expect(w.get('.dispatch-footer').text()).toContain('请选择一位专家')
 expect(w.find('[data-candidate-exclusions]').exists()).toBe(false)
 expect(w.get('[data-expert-id="one"] input').attributes('disabled')).toBeUndefined()
})

it('ignores a late empty response for the previously selected thesis',async()=>{
 const row={thesis_version:3,title:'论文',student_name:'学生',discipline_code:'0812',stage:'READY_FOR_DISPATCH',allowed_actions:['ASSIGN_EXPERT']}
 api.dispatchQueue.mockResolvedValue([{...row,thesis_id:'first'},{...row,thesis_id:'second'}])
 let complete!:(v:unknown[])=>void
 const w=await page()
 api.dispatchCandidates.mockReturnValueOnce(new Promise(r=>{complete=r}))
 await w.get('[data-thesis-id="first"]').trigger('click')
 await w.get('[data-thesis-id="second"]').trigger('click');await flushPromises()
 complete([]);await flushPromises()
 expect(w.find('[data-candidate-exclusions]').exists()).toBe(false)
 expect(w.get('[data-expert-id="one"] input').attributes('disabled')).toBeUndefined()
})

it('keeps an expert with a high real workload selectable', async () => {
 api.dispatchCandidates.mockResolvedValue([{...ranked, workload:{invited:3,in_review:8,total:11}}])
 const w=await page()
 expect(w.get('[data-column-cell="workload"]').text()).toBe('待接单 3 · 评阅中 8 · 合计 11')
 expect(w.get('[data-expert-id="one"] input').attributes('disabled')).toBeUndefined()
})

it('does not report a conflict of interest when the current expert is simply not a replacement', async()=>{
 api.dispatchCandidates.mockResolvedValue([{...ranked,hard_allowed:false,allowed_actions:[],unavailable_reasons:['当前任务专家']}])
 const w=await page();await w.get('[data-toggle-unavailable]').trigger('click')
 expect(w.get('[data-column-cell="conflict"]').text()).toBe('不可派 · 当前任务专家')
 expect(w.get('[data-expert-id="one"] input').attributes('disabled')).toBeDefined()
})
