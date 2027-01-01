import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import fs from 'fs'
import path from 'path'
import { nodePolyfills } from 'vite-plugin-node-polyfills'
import { VitePWA } from 'vite-plugin-pwa'

function lucideDirectImports(): Plugin {
  const iconMap = new Map<string, string>();
  const entryPath = path.resolve(__dirname, 'node_modules/lucide-react/dist/esm/lucide-react.js');
  if (fs.existsSync(entryPath)) {
    const entryCode = fs.readFileSync(entryPath, 'utf8');
    const exportRe = /export\s*\{([^}]+)\}\s*from\s*'(\.\/icons\/[^']+)'/g;
    for (const match of entryCode.matchAll(exportRe)) {
      const iconFile = match[2].replace('./icons/', '');
      for (const part of match[1].split(',')) {
        const aliasMatch = part.trim().match(/default\s+as\s+(\w+)/);
        if (aliasMatch) iconMap.set(aliasMatch[1], iconFile);
      }
    }
  }

  return {
    name: 'lucide-direct-imports',
    enforce: 'pre',
    transform(code, id) {
      if (iconMap.size === 0 || !code.includes('lucide-react') || id.includes('node_modules')) return null;
      const cleanId = id.split('?')[0];
      if (!/\.[tj]sx?$/.test(cleanId)) return null;

      let changed = false;
      const next = code.replace(
        /\bimport\s*(type\s*)?\{([^}]+)\}\s*from\s*['"]lucide-react['"]/g,
        (full, typeKeyword: string | undefined, specifiers: string) => {
          if (typeKeyword) return full;
          const direct: string[] = [];
          const remaining: string[] = [];
          for (const raw of specifiers.split(',')) {
            const spec = raw.trim();
            if (!spec) continue;
            if (spec.startsWith('type ')) {
              remaining.push(spec);
              continue;
            }
            const asParts = spec.split(/\s+as\s+/);
            const imported = asParts[0].trim();
            const local = (asParts[1] || imported).trim();
            const file = iconMap.get(imported);
            if (file) {
              direct.push(`import ${local} from 'lucide-react/dist/esm/icons/${file}';`);
            } else {
              remaining.push(spec);
            }
          }
          if (direct.length === 0) return full;
          changed = true;
          if (remaining.length > 0) {
            direct.push(`import { ${remaining.join(', ')} } from 'lucide-react';`);
          }
          return direct.join('\n');
        }
      );

      return changed ? { code: next, map: null } : null;
    }
  };
}

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [
    lucideDirectImports(),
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
        maximumFileSizeToCacheInBytes: 15000000,
        globIgnores: ['**/pdf.worker*.mjs', '**/assets/aistudio/**']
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
    sourcemap: false,
    reportCompressedSize: false,
    chunkSizeWarningLimit: 2000,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return;
          if (id.includes('firebase')) return 'vendor-firebase';
          if (id.includes('@supabase')) return 'vendor-supabase';
          if (id.includes('xlsx-js-style')) return 'vendor-xlsx';
          if (id.includes('pdfjs-dist')) return 'vendor-pdfjs';
          if (id.includes('jspdf') || id.includes('html2canvas')) return 'vendor-pdf';
          if (id.includes('lucide-react') || id.includes('/motion/') || id.includes('framer-motion')) return 'vendor-ui';
        }
      }
    }
  },
})
