import { defineConfig } from '@playwright/test'
export default defineConfig({
  testDir: 'tests',
  workers: 1,
  timeout: 60000,
  expect: { timeout: 20000 },
  use: {
    baseURL: process.env.CLASS_URL || 'http://127.0.0.1:5177',
    launchOptions: { args: ['--enable-unsafe-swiftshader'] },
    viewport: { width: 1360, height: 900 },
  },
})
