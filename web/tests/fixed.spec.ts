import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { cpus, release } from 'node:os'
import { test, expect, type Page } from '@playwright/test'
import { summarizeFrames, type FixedFrame } from '../src/avatar/frames'

const full = process.env.TUTOR_PERF === 'full'
const warmupMs = full ? 30000 : 1000
const sampleMs = full ? 60000 : 3000
const variants = ['original', 'optimized'] as const
type Asset = (typeof variants)[number]
const viewport = { width: 1360, height: 900 }

async function measure(page: Page, asset: Asset) {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.text().includes('口型播放不可用')) errors.push(m.text())
  })
  await page.goto('/?mode=demo&quality=fixed&avatar=' + asset)
  await expect(page.locator('.teacher.ready')).toBeVisible()
  const canvas = page.locator('.avatar canvas')
  const resource = await canvas.evaluate((el) => {
    const gl = (el as HTMLCanvasElement).getContext('webgl2')!
    const ext = gl.getExtension('WEBGL_debug_renderer_info')
    const renderer = gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) as string
    const models = (performance.getEntriesByType('resource') as PerformanceResourceTiming[]).filter(
      (r) => new URL(r.name).pathname.startsWith('/models/mpfb'),
    )
    if (models.length !== 1) throw Error('Expected one model request')
    const [entry] = models
    return {
      renderer,
      model: new URL(entry.name).pathname,
      bytes: entry.encodedBodySize,
      resourceMs: entry.duration,
    }
  })
  expect(resource.model).toBe(
    asset === 'original' ? '/models/mpfb.glb' : '/models/mpfb-optimized.glb',
  )
  const manifest = JSON.parse(await readFile('../reports/webgl/assets.json', 'utf8'))
  expect(resource.bytes).toBe(asset === 'original' ? manifest.sourceBytes : manifest.optimizedBytes)
  expect(resource.resourceMs).toBeGreaterThan(0)
  await page.waitForTimeout(warmupMs)
  await page.getByRole('button', { name: '播放', exact: true }).click()
  await expect(page.locator('.caption')).toContainText('今天')
  const { frames, plays } = await canvas.evaluate(
    (el, duration) =>
      new Promise<{ frames: FixedFrame[]; plays: number }>((resolve, reject) => {
        const frames: FixedFrame[] = []
        const button = document.querySelector<HTMLButtonElement>('.controls .primary')!
        let plays = 1
        const replay = new MutationObserver(() => {
          if (button.getAttribute('aria-label') === '播放') {
            plays++
            button.click()
          }
        })
        const fail = () => reject(Error('Interrupted frame capture'))
        const limit = setTimeout(fail, duration + 12000)
        if (document.hidden) return fail()
        document.addEventListener('visibilitychange', fail)
        el.addEventListener('webglcontextlost', fail)
        replay.observe(button, { attributeFilter: ['aria-label'] })
        function record(event: Event) {
          const frame = (event as CustomEvent<FixedFrame>).detail
          if (!frames.length && !frame.active) return
          frames.push(frame)
          if (frame.at - frames[0].at < duration) return
          clearTimeout(limit)
          replay.disconnect()
          el.removeEventListener('tutor:frame', record)
          el.removeEventListener('webglcontextlost', fail)
          document.removeEventListener('visibilitychange', fail)
          resolve({ frames, plays })
        }
        el.addEventListener('tutor:frame', record)
      }),
    sampleMs,
  )
  expect(errors).toEqual([])
  const first = frames[0]
  expect(first.initialMs).toBeGreaterThan(0)
  expect(first.width * first.height).toBeGreaterThan(0)
  expect(
    frames.every(
      (f) =>
        f.ratio === 1 &&
        f.width === first.width &&
        f.height === first.height &&
        f.calls > 0 &&
        f.triangles > 0,
    ),
  ).toBe(true)
  const activeFrames = frames.filter((f) => f.active).length
  expect(activeFrames / frames.length).toBeGreaterThan(0.9)
  if (full) expect(plays).toBeGreaterThan(1)
  const stats = summarizeFrames(frames)
  expect(stats.elapsedMs).toBeGreaterThanOrEqual(sampleMs)
  expect(stats.fps).toBeGreaterThan(0)
  return {
    frames,
    result: {
      asset,
      ...resource,
      plays,
      activeFrames,
      firstRenderMs: first.initialMs,
      buffer: [first.width, first.height],
      ratio: first.ratio,
      calls: first.calls,
      triangles: first.triangles,
      ...stats,
    },
  }
}

test('fixed DPR: isolate models, replay first lecture and compare actual submissions', async ({
  browser,
  baseURL,
}, testInfo) => {
  test.setTimeout(full ? 900000 : 90000)
  const runId = new Date().toISOString().replace(/[:.]/g, '-')
  const dir = full ? '../reports/perf/' + runId : testInfo.outputPath('smoke')
  await mkdir(dir, { recursive: true })
  const results: Awaited<ReturnType<typeof measure>>['result'][] = []
  for (let round = 0; round < (full ? 3 : 1); round++) {
    for (const asset of round % 2 ? [...variants].reverse() : variants) {
      const context = await browser.newContext({ baseURL, viewport, deviceScaleFactor: 1 })
      try {
        const { frames, result } = await measure(await context.newPage(), asset)
        if (results.length) {
          expect(result.buffer).toEqual(results[0].buffer)
          expect(result.renderer).toEqual(results[0].renderer)
          expect(result.triangles).toEqual(results[0].triangles)
        }
        results.push(result)
        const rows = frames.map((f) => [f.at, f.cpuMs, Number(f.active)])
        await writeFile(
          dir + '/' + results.length + '-' + asset + '.json',
          JSON.stringify(rows) + '\n',
        )
        console.log(dir, results.length, JSON.stringify(result))
      } finally {
        await context.close()
      }
    }
  }
  const medians = variants.map((asset) => {
    const rows = results.filter((r) => r.asset === asset)
    const median = (
      key:
        | 'fps'
        | 'firstRenderMs'
        | 'frameIntervalP95Ms'
        | 'mainThreadSubmitP95Ms'
        | 'longestGapMs'
        | 'resourceMs',
    ) => rows.map((r) => r[key]!).sort((a, b) => a - b)[Math.floor(rows.length / 2)]
    return {
      asset,
      firstRenderMs: median('firstRenderMs'),
      resourceMs: median('resourceMs'),
      fps: median('fps'),
      frameIntervalP95Ms: median('frameIntervalP95Ms'),
      mainThreadSubmitP95Ms: median('mainThreadSubmitP95Ms'),
      longestGapMs: median('longestGapMs'),
    }
  })
  const report = {
    runId,
    full,
    warmupMs,
    sampleMs,
    viewport,
    fpsCap: 30,
    frameColumns: ['performanceNowMs', 'renderCpuMs', 'audioActive'],
    environment: {
      system: process.platform,
      release: release(),
      cpu: cpus()[0].model,
      node: process.version,
      chromium: browser.version(),
    },
    results,
    medians,
  }
  await writeFile(dir + '/summary.json', JSON.stringify(report, null, 2) + '\n')
  console.log('medians', JSON.stringify(medians))
})
