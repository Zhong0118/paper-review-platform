import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath, URL } from 'node:url'

import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import vueDevTools from 'vite-plugin-vue-devtools'
import tailwindcss from '@tailwindcss/vite'
import AutoImport from 'unplugin-auto-import/vite'
import Components from 'unplugin-vue-components/vite'
import { ElementPlusResolver } from 'unplugin-vue-components/resolvers'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    vue(),
    {
      // Keep the decoder, fonts and CJK maps on the same origin as the manuscript.
      name: 'pdf-reader-resources',
      apply: 'build',
      generateBundle() {
        const root = new URL('./node_modules/pdfjs-dist/', import.meta.url)
        this.emitFile({ type: 'asset', fileName: 'pdf-reader/LICENSE', source: readFileSync(new URL('LICENSE', root)) })
        for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
          for (const name of readdirSync(new URL(dir, root))) {
            const path = dir + '/' + name
            this.emitFile({type:'asset', fileName:'pdf-reader/' + path, source:readFileSync(new URL(path, root))})
          }
        }
      },
    },
    vueDevTools(),
    tailwindcss(),
    // Element Plus 按需引入：自动导入 API 与组件
    AutoImport({
      imports: ['vue', 'vue-router', 'pinia'],
      resolvers: [ElementPlusResolver()],
    }),
    Components({
      resolvers: [ElementPlusResolver()],
    }),
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    proxy: {
      // 开发环境：将 /api 请求代理到后端 FastAPI
      '/api': {
        target: process.env.VITE_API_PROXY_TARGET ?? 'http://localhost:8000',
        changeOrigin: true,
      },
    },
  },
})
