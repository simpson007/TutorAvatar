import { test, expect } from '@playwright/test'

// Zoom crops the torso. Measure across the face rather than counting the entire silhouette.
function face(pixels: number[]) {
  const rows = Array.from({ length: 80 }, (_, y) => pixels.slice(80 * y, 80 * (y + 1)))
  const top = rows.findIndex((row) => row.filter(Boolean).length >= 5)
  if (top < 0) return { width: 0, right: 0 }
  const band = rows.slice(top + 7, top + 16)
  return {
    width: Math.max(...band.map((row) => row.filter(Boolean).length)),
    right: Math.max(...band.map((row) => row.map(Boolean).lastIndexOf(true) + 1)),
  }
}

for (const width of [1416, 390]) {
  test('avatar pixels, motion and framing at width ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 920 })
    // Test only: keep the last WebGL render readable between animation frames.
    await page.addInitScript(() => {
      const proto = HTMLCanvasElement.prototype
      proto.getContext = new Proxy(proto.getContext, {
        apply(original, canvas, args) {
          if (args[0] === 'webgl2') args[1] = { ...args[1], preserveDrawingBuffer: true }
          return Reflect.apply(original, canvas, args)
        },
      })
    })
    await page.goto('/?mode=demo')
    await expect(page.locator('.scene .teacher.ready')).toBeVisible()
    const pixels = () =>
      page.locator('.avatar canvas').evaluate((source) => {
        const probe = document.createElement('canvas')
        probe.width = probe.height = 80
        const ctx = probe.getContext('2d')!
        ctx.drawImage(source as HTMLCanvasElement, 0, 0, 80, 80)
        const data = ctx.getImageData(0, 0, 80, 80).data
        return Array.from({ length: 6400 }, (_, i) =>
          data[4 * i + 3] > 100 ? data[4 * i + 1] + 1 : 0,
        )
      })
    await expect.poll(async () => face(await pixels()).width).toBeGreaterThan(5)
    const first = await pixels()
    const filled = first.filter(Boolean).length
    expect(filled).toBeGreaterThan(300)
    expect(filled).toBeLessThan(6300)
    await page.getByRole('button', { name: '播放', exact: true }).click()
    await expect(page.locator('.caption')).toBeVisible()
    let changed = 0
    await expect
      .poll(async () => {
        const after = await pixels()
        changed = after.filter((n, i) => Math.abs(first[i] - n) > 8).length
        return changed
      })
      .toBeGreaterThan(30)
    await page.getByRole('button', { name: '暂停', exact: true }).click()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    if (process.env.TUTOR_SHOTS)
      await page.screenshot({ path: '../reports/voice/scene-' + width + '.png', fullPage: true })
    const zoom = page.getByRole('button', { name: '切换近景' })
    const normal = face(first).width
    await zoom.click()
    await expect(zoom).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(async () => face(await pixels()).width).toBeGreaterThan(normal * 1.2)
    // Allow the one-second camera transition to settle before checking the board edge.
    await page.waitForTimeout(1100)
    const close = face(await pixels())
    const canvas = (await page.locator('.avatar canvas').boundingBox())!
    const board = (await page.locator('.scene .board').boundingBox())!
    const gap = board.x - (canvas.x + (close.right / 80) * canvas.width)
    console.log({ width, filled, changed, normal, close: close.width, gap })
    if (process.env.TUTOR_SHOTS)
      await page.locator('.scene').screenshot({ path: '../reports/voice/close-' + width + '.png' })
    expect(close.width).toBeGreaterThan(normal * 1.2)
    expect(gap).toBeGreaterThan(0)
    await zoom.click()
    await expect.poll(async () => face(await pixels()).width).toBeLessThan(normal * 1.15)
  })
}
