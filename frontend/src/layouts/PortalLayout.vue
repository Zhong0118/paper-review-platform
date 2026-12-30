<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Calendar, ChatDotSquare, DataAnalysis, DataLine, DocumentChecked, Files, Reading, Stamp, Tickets, User } from '@element-plus/icons-vue'
import type { NavigationItem } from '@/types/roles'

import { useAuthStore } from '@/stores/auth'
import AppHeader from '@/components/app/AppHeader.vue'

const props = withDefaults(
  defineProps<{
    menuItems: NavigationItem[]
    activePath?: string
    contextLabel?: string
    userName?: string
    backgroundLocked?: boolean
    focused?: boolean
  }>(),
  { backgroundLocked: false },
)

const demoEnabled=import.meta.env.VITE_DEMO_MODE==='true'
const auth=demoEnabled ? undefined : useAuthStore()

const school = computed(() => !demoEnabled && props.activePath?.startsWith('/school/'))
const platform = computed(() => !demoEnabled && props.activePath?.startsWith('/platform/'))
const inlineNav = computed(() => platform.value || (!demoEnabled && (
  props.activePath?.startsWith('/student/') || props.activePath === '/expert/tasks' || props.activePath === '/expert/profile'
)))
const schoolNav = ref<HTMLElement>()
function revealCurrent() {
  const nav = schoolNav.value
  const item = nav?.querySelector<HTMLElement>('a[aria-current="page"]')
  if (!nav || !item || nav.scrollWidth <= nav.clientWidth) return
  const bounds = nav.getBoundingClientRect(), link = item.getBoundingClientRect()
  if (link.left < bounds.left || link.right > bounds.right) {
    nav.scrollLeft += link.left - bounds.left - (bounds.width - link.width) / 2
  }
}
watch([schoolNav, () => props.activePath], revealCurrent, { flush:'post' })
onMounted(() => window.addEventListener('resize', revealCurrent))
onBeforeUnmount(() => window.removeEventListener('resize', revealCurrent))
const schoolIcons = {
  '/school/format-checks': Files,
  '/school/preparation': DocumentChecked, '/school/progress': DataLine, '/school/results': Stamp,
  '/school/objections': ChatDotSquare, '/school/statistics': DataAnalysis, '/school/batch-rules': Calendar, '/school/members': User,
  '/school/disciplines': Reading, '/school/sensitive-terms': Tickets,
} as const
const groups = computed(() => [
  { name: '审核业务', items: props.menuItems.filter(item => !management.has(item.path)) },
  { name: '学校管理', items: props.menuItems.filter(item => management.has(item.path)) },
])
const management = new Set(['/school/batch-rules', '/school/members', '/school/disciplines', '/school/sensitive-terms'])

function blockBackgroundInteraction(event: Event) {
  if (!props.backgroundLocked) return
  event.preventDefault()
  event.stopPropagation()
  if (event.type === 'focusin' && event.target instanceof HTMLElement) event.target.blur()
}
</script>

<template>
  <div class="portal-layout">
    <div
      class="portal-layout__background"
      :class="{ school, 'inline-nav': inlineNav, focused }"
      :inert="backgroundLocked || undefined"
      :aria-hidden="backgroundLocked ? 'true' : undefined"
      @click.capture="blockBackgroundInteraction"
      @focusin.capture="blockBackgroundInteraction"
      @keydown.capture="blockBackgroundInteraction"
    >
      <AppHeader v-if="!focused" :sidebar="school" :separate-navigation="!school && !inlineNav"
        :context-label="platform ? '平台端' : contextLabel"
        :user-name="demoEnabled ? userName : (auth?.user?.displayName || auth?.user?.username || '身份未取得')">
        <template #navigation>
          <nav v-if="school" ref="schoolNav" class="school-nav" aria-label="主导航">
            <template v-for="group in groups" :key="group.name">
              <strong v-if="group.items.length">{{ group.name }}</strong>
              <RouterLink v-for="item in group.items" :key="item.path" :to="item.path" :aria-current="item.path === activePath ? 'page' : undefined">
                <component :is="schoolIcons[item.path as keyof typeof schoolIcons]" aria-hidden="true" />
                {{ item.label }}
              </RouterLink>
            </template>
          </nav>
          <nav v-else-if="menuItems.length" class="portal-layout__nav" aria-label="主导航">
            <RouterLink v-for="item in menuItems" :key="item.path" :to="item.path"
              :aria-current="item.path === activePath ? 'page' : undefined">
              {{ item.label }}
            </RouterLink>
          </nav>
        </template>
      </AppHeader>
      <main class="portal-layout__content">
        <slot />
      </main>
    </div>
    <slot name="modal" />
  </div>
