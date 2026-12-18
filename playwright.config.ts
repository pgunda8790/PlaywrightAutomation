import { defineConfig, devices } from '@playwright/test';
import dotenv from 'dotenv';
import environments from './config/environments.json';

dotenv.config();

type EnvName = keyof typeof environments;

const TARGET_ENV = (process.env.TEST_ENV || 'apstage') as EnvName;
//sptest
//ueptest
//uepdevint
//apstage
const envConfig = environments[TARGET_ENV];

if (!envConfig) {
  throw new Error(`Unknown env: "${TARGET_ENV}". Valid: ${Object.keys(environments).join(', ')}`);
}

process.env.LoginURL        = envConfig.LoginURL;
process.env.orgURL          = envConfig.orgURL;
process.env.MY_BU_PORTAL    = envConfig.MY_BU_PORTAL;
process.env.summitEventUrl  = envConfig.summitEventUrl;
process.env.ugradInquiryUrl  = envConfig.ugradInquiryUrl;
process.env.TARGET_ENV      = TARGET_ENV;

// PW_HEADLESS lets callers (e.g. the dashboard) force headed/headless explicitly;
// falls back to the CI-driven default when unset.
const isHeadless = process.env.PW_HEADLESS !== undefined
  ? process.env.PW_HEADLESS === 'true'
  : !!process.env.CI;

const commonArgs = [
  '--disable-blink-features=AutomationControlled',
  '--no-sandbox',
];

const stealthScript = `
  Object.defineProperty(navigator, 'webdriver', { get: () => false });
`;

export default defineConfig({
  testDir: './tests',
  timeout: 120000,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 1,
  workers: 1,
  reporter: [
    ['list'],
    // detail:true (the default) keeps Playwright's own raw action steps
    // (click/fill/goto/expect) in the report — Playwright nests these inside
    // whichever test.step() call is active when they run, and allure-playwright
    // preserves that same parent/child structure, so each clean test.step()
    // name is collapsed by default and expandable into its technical detail.
    ['allure-playwright', { resultsDir: 'reports/allure-results', detail: true }],
    ['./utils/WordreportReporter.ts'],
  ],
  expect: {
    timeout: 10000,               // 🔧 added: max wait for expect(locator).toBeVisible() etc.
  },
  use: {
    trace: 'on-first-retry',
    screenshot: 'on',
    video: 'on',
    navigationTimeout: 30000,
    actionTimeout: 10000,          // 🔧 added: max wait for click/fill/etc. to find a visible, actionable element
    headless: isHeadless,         // ✅ headless in CI, headed locally (or PW_HEADLESS override)
    launchOptions: {
      args: commonArgs,
    },
    extraHTTPHeaders: {
      'Accept-Language': 'en-US,en;q=0.9',
    },
  },
  projects: [
    {
      name: 'chromium',
      use: {
        channel: 'chrome',
        headless: isHeadless,                          // ✅ headless in CI, headed locally (or PW_HEADLESS override)
        launchOptions: {
          args: commonArgs,
        },
      },
    },
    {
      name: 'firefox',
      use: {
        headless: isHeadless,                          // ✅ headless in CI, headed locally (or PW_HEADLESS override)
        launchOptions: {
          args: [
            '--no-sandbox',
            '--start-maximized',
          ],
        },
      },
    },
    {
      name: 'webkit',
      use: {
        headless: isHeadless,                          // ✅ headless in CI, headed locally (or PW_HEADLESS override)
      },
    },
    {
      name: 'msedge',
      use: {
        channel: 'msedge',
        headless: isHeadless,                          // ✅ headless in CI, headed locally (or PW_HEADLESS override)
        launchOptions: {
          args: commonArgs,
        },
      },
    },
  ],
});