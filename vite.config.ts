import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'
import { nodePolyfills } from 'vite-plugin-node-polyfills'
import { VitePWA } from 'vite-plugin-pwa'

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [
    react(),
    nodePolyfills({
      include: ['stream', 'buffer'],
      globals: {
        Buffer: false,
        global: false,
        process: false
      }
    }),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['school_logo.png', 'school_logo-192.png', 'pwa-icon-192.png', 'pwa-icon-512.png', 'kop-surat.png'],
      manifest: {
        name: "My Kaguci App",
        short_name: "My Kaguci",
        description: "My Kaguci App - Aplikasi Absensi Digital",
        theme_color: "#8dc63f",
        background_color: "#8dc63f",
        display: "standalone",
        start_url: "/",
        orientation: "any",
        icons: [
          {
            src: "/school_logo-192.png",
            sizes: "192x192",
            type: "image/png",
            purpose: "any"
          },
          {
            src: "/school_logo.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "any"
          },
          {
            src: "/pwa-icon-192.png",
            sizes: "192x192",
            type: "image/png",
            purpose: "maskable"
          },
          {
            src: "/pwa-icon-512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable"
          }
        ]
      },
      workbox: {
        maximumFileSizeToCacheInBytes: 15000000
      }
    })
  ],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "stream": "stream-browserify",
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    chunkSizeWarningLimit: 1600,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return;
          if (id.includes('firebase')) return 'vendor-firebase';
          if (id.includes('@supabase')) return 'vendor-supabase';
          if (id.includes('xlsx-js-style') || id.includes('/xlsx/')) return 'vendor-xlsx';
          if (id.includes('jspdf') || id.includes('html2canvas')) return 'vendor-pdf';
          if (id.includes('lucide-react') || id.includes('/motion/') || id.includes('framer-motion')) return 'vendor-ui';
        }
      }
    }
  },
})
