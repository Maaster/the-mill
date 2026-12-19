import { existsSync } from 'node:fs'
import { chromium, defineConfig } from '@playwright/test'

const E2E_PORT = Number(process.env.E2E_PORT ?? 3199)
const hasBundledChromium = existsSync(chromium.executablePath())
const fallbackChannel = !hasBundledChromium
  ? (process.platform === 'win32'
    ? (existsSync('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe') ? 'chrome' : 'msedge')
    : 'chrome')
  : undefined

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 30_000,
  expect: {
    timeout: 8_000,
  },
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${E2E_PORT}`,
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    ...(fallbackChannel ? { channel: fallbackChannel } : {}),
  },
  webServer: {
    command: 'node server.mjs',
    url: `http://127.0.0.1:${E2E_PORT}/api/card-catalog/status`,
    reuseExistingServer: false,
    timeout: 45_000,
    env: {
      ...process.env,
      TEST_MODE: '1',
      SOCKET_PORT: String(E2E_PORT),
    },
  },
})
