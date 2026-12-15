---
name: code-coverage-skill-type-script
description: Configure and enforce test coverage with Vitest's v8 provider — 80% thresholds, per-directory overrides, CI reporting, uncovered-code triage, and coverage-driven test prioritization.
---
# Code Coverage Patterns

## Coverage Requirements

Every module (new, migrated, or modified) must reach the project's minimum coverage across branches, statements, functions, and lines before it is approved. The default minimum is 80%; a project may raise it, but should not lower it without a documented, team-approved reason.

Coverage is measured with Vitest's v8 provider and enforced in CI. The values below are defaults: adjust directory names, paths, and thresholds to match your project's layout.

## Vitest Coverage Configuration

### vitest.config.ts

```typescript
// vitest.config.ts (or the test section in vite.config.ts)
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { resolve } from 'path';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
    },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.{test,spec}.{ts,tsx}'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'text-summary', 'lcov', 'html', 'json-summary'],
      reportsDirectory: './coverage',
      include: ['src/**/*.{ts,tsx}'],
      exclude: [
        'src/**/*.d.ts',
        'src/**/*.test.{ts,tsx}',
        'src/**/*.spec.{ts,tsx}',
        'src/**/__tests__/**',
        'src/**/__mocks__/**',
        'src/**/test/**',
        'src/test/**',
        'src/vite-env.d.ts',
        // Project-specific: thin entry points and wiring covered by E2E.
        // Adjust to your own file names.
        'src/main.tsx',
        'src/App.tsx',
        'src/app/router.tsx',
      ],
      thresholds: {
        branches: 80,
        functions: 80,
        lines: 80,
        statements: 80,
      },
    },
  },
});
```

Only exclude files that contain no meaningful logic (entry points, route tables, generated code, type declarations). Document the reason for every exclusion in a comment.

### Package.json Scripts

```json
{
  "scripts": {
    "test": "vitest run",
    "test:watch": "vitest",
    "test:coverage": "vitest run --coverage",
    "test:coverage:open": "vitest run --coverage && open-cli coverage/index.html",
    "test:coverage:check": "vitest run --coverage --coverage.thresholds.100"
  }
}
```

`test:coverage:check` is a strict mode that requires 100% coverage. Use it to audit critical modules, not as the default CI gate.

## Coverage Thresholds

### Global Thresholds

```typescript
// Default thresholds for the entire codebase
coverage: {
  thresholds: {
    branches: 80,
    functions: 80,
    lines: 80,
    statements: 80,
  },
}
```

### Per-Directory Thresholds

```typescript
// Stricter thresholds for critical modules, looser for thin layers
coverage: {
  thresholds: {
    // Global defaults
    branches: 80,
    functions: 80,
    lines: 80,
    statements: 80,

    // Per-directory overrides (examples: replace with your own paths)

    // Core business logic or high-risk features
    'src/features/<critical-feature>/**': {
      branches: 90,
      functions: 90,
      lines: 90,
      statements: 90,
    },
    // API / data-access layer
    'src/api/**': {
      branches: 95,
      functions: 95,
      lines: 95,
      statements: 95,
    },
    // Thin layers with little logic (e.g., simple state containers)
    'src/stores/**': {
      branches: 70,
      functions: 70,
      lines: 70,
      statements: 70,
    },
  },
}
```

Guidance:
- Raise thresholds where a defect is costly (payments, auth, data integrity, API clients).
- Lower them only for thin layers, and only to a level the team has agreed on.
- Never go below 70% for any directory without documented approval.

## Coverage Reporting in CI

### GitHub Actions Workflow

