import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import basicSsl from '@vitejs/plugin-basic-ssl'
import { VitePWA } from 'vite-plugin-pwa'
import { fileURLToPath, URL } from 'node:url'

// Fecha/hora del build (Bogotá) — visible en el header de TecnicoApp para
// verificar qué versión corre realmente un teléfono en campo
const buildFecha = new Date().toLocaleString('es-CO', {
  timeZone: 'America/Bogota', day: '2-digit', month: '2-digit',
  hour: '2-digit', minute: '2-digit', hour12: false,
})

export default defineConfig({
  define: { __ORBIT_BUILD__: JSON.stringify(buildFecha) },
  plugins: [
    react(),
    tailwindcss(),
    basicSsl(),
    VitePWA({
      // 'prompt' (no 'autoUpdate'): la versión nueva NO entra sola. Con autoUpdate
      // cada despliegue recargaba la pestaña de todos los usuarios a la vez y se
      // perdía lo que estuvieran registrando. Ahora avisa y el usuario decide
      // (componente AvisoNuevaVersion).
      registerType: 'prompt',
      injectRegister: null,   // el registro lo hace useRegisterSW en AvisoNuevaVersion
      includeAssets: ['favicon.svg', 'icon.svg', 'icon-192.png', 'icon-512.png'],
      manifest: {
        name: 'Camino al Cielo',
        short_name: 'CACapp',
        description: 'Sistema de gestión interno — Camino al Cielo',
        start_url: '/',
        // 'browser' = NO instalable: el navegador deja de ofrecer "Instalar app"
        // (decisión 2026-06-12). El SW y el precache siguen funcionando igual.
        display: 'browser',
        background_color: '#F8F9FA',
        theme_color: '#263218',
        orientation: 'portrait-primary',
        lang: 'es-CO',
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
        ],
      },
      workbox: {
        // Lo que cuelga de /api/ lo responde SIEMPRE el servidor (botones de WhatsApp que
        // redirigen, retorno de Google…). Sin esto, a quien ya tiene Orbit en el navegador
        // el service worker le abría el Dashboard en lugar del enlace.
        navigateFallbackDenylist: [/^\/orbit(?:-privacidad)?\.html(?:\?|$)/, /^\/api\//],
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        cleanupOutdatedCaches: true,
        // skipWaiting NO: el SW nuevo espera en cola hasta que el usuario acepta
        // actualizar. clientsClaim sí, para que al aceptar tome el control.
        skipWaiting: false,
        clientsClaim: true,
        runtimeCaching: [
          {
            // Fuentes de Google — cache por 1 año
            urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
            handler: 'CacheFirst',
            options: { cacheName: 'google-fonts-cache', expiration: { maxAgeSeconds: 60 * 60 * 24 * 365 } },
          },
          {
            // Supabase Contabo (producción) — siempre red, nunca cachear datos
            urlPattern: /^https:\/\/db\.orbitacac\.com\/.*/i,
            handler: 'NetworkOnly',
          },
          {
            // Anthropic API — siempre red
            urlPattern: /^https:\/\/api\.anthropic\.com\/.*/i,
            handler: 'NetworkOnly',
          },
        ],
      },
    }),
  ],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) }
  },
  server: {
    host: true,
    https: true,
  }
})
