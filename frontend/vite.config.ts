import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { networkInterfaces } from 'node:os'
import { DB_PROXY } from './src/lib/convexUrl'

const PORT = 5173
/** run-local.sh's database on this Mac. Phones reach it through DB_PROXY on the website. */
const LOCAL_DB = 'http://127.0.0.1:3210'

/** This Mac's address on the lab Wi-Fi (Wi-Fi/Ethernet "en" adapters before VPNs and bridges). */
function wifiAddress(): string | undefined {
  const nets = Object.entries(networkInterfaces())
    .sort(([a], [b]) => Number(!a.startsWith('en')) - Number(!b.startsWith('en')))
  for (const [, addrs] of nets) {
    const ip = addrs?.find((a) => a.family === 'IPv4' && !a.internal)
    if (ip) return ip.address
  }
  return undefined
}

// VitePWA removed: manifest and registration are self-managed.
// public/sw.js is served as-is (Vite copies public/ automatically).

export default defineConfig(({ command, mode }) => {
  // Dev server: open to phones on the same Wi-Fi, so a label's QR code opens the sample on a phone.
  // LABOS_LOCAL_ONLY=1 keeps it on this Mac. A set VITE_PUBLIC_APP_URL (a real web address) wins.
  const ip = command === 'serve' && process.env.LABOS_LOCAL_ONLY !== '1' ? wifiAddress() : undefined
  if (ip && !loadEnv(mode, process.cwd(), 'VITE_').VITE_PUBLIC_APP_URL) {
    process.env.VITE_PUBLIC_APP_URL = `http://${ip}:${PORT}` // read by Vite's env loading, after this runs
  }
  return {
  plugins: [
    react(),
  ],
  resolve: {
    dedupe: ['react', 'react-dom', '@tiptap/core'],
  },
  optimizeDeps: {
    include: [
      'react', 'react-dom',
      'react-hot-toast', 'goober',
      'docx', 'file-saver',
      'recharts',
      '@tiptap/react', '@tiptap/starter-kit',
      '@tiptap/extension-highlight', '@tiptap/extension-typography',
      '@tiptap/extension-underline', '@tiptap/extension-task-list',
      '@tiptap/extension-task-item', '@tiptap/extension-table',
      '@tiptap/extension-table-row', '@tiptap/extension-table-header',
      '@tiptap/extension-table-cell', '@tiptap/extension-link',
      '@tiptap/extension-image',
    ],
    exclude: [],
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          // UI & charting
          'charts':       ['recharts'],
          // Rich text editor (large)
          'tiptap':       [
            '@tiptap/react', '@tiptap/core', '@tiptap/starter-kit',
            '@tiptap/extension-highlight', '@tiptap/extension-typography',
            '@tiptap/extension-underline', '@tiptap/extension-task-list',
            '@tiptap/extension-task-item', '@tiptap/extension-table',
            '@tiptap/extension-table-row', '@tiptap/extension-table-header',
            '@tiptap/extension-table-cell', '@tiptap/extension-link',
            '@tiptap/extension-image',
          ],
          // Document export (only loaded when user exports)
          'docx-export':  ['docx', 'file-saver'],
          'pdf-export':   ['jspdf', 'html2canvas'],
          // Protocol builder tools
          'protocol-lib': ['reactflow', 'react-qr-code', 'dexie'],
          // Barcode/QR scanner (large, only on scan pages)
          'scanner':      ['@zxing/browser', '@zxing/library'],
          // Barcode label generation (very large, only on label pages)
          'bwip':         ['bwip-js'],
          // Spreadsheet import/export
          'xlsx':         ['xlsx'],
          // Vendor (stable, long-cache)
          'vendor-http':  ['axios'],
          'vendor-ui':    ['react-hot-toast', 'react-dropzone', 'fuse.js'],
          'vendor-dates': ['date-fns'],
        },
      },
    },
    chunkSizeWarningLimit: 1000,
  },
  server: {
    port: PORT,
    host: ip ? true : undefined,
    strictPort: !!ip, // printed QR codes hold this port
    proxy: {
      [DB_PROXY]: { target: LOCAL_DB, ws: true, changeOrigin: true, rewrite: (p: string) => p.slice(DB_PROXY.length) },
    },
  },
  }
})
