import { defineConfig, devices } from '@playwright/test';
import dotenv from 'dotenv';
import environments from './config/environments.json';

dotenv.config();

type EnvName = keyof typeof environments;

const TARGET_ENV = (process.env.TEST_ENV || 'sptest') as EnvName;
const envConfig = environments[TARGET_ENV];

if (!envConfig) {
  throw new Error(`Unknown env: "${TARGET_ENV}". Valid: ${Object.keys(environments).join(', ')}`);
}

process.env.LoginURL        = envConfig.LoginURL;
process.env.orgURL          = envConfig.orgURL;
process.env.MY_BU_PORTAL    = envConfig.MY_BU_PORTAL;
process.env.summitEventUrl  = envConfig.summitEventUrl;

const timestamp = new Date().toISOString().replace(/[:.]/g, '-');

// ✅ Common args for all browsers
const commonArgs = [
  '--disable-blink-features=AutomationControlled',  // hide automation
  '--no-sandbox',                                    // stability,                               // maximize window
];

// ✅ Hide webdriver flag from all pages
const stealthScript = `
  Object.defineProperty(navigator, 'webdriver', { get: () => false });
`;

export default defineConfig({
  testDir: './tests',
  timeout: 120000,

  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 1,
  workers: 1,

  reporter: [
    ['html', { open: 'never', outputFolder: `reports/html-report-${timestamp}` }],
    ['allure-playwright', { resultsDir: 'reports/allure-results' }],
  ],

  use: {
    trace: 'on-first-retry',
    screenshot: 'on',
    video: 'on',
    navigationTimeout: 30000,
    headless: false,                                  // ✅ headed mode
    launchOptions: {
      args: commonArgs,                               // ✅ common args
    },
    extraHTTPHeaders: {
      'Accept-Language': 'en-US,en;q=0.9',           // ✅ real browser header
    },
  },

  projects: [
    {
      name: 'chromium',
      use: {
        channel: 'chrome',                            // ✅ real Chrome
        headless: false,
        launchOptions: {
          args: commonArgs,                           // ✅ common args
        },
      },
    },
    {
      name: 'firefox',
      use: {
        headless: false,
        launchOptions: {
          args: [
            '--no-sandbox',                           // ✅ stability
            '--start-maximized',                      // ✅ maximize
          ],
        },
      },
    },
    {
      name: 'webkit',
      use: {
        headless: false,                              // ✅ headed mode
      },
    },
  ],
});