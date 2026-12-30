import { computed, toValue, type MaybeRefOrGetter } from 'vue'
import { useColumnPreferences, type ColumnIdentity, type ColumnSpec } from '@/composables/useColumnPreferences'

const columns: ColumnSpec[] = [
  { id: 'thesis', label: '论文题名', required: true, defaultVisible: true },
  { id: 'student', label: '学生', required: false, defaultVisible: true },
  { id: 'discipline', label: '学科代码', required: false, defaultVisible: true },
  { id: 'status', label: '任务状态', required: false, defaultVisible: true },
  { id: 'deadline', label: '任务期限', required: false, defaultVisible: true },
  { id: 'actions', label: '操作', required: true, defaultVisible: true },
]

/** 已提交视图只读，没有期限和操作两列。两种视图共用一份设置，缺少的列保留原来的显隐和位置。 */
export function useDispatchQueueColumns(submitted: MaybeRefOrGetter<boolean>, identity: MaybeRefOrGetter<ColumnIdentity | null>) {
  const all = useColumnPreferences('dispatch-queue', 1, columns, identity)
  const available = (list: ColumnSpec[]) => list.filter(c => c.id !== 'deadline' && c.id !== 'actions')
  const readOnly: typeof all = {
    ...all,
    orderedColumns: computed(() => available(all.orderedColumns.value)),
    visibleColumns: computed(() => available(all.visibleColumns.value)),
    move(id, target) {
      const shown = readOnly.orderedColumns.value
      const destination = shown[Math.max(0, Math.min(target, shown.length - 1))]
      if (!destination || destination.id === id) return
      const order = all.orderedColumns.value
      const deadline = order.findIndex(c => c.id === 'deadline')
      all.move(id, order.indexOf(destination))
      if (all.orderedColumns.value[deadline]?.id !== 'deadline') all.move('deadline', deadline)
    },
  }
  return computed(() => toValue(submitted) ? readOnly : all)
}
