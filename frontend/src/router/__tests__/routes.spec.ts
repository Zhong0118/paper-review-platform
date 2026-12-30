import { describe, expect, it, vi } from 'vitest'

import { appRoutes } from '../routes'
import { menusByRole } from '../menus'

describe('application routes', () => {
  it('assigns one unique route to every golden-path page id', () => {
    const pageIds = appRoutes.map((route) => route.meta?.pageId).filter(Boolean)

    expect(pageIds).toHaveLength(32)
    expect(new Set(pageIds).size).toBe(32)
    expect(pageIds).toEqual(
      expect.arrayContaining(
        Array.from({ length: 32 }, (_, i) => `PAGE-${String(i + 1).padStart(3, '0')}`),
      ),
    )
  })

  it('keeps school and expert workspaces separated by route metadata', () => {
    const schoolRoute = appRoutes.find((route) => route.meta?.pageId === 'PAGE-004')
    const expertRoute = appRoutes.find((route) => route.meta?.pageId === 'PAGE-010')

    expect(schoolRoute?.meta?.roleCodes).toEqual(['school_reviewer'])
    expect(expertRoute?.meta?.roleCodes).toEqual(['expert'])
    expect(schoolRoute?.meta?.roleCodes).not.toContain('expert')
    expect(expertRoute?.meta?.roleCodes).not.toContain('school_reviewer')
  })

  it('uses the approved complete navigation for each demo role', () => {
    expect(menusByRole.student?.map((item) => item.label)).toEqual([
      '我的论文',
      '评审结果与异议',
      '消息通知',
    ])
    expect(menusByRole.school_reviewer?.map((item) => item.label)).toEqual([
      '送审准备',
      '评审进度',
      '结果处理',
      '异议处理',
      '批次与评审规则',
      '学校账户与账单',
      '消息通知',
    ])
    expect(menusByRole.platform_reviewer?.map((item) => item.label)).toEqual([
      '送审运营台',
      '专家库',
      '评阅更正审批',
      '费用结算',
      '消息通知',
      '审计查询',
    ])
    expect(menusByRole.expert?.map((item) => item.label)).toEqual([
      '我的任务',
      '费用与提现',
      '个人资料与资格',
      '消息通知',
    ])
  })

  it('hides unwired workbenches from the live navigation', async () => {
    const { portalMenus } = await import('../menus')
    expect(portalMenus('school_reviewer', true).map((item) => item.path)).not.toContain('/school/members')
    expect(portalMenus('school_reviewer', true).map((item) => item.path)).not.toContain('/school/statistics')
    expect(appRoutes.find(route => route.path === '/school/statistics')?.meta?.roleCodes).toEqual(['school_reviewer'])
    expect(portalMenus('school_reviewer', false).map((item) => item.path)).toEqual([
      '/school/preparation',
      '/school/progress',
      '/school/results',
      '/school/objections',
      '/school/batch-rules',
      '/school/statistics',
      '/school/format-checks',
      '/school/members',
      '/school/disciplines',
      '/school/sensitive-terms',
    ])
    expect(portalMenus('platform_reviewer', true).map(item => item.path)).not.toContain('/platform/statistics')
    expect(appRoutes.find(route => route.path === '/platform/statistics')?.meta?.roleCodes).toEqual(['platform_reviewer'])
    const map = appRoutes.find(route => route.path === '/platform/statistics/map')
    expect(map?.meta?.roleCodes).toEqual(['platform_reviewer'])
    expect(map?.beforeEnter).toBeDefined()
    expect(portalMenus('platform_reviewer', false).map((item) => item.path)).toEqual([
      '/platform/dispatch',
      '/platform/experts',
      '/platform/corrections',
      '/platform/statistics',
    ])
    expect(portalMenus('expert', false).map((item) => item.path)).toEqual(['/expert/tasks', '/expert/profile'])
    expect(appRoutes.find(route => route.path === '/expert/profile')?.meta?.roleCodes).toEqual(['expert'])
    expect(portalMenus('student', false).map((item) => item.path)).toEqual([
      '/student/dashboard',
      '/student/results',
      '/student/format-checks',
    ])
    for (const [path, role] of [['/school/format-checks', 'school_reviewer'], ['/student/format-checks', 'student']] as const) {
      expect(appRoutes.find(route => route.path === path)?.meta?.roleCodes).toEqual([role])
      expect(portalMenus(role, true).some(item => item.path === path)).toBe(false)
    }
    expect(portalMenus('platform_reviewer', false)[0].badge).toBeUndefined()
    expect(appRoutes.find(route => route.path === '/school/members')?.meta?.roleCodes).toEqual(['school_reviewer'])
    expect(appRoutes.find(route => route.path === '/platform/experts')?.meta?.roleCodes).toEqual(['platform_reviewer'])
  })

  it('does not leave management routes on the generic pending page', () => {
    const managementPages = ['PAGE-015', 'PAGE-016', 'PAGE-017', 'PAGE-018']

    for (const pageId of managementPages) {
      const route = appRoutes.find((item) => item.meta?.pageId === pageId)
      expect(String(route?.component)).not.toContain('DemoPendingPage')
    }
  })
})

it('marks exactly the unconnected routes as demo-only, preserving real detail pages', () => {
  expect(appRoutes.filter(r => r.meta?.demoOnly).map(r => r.path).sort()).toEqual([
    '/audit', '/expert/finance', '/exports', '/notifications', '/platform/settlements', '/school/account',
  ])
})

it('keeps demo route metadata for redirects without loading those pages in real mode', async () => {
  vi.stubEnv('VITE_DEMO_MODE', 'false')
  try {
    for (const route of appRoutes.filter(row => row.meta?.demoOnly)) {
      const load = route.component as () => Promise<unknown>
      await expect(load(), route.path).rejects.toThrow('仅在演示模式可用')
    }
    vi.stubEnv('VITE_DEMO_MODE', 'true')
    const notifications = appRoutes.find(row => row.path === '/notifications')!.component as () => Promise<unknown>
    await expect(notifications()).resolves.toHaveProperty('default')
  } finally { vi.unstubAllEnvs() }
})
