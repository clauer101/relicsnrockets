// @ts-check
import { defineConfig, devices } from '@playwright/test';

/**
 * Playwright config for smoke tests.
 *
 * Target: DEV environment by default (localhost:8100 web, localhost:8180 gameserver).
 * NEVER run against prod — globalSetup rejects the prod ports and hosts.
 *
 * Run:  npx playwright test
 *       BASE_URL=http://localhost:8100 API_URL=http://localhost:8180 npx playwright test
 *
 * Tiers: `npm run test:e2e:smoke` after every dev deploy (tag @smoke, 2 min at most),
 * one spec file while working on its area, everything before a prod deploy (20 min at most).
 */
export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.spec.js',

  globalSetup:    './e2e/globalSetup.js',
  globalTeardown: './e2e/globalTeardown.js',

  // One worker: dev and prod share a small host, a second browser starves both
  fullyParallel: false,
  retries: 1,
  workers: 1,
  timeout: 45000,

  reporter: [
    ['list'],
    ['html', { outputFolder: 'playwright-report', open: 'never' }],
  ],

  use: {
    // Default to dev environment — never prod
    baseURL: process.env.BASE_URL || 'http://localhost:8100',

    extraHTTPHeaders: {
      'Accept': 'application/json',
    },

    // Evidence on failure. Recording video or a trace of every test costs memory, so
    // the trace is recorded on the retry only.
    screenshot: 'only-on-failure',
    trace: 'on-first-retry',

    headless: true,

    // No hero video on the landing page: decoding it in software takes about 300 MB.
    contextOptions: { reducedMotion: 'reduce' },
  },

  projects: [
    {
      name: 'firefox',
      use: { ...devices['Desktop Firefox'] },
      // Headless Firefox has no WebGL context — 3D app tests run in Chromium below.
      testIgnore: '**/world*.spec.js',
    },
    {
      // 3D app: software WebGL via SwiftShader.
      name: 'chromium-webgl',
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: { args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] },
      },
      testMatch: '**/world*.spec.js',
    },
  ],

  // Output artifacts next to config, gitignored
  outputDir: 'playwright-results',
});
