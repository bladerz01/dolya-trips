import { defineConfig } from '@playwright/test'

const host = '127.0.0.1'
const port = '4173'
const baseURL = `http://${host}:${port}`

export default defineConfig({
  testDir: './e2e',
  reporter: 'list',
  use: {
    baseURL,
    locale: 'ru-RU',
    channel: process.env.PW_CHANNEL,
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'node dist/server/index.js',
    env: { HOST: host, PORT: port, APP_ORIGIN: baseURL, DB_PATH: ':memory:', TRUST_PROXY: '0' },
    url: `${baseURL}/api/health`,
    reuseExistingServer: false,
    timeout: 15_000,
  },
})
