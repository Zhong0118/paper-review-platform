<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ArrowUp, ArrowDown, Close as X, Plus } from '@element-plus/icons-vue'
import { useAuthStore } from '@/stores/auth'
import { getFileContent } from '@/api/files'
import type { ThesisFileRef } from '@/api/theses'
import { isAccessDenied, isConflict } from '@/api/errors'
import { generatePdfTransform, applyPdfTransform, cancelPdfTransform, uploadTransformSource,
  type PdfPurpose, type PdfOperation, type PdfTransform } from '@/api/pdfTransforms'
const props=defineProps<{thesisId:string;version:number;contentRevision:string;files:ThesisFileRef[];paused?:boolean}>()
const emit=defineEmits<{close:[reason?:'unavailable'|'cancelFailed'];applied:[];retry:[]}>()
const auth=useAuthStore(), dialog=ref<HTMLDialogElement>()
const purpose=ref<PdfPurpose>('anonymous'), operation=ref<PdfOperation>('EXTRACT')
const operations={
 EXTRACT:{label:'拆分 PDF（提取页面）',pages:'提取页码',hint:'按填写顺序提取页面，每次生成一份 PDF。'},
 MERGE:{label:'合并 PDF',pages:'合并页码',hint:'最多添加 10 份同用途 PDF，按文件和页码顺序合并。'},
 DELETE_PAGES:{label:'删除页面',pages:'删除页码',hint:'只填写要删除的页码，至少保留一页。'},
}
const sourceInput=ref<HTMLInputElement>()
const previewHeading=ref<HTMLElement>()
const boundFile=computed(()=>props.files.find(file=>file.purpose===purpose.value))
const sources=ref<{id:string;name:string;pages:string}[]>([])
const canAdd=computed(()=>sources.value.length<(operation.value==='MERGE'?10:1))
const needsUpload=computed(()=>boundFile.value?.requires_reupload_for_transform && !sources.value.length)
const busy=ref(false), error=ref(''), ready=ref<PdfTransform>(), preview=ref('')
let generation=0, requestSignature='', requestKey=''
const editable=computed(()=>!busy.value&&!ready.value&&!props.paused)
function resetSources(){
 const file=boundFile.value
 sources.value=file&&!file.requires_reupload_for_transform?[{id:file.file_id,name:file.filename,pages:''}]:[]
 error.value=''
}
watch(purpose,resetSources,{immediate:true})
watch(operation,(next,previous)=>{
 error.value=''
 if(next==='DELETE_PAGES'||previous==='DELETE_PAGES'){
  for(const source of sources.value)source.pages=''
 }
})
onMounted(async()=>{await nextTick();dialog.value?.showModal()})
watch(ready,async product=>{
 if(!product)return
 await nextTick()
 if(dialog.value)dialog.value.scrollTop=0
 previewHeading.value?.focus({preventScroll:true})
})
function clear(){generation++;if(preview.value)URL.revokeObjectURL(preview.value);preview.value='';ready.value=undefined}
onBeforeUnmount(clear)
watch(()=>[props.thesisId,props.version,props.contentRevision,auth.user?.id,auth.user?.tenantId,auth.user?.role],()=>dismiss())
function dismiss(reason?:'unavailable'|'cancelFailed'){
 clear()
 emit('close',reason)
}
function handleFailure(e:unknown,fallback:string){
 if(ready.value && (isAccessDenied(e)||isConflict(e))) dismiss('unavailable')
 else error.value=e instanceof Error?e.message:fallback
}
function pages(text:string){
 const values:number[]=[]
 for(const piece of text.split(/[,，]/)){
  const match=/^\s*(\d+)(?:\s*-\s*(\d+))?\s*$/.exec(piece)
  if(!match)throw new Error('请填写有效页码 如 2,1 或 1-3')
  const start=Number(match[1]),end=match[2]?Number(match[2]):start
  if(start<1||end<start||end>1000||values.length+end-start+1>1000)throw new Error('页码须在 1 到 1000 之间')
  for(let i=start;i<=end;i++)values.push(i)
 }
 if(new Set(values).size!==values.length)throw new Error('页码不能重复')
 return values
}
function move(index:number,delta:number){
 const target=index+delta
 if(target<0||target>=sources.value.length)return
 const rows=[...sources.value];[rows[index],rows[target]]=[rows[target]!,rows[index]!];sources.value=rows
}
async function add(event:Event){
 const input=event.target as HTMLInputElement,file=input.files?.[0];input.value=''
 if(!file||!editable.value||!canAdd.value)return
 const current=++generation;busy.value=true;error.value=''
 try{
  if(!auth.accessToken)throw new Error('请重新登录')
  const id=await uploadTransformSource(props.thesisId,purpose.value,file)
  if(current===generation)sources.value.push({id,name:file.name,pages:''})
 }catch(e){if(current===generation)error.value=e instanceof Error?e.message:'上传失败'}
 finally{if(current===generation)busy.value=false}
}
async function generate(){
 if(!editable.value)return
 const current=++generation;busy.value=true;error.value=''
 try{
  if(!sources.value.length)throw new Error('请先上传来源 PDF')
  if(operation.value!=='MERGE'&&sources.value.length!==1)throw new Error('提取和删页每次只处理一个来源文件')
  const body={expected_version:props.version,purpose:purpose.value,operation:operation.value,
    sources:sources.value.map(s=>({file_id:s.id,pages:pages(s.pages)}))}
  const signature=JSON.stringify(body)
  if(signature!==requestSignature){requestSignature=signature;requestKey=crypto.randomUUID()}
  const product=await generatePdfTransform(props.thesisId,body,requestKey)
  if(current!==generation)return
  if(product.status==='CANCELLED'){requestSignature='';throw new Error('上次预览已取消，可重新生成')}
  ready.value=product
  const blob=await getFileContent(product.new_file_id)
  if(current===generation)preview.value=URL.createObjectURL(blob)
 }catch(e){if(current===generation)handleFailure(e,ready.value?'预览加载失败，请重试预览':'生成失败，请重试')}
 finally{if(current===generation)busy.value=false}
}
async function retryPreview(){
 if(!ready.value||busy.value||props.paused)return
 const current=++generation;busy.value=true;error.value=''
 try{const blob=await getFileContent(ready.value.new_file_id);if(current===generation)preview.value=URL.createObjectURL(blob)}
 catch(e){if(current===generation)handleFailure(e,'预览失败')}
 finally{if(current===generation)busy.value=false}
}
async function apply(){
 if(!ready.value||!preview.value||busy.value||props.paused)return
 const current=++generation;busy.value=true;error.value=''
 try{await applyPdfTransform(ready.value.operation_id,props.version,props.contentRevision);if(current===generation)emit('applied')}
 catch(e){if(current===generation)handleFailure(e,'应用失败 请刷新草稿后重试')}
 finally{if(current===generation)busy.value=false}
}
async function close(){
 if(busy.value)return
 if(!ready.value)return dismiss()
 const current=++generation
 busy.value=true
 try{
  await cancelPdfTransform(ready.value.operation_id,props.version)
  if(current===generation)dismiss()
 }catch(e){
  if(current===generation)dismiss(isAccessDenied(e)||isConflict(e)?'unavailable':'cancelFailed')
 }
}
</script>
<template>
<dialog ref="dialog" aria-labelledby="pdf-transform-heading" @cancel.prevent="close">
 <header><h2 id="pdf-transform-heading">处理 PDF 材料</h2><button type="button" aria-label="关闭 PDF 处理" :disabled="busy" @click="close"><X :size="18" /></button></header>
 <p v-if="!ready">先预览，确认后替换材料。原文件会保留。</p>
 <fieldset v-if="!ready" :disabled="!editable"><div class="choices">
  <label>材料用途<select v-model="purpose" data-pdf-purpose><option value="anonymous">匿名版论文</option><option value="original">原始论文</option></select></label>
  <label>处理方式<select v-model="operation" data-pdf-operation>
   <option v-for="(item,key) in operations" :key="key" :value="key" :disabled="key!=='MERGE'&&sources.length>1">{{item.label}}</option>
  </select></label>
 </div>
 <p v-if="needsUpload" role="status">「{{boundFile?.filename}}」沿用自上一版。要处理这份材料，请重新上传同用途的 PDF。</p>
 <p>{{operations[operation].hint}}页码从 1 开始。<span v-if="sources.length>1">如需拆分或删页，请先移除多余来源。</span></p>
 <TransitionGroup name="pdf" tag="div" class="sources">
  <div v-for="(source,index) in sources" :key="source.id" class="source">
   <span :id="'pdf-source-'+index">{{index+1}} · {{source.name}}</span>
   <label>{{operations[operation].pages}}<input v-model="source.pages" data-pages :aria-describedby="'pdf-source-'+index" placeholder="例如 1-3,5" /></label>
   <div class="source-actions">
    <template v-if="sources.length>1">
     <button type="button" aria-label="上移来源" :disabled="index===0" @click="move(index,-1)"><ArrowUp :size="16"/></button>
     <button type="button" aria-label="下移来源" :disabled="index===sources.length-1" @click="move(index,1)"><ArrowDown :size="16"/></button>
    </template>
    <button type="button" aria-label="移除来源" @click="sources.splice(index,1)"><X :size="16"/></button>
   </div>
  </div>
 </TransitionGroup>
 <button v-if="canAdd" type="button" @click="sourceInput?.click()">
  <Plus :size="16"/>{{needsUpload?(purpose==='anonymous'?'重新上传匿名版 PDF':'重新上传原始版 PDF'):'添加同用途 PDF'}}
 </button>
 <input ref="sourceInput" hidden data-add-pdf type="file" accept="application/pdf,.pdf" @change="add" />
 <p>输出不超过 1000 页。不支持加密或含表单、附件、链接、批注的 PDF。</p>
 </fieldset>
 <Transition name="pdf"><p v-if="error" role="alert">{{error}}</p></Transition>
 <p v-if="paused" role="alert">暂时无法核对草稿，已暂停预览。<button type="button" @click="emit('retry')">重新核对</button></p>
 <button v-else-if="!ready" data-generate-pdf type="button" :disabled="busy || !sources.length" @click="generate">{{busy?'正在处理…':'生成并预览'}}</button>
 <Transition name="pdf"><section v-if="ready" v-show="!paused" class="product">
  <p ref="previewHeading" tabindex="-1">{{operations[operation].label}} · 已生成 {{ready.page_count}} 页，尚未替换材料</p>
  <details>
   <summary>核对来源与页码（{{sources.length}} 份）</summary>
   <p v-for="source in sources" :key="source.id">{{source.name}} · {{operations[operation].pages}} {{source.pages}}</p>
  </details>
  <iframe v-if="preview" :src="preview" title="待确认 PDF 成品" />
  <button v-else data-retry-preview type="button" :disabled="busy" @click="retryPreview">{{busy?'正在加载预览…':'重试预览'}}</button>
  <p>处理 PDF 不会自动删除身份信息。应用后请重新检测匿名版。</p>
  <button data-apply-pdf type="button" :disabled="busy||!preview" @click="apply">确认应用到{{purpose==='anonymous'?'匿名版论文':'原始论文'}}</button>
 </section></Transition>