```yaml
# .github/workflows/coverage.yml
name: Test Coverage

on:
  pull_request:
    branches: [main]       # add other long-lived branches as needed
  push:
    branches: [main]

env:
  # Directory containing package.json. Use '.' for a single-package repo.
  APP_DIR: .

jobs:
  coverage:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20   # match the project's supported Node version
          cache: npm
          cache-dependency-path: ${{ env.APP_DIR }}/package-lock.json

      - name: Install dependencies
        working-directory: ${{ env.APP_DIR }}
        run: npm ci

      # Fails the job automatically if any configured threshold is not met
      - name: Run tests with coverage
        working-directory: ${{ env.APP_DIR }}
        run: npm run test:coverage

      - name: Upload coverage artifact
        if: always()
        uses: actions/upload-artifact@v4
        with:
          name: coverage-report
          path: ${{ env.APP_DIR }}/coverage/
          retention-days: 14

      - name: Coverage summary comment
        if: github.event_name == 'pull_request'
        uses: davelosert/vitest-coverage-report-action@v2
        with:
          working-directory: ${{ env.APP_DIR }}
          json-summary-path: coverage/coverage-summary.json
          json-final-path: coverage/coverage-final.json
          vite-config-path: vitest.config.ts
```

Thresholds are enforced by Vitest itself (non-zero exit code when a threshold is missed), so a separate script that re-checks the numbers is not needed and risks drifting out of sync with `vitest.config.ts`. Keep `vitest.config.ts` as the single source of truth.

Tip: mark the coverage job as a required status check in branch protection so that failing coverage blocks merges.

### PR Comment Format

The `vitest-coverage-report-action` generates a PR comment like:

```
## Coverage Report

| Category   | Covered | Total | Percentage |
|------------|---------|-------|------------|
| Statements | 1,234   | 1,400 | 88.14%     |
| Branches   | 456     | 520   | 87.69%     |
| Functions  | 234     | 280   | 83.57%     |
| Lines      | 1,180   | 1,350 | 87.41%     |

### Changed Files

| File | Statements | Branches | Functions | Lines |
|------|------------|----------|-----------|-------|
| src/features/orders/OrderGrid.tsx | 92% | 88% | 100% | 91% |
| src/hooks/useOrders.ts | 85% | 80% | 90% | 84% |
```

## Branch / Statement / Function Coverage

### Understanding Coverage Types

```typescript
// STATEMENT coverage: every statement executed at least once
function calculate(a: number, b: number): number {
  const sum = a + b;      // Statement 1
  const product = a * b;  // Statement 2
  return sum + product;   // Statement 3
}

// BRANCH coverage: every if/else path taken
function getStatus(score: number): string {
  if (score >= 80) {        // Branch 1: true path
    return 'pass';          // Branch 1a
  } else if (score >= 60) { // Branch 2: true path
    return 'marginal';      // Branch 2a
  } else {                  // Branch 3: else path
    return 'fail';          // Branch 3a
  }
}
// To get 100% branch coverage: test score=90, score=70, score=40

// FUNCTION coverage: every function called at least once
export function fetchData() { /* ... */ }     // Function 1
export function transformData() { /* ... */ } // Function 2
export function validateData() { /* ... */ }  // Function 3
// To get 100%: call all three functions
```

### Testing All Branches

```typescript
// src/utils/getStatusColor.ts
export function getStatusColor(status: string): string {
  switch (status) {
    case 'ACTIVE': return '#4caf50';
    case 'PENDING': return '#ff9800';
    case 'REJECTED': return '#f44336';
    case 'INACTIVE': return '#9e9e9e';
    default: return '#000000';
  }
}

// src/utils/__tests__/getStatusColor.test.ts
import { describe, it, expect } from 'vitest';
import { getStatusColor } from '../getStatusColor';

describe('getStatusColor', () => {
  // Cover every branch, including the default
  it.each([
    ['ACTIVE', '#4caf50'],
    ['PENDING', '#ff9800'],
    ['REJECTED', '#f44336'],
    ['INACTIVE', '#9e9e9e'],
    ['UNKNOWN', '#000000'], // default branch
  ])('returns correct color for %s', (status, expectedColor) => {
    expect(getStatusColor(status)).toBe(expectedColor);
  });
});
```

## Uncovered Code Identification

### Finding Uncovered Lines

