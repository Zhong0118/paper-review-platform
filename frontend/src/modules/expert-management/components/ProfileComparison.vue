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
const active = computed(() => values(props.current))
const comparison = computed(() => props.proposed && values(props.proposed))
</script>

<template>
  <table aria-label="匹配资料">
    <thead><tr><th>项目</th><th>当前生效</th><th v-if="comparison">申请内容</th></tr></thead>
    <tbody>
      <tr v-for="(label,i) in ['一级学科 / 专业学位', '二级学科', '研究方向', '关键词']" :key="label">
        <th scope="row">{{ label }}</th>
        <td>{{ active[i]?.join('、') || '未填写' }}</td>
        <td v-if="comparison" :class="{ changed: JSON.stringify(active[i]) !== JSON.stringify(comparison[i]) }">
          {{ comparison[i]?.join('、') || '未填写' }}
        </td>
      </tr>
    </tbody>
  </table>
</template>

<style scoped>
table { width:100%; table-layout:fixed; font-size:.875rem; text-align:left; overflow-wrap:anywhere }
th,td { padding:.65rem; border-bottom:1px solid var(--color-border); vertical-align:top }
th { font-weight:550; color:var(--color-text-secondary); text-align:left }
thead th { background:var(--color-page) }
th:first-child { width:min(32%,10rem) }
.changed { color:var(--color-primary-active); font-weight:600; background:var(--color-primary-50) }
</style>
