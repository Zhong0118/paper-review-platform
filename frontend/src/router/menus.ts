import { appRoutes } from './routes'
import type { NavigationItem, RoleCode } from '@/types/roles'

export const defaultRouteByRole: Record<RoleCode, string> = {
  system_admin: '/system/tenants',
  school_reviewer: '/school/preparation',
  platform_reviewer: '/platform/dispatch',
  student: '/student/dashboard',
  supervisor: '/supervisor/results',
  expert: '/expert/tasks',
}

const livePaths = new Set(appRoutes.filter(route => !route.meta?.demoOnly).map(route => route.path))

export const menusByRole: Partial<Record<RoleCode, NavigationItem[]>> = {
  school_reviewer: [
    { label: '送审准备', path: '/school/preparation', description: '匿名核验与确认送出' },
    { label: '评审进度', path: '/school/progress', description: '任务状态与催审处理' },
    { label: '结果处理', path: '/school/results', description: '汇总、确认与发布' },
    { label: '异议处理', path: '/school/objections' },
    { label: '批次与评审规则', path: '/school/batch-rules' },
    { label: '学校账户与账单', path: '/school/account' },
    { label: '消息通知', path: '/notifications' },
  ],
  platform_reviewer: [
    { label: '送审运营台', path: '/platform/dispatch', badge: 6 },
    { label: '专家库', path: '/platform/experts' },
    { label: '评阅更正审批', path: '/platform/corrections' },
    { label: '费用结算', path: '/platform/settlements' },
    { label: '消息通知', path: '/notifications' },
    { label: '审计查询', path: '/audit' },
  ],
  student: [
    { label: '我的论文', path: '/student/dashboard' },
    { label: '评审结果与异议', path: '/student/results' },
    { label: '消息通知', path: '/notifications' },
  ],
  supervisor: [{ label: '学生评审结果', path: '/supervisor/results' }],
  expert: [
    { label: '我的任务', path: '/expert/tasks', badge: 2 },
    { label: '费用与提现', path: '/expert/finance' },
    { label: '个人资料与资格', path: '/expert/profile' },
    { label: '消息通知', path: '/notifications' },
  ],
}

export function portalMenus(
  role: RoleCode,
  demoEnabled = import.meta.env.VITE_DEMO_MODE === 'true',
): NavigationItem[] {
  const items = menusByRole[role] ?? []
  if (demoEnabled) return items
  const liveItems = [...items]
  if (role === 'school_reviewer') liveItems.push(
    { label: '评审统计', path: '/school/statistics' },
    { label: '格式检测', path: '/school/format-checks' },
    { label: '成员与送审资格', path: '/school/members' },
    { label: '本校送审学科', path: '/school/disciplines' },
    { label: '材料检测规则', path: '/school/sensitive-terms' },
  )
  if (role === 'platform_reviewer') liveItems.push({ label: '接评分析', path: '/platform/statistics' })
  if (role === 'student') liveItems.push({ label: '格式检测', path: '/student/format-checks' })
  return liveItems.filter((item) => livePaths.has(item.path)).map(({ badge, ...item }) => item)
}