```bash
# Run coverage; the text reporter prints uncovered line numbers in the terminal
npm run test:coverage

# Open the HTML report (coverage/index.html) in a browser
npm run test:coverage:open
```

### Coverage Report Interpretation

```
File                        | % Stmts | % Branch | % Funcs | % Lines | Uncovered Line #s
----------------------------|---------|----------|---------|---------|-------------------
src/features/orders/        |         |          |         |         |
  OrderGrid.tsx             |   92.3  |   83.3   |  100.0  |   91.7  | 45-48, 72
  useOrders.ts              |   85.7  |   80.0   |   90.0  |   84.2  | 23, 56-60
  orderService.ts           |   78.9  |   66.7   |   80.0  |   77.8  | 34-42, 67-70
```

Interpretation:
- Lines 45-48 in OrderGrid.tsx are not covered (likely an error-handling branch).
- Lines 56-60 in useOrders.ts are not covered (likely an edge case).
- orderService.ts is below the 80% threshold on statements, branches, and lines, and will fail CI.

### Targeted Coverage Improvement

```typescript
// When the report shows uncovered error handling
// (e.g., OrderGrid.tsx lines 45-48, the error state):

it('renders error state when the fetch fails', () => {
  mockUseOrders.mockReturnValue({
    isLoading: false,
    data: undefined,
    error: new Error('Network error'),
  });

  render(<OrderGrid />);
  expect(screen.getByRole('alert')).toHaveTextContent(/failed to load/i);
  // This covers lines 45-48
});
```

## Per-Feature Coverage Tracking

### Coverage by Feature Module

```bash
# Check coverage for a specific feature
npx vitest run --coverage src/features/<feature-name>/

# Check coverage for the API layer
npx vitest run --coverage src/api/

# Check coverage for hooks
npx vitest run --coverage src/hooks/
```

Note: when running a subset of tests, global thresholds may fail because untested files are included in the totals. Use this for investigation, not as a gate.

### Feature Coverage Dashboard Script

```typescript
// scripts/coverage-dashboard.ts
// Requires the 'json-summary' reporter (see vitest.config.ts).
import { readFileSync } from 'fs';

const THRESHOLD = 80;
// Adjust to your layout; the first capture group is the feature name.
const FEATURE_PATTERN = /src\/features\/([^/]+)/;

interface CoverageSummary {
  [key: string]: {
    statements: { pct: number };
    branches: { pct: number };
    functions: { pct: number };
    lines: { pct: number };
  };
}

const summary: CoverageSummary = JSON.parse(
  readFileSync('coverage/coverage-summary.json', 'utf-8')
);

const features = new Map<string, {
  stmts: number[];
  branches: number[];
  funcs: number[];
  lines: number[];
}>();

for (const [filePath, metrics] of Object.entries(summary)) {
  if (filePath === 'total') continue;

  const match = filePath.match(FEATURE_PATTERN);
  const feature = match ? match[1] : 'other';

  if (!features.has(feature)) {
    features.set(feature, { stmts: [], branches: [], funcs: [], lines: [] });
  }

  const f = features.get(feature)!;
  f.stmts.push(metrics.statements.pct);
  f.branches.push(metrics.branches.pct);
  f.funcs.push(metrics.functions.pct);
  f.lines.push(metrics.lines.pct);
}

console.log('\n=== Coverage by Feature (average of per-file %) ===\n');
console.log(
  'Feature'.padEnd(25) + 'Stmts'.padEnd(10) +
  'Branch'.padEnd(10) + 'Funcs'.padEnd(10) + 'Lines'
);
console.log('-'.repeat(65));

const avg = (arr: number[]) =>
  arr.length
    ? (arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(1)
    : 'N/A';

for (const [feature, metrics] of features) {
  const stmts = avg(metrics.stmts);
  const branches = avg(metrics.branches);
  const funcs = avg(metrics.funcs);
  const lines = avg(metrics.lines);

  const status = [stmts, branches, funcs, lines].every(
    (v) => v !== 'N/A' && parseFloat(v) >= THRESHOLD
  ) ? 'PASS' : 'FAIL';

  console.log(
    `${status === 'FAIL' ? '[!] ' : '    '}` +
    `${feature.padEnd(21)}${stmts.padEnd(10)}` +
    `${branches.padEnd(10)}${funcs.padEnd(10)}${lines}`
  );
}
```

