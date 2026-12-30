import { createApp } from 'vue'
import { createPinia } from 'pinia'
import 'element-plus/es/components/message/style/css'

import App from './App.vue'
import { createScenarioServiceProvider, scenarioServiceKey } from './demo/serviceProvider'
import router from './router'
import '@/styles/main.css'

const app = createApp(App)

if (import.meta.env.VITE_DEMO_MODE === 'true') {
  app.provide(scenarioServiceKey, createScenarioServiceProvider(true))
}
app.use(createPinia())
app.use(router)

app.mount('#app')
