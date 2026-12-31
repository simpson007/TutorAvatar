import { chromium, test, expect } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('context loss stops playback, restore resumes rendering', async ({ page }) => {
  await page.goto('/?mode=demo')
  await expect(page.locator('.placeholder')).toHaveCount(0)
  await page.getByRole('button', { name: '播放', exact: true }).click()
  await expect(page.locator('.caption')).toBeVisible()
  await page.locator('.avatar canvas').evaluate((node) => {
    const gl = (node as HTMLCanvasElement).getContext('webgl2')!
    const ext = gl.getExtension('WEBGL_lose_context')!
    node.addEventListener('webglcontextlost', () => setTimeout(() => ext.restoreContext(), 1600), {
      once: true,
    })
    ext.loseContext()
  })
  await expect(page.locator('.placeholder')).toContainText('语音模式')
  await expect(page.locator('.caption')).toHaveCount(0)
  await expect(page.locator('.placeholder')).toHaveCount(0)
  await page.getByRole('button', { name: '渲染数据' }).click()
  await expect(page.locator('.meter')).toContainText(/绘制 [1-9]/)
  await expect(page.locator('.meter')).toContainText(/首帧 [1-9]/)
})

test('voice permission denial preserves keyboard entry', async ({ page, request }) => {
  test.skip(!(await (await request.get('/health/ready')).json()).voice, 'local ASR not installed')
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      throw new DOMException('denied', 'NotAllowedError')
    }
  })
  await page.goto('/?mode=demo')
  await page.getByRole('button', { name: '开启语音对话' }).click()
  await expect(page.getByRole('alert')).toContainText('麦克风权限')
  await expect(page.getByRole('textbox')).toBeEditable()
})

test('leaving during permission prompt releases a late microphone stream', async ({
  page,
  request,
}) => {
  test.skip(!(await (await request.get('/health/ready')).json()).voice, 'local ASR not installed')
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () =>
      new Promise<MediaStream>((resolve) => {
        const source = new AudioContext().createMediaStreamDestination()
        const track = source.stream.getAudioTracks()[0]
        Object.defineProperty(window, 'micState', { get: () => track.readyState })
        window.addEventListener('grant-late', () => resolve(source.stream), { once: true })
      })
  })
  await page.goto('/?mode=demo')
  await page.getByRole('button', { name: '开启语音对话' }).click()
  await expect(page.locator('.listening')).toContainText('等待授权')
  const state = () => page.evaluate(() => Reflect.get(window, 'micState'))
  await expect.poll(state).toBe('live')
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new Event('grant-late'))
  })
  await expect.poll(state).toBe('ended')
  await expect(page.getByRole('alert')).toContainText('麦克风已关闭')
  await expect(page.getByRole('textbox')).toBeEditable()
})

test('synthetic microphone interrupts lecture and submits one final transcript', async ({
  request,
  baseURL,
}) => {
  test.setTimeout(95000)
  test.skip(
    process.platform !== 'darwin' || !(await (await request.get('/health/ready')).json()).voice,
    'requires macOS speech and MLX',
  )
  const dir = mkdtempSync(join(tmpdir(), 'tutor-voice-'))
  const wav = join(dir, 'input.wav')
  execFileSync('/usr/bin/say', [
    '-v',
    'Tingting',
    '-r',
    '155',
    '-o',
    wav,
    '--data-format=LEI16@16000',
    '为什么小数末尾可以补零？',
  ])
  execFileSync('python3', [
    '-c',
    [
      'import wave,sys',
      'with wave.open(sys.argv[1]) as w: params,data=w.getparams(),w.readframes(w.getnframes())',
      'with wave.open(sys.argv[1],"wb") as w: w.setparams(params); w.writeframes(bytes(64000)+data+bytes(640000))',
    ].join('\n'),
    wav,
  ])
  const browser = await chromium.launch({
    args: [
      '--enable-unsafe-swiftshader',
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      '--use-file-for-fake-audio-capture=' + wav + '%noloop',
    ],
  })
  try {
    const page = await browser.newPage({ baseURL, viewport: { width: 1416, height: 920 } })
    await page.addInitScript(() => {
      const capture = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
      navigator.mediaDevices.getUserMedia = async (constraints) => {
        const stream = await capture(constraints)
        const track = stream.getAudioTracks()[0]
        Object.defineProperty(window, 'micState', { get: () => track.readyState })
        return stream
      }
    })
    const errors: string[] = [],
      events: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('websocket', (ws) => {
      if (ws.url().endsWith('/voice'))
        ws.on('framereceived', ({ payload }) => {
          if (typeof payload === 'string') events.push(JSON.parse(payload).type)
        })
    })
    await page.goto('/?mode=ai')
    await expect(page.locator('.placeholder')).toHaveCount(0)
    await page.getByRole('button', { name: '播放', exact: true }).click()
    await expect(page.locator('.caption')).toBeVisible()
    await page.getByRole('button', { name: '开启语音对话' }).click()
    await expect(page.locator('.listening')).toBeVisible()
    await expect(page.locator('.caption:not(.live-caption)')).toHaveCount(0, { timeout: 10000 })
    await expect(page.locator('.messages .me')).toContainText('小数', { timeout: 40000 })
    await expect(page.locator('.live-caption')).toBeVisible({ timeout: 35000 })
    await expect(page.locator('.messages .me')).toHaveCount(1)
    expect(events).toContain('asr.partial')
    expect(events.filter((e) => e === 'asr.final')).toHaveLength(1)
    console.log('Voice test:', await page.locator('.messages .me').innerText(), events)
    if (process.env.TUTOR_SHOTS)
      await page.screenshot({ path: '../reports/voice/classroom.png', fullPage: true })
    await page.getByRole('button', { name: '关闭语音对话' }).click()
    await expect(page.getByRole('textbox')).toBeVisible()
    expect(await page.evaluate(() => Reflect.get(window, 'micState'))).toBe('ended')
    expect(errors).toEqual([])
  } finally {
    await browser.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
