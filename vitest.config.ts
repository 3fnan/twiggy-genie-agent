import { defineConfig } from 'vitest/config'
export default defineConfig({ test: { include: ['tests/*.test.ts'], globals: true, hookTimeout: 60_000, testTimeout: 20_000 } })
