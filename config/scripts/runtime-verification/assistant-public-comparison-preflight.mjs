import { build } from 'esbuild'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { basename, isAbsolute, join, resolve } from 'node:path'
import {
  ORCAD_BUNDLE_PLUGINS,
  ORCAD_CHILD_ENTRY_POINTS,
  ORCAD_COMMONJS_MODULE_OPTIONS,
  ORCAD_EXTERNAL_MODULES,
  ORCAD_SERVER_BUILD_TARGET
} from '../orcad-distribution/server-bundle/orcad-entry-build.mjs'

const require = createRequire(import.meta.url)
const {
  ORCAD_WINDOWS_SECURITY_FILENAME
} = require('../../../src/shared/remote-runtime/orcad-distribution/orcad-artifacts.ts')

const args = process.argv.slice(2)
const modes = [
  '--inspect-local-target',
  '--home-submit-once',
  '--home-receipt',
  '--project-routing-preflight',
  '--plain-text-preview',
  '--plain-text-submit-once',
  '--plain-text-receipt'
]
if (args.length && (args.length !== 1 || !modes.includes(args[0]))) {
  throw new Error(
    'Usage: node config/scripts/runtime-verification/assistant-public-comparison-preflight.mjs [--inspect-local-target|--home-submit-once|--home-receipt|--project-routing-preflight|--plain-text-preview|--plain-text-submit-once|--plain-text-receipt]'
  )
}
process.env.ORCA_BACKGROUND_LAUNCH = '1'
const root = resolve(import.meta.dirname, '../../..')
const cache = join(root, 'node_modules', '.cache')
await mkdir(cache, { recursive: true })
const bundle = await mkdtemp(join(cache, 'public-comparison-'))
try {
  if (args[0] !== '--inspect-local-target' && process.platform === 'win32') {
    const addon = process.env.ORCA_PUBLIC_COMPARISON_WINDOWS_SECURITY
    if (!addon || !isAbsolute(addon) || basename(addon) !== ORCAD_WINDOWS_SECURITY_FILENAME) {
      throw new Error(
        'Set ORCA_PUBLIC_COMPARISON_WINDOWS_SECURITY to a trusted Windows security addon'
      )
    }
    await copyFile(addon, join(bundle, ORCAD_WINDOWS_SECURITY_FILENAME))
  }
  await build({
    ...ORCAD_COMMONJS_MODULE_OPTIONS,
    absWorkingDir: root,
    entryPoints: {
      preflight: 'src/assistant-tests/public-comparison-preflight.ts',
      'worker-thread-child-process-entry': ORCAD_CHILD_ENTRY_POINTS.workerThreadChildProcess
    },
    outdir: bundle,
    bundle: true,
    format: 'cjs',
    platform: 'node',
    logOverride: {
      ...ORCAD_COMMONJS_MODULE_OPTIONS.logOverride,
      'ignored-bare-import': 'silent'
    },
    target: ORCAD_SERVER_BUILD_TARGET,
    external: ORCAD_EXTERNAL_MODULES,
    plugins: ORCAD_BUNDLE_PLUGINS
  })
  const child = spawn(process.execPath, [join(bundle, 'preflight.js'), ...args], {
    stdio: 'inherit',
    windowsHide: true
  })
  const [code] = await once(child, 'close')
  process.exitCode = code ?? 1
} finally {
  await rm(bundle, { recursive: true, force: true })
}
