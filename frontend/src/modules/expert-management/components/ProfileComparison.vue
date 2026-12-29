<script setup lang="ts">
import { computed } from 'vue'
import type { MatchingFields, ExpertOptions } from '@/api/expertOperations'

const props = defineProps<{
  current: MatchingFields
  proposed?: MatchingFields
  disciplines: ExpertOptions['disciplines']
}>()

function values(fields: MatchingFields) {
  return [
    fields.discipline_codes.map(code => [code, props.disciplines.find(item => item.code === code)?.name].join(' ').trim()),
    fields.secondary_disciplines.map(item => item.discipline_code + ' ' + item.name),
    fields.research_directions,
    fields.keywords,
  ]
}
const rows = computed(() => {
  const active = values(props.current)
  const proposed = props.proposed && values(props.proposed)
  return ['一级学科 / 专业学位', '二级学科', '研究方向', '关键词'].map((label, i) => {
    const before = active[i] ?? [], after = proposed?.[i]
    return { label, before, after, changed: !!after && JSON.stringify(before) !== JSON.stringify(after) }
  })
})
</script>

<template>
  <table aria-label="匹配资料" :class="{ comparing: proposed }">
    <thead><tr><th scope="col">项目</th><th scope="col">当前生效</th><th v-if="proposed" scope="col">申请内容</th></tr></thead>
    <tbody>
      <tr v-for="row in rows" :key="row.label" :class="{ changed: row.changed }">
        <th scope="row">{{ row.label }}<small v-if="row.changed">有变动</small></th>
        <td>
          <template v-for="(item, i) in row.before" :key="item"><template v-if="i">、</template><del v-if="row.after && !row.after.includes(item)">{{ item }}</del><template v-else>{{ item }}</template></template>
          <template v-if="!row.before.length">未填写</template>
        </td>
        <td v-if="row.after">
          <template v-for="(item, i) in row.after" :key="item"><template v-if="i">、</template><ins v-if="!row.before.includes(item)">{{ item }}</ins><template v-else>{{ item }}</template></template>
          <template v-if="!row.after.length">未填写</template>
        </td>
      </tr>
    </tbody>
  </table>
</template>

<style scoped>
table { width:100%; table-layout:fixed; border-collapse:collapse; color:var(--color-text-body); font-size:.875rem; line-height:1.65; text-align:left; overflow-wrap:anywhere; font-variant-numeric:tabular-nums; }
th,td { padding:.5rem .75rem; border:1px solid var(--color-border); vertical-align:top; }
th { background:var(--color-surface-header); color:var(--color-text-body); font-weight:500; text-align:left; }
thead th { color:var(--color-text-strong); font-weight:600; }
th:first-child { width:min(32%,10rem); }
th small { display:block; width:fit-content; margin-top:.25rem; padding:0 .375rem; border:1px solid var(--color-status-primary-border); border-radius:var(--radius-xs); background:var(--color-status-primary-bg); color:var(--color-status-primary-fg); font-size:.75rem; font-weight:550; line-height:1.25rem; }
.changed td:last-child { background:var(--color-surface-selected); }
del { color:var(--color-text-secondary); }
ins { color:var(--color-primary-active); font-weight:600; text-decoration:none; }
@media(max-width:640px) {
  .comparing,.comparing :is(thead,tbody) { display:block; }
  .comparing { border:solid var(--color-border); border-width:1px 0 0 1px; }
  .comparing tr { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); }
  .comparing :is(th,td) { padding:.5rem .625rem; border-width:0 1px 1px 0; }
  .comparing thead th:first-child { display:none; }
  .comparing tbody th { display:flex; grid-column:1/-1; align-items:baseline; gap:.5rem; width:auto; }
  .comparing th small { margin-top:0; }
}
</style>
