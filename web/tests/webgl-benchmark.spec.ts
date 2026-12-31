import { writeFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'

test('original and optimized GLB: same browser, same active lesson and viewport', async ({
  page,
}) => {
  test.setTimeout(90000)
  const results = []
  for (const asset of ['original', 'optimized'] as const) {
    let transferBytes = 0
    page.removeAllListeners('response')
    page.on('response', async (response) => {
      if (!response.url().includes('/models/mpfb')) return
      transferBytes = Number(response.headers()['content-length'] ?? 0)
    })
    await page.setViewportSize({ width: 1360, height: 900 })
    await page.goto('/?mode=demo' + (asset === 'optimized' ? '&avatar=optimized' : ''))
    await expect(page.locator('.teacher.ready')).toBeVisible()
    const resourceTiming = await page.evaluate(() => {
      const entry = performance
        .getEntriesByType('resource')
        .filter((item) => item.name.includes('/models/mpfb'))
        .at(-1) as PerformanceResourceTiming | undefined
      return entry
        ? {
            duration: entry.duration,
            transferSize: entry.transferSize,
            encodedBodySize: entry.encodedBodySize,
          }
        : { duration: 0, transferSize: 0, encodedBodySize: 0 }
    })
    await page.getByRole('button', { name: '渲染数据' }).click()
    await page.waitForTimeout(1500)
    await page.getByRole('button', { name: '播放', exact: true }).click()
    await expect(page.locator('.caption')).toBeVisible()
    await page.waitForTimeout(10000)
    await page.getByRole('button', { name: '暂停', exact: true }).click()
    const text = await page.locator('.meter').innerText()
    const number = (re: RegExp) => {
      const match = text.match(re)
      if (!match) throw Error('missing report field: ' + re)
      return Number(match[1])
    }
    const result = {
      asset,
      transferBytes,
      downloadMs: Math.round(resourceTiming.duration),
      resourceTimingTransferBytes: resourceTiming.transferSize,
      encodedBodyBytes: resourceTiming.encodedBodySize,
      firstRenderMs: number(/首帧 (\d+) ms/),
      fps: number(/(\d+) FPS/),
      frameIntervalP95Ms: number(/帧间 P95 ([\d.]+) ms/),
      mainThreadSubmitP95Ms: number(/提交 P95 ([\d.]+) ms/),
      sampledFrames: number(/· (\d+) 帧\/60秒/),
      ratio: number(/DPR ([\d.]+)×/),
      drawCalls: number(/绘制 (\d+)/),
      triangles: Number(/三角形 ([\d,]+)/.exec(text)?.[1].replaceAll(',', '') ?? '0'),
      geometries: number(/几何体 (\d+)/),
      threeTextureObjects: number(/纹理 (\d+) ·/),
      estimatedTextureMiB: number(/纹理估算 ([\d.]+) MiB/),
    }
    results.push(result)
    if (process.env.TUTOR_WEBGL_SHOTS) {
      await page.screenshot({ path: '../reports/webgl/' + asset + '-1360.png', fullPage: true })
    }
    console.log(JSON.stringify(result))
  }
  const out = {
    environment: {
      platform: process.platform,
      node: process.version,
      chromium: page.context().browser()?.version(),
      viewport: '1360x900 CSS px',
      renderer: 'Playwright Chromium; --enable-unsafe-swiftshader; WebGL2',
      audio: 'same prerecorded 14-second local lecture; one run per variant',
    },
    method:
      'Each model freshly loaded sequentially in the same browser context. Wait for first render, play the same first lecture, sample the rolling 60-second renderer window for 10 seconds. GPU memory is a decoded RGBA plus full mip-chain estimate, not queried physical VRAM. The 30 FPS model ceiling remains unchanged.',
    results,
  }
  await writeFile('../reports/webgl/ab.json', JSON.stringify(out, null, 2) + '\n')
})