</dialog>
</template>
<style scoped>
dialog{margin:auto;border:1px solid #d6e0ea;border-radius:.7rem;width:min(900px,92vw);max-height:90vh;padding:1.4rem;color:#213649;background:white;animation:enter .2s ease}dialog::backdrop{background:#13253966;backdrop-filter:blur(3px)}header,.choices,.source-actions{display:flex;align-items:center;justify-content:space-between;gap:.6rem}h2{font-size:1.15rem;margin:0}p{font-size:.82rem;color:#5b6d7d;line-height:1.7}fieldset{min-width:0;border:0;padding:0;margin:1rem 0}label{display:grid;gap:.4rem;font-size:.85rem}.choices>label{flex:1}input,select{padding:.55rem;border:1px solid #b9cbdc;border-radius:.3rem;background:white;color:#263b50;min-width:0}.sources{display:grid;gap:.6rem;margin:1rem 0}.sources:empty{margin:.65rem 0}fieldset>p{margin-top:.55rem}.source{border:1px solid #dbe4ed;background:#f7faff;padding:.7rem;display:grid;grid-template-columns:1fr 1fr auto;align-items:center;gap:.8rem}.source span{overflow-wrap:anywhere;font-size:.85rem}[role=status]{color:inherit;overflow-wrap:anywhere;margin-top:1rem}button{display:inline-flex;align-items:center;justify-content:center;gap:.4rem;border:1px solid #b6cce0;background:#f0f6fe;color:#18568b;border-radius:.35rem;padding:.55rem .8rem;cursor:pointer;transition:background .15s,transform .15s}button:hover:not(:disabled){background:#dfedfc;transform:translateY(-1px)}button:active:not(:disabled){transform:scale(.97)}svg{width:1rem;height:1rem;flex-shrink:0}button:disabled{opacity:.5;cursor:default}iframe{width:100%;height:52vh;border:1px solid #c5d5e4}.product{display:grid;gap:.5rem}[role=alert]{color:#a32631}.pdf-enter-active,.pdf-leave-active,.pdf-move{transition:opacity .18s,transform .18s}.pdf-enter-from,.pdf-leave-to{opacity:0;transform:translateY(5px)}@keyframes enter{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}@media(max-width:650px){.choices{display:grid}.source{grid-template-columns:1fr}.source-actions{justify-content:flex-start}}@media(prefers-reduced-motion:reduce){*,.pdf-enter-active,.pdf-leave-active,.pdf-move{animation:none;transition:none}}
.product {padding-top:.65rem;min-width:0}
.product iframe {height:clamp(9rem,90dvh - 18rem,54dvh)}
.product details {font-size:.85rem;overflow-wrap:anywhere}
.product summary {cursor:pointer;color:var(--color-primary)}
.product button[data-apply-pdf] {background:var(--color-primary);color:white;justify-content:center;border-color:var(--color-primary)}
@media(max-width:650px){.choices{grid-template-columns:minmax(0,1fr)}input,select{font-size:1rem}}
</style>
