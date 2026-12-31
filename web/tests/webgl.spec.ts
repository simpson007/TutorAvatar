import { expect, test } from '@playwright/test'

for (const viewport of [
  { width: 1360, height: 900 },
  { width: 390, height: 844 },
]) {
  test('optimized GLB renders and animates at ' + viewport.width + 'px', async ({ page }) => {
    const errors: string[] = []
    let bytes = 0,
      duration = 0
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('response', async (response) => {
      if (response.url().endsWith('/models/mpfb-optimized.glb')) {
        bytes = (await response.body()).byteLength
      }
    })
    await page.setViewportSize(viewport)
    await page.addInitScript(() => {
      const proto = HTMLCanvasElement.prototype
      proto.getContext = new Proxy(proto.getContext, {
        apply(original, canvas, args) {
          if (args[0] === 'webgl2') args[1] = { ...args[1], preserveDrawingBuffer: true }
          return Reflect.apply(original, canvas, args)
        },
      })
    })
    await page.goto('/?mode=demo&avatar=optimized')
    const canvas = page.locator('.avatar canvas')
    await expect(canvas).toBeVisible()
    await expect(page.locator('.teacher.ready')).toBeVisible()
    duration = await page.evaluate(() => {
      const entry = performance
        .getEntriesByType('resource')
        .filter((item) => item.name.endsWith('/models/mpfb-optimized.glb'))
        .at(-1) as PerformanceResourceTiming | undefined
      return entry?.duration ?? 0
    })
    const probe = () =>
      canvas.evaluate((el) => {
        const sample = document.createElement('canvas')
        sample.width = sample.height = 64
        const ctx = sample.getContext('2d')!
        ctx.drawImage(el as HTMLCanvasElement, 0, 0, 64, 64)
        const data = ctx.getImageData(0, 0, 64, 64).data
        return [...Array(4096)].filter((_, i) => data[i * 4 + 3] > 100).length
      })
    await expect.poll(probe).toBeGreaterThan(150)
    await page.getByRole('button', { name: '渲染数据' }).click()
    await page.getByRole('button', { name: '播放', exact: true }).click()
    await expect(page.locator('.caption')).toBeVisible()
    await expect
      .poll(async () =>
        Number((await page.locator('.meter').innerText()).match(/· ([0-9]+) 帧/)?.[1] ?? 0),
      )
      .toBeGreaterThan(5)
    await expect(page.locator('.meter')).toContainText('WebP · Meshopt')
    await expect(page.locator('.meter')).toContainText('纹理估算')
    expect(bytes).toBeGreaterThan(4000000)
    expect(bytes).toBeLessThan(5000000)
    expect(duration).toBeLessThan(10000)
    expect(errors).toEqual([])
    if (process.env.TUTOR_WEBGL_SHOTS) {
      await page.getByRole('button', { name: '暂停', exact: true }).click()
      await page.screenshot({
        path: '../reports/webgl/optimized-' + viewport.width + '.png',
        fullPage: true,
      })
    }
    console.log({
      viewport: viewport.width,
      bytes,
      responseMs: Math.round(duration),
      pixels: await probe(),
      stats: await page.locator('.meter').innerText(),
    })
  })
}
