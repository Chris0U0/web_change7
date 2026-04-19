import { defineConfig } from 'tsup'
import { copyFileSync, existsSync } from 'fs'
import { resolve } from 'path'

export default defineConfig({
  entry: ['src/index.ts'],
  outDir: 'dist',
  format: ['cjs'],
  clean: true,
  noExternal: [/(.*)/],
  onSuccess: async () => {
    const pythonScript = resolve('server/src/hdfem_ps_frequency_sweep_driver_multithread.py')
    const destScript = resolve('server/dist/hdfem_ps_frequency_sweep_driver_multithread.py')
    if (existsSync(pythonScript)) {
      copyFileSync(pythonScript, destScript)
      console.log(`✓ Copied Python script to ${destScript}`)
    }
  },
})
