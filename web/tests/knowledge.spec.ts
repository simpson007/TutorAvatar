import { test, expect } from '@playwright/test'
import { randomUUID } from 'node:crypto'

test('new material → cited answer → snapshot, delete and no hit', async ({ page, request }) => {
  test.setTimeout(110000)
  test.skip(
    !(await (await request.get('/api/v1/lesson')).json()).library,
    'Run scripts/knowledge.sh and restart the classroom',
  )
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await page.goto('/?mode=book')
  await expect(page.locator('.placeholder')).toHaveCount(0)
  await button('教材库').click()
  await expect(button('使用教材提问')).toBeEnabled()
  const name = '科学活动课.md'
  const file = {
    name,
    mimeType: 'text/markdown',
    buffer: Buffer.from(
      '## 星沙瓶实验\n星沙瓶实验需要量取37毫升蓝色溶液。\n## 资料编号\n' + randomUUID(),
    ),
  }
  const upload = page.waitForResponse(
    (r) => r.request().method() === 'POST' && r.url().includes('/materials'),
  )
  await page.getByLabel('选择教材').setInputFiles(file)
  const { id, duplicate } = await (await upload).json()
  expect(duplicate).toBe(false)
  const headers = { 'X-Tutor': 'classroom' }
  try {
    await expect(page.locator('.shelf [role=status]')).toContainText('2 个片段')
    await page.getByLabel('选择教材').setInputFiles(file)
    await expect(page.locator('.shelf [role=status]')).toContainText('已经在教材库')
    await button('使用教材提问').click()
    const ask = async () => {
      await page.getByRole('textbox').fill('星沙瓶实验需要量取多少毫升蓝色溶液？')
      await page.getByRole('textbox').press('Enter')
    }
    await ask()
    const last = page.locator('.messages .teacher').last()
    await expect(last.locator('p')).toContainText('37', { timeout: 40000 })
    await expect(last.locator('.citation summary')).toContainText(
      '科学活动课.md · 星沙瓶实验 · 段 1',
    )
    await last.locator('.citation summary').click()
    await expect(last.locator('blockquote')).toHaveText('星沙瓶实验需要量取37毫升蓝色溶液。')
    await expect(page.locator('.live-caption')).toBeVisible()
    await expect
      .poll(() =>
        page.evaluate(
          () => JSON.parse(localStorage.getItem('ta.messages') || '[]').at(-1)?.complete,
        ),
      )
      .toBe(true)
    const session = await page.evaluate(() => JSON.parse(localStorage.getItem('ta.session')!))
    const url = '/api/v1/sessions/' + session + '/turns'
    expect(
      (await (await request.get(url, { headers })).json())[0].response.citation.document_id,
    ).toBe(id)
    await button('教材库').click()
    await button('删除' + name).click()
    await button('确认删除' + name).click()
    await expect(page.locator('.shelf [role=status]')).toContainText('已删除')
    await button('使用教材提问').click()
    await ask()
    await expect(last).toContainText('未找到依据')
    await expect(last.locator('.citation summary')).toHaveCount(0)
    await button('清空对话').click()
    await button('确认清空').click()
    await expect(page.locator('.messages .teacher')).toHaveCount(0)
    expect(await (await request.get(url, { headers })).json()).toEqual([])
    expect(errors).toEqual([])
  } finally {
    await request.delete('/api/v1/materials/' + id, { headers })
  }
})

test('practice → hint → retry → correct and gesture', async ({ page, request }) => {
  test.skip(
    (await (await request.get('/health/live')).json()).mode !== 'local',
    'Local model not installed',
  )
  const gestures: string[] = [],
    errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('websocket', (ws) => {
    if (ws.url().includes('/ws/v1/'))
      ws.on('framereceived', ({ payload }) => {
        if (typeof payload === 'string') {
          const m = JSON.parse(payload)
          if (m.type === 'avatar.action') gestures.push(m.payload.value)
        }
      })
  })
  await page.goto('/?mode=ai')
  await expect(page.locator('.placeholder')).toHaveCount(0)
  await page.getByText('出一道题考考我').click()
  const last = page.locator('.messages .teacher').last()
  await expect(last).toContainText('随堂练习')
  const [a, b] = ((await last.locator('p').innerText()).match(/[0-9]+[.][0-9]+/g) ?? []).map(Number)
  expect(a).toBeDefined()
  expect(b).toBeDefined()
  const select = (name: string) => last.getByRole('button', { name, exact: true }).click()
  await select('给个提示')
  await expect(last).toContainText('思路提示')
  await select(a > b ? '小于' : '大于')
  await expect(last).toContainText('再试一次')
  await select(a > b ? '大于' : a < b ? '小于' : '等于')
  await expect(last).toContainText('回答正确')
  await expect(page.locator('.comparison')).toBeVisible()
  await expect(page.locator('.live-caption')).toBeVisible()
  expect(gestures).toContain('thumbup')
  expect(errors).toEqual([])
})
