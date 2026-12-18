// Screen tests of the web app, in a real browser (Playwright + axe), the coreloom-ui way. No API
// and no database: each spec mocks the API with `page.route` from the fixtures in e2e/fixtures
// (see e2e/support/mock-api.ts), on the app built for production and served by `vite preview`.
// Run a spec by its path: `pnpm --filter @coreloom-uml/web exec playwright test e2e/<file>.spec.ts`.
// Port 5179, never 5173, which `pnpm dev` uses. Vitest keeps the unit tests of src/**/*.test.ts.
import { defineConfig, devices } from '@playwright/test'

/** Where the built app is served for the screen tests. */
const PORT = Number(process.env.E2E_PORT ?? 5179)

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : [['list']],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: `http://127.0.0.1:${String(PORT)}`,
    viewport: { width: 1280, height: 800 },
    locale: 'en-US',
    timezoneId: 'Europe/Paris',
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium' }],
  webServer: {
    // Its own build folder, so a `pnpm build` of the app is never overwritten or served stale.
    command: `pnpm exec vite build --outDir dist-e2e --emptyOutDir && pnpm exec vite preview --outDir dist-e2e --host 127.0.0.1 --port ${String(PORT)} --strictPort`,
    url: `http://127.0.0.1:${String(PORT)}/`,
    // `E2E_REUSE=1` uses a server already running on the port (a local loop on one build).
    reuseExistingServer: process.env.E2E_REUSE === '1',
    timeout: 240_000,
  },
})
