import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  use: { baseURL: 'http://localhost:3100' },
  webServer: { command: 'node tests/e2e/server.ts', url: 'http://localhost:3100/health', timeout: 60_000 },
})
