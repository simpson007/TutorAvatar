import { test, expect } from '@playwright/test'

test('local model, follow-up context, PCM playback and interruption', async ({ page, request }) => {
  test.setTimeout(100000)
  test.skip(
    (await (await request.get('/health/live')).json()).mode !== 'local',
    'Local model not installed',
  )
  const errors: string[] = []
  const questions: { text: string; history: { q: string; a: string }[] }[] = []
  let completed = 0,
    frames = 0
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.text().includes('口型播放不可用')) errors.push(m.text())
  })
  page.on('websocket', (ws) => {
    if (!ws.url().includes('/ws/v1/')) return
    ws.on('framesent', ({ payload }) => {
      const data = JSON.parse(String(payload))
      if (data.type === 'user.question') questions.push(data.payload)
    })
    ws.on('framereceived', ({ payload }) => {
      if (typeof payload !== 'string') frames++
      else if (JSON.parse(payload).type === 'turn.completed') completed++
    })
  })
  await page.goto('/?mode=ai')
  await expect(page.locator('.placeholder')).toHaveCount(0)
  const ask = async (text: string) => {
    await page.getByRole('textbox').fill(text)
    await page.getByRole('textbox').press('Enter')
  }
  const caption = page.locator('.live-caption')
  const last = page.locator('.messages .teacher').last()
  await ask('0.08和0.8谁更大？')
  await expect(last).toContainText('数位计算')
  await expect(page.locator('.comparison .equation')).toContainText(/0[.]08\s*<\s*0[.]8/)
  await expect(page.locator('.comparison .different small')).toHaveText('十分位')
  await expect(caption).toContainText('0.08小于0.8')
  await expect.poll(() => completed).toBe(1)
  await expect(caption).toContainText('最先不同')
  await expect(page.locator('.turn-status')).toHaveCount(0)
  expect(frames).toBeGreaterThan(2)
  expect(await page.getByRole('slider').inputValue()).toBe('0')
  await ask('上一个例子用了哪些数字？')
  await expect(last).toContainText('本地 Qwen')
  await expect(caption).toBeVisible({ timeout: 40000 })
  expect(questions[1].history[0].a).toContain('0.08小于0.8')
  await expect.poll(() => completed, { timeout: 30000 }).toBe(2)
  await ask('能用一句话概括刚才的讲解吗？')
  await expect(last).toContainText('本地 Qwen')
  expect(questions[2].history).toHaveLength(2)
  await page.getByRole('button', { name: '打断讲解' }).click()
  await expect(caption).toHaveCount(0)
  await ask('举一个生活中的小数例子')
  await expect(caption).toBeVisible({ timeout: 30000 })
  await page.locator('.lesson').first().click()
  await expect(page.locator('.caption')).toContainText('今天')
  await expect(page.locator('.live-caption')).toHaveCount(0)
  expect(errors).toEqual([])
})
