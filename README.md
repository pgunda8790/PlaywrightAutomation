# BU Test Automation

End-to-end Playwright test automation for **Boston University's Salesforce orgs** — covering Orientation Events registration (Blackthorn), Summit Events registration (Alumni/Advancement, with Stripe payments), and Person Account license/profile assignment validation.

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
- [Dev & Scratch Tools](#dev--scratch-tools)
- [CI/CD Pipeline](#cicd-pipeline)
- [Required Secrets](#required-secrets)

---

## C4 Architecture

### C1 – System Context

```mermaid
C4Context
    title System Context – BU Salesforce Test Automation

    Person(tester, "QA Engineer", "Runs automated regression tests locally or via CI")

    System(automation, "BU Test Automation Suite", "Playwright + TypeScript. Validates Orientation Events, Summit Events, and license/profile assignment end-to-end.")

    System_Ext(sfOrg, "Salesforce Org", "Hosts orientation & Summit event records, Contacts/Person Accounts, license/profile metadata, and the SOQL REST API.")
    System_Ext(myBU, "My BU Student Portal", "BU-branded portal where students register for orientation events via a Blackthorn iFrame.")
    System_Ext(blackthorn, "Blackthorn Events Platform", "Third-party event registration engine, embedded as an iFrame inside My BU Portal for orientation events.")
    System_Ext(alumniPortal, "Summit / Alumni Portal", "Experience Cloud community site where alumni and guests register for Summit events directly (not iFrame-embedded).")
    System_Ext(stripe, "Stripe", "Payment gateway embedded as a secure iFrame during paid Summit event registration.")
    System_Ext(github, "GitHub Actions", "Executes the orientation suite on a daily schedule across 4 sandboxes, and on manual dispatch.")

    Rel(tester, automation, "Triggers tests", "CLI / GitHub Actions")
    Rel(automation, sfOrg, "JWT auth + SOQL queries", "HTTPS / REST API")
    Rel(automation, myBU, "UI automation", "Playwright browser")
    Rel(myBU, blackthorn, "Embeds registration UI", "iFrame")
    Rel(automation, blackthorn, "Interacts with iFrame", "Playwright frame locators")
    Rel(automation, alumniPortal, "UI automation", "Playwright browser")
    Rel(alumniPortal, stripe, "Embeds payment UI", "iFrame")
    Rel(automation, stripe, "Fills card details", "Playwright frame locators")
    Rel(github, automation, "Scheduled + manual runs", "workflow_dispatch / cron")
```

---

### C2 – Container Diagram

```mermaid
C4Container
    title Container Diagram – BU Test Automation

    Container(specs, "Test Specs", "TypeScript / Playwright", "orientationSmoke (11 tests), summitEvents/Regression + Smoke (32 scenario specs), license validation (backend + UI)")
    Container(pom, "Page Object Model", "TypeScript classes", "Selectors for Login, Orientation admin/group/registration/attendee pages, Summit event/registration pages, license validation page")
    Container(helpers, "Domain Helpers", "TypeScript modules", "OrientationHelpers/, summitHelpers/, LicenseManagementHelpers/ — high-level workflow functions and SOQL/rule validation per feature area")
    Container(utils, "Utility Layer", "TypeScript modules", "auth, sfJwtAuth, BuLogin, apiHelper, excelReader, dataExtracter, flowStateManager, Screenshothooks")
    Container(reporting, "Reporting Layer", "Playwright reporter + docx", "WordreportReporter/wordReportBuilder — turns every test.step() and locator action into a screenshotted, human-readable Word doc attached to Allure")
    ContainerDb(excelData, "Excel Test Data", "XLSX files", "orientation_test_data.xlsx, summitEvents_test_data.xlsx, license-rules.xlsx — rows filtered by execute=yes / env")
    ContainerDb(jsonData, "JSON Runtime Data", "JSON files", "extractedData.json + per-scenario flowState/*.json (admin/student/summit-scenario pass-fail guards)")
    ContainerDb(reports, "Test Reports", "Allure + HTML + Word", "Timestamped HTML and Allure reports with screenshots, videos, traces, and per-test Word docs")

    Rel(specs, pom, "Uses selectors from")
    Rel(specs, helpers, "Delegates workflows to")
    Rel(helpers, utils, "Calls auth, API, and data utilities")
    Rel(utils, excelData, "Reads test data from")
    Rel(utils, jsonData, "Reads/writes runtime state to")
    Rel(specs, jsonData, "Checks flow state (pass/fail guards)")
    Rel(specs, reporting, "Emits steps/screenshots via Screenshothooks")
    Rel(reporting, reports, "Writes Word docs into")
    Rel(specs, reports, "Produces Allure + HTML results")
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
    Component(api, "apiHelper.ts", "TypeScript", "getAccessToken(): extracts 'sid' cookie; runSOQL/createRecord/updateRecord/describeObject: SOQL + DML against /services/data/v59.0")
    Component(excel, "excelReader.ts", "TypeScript", "readExcelData(fileName, sheetName, applyEnvFilter?): reads XLSX rows, optionally filtered to the active TEST_ENV")
    Component(extractor, "dataExtracter.ts", "TypeScript", "saveToJson(fields): persists locator values to extractedData.json; getFromJson(key): retrieves them across test steps")
    Component(flow, "flowStateManager.ts", "TypeScript", "createFlowState(file): markPassed/markFailed/hasPassed — guards downstream tests from running if upstream tests failed")
    Component(shots, "Screenshothooks.ts", "TypeScript", "Per-spec-file import that patches test.step()/Locator actions/expect() to auto-capture a labeled screenshot after every step, action, and assertion")
    Component(wordBuilder, "wordReportBuilder.ts / WordreportReporter.ts", "TypeScript + docx", "Assembles the screenshots Screenshothooks captured into one Word doc per test, attached to the Allure report")

    Rel(auth, sfJwt, "Calls to get access token")
    Rel(api, sfJwt, "Shares token for SOQL queries")
    Rel(shots, wordBuilder, "Hands off captured steps to")
```

#### C3b – Page Object Model

```mermaid
C4Component
    title Component Diagram – Page Object Model (pages/)

    Component(login, "loginPage.ts", "TypeScript", "Selectors for BU Portal login (username, password, MFA) and Salesforce login form")
    Component(adminPage, "orientationEvents/eventAdminPage.ts", "TypeScript", "Salesforce admin event registration form: ticket selection, attendee search, dietary, emergency contact, cancellation workflow")
    Component(groupPage, "orientationEvents/eventGroupPage.ts", "TypeScript", "Salesforce Event Groups tab: list view, default checkbox, clone, rename")
    Component(regPage, "orientationEvents/eventRegistrationPage.ts", "TypeScript", "Blackthorn student registration iFrame: register, sessions, dietary, emergency contact, cancellation, update info")
    Component(attendeePage, "orientationEvents/attendeeLinkPage.ts", "TypeScript", "Blackthorn attendee portal iFrame: QR code, agenda tab, session registration tab, add/remove session controls")
    Component(summitEventPg, "summitEvents/summitEventPage.ts", "TypeScript", "Salesforce Lightning: Summit Event admin object, event creation/cloning, related Registrations list")
    Component(summitRegPg, "summitEvents/summitRegistrationPage.ts", "TypeScript", "Alumni portal registration flow: event card, attendee/guest details, donation step, Stripe payment iFrame")
    Component(licensePg, "liscensevalidation.ts", "TypeScript", "Selectors used by the UI-driven license assignment check")
```

#### C3c – Domain Helpers

```mermaid
C4Component
    title Component Diagram – Domain Helpers (utils/*Helpers/)

    Component(adminH, "OrientationHelpers/eventAdminHelpers.ts", "TypeScript", "studentOrientationEligibilityCheck, clickRequiredEvent, fillRegistrationDetailsByAdmin — admin registration workflow + SOQL eligibility checks")
    Component(groupH, "OrientationHelpers/eventGroupHelper.ts", "TypeScript", "checkOrientationRecordExists, cloneEvent — SOQL check + clone/rename current-year orientation event group")
    Component(regH, "OrientationHelpers/eventRegistrationHelpers.ts", "TypeScript", "fillRegistrationDetailsByAttendee, addSessions, validateSessions, cancellationConfirmation, capacity tracking (SOQL vs UI parity)")
    Component(summitSetupH, "summitHelpers/summitEventSetupHelper.ts", "TypeScript", "Creates a Summit Event via API/UI from Excel-driven scenario rows, with fixed defaults for fields that don't vary per scenario")
    Component(summitRegH, "summitHelpers/summitRegistrationHelper.ts", "TypeScript", "getSummitRegistrationRows, makeUniqueEmail, usesNewFilterUI — registration data + Alumni-filter UI variant detection")
    Component(licenseRulesH, "LicenseManagementHelpers/Licenserules.ts", "TypeScript", "evaluateStudent: matches a student's billing career/school/academic plan against license-rules.xlsx (priority-ordered) to compute the expected profile")
    Component(licensePrintH, "LicenseManagementHelpers/Licensereportprinter.ts", "TypeScript", "evaluateAndPrintPerson/printSummary — MATCH/MISMATCH/NO MATCH FOUND/NO USER FOUND verdicts per person")
    Component(licenseExcelH, "LicenseManagementHelpers/Excelreportwriter.ts", "TypeScript", "writeExcelReport — colored Summary sheet (green/red/yellow) of license validation results")
```

#### C3d – Test Suite

```mermaid
C4Component
    title Component Diagram – Test Suite (tests/)

    Component(orientationSpecs, "orientationSmoke/", "Playwright / serial", "3 files, 11 tests: admin registration (4), event group creation (1), student registration + cancellation (6)")
    Component(summitRegression, "summitEvents/Regression/", "Playwright / serial per file", "23 scenario specs — free/paid/donation/guest/card/declined-payment/duplicate/filter/appointment-skip flows, each tagged with UEP-SUMMIT-NN Jira IDs")
    Component(summitSmoke, "summitEvents/Smoke/", "Playwright / serial per file", "9 specs — a lighter-weight subset of the same registration scenarios for quick sanity checks")
    Component(licenseSpecs, "Licensevalidation.spec.ts + licenseUIValidation.spec.ts", "Playwright", "Backend (SOQL-only) and UI-driven checks that a Person's assigned profile/license matches license-rules.xlsx")

    Component(orientationHelpers, "OrientationHelpers/", "TypeScript", "see C3c")
    Component(summitHelpersC, "summitHelpers/", "TypeScript", "see C3c")
    Component(licenseHelpersC, "LicenseManagementHelpers/", "TypeScript", "see C3c")

    Rel(orientationSpecs, orientationHelpers, "Delegates to")
    Rel(summitRegression, summitHelpersC, "Delegates to")
    Rel(summitSmoke, summitHelpersC, "Delegates to")
    Rel(licenseSpecs, licenseHelpersC, "Delegates to")
```

> Each Summit scenario file follows the same pattern: an "Event needs to be created" test first (idempotent — SOQL-checks for an existing event before creating one), then one or more registration/validation tests that depend on it. A per-scenario `flowState/summit*FlowState.json` guard skips the later tests if the event-creation test failed.

---

## Tech Stack

| Layer | Technology | Purpose |
|---|---|---|
| Test Framework | Playwright ^1.62 | Browser automation and assertions |
| Language | TypeScript | Type-safe test code |
| Auth | jsonwebtoken (JWT RS256) | Salesforce headless login via server.key |
| HTTP Client | axios | SOQL REST API queries |
| Test Data | xlsx (read) + exceljs (write) | Excel-driven scenario data and colored result reports |
| Env Management | dotenv | Load `.env` for credentials and URLs |
| TOTP | otplib | Generates MFA codes for the WebAuthn/passkey scratch tool |
| Word Reports | docx + image-size | Per-test, screenshotted step-by-step Word report attached to Allure |
| Reporting | allure-playwright + Playwright HTML | Rich reports with screenshots, videos, and traces |
| CI/CD | GitHub Actions | Daily scheduled runs (4 sandboxes) + manual dispatch |

---

## Project Structure

```
BU Test Automation/
├── .github/workflows/
│   └── playwright.yml                     # CI/CD pipeline
├── config/
│   └── environments.json                  # Sandbox URLs per environment
├── data/
│   ├── orientation_test_data.xlsx         # Orientation Excel test data (execute=yes rows)
│   ├── summitEvents_test_data.xlsx        # Summit event creation + registration data
│   ├── license-rules.xlsx                 # Billing career / school / academic plan -> profile rules
│   ├── accountData.json                   # Static config (account name, session list)
│   ├── extractedData.json                 # Runtime data shared across test steps
│   ├── eventData.xlsx                     # Reference/planning data (not read by code)
│   ├── SF_Event_Test_Data_v2.xlsx         # Reference/planning data (not read by code)
│   ├── SummitEventTestCases.xlsx          # Manual test case tracker
│   └── SummitTraceabilityMatrix.xlsx      # Requirement-to-test traceability matrix
├── pages/
│   ├── loginPage.ts                        # BU Portal + Salesforce login selectors
│   ├── liscensevalidation.ts               # Selectors for the UI license validation check
│   ├── orientationEvents/
│   │   ├── attendeeLinkPage.ts             # Blackthorn attendee portal (iFrame)
│   │   ├── eventAdminPage.ts               # Salesforce admin registration form
│   │   ├── eventGroupPage.ts               # Salesforce event group management
│   │   └── eventRegistrationPage.ts        # Blackthorn student registration (iFrame)
│   └── summitEvents/
│       ├── summitEventPage.ts              # Salesforce Summit Event admin object
│       └── summitRegistrationPage.ts       # Alumni portal registration + Stripe payment iFrame
├── utils/
│   ├── auth.ts                             # SF login via JWT frontdoor.jsp
│   ├── sfJwtAuth.ts                        # JWT RS256 token generation
│   ├── BuLogin.ts                          # BU portal login with MFA bypass
│   ├── apiHelper.ts                        # SOQL REST API client (sid cookie)
│   ├── dataExtracter.ts                    # Save/read locator values at runtime
│   ├── excelReader.ts                      # XLSX reader with execute=yes / env filter
│   ├── flowStateManager.ts                 # Cross-test pass/fail state tracking
│   ├── Screenshothooks.ts                  # Per-spec import: auto-screenshots steps/actions/assertions
│   ├── wordReportBuilder.ts                # Builds the per-test Word doc buffer
│   ├── WordreportReporter.ts               # Playwright reporter that writes/attaches the Word doc
│   ├── OrientationHelpers/
│   │   ├── eventAdminHelpers.ts             # Admin registration workflow + SOQL checks
│   │   ├── eventGroupHelper.ts              # Event group creation helpers
│   │   └── eventRegistrationHelpers.ts      # Student registration + SOQL checks
│   ├── summitHelpers/
│   │   ├── summitEventSetupHelper.ts        # Excel-driven Summit event creation
│   │   └── summitRegistrationHelper.ts      # Registration data + Alumni-filter UI detection
│   └── LicenseManagementHelpers/
│       ├── Licenserules.ts                  # Rule evaluation against license-rules.xlsx
│       ├── Licensereportprinter.ts          # Per-person MATCH/MISMATCH verdicts
│       └── Excelreportwriter.ts             # Colored .xlsx summary of validation results
├── tests/
│   ├── orientationSmoke/
│   │   ├── orientationAdmin.spec.ts         # 4 admin registration tests
│   │   ├── orientationEvent.spec.ts         # 1 event group creation test
│   │   └── orientationRegistration.spec.ts  # 6 student registration tests
│   ├── summitEvents/
│   │   ├── Regression/                      # 23 scenario specs (UEP-SUMMIT-NN tagged)
│   │   ├── Smoke/                           # 9 scenario specs (lighter subset)
│   │   └── summit WIP.ts                    # Work-in-progress scratch file, not run by Playwright
│   ├── Licensevalidation.spec.ts             # Backend (SOQL-only) license assignment check
│   ├── licenseUIValidation.spec.ts           # UI-driven license assignment check
│   └── EDF Migratioon/edfMigration.spec.ts   # Reference SOQL queries for the Contact→Person Account migration (not an executable test)
├── flowState/                               # Runtime: per-suite/per-scenario pass-fail state files
├── docs/                                    # Functional coverage docs + xpath locator audit reports
├── scripts/
│   ├── test-with-allure.js                  # Runs tests then opens the Allure report
│   └── xpathLocatorAudit.js                 # Static audit suggesting Playwright-native locators for XPath calls
├── playwright.config.ts                     # Playwright config (serial, Allure, dotenv)
├── tsconfig.json                            # TypeScript config
└── package.json                             # Scripts and dependencies
```

> The root also has a handful of scratch spec files (`_totpLoginCheck.spec.ts`, `_recordSalesforceSession.spec.ts`, `_checkDuplicateRegistrations.spec.ts`, `create-event.spec.ts`) — see [Dev & Scratch Tools](#dev--scratch-tools).

---

## Prerequisites

- **Node.js** 18 or later
- **Java JDK 11+** (required by Allure CLI)
- **Salesforce private key** (`server.key`) for JWT OAuth — obtain from your SF Connected App
- A Salesforce sandbox org with the Blackthorn event management package and Summit Events installed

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

| Environment | Salesforce Org | BU Portal | Summit Event URL |
|---|---|---|---|
| `sptest` | `bostonuniversity-b--sptest.sandbox.my.salesforce.com` | `.../MyBU/s/` | `.../alumni` |
| `ueptest` | `test.salesforce.com` (login) / `...ueptest...` (org) | `.../MyBU/s/` | `.../alumni` |
| `spdevint` | `bostonuniversity-b--spdevint.sandbox.my.salesforce.com` | `.../MyBU/s/` | `.../s/eventshome` |
| `uepdevint` | `test.salesforce.com` (login) / `...uepdevint...` (org) | `.../MyBU/s/` | `.../s/eventshome` (points at spdevint) |

---

## Running Tests

```bash
# Run all tests (headless in CI, headed locally — see playwright.config.ts)
npm test

# Run with a specific browser
npm run test:chromium
npm run test:firefox

# Run all browsers headed
npm run test:all

# Run one suite
npx playwright test tests/orientationSmoke
npx playwright test tests/summitEvents/Regression
npx playwright test tests/summitEvents/Smoke
npx playwright test tests/Licensevalidation.spec.ts tests/licenseUIValidation.spec.ts

# Target a different environment
TEST_ENV=ueptest npx playwright test
TEST_ENV=spdevint npx playwright test
TEST_ENV=uepdevint npx playwright test

# Run with Allure report generation (runs tests, then opens the report)
npm run test:allure
```

> Tests run serially (1 worker) — the suites share Salesforce session state and have scenario-ordering dependencies (e.g. a Summit scenario's "Event needs to be created" test must pass before its registration tests run). Later tests skip automatically when an upstream test has failed, tracked via the JSON files under `flowState/`.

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
npx playwright show-report reports/html-report-<timestamp>
```

### Word step reports

Every test also gets a `.docx` report under `reports/word-reports/` — one screenshot per `test.step()`, locator action, and assertion, with a plain-English label ("Clicked 'Register'", "Verified 'Email' has the expected value") and any console output captured in between. It's built by `Screenshothooks.ts` + `WordreportReporter.ts` and shows up as a downloadable attachment on that test's page in the Allure report.

### Clean all reports

```bash
npm run clean:reports
```

---

## Dev & Scratch Tools

A few files at the repo root and in `tests/` are development aids, not part of the maintained suite — they won't run in CI and aren't wired into any npm script:

| File | Purpose |
|---|---|
| `tests/_totpLoginCheck.spec.ts` | Fully automated interactive login (username → password → TOTP → forced passkey creation) via a virtual WebAuthn authenticator, for exercising the passkey flow without real hardware |
| `tests/_recordSalesforceSession.spec.ts` | Opens Salesforce already authenticated via JWT, then `page.pause()`s so manual steps can be recorded in the Inspector |
| `tests/_checkDuplicateRegistrations.spec.ts` | One-off dump of the Summit Events Registrations related-list table structure |
| `tests/create-event.spec.ts` | Raw Playwright Codegen recording, kept as-is (not a maintained test) |
| `tests/EDF Migratioon/edfMigration.spec.ts` | Reference SOQL queries for the Contact → Person Account migration audit — not an executable test |
| `scripts/xpathLocatorAudit.js` | `node scripts/xpathLocatorAudit.js` — static audit of XPath `.locator()` calls under `pages/`, `utils/`, `tests/`, suggesting Playwright-native replacements without touching source. Output: `docs/xpath-locator-audit-report.md` / `.json` |

---

## CI/CD Pipeline

The workflow at [.github/workflows/playwright.yml](.github/workflows/playwright.yml) runs:

- **Automatically** every day at 06:30 UTC
- **Manually** via GitHub Actions UI (`workflow_dispatch`)

It currently runs only the `orientationSmoke` suite, in parallel across all 4 sandboxes (`ueptest`, `sptest`, `uepdevint`, `spdevint`) via a matrix — Summit Events and license validation are run locally/on demand for now.

### Steps (per matrix env)

1. Checkout code
2. Install npm dependencies
3. Install Playwright + system dependencies
4. Create `.env` from GitHub Secrets
5. Write `server.key` from `SF_PRIVATE_KEY` secret
6. Run `npx playwright test orientationSmoke --project=chromium` (continue-on-error)
7. Fetch prior Allure history for that env from `gh-pages`
8. Generate a per-env Allure report
9. Upload the Allure report + Playwright HTML report as artifacts (30-day retention)

A second job then publishes a landing page linking the `ueptest` and `sptest` Allure reports to GitHub Pages (`gh-pages` branch). `uepdevint`/`spdevint` publishing is temporarily disabled in the workflow.

---

## Required Secrets

Configure in **GitHub → Settings → Secrets → Actions**:

| Secret | Description |
|---|---|
| `SF_SPTEST_USERNAME` / `SF_SPTEST_CLIENT_ID` | sptest sandbox service account + Connected App consumer key |
| `SF_UEPTEST_USERNAME` / `SF_UEP_CLIENT_ID` | ueptest sandbox service account + Connected App consumer key |
| `SF_SPDEVINT_USERNAME` / `SF_SPDEVINT_CLIENT_ID` | spdevint sandbox service account + Connected App consumer key |
| `SF_UEPDEVINT_USERNAME` / `SF_UEPDEVINT_CLIENT_ID` | uepdevint sandbox service account + Connected App consumer key |
| `BUTESTPASSWORD` | BU Portal test user password |
| `BUPASSCODE` | BU Portal MFA bypass passcode |
| `SF_PRIVATE_KEY` | Full contents of `server.key` (RSA private key for JWT) |
