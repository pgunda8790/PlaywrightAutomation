# BU Test Automation

End-to-end Playwright test automation suite for **Boston University's Orientation Events** registration system, built on Salesforce and the Blackthorn event management platform.

---

## Table of Contents

- [C4 Architecture](#c4-architecture)
  - [C1 – System Context](#c1--system-context)
  - [C2 – Container Diagram](#c2--container-diagram)
  - [C3 – Component Diagrams](#c3--component-diagrams)
- [Tech Stack](#tech-stack)
- [Project Structure](#project-structure)
- [Prerequisites](#prerequisites)
- [Setup](#setup)
- [Environment Configuration](#environment-configuration)
- [Running Tests](#running-tests)
- [Test Reports](#test-reports)
- [CI/CD Pipeline](#cicd-pipeline)
- [Required Secrets](#required-secrets)

---

## C4 Architecture

### C1 – System Context

This diagram shows how the automation suite interacts with external systems.

```mermaid
C4Context
    title System Context – BU Orientation Events Test Automation

    Person(tester, "QA Engineer", "Runs automated orientation event tests via CI or locally")

    System(automation, "BU Test Automation Suite", "Playwright + TypeScript. Validates orientation event registration flows end-to-end.")

    System_Ext(sfOrg, "Salesforce Org", "Hosts orientation event records, attendee data, event groups, and SOQL REST API.")
    System_Ext(myBU, "My BU Student Portal", "BU-branded portal where students register for orientation events via Blackthorn iFrame.")
    System_Ext(blackthorn, "Blackthorn Events Platform", "Third-party event registration embedded as an iFrame inside My BU Portal.")
    System_Ext(github, "GitHub Actions", "Executes the test suite on a weekly schedule and on manual dispatch.")

    Rel(tester, automation, "Triggers tests", "CLI / GitHub Actions")
    Rel(automation, sfOrg, "JWT auth + SOQL queries", "HTTPS / REST API")
    Rel(automation, myBU, "UI automation", "Playwright browser")
    Rel(myBU, blackthorn, "Embeds registration UI", "iFrame")
    Rel(automation, blackthorn, "Interacts with iFrame", "Playwright frame locators")
    Rel(github, automation, "Scheduled + manual runs", "workflow_dispatch / cron")
```

---

### C2 – Container Diagram

This diagram shows the major containers (applications and data stores) within the automation suite.

```mermaid
C4Container
    title Container Diagram – BU Orientation Test Automation

    Container(specs, "Test Specs", "TypeScript / Playwright", "orientationAdmin, orientationEvent, orientationRegistration — 11 tests total, serial execution")
    Container(pom, "Page Object Model", "TypeScript classes", "Encapsulates all UI selectors for Login, EventAdmin, EventGroup, EventRegistration, and AttendeeLink pages")
    Container(helpers, "Domain Helpers", "TypeScript modules", "High-level workflow functions for admin registration, event group management, student registration, and SOQL validation")
    Container(utils, "Utility Layer", "TypeScript modules", "auth, sfJwtAuth, BuLogin, apiHelper, excelReader, dataExtracter, flowStateManager")
    ContainerDb(excelData, "Excel Test Data", "XLSX files", "orientation_test_data.xlsx — rows filtered by execute=yes column")
    ContainerDb(jsonData, "JSON Runtime Data", "JSON files", "extractedData.json, adminFlowState.json, studentFlowState.json")
    ContainerDb(reports, "Test Reports", "Allure + HTML", "Timestamped HTML and Allure reports with screenshots, videos, and traces")

    Rel(specs, pom, "Uses selectors from")
    Rel(specs, helpers, "Delegates workflows to")
    Rel(helpers, utils, "Calls auth, API, and data utilities")
    Rel(utils, excelData, "Reads test data from")
    Rel(utils, jsonData, "Reads/writes runtime state to")
    Rel(specs, jsonData, "Checks flow state (pass/fail guards)")
    Rel(specs, reports, "Produces")
```

---

### C3 – Component Diagrams

#### C3a – Utility Layer

```mermaid
C4Component
    title Component Diagram – Utility Layer (utils/)

    Component(auth, "auth.ts", "TypeScript", "loginSF(page): opens Salesforce via frontdoor.jsp using JWT access token")
    Component(sfJwt, "sfJwtAuth.ts", "TypeScript", "getSFAccessToken(): signs RS256 JWT with server.key, POSTs to SF OAuth token endpoint")
    Component(buLogin, "BuLogin.ts", "TypeScript", "userLoginByPassMFA(page, username): BU portal login with MFA bypass via BUPasscode env var")
    Component(api, "apiHelper.ts", "TypeScript", "getAccessToken(): extracts 'sid' cookie; runSOQL(query, token): POSTs to /services/data/v59.0/query")
    Component(excel, "excelReader.ts", "TypeScript", "readExcelData(fileName, sheetName): reads XLSX rows where execute='yes'")
    Component(extractor, "dataExtracter.ts", "TypeScript", "saveToJson(fields): persists locator values to extractedData.json; getFromJson(key): retrieves them across test steps")
    Component(flow, "flowStateManager.ts", "TypeScript", "createFlowState(file): markPassed/markFailed/hasPassed — guards downstream tests from running if upstream tests failed")

    Rel(auth, sfJwt, "Calls to get access token")
    Rel(api, sfJwt, "Shares token for SOQL queries")
```

#### C3b – Page Object Model

```mermaid
C4Component
    title Component Diagram – Page Object Model (pages/)

    Component(login, "loginPage.ts", "TypeScript", "Selectors for BU Portal login (username, password, MFA) and Salesforce login form")
    Component(adminPage, "eventAdminPage.ts", "TypeScript", "Selectors for the Salesforce admin event registration form: ticket selection, attendee search, dietary, emergency contact, cancellation workflow")
    Component(groupPage, "eventGroupPage.ts", "TypeScript", "Selectors for Salesforce Event Groups tab: list view, default checkbox, clone, rename")
    Component(regPage, "eventRegistrationPage.ts", "TypeScript", "Selectors for Blackthorn student registration iFrame: register, sessions, dietary, emergency contact, cancellation, update info")
    Component(attendeePage, "attendeeLinkPage.ts", "TypeScript", "Selectors for Blackthorn attendee portal iFrame: QR code, agenda tab, session registration tab, add/remove session controls")
```

#### C3c – Domain Helpers

```mermaid
C4Component
    title Component Diagram – Domain Helpers (utils/OrientationHelpers/)

    Component(adminH, "eventAdminHelpers.ts", "TypeScript", "studentOrientationEligibilityCheck: SOQL eligibility check (UGO count, admit term/type, career audience, school). clickRequiredEvent: navigate to event by name. fillRegistrationDetailsByAdmin: fills entire admin form.")
    Component(groupH, "eventGroupHelper.ts", "TypeScript", "checkOrientationRecordExists: SOQL check for current-year group. clickActiveEventGroup / clickOrientationRecord. uncheckDefaultCheckbox. cloneEvent: rename to BU Undergraduate Orientation {year}.")
    Component(regH, "eventRegistrationHelpers.ts", "TypeScript", "fillRegistrationDetailsByAttendee: fills student form. addSessions: splits on pipe delimiter, clicks each in iFrame. validateSessions: SOQL vs UI checkbox parity. verifyAttendee: polls until record fields populated. cancellationConfirmation: SOQL status=Canceled + UGO count reset. getEventRegisteredCount / getEventItemCounts: capacity tracking.")
```

#### C3d – Test Suite

```mermaid
C4Component
    title Component Diagram – Test Suite (tests/orientationSmoke/)

    Component(adminSpec, "orientationAdmin.spec.ts", "Playwright / serial", "T1: Register attendee from Event ticket (admin form). T2: Verify backend record [requires T1]. T3: Student views AttendeeLink after staff registration [requires T1+T2]. T4: Set attendee to Cancelled [requires T1].")
    Component(eventSpec, "orientationEvent.spec.ts", "Playwright / standalone", "T1: Create Orientation Event Group if not exists — SOQL check, clone, rename to current year.")
    Component(regSpec, "orientationRegistration.spec.ts", "Playwright / serial", "T1: Student self-registration. T2: Verify backend record [T1]. T3: View AttendeeLink and agenda [T1+T2]. T4: Update non-mandatory sessions [T1+T2]. T5: Update registration info [T1+T2]. T6: Cancel registration and verify seat counts restored [T1].")

    Rel(adminSpec, adminH, "Delegates to eventAdminHelpers")
    Rel(eventSpec, groupH, "Delegates to eventGroupHelper")
    Rel(regSpec, regH, "Delegates to eventRegistrationHelpers")
```

---

## Tech Stack

| Layer | Technology | Purpose |
|---|---|---|
| Test Framework | Playwright v1.58.2 | Browser automation and assertions |
| Language | TypeScript | Type-safe test code |
| Auth | jsonwebtoken (JWT RS256) | Salesforce headless login via server.key |
| HTTP Client | axios | SOQL REST API queries |
| Test Data | xlsx | Excel-driven data with execute=yes filter |
| Env Management | dotenv | Load `.env` for credentials and URLs |
| Reporting | allure-playwright + HTML | Rich reports with screenshots, videos, and traces |
| CI/CD | GitHub Actions | Weekly scheduled runs + manual dispatch |

---

## Project Structure

```
BU Test Automation/
├── .github/workflows/
│   └── playwright.yml                    # CI/CD pipeline
├── config/
│   └── environments.json                 # Sandbox URLs per environment
├── data/
│   ├── orientation_test_data.xlsx         # Primary Excel test data (execute=yes rows)
│   ├── accountData.json                   # Static config (account name, session list)
│   └── extractedData.json                 # Runtime data shared across test steps
├── pages/
│   ├── loginPage.ts                       # BU Portal + Salesforce login selectors
│   └── orientationEvents/
│       ├── attendeeLinkPage.ts            # Blackthorn attendee portal (iFrame)
│       ├── eventAdminPage.ts              # Salesforce admin registration form
│       ├── eventGroupPage.ts              # Salesforce event group management
│       └── eventRegistrationPage.ts       # Blackthorn student registration (iFrame)
├── utils/
│   ├── auth.ts                            # SF login via JWT frontdoor.jsp
│   ├── sfJwtAuth.ts                       # JWT RS256 token generation
│   ├── BuLogin.ts                         # BU portal login with MFA bypass
│   ├── apiHelper.ts                       # SOQL REST API client (sid cookie)
│   ├── authUtils.ts                       # Session validation and state reuse
│   ├── dataExtracter.ts                   # Save/read locator values at runtime
│   ├── excelReader.ts                     # XLSX reader with execute=yes filter
│   ├── flowStateManager.ts                # Cross-test pass/fail state tracking
│   └── OrientationHelpers/
│       ├── eventAdminHelpers.ts           # Admin registration workflow + SOQL checks
│       ├── eventGroupHelper.ts            # Event group creation helpers
│       └── eventRegistrationHelpers.ts    # Student registration + SOQL checks
├── tests/
│   └── orientationSmoke/
│       ├── orientationAdmin.spec.ts       # 4 admin registration tests
│       ├── orientationEvent.spec.ts       # 1 event group creation test
│       └── orientationRegistration.spec.ts # 6 student registration tests
├── flowState/                              # Runtime: cross-test pass/fail state files
│   ├── adminFlowState.json                # Runtime: admin test dependency state
│   └── studentFlowState.json              # Runtime: student test dependency state
├── playwright.config.ts                   # Playwright config (serial, Allure, dotenv)
├── tsconfig.json                          # TypeScript config
└── package.json                           # Scripts and dependencies
```

---

## Prerequisites

- **Node.js** 18 or later
- **Java JDK 11+** (required by Allure CLI)
- **Salesforce private key** (`server.key`) for JWT OAuth — obtain from your SF Connected App
- A Salesforce sandbox org with the Blackthorn event management package installed

---

## Setup

```bash
# 1. Clone the repository
git clone <repo-url>
cd "BU Test Automation"

# 2. Install dependencies
npm ci

# 3. Install Playwright browsers
npx playwright install --with-deps chromium

# 4. Create a .env file (see Environment Configuration below)

# 5. Place your Salesforce private key at the project root
#    Copy server.key here — never commit this file
```

---

## Environment Configuration

Create a `.env` file in the project root:

```env
# Salesforce JWT OAuth (per sandbox)
SF_SPTEST_USERNAME=<sptest-service-account-username>
SF_SPTEST_CLIENT_ID=<sptest-connected-app-client-id>
SF_UEPTEST_USERNAME=<ueptest-service-account-username>
SF_UEP_CLIENT_ID=<ueptest-connected-app-client-id>
SF_SPDEVINT_USERNAME=<spdevint-service-account-username>
SF_SPDEVINT_CLIENT_ID=<spdevint-connected-app-client-id>
SF_UEPDEVINT_USERNAME=<uepdevint-service-account-username>
SF_UEPDEVINT_CLIENT_ID=<uepdevint-connected-app-client-id>

# BU Portal credentials
BUTestPassword=<student-portal-password>
BUPasscode=<mfa-bypass-passcode>

# Target sandbox (sptest, ueptest, spdevint, or uepdevint — defaults to sptest)
TEST_ENV=sptest
```

Environment URLs are resolved from [config/environments.json](config/environments.json):

| Environment | Salesforce Org | BU Portal |
|---|---|---|
| `sptest` | `bostonuniversity-b--sptest.sandbox.my.salesforce.com` | `bostonuniversity-b--sptest.sandbox.my.site.com/MyBU/s/` |
| `ueptest` | `bostonuniversity-b--ueptest.sandbox.my.salesforce.com` | `bostonuniversity-b--ueptest.sandbox.my.site.com/MyBU/s/` |
| `spdevint` | `bostonuniversity-b--spdevint.sandbox.my.salesforce.com` | `bostonuniversity-b--spdevint.sandbox.my.site.com/MyBU/s/` |
| `uepdevint` | `bostonuniversity-b--uepdevint.sandbox.my.salesforce.com` | `bostonuniversity-b--uepdevint.sandbox.my.site.com/MyBU/s/` |

---

## Running Tests

```bash
# Run all tests (headless, Chromium)
npm test

# Run with a specific browser (headed)
npm run test:chromium
npm run test:firefox

# Run all browsers headed
npm run test:all

# Run a specific spec file
npx playwright test tests/orientationSmoke/orientationAdmin.spec.ts

# Target a different environment
TEST_ENV=ueptest npx playwright test
TEST_ENV=spdevint npx playwright test
TEST_ENV=uepdevint npx playwright test

# Run with Allure report generation
npm run test:allure
```

> Tests run serially (1 worker). Later tests skip automatically when upstream tests have failed, tracked via `adminFlowState.json` and `studentFlowState.json`.

---

## Test Reports

### Allure

```bash
# Generate and open in browser
npm run allure:serve

# Generate only (output: reports/allure-report/)
npm run allure:generate

# Open a previously generated report
npm run allure:open
```

### Playwright HTML

After each run a timestamped HTML report is created under `reports/`. Open it with:

```bash
npx playwright show-report reports/<timestamp>-report
```

### Clean all reports

```bash
npm run clean:reports
```

---

## CI/CD Pipeline

The workflow at [.github/workflows/playwright.yml](.github/workflows/playwright.yml) runs:

- **Automatically** every Monday at 00:00 UTC
- **Manually** via GitHub Actions UI (`workflow_dispatch`)

### Steps

1. Checkout code
2. Install npm dependencies
3. Install Playwright + system dependencies
4. Create `.env` from GitHub Secrets
5. Write `server.key` from `SF_PRIVATE_KEY` secret
6. Run `npx playwright test --project=chromium` (continue-on-error)
7. Fetch Allure history from `gh-pages` branch
8. Generate Allure report
9. Upload Allure artifact (30-day retention)
10. Deploy Allure report to GitHub Pages
11. Upload Playwright HTML artifact (30-day retention)

---

## Required Secrets

Configure in **GitHub → Settings → Secrets → Actions**:

| Secret | Description |
|---|---|
| `SF_CLIENT_ID` | Salesforce Connected App consumer key |
| `SF_USERNAME` | Salesforce service account username |
| `BUTESTPASSWORD` | BU Portal test user password |
| `BUPASSCODE` | BU Portal MFA bypass passcode |
| `SF_PRIVATE_KEY` | Full contents of `server.key` (RSA private key for JWT) |
