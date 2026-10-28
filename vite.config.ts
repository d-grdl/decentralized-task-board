import { createHash } from 'node:crypto'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

const output = 'web/dist'

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'offline-shell',
      apply: 'build',
      async closeBundle() {
        const assets = (await readdir(output + '/assets')).sort().map((name) => '/assets/' + name)
        const template = await readFile('web/sw-template.js', 'utf8')
        const index = await readFile(output + '/index.html')
        const id = createHash('sha256')
          .update(template)
          .update(index)
          .update(assets.join())
          .digest('hex')
          .slice(0, 16)
        await writeFile(
          output + '/sw.js',
          template.replace('__BUILD__', id).replace('__ASSETS__', JSON.stringify(assets)),
        )
        await writeFile(output + '/.keep', '')
      },
    },
  ],
  build: { outDir: output, emptyOutDir: true },
  server: {
    host: '127.0.0.1',
    proxy: { '/api': { target: 'http://127.0.0.1:7630', ws: true } },
  },
  test: { environment: 'jsdom', setupFiles: ['src/test/setup.ts'], include: ['src/**/*.test.{ts,tsx}'] },
})