This script averages per-file percentages, so it is a quick indicator rather than an exact figure. Vitest's own thresholds remain the authoritative gate.

## Coverage-Driven Testing Prioritization

### Finding High-Impact Uncovered Code

```bash
# Generate the report first
npm run test:coverage

# List the 10 files that most need tests
node -e "
  const summary = require('./coverage/coverage-summary.json');
  const files = Object.entries(summary)
    .filter(([k]) => k !== 'total')
    .map(([file, m]) => ({
      file: file.replace(process.cwd() + '/', ''),
      avg: (m.statements.pct + m.branches.pct + m.functions.pct + m.lines.pct) / 4,
      uncovered: m.statements.total - m.statements.covered,
    }))
    .sort((a, b) => a.avg - b.avg)
    .slice(0, 10);

  console.log('\nTop 10 files needing tests:\n');
  files.forEach((f, i) => {
    console.log(
      (i + 1) + '. ' + f.file +
      ' (' + f.avg.toFixed(1) + '% avg, ' +
      f.uncovered + ' uncovered stmts)'
    );
  });
"
```

Prioritize files that combine low coverage with high risk or high usage (shared utilities, API clients, core business logic) over files that are merely large.

### Ignoring Intentionally Uncovered Code

```typescript
// Use v8 ignore comments sparingly, and always with a justification

/* v8 ignore start -- dev-only debugging utility */
export function debugLog(msg: string): void {
  if (import.meta.env.DEV) {
    console.log(`[DEBUG] ${msg}`);
  }
}
/* v8 ignore stop */

// Single-line ignore
const result = condition
  ? valueA
  : /* v8 ignore next */ valueB; // Defensive fallback, never reached in normal flow
```

## Test Setup File

```typescript
// src/test/setup.ts
import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

// Cleanup after each test
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// Browser APIs missing from jsdom. Keep only what your project needs.
// Class-based stubs are not affected by vi.restoreAllMocks().

class IntersectionObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() { return []; }
}
vi.stubGlobal('IntersectionObserver', IntersectionObserverStub);

// Needed by many UI libraries (data grids, charts, virtualized lists)
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal('ResizeObserver', ResizeObserverStub);

// matchMedia
Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }),
});
```

## Anti-Patterns

```typescript
// NEVER: Write tests just to hit coverage numbers
it('covers line 42', () => {
  const result = someFunction(); // Bad: no assertion, just execution
});

// ALWAYS: Write meaningful assertions
it('returns formatted date for valid input', () => {
  expect(formatDate('2026-01-15')).toBe('Jan 15, 2026');
});

// NEVER: Use v8 ignore to hide poor test coverage
/* v8 ignore start */
export function criticalBusinessLogic() { /* ... */ } // Bad
/* v8 ignore stop */

// NEVER: Set coverage thresholds to 0 (or lower them) to "fix" CI
coverage: { thresholds: { branches: 0 } } // Bad

// ALWAYS: Address coverage gaps with real tests

// NEVER: Count E2E coverage toward unit coverage thresholds
// E2E and unit coverage serve different purposes
```

## Related Practices

- **Testing patterns**: factory functions and consistent test structure make coverage easier to reach and maintain.
- **E2E testing**: end-to-end tests provide integration coverage, which is tracked separately from unit coverage.
- **Performance testing**: do not run coverage instrumentation during performance benchmarks.
- **UI state testing**: cover all four UI states (error, loading, empty, data) for every data-driven component.
- **Accessibility testing**: automated a11y unit tests (e.g., jest-axe) also contribute to coverage.
