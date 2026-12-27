import { defineConfig } from '@playwright/test'
import { existsSync } from 'node:fs'

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.ts',
  timeout: 40000,
  expect: { timeout: 15000 },
  workers: 2,
  fullyParallel: true,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:4173',
    viewport: {width:1366,height:768},
    locale: 'zh-CN', screenshot:'only-on-failure',
    launchOptions: {
      executablePath: process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium')?'/usr/bin/chromium':undefined),
      args:['--disable-dev-shm-usage'],
    },
  },
  webServer:{
    command:'npm run preview -- --host 127.0.0.1 --port 4173 --strictPort --bypass-lock',
    port:4173,
    reuseExistingServer:!process.env.CI,
  },
})