</template>

<style scoped>
.portal-layout {
  width: 100%;
  min-height: 100vh;
  background: var(--color-page);
}

.portal-layout__background {
  min-height: 100vh;
}

.portal-layout__content {
  width: 100%;
  min-width: 0;
  padding: clamp(1rem, 2.5vw, 2.5rem);
}

/* Top navigation: platform, student, expert, supervisor and system roles */
.portal-layout__nav {
  display: flex;
  gap: 1.5rem;
  overflow-x: auto;
  padding: 0 clamp(1rem, 2.5vw, 2.5rem);
  border-bottom: 1px solid var(--color-border);
  background: var(--color-bg);
  scrollbar-width: thin;
}

.portal-layout__nav a {
  display: flex;
  min-height: 2.75rem;
  flex-shrink: 0;
  align-items: center;
  border-bottom: 2px solid transparent;
  color: var(--color-text-secondary);
  font-size: 0.875rem;
  text-decoration: none;
  white-space: nowrap;
  transition: color var(--duration-fast), border-color var(--duration-fast);
}

.portal-layout__nav a:hover { color: var(--color-primary); }
.portal-layout__nav a:focus-visible { outline-offset: -2px; }

.portal-layout__nav a[aria-current='page'] {
  border-bottom-color: var(--color-primary);
  color: var(--color-primary);
  font-weight: 600;
}

.inline-nav .portal-layout__content { padding-block: clamp(1rem, 1.5vw, 1.5rem); }
.inline-nav .portal-layout__nav { align-self: stretch; margin-bottom: -1px; border: 0; background: none; padding: 0 .5rem; }
.inline-nav .portal-layout__nav a { padding-top: 2px; font-size: .9rem; }
@media (max-width: 900px) {
  .inline-nav :deep(.app-header) { flex-wrap: wrap; gap: .25rem .75rem; padding-top: .75rem; }
  .inline-nav .portal-layout__nav { order: 1; flex: 1 0 100%; min-width: 0; padding: 0; gap: 1.25rem; }
  .inline-nav .portal-layout__nav a { font-size: .875rem; }
}

.focused .portal-layout__content { padding: 0; }

/* School workspace: grouped sidebar, folding into a scrollable top row */
.school { background: var(--color-bg); }
.school .portal-layout__content { min-width: 0; padding: clamp(1rem, 2.15vw, 2rem); }
.school.focused .portal-layout__content { padding: 0; }
.school-nav { display: flex; gap: .125rem; flex-direction: column; margin: 0 0 1.5rem; }
.school-nav strong { margin: 1.25rem .75rem .375rem; color: var(--color-text-secondary); font-size: .75rem; font-weight: 500; }
.school-nav a {
  position: relative;
  display: flex;
  min-height: 2.5rem;
  align-items: center;
  gap: .625rem;
  padding: 0 .75rem;
  border-radius: var(--radius-sm);
  color: var(--color-text-body);
  font-size: .875rem;
  white-space: nowrap;
  transition: background-color var(--duration-fast), color var(--duration-fast);
}
.school-nav svg { width: 1.125rem; height: 1.125rem; flex: none; color: var(--color-text-tertiary); transition: color var(--duration-fast); }
.school-nav a:hover { background: var(--color-blind-rail-soft); color: var(--color-primary-active); }
.school-nav a:hover svg, .school-nav [aria-current] svg { color: currentColor; }
.school-nav a:focus-visible { outline-offset: -2px; }
.school-nav a[aria-current='page'] { background: var(--color-primary-soft); color: var(--color-primary); font-weight: 600; }
@media (min-width: 1150px) {
  .school:not(.focused) { display: grid; grid-template-columns: clamp(12.5rem, 15.5vw, 14rem) minmax(0, 1fr); align-items: start; }
}
@media (max-width: 1149px) {
  .school-nav { order: 1; flex: 1 1 100%; min-width: 0; flex-direction: row; gap: 1.25rem; margin: 0 0 -1px; overflow: auto; scrollbar-width: thin; }
  .school-nav strong { display: none; }
  .school-nav a { min-height: 2.75rem; flex-shrink: 0; gap: .375rem; padding: 2px 0 0; border-bottom: 2px solid transparent; border-radius: 0; }
  .school-nav a:hover { background: none; }
  .school-nav a[aria-current='page'] { border-bottom-color: var(--color-primary); background: none; }
  .school-nav svg { width: 1rem; height: 1rem; }
}
</style>
