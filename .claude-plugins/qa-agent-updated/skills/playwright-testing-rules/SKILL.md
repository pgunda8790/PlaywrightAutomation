---
name: playwright-testing-rules
description: Role-based locators, web-first assertions, no fixed sleeps, isolated tests. Read before writing or editing **/*.spec.ts, tests/**/*.ts, e2e/**/*.ts.
---
## Playwright testing

- Use accessible locators (getByRole/getByLabel/getByText) over CSS/XPath.
- Use web-first, auto-waiting assertions (expect(locator).toBeVisible()); never
  add fixed `waitForTimeout` sleeps to fix flakiness.
- One user-visible behavior per test; descriptive titles. Keep tests isolated and
  idempotent — each sets up and tears down its own state.
- Prefer `data-testid` only when no accessible locator exists.
- Don't weaken assertions to make a flaky test pass; fix the locator/wait.
