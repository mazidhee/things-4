import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { viteSingleFile } from 'vite-plugin-singlefile'
import type { Plugin } from 'vite'

/** KaTeX's CSS lists each font as woff2, woff and ttf; WebKit only needs woff2, so the
 *  single-file build inlines just those (about 1 MB less). */
const katexWoff2Only = (): Plugin => ({
  name: 'katex-woff2-only',
  enforce: 'pre',
  transform(code, id) {
    if (!/katex[\\/]dist[\\/]katex(\.min)?\.css/.test(id)) return null
    return code.replace(/,\s*url\([^)]*\.woff\)\s*format\(["']woff["']\)/g, '').replace(/,\s*url\([^)]*\.ttf\)\s*format\(["']truetype["']\)/g, '')
  }
})

// One self-contained index.html: the Mac app loads it from its bundle over file://,
// where separate module files would be blocked.
export default defineConfig({
  base: './',
  plugins: [katexWoff2Only(), react(), viteSingleFile()],
  build: { outDir: 'dist', assetsInlineLimit: 100_000_000, chunkSizeWarningLimit: 5000 },
  server: { port: 5174 }
})
