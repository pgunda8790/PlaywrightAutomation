# BU Test Automation

End-to-end Playwright test automation for **Boston University's Salesforce orgs** — covering Orientation Events registration (Blackthorn), Summit Events registration (Alumni/Advancement, with Stripe payments), Case Management (Service Console case creation, ownership/status/priority workflows), and Person Account license/profile assignment validation.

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
- [Dashboard](#dashboard)
- [Dev & Scratch Tools](#dev--scratch-tools)
- [CI/CD Pipeline](#cicd-pipeline)
- [Required Secrets](#required-secrets)

---

## C4 Architecture

### C1 – System Context

```mermaid
C4Context
    title System Context – BU Salesforce Test Automation

    Person(tester, "QA Engineer", "Runs automated regression tests locally (CLI or Dashboard) or via CI")

    System(automation, "BU Test Automation Suite", "Playwright + TypeScript. Validates Orientation Events, Summit Events, Case Management, and license/profile assignment end-to-end.")

    System_Ext(sfOrg, "Salesforce Org", "Hosts orientation & Summit event records, Contacts/Person Accounts, Cases, license/profile metadata, and the SOQL REST API.")
    System_Ext(myBU, "My BU Student Portal", "BU-branded portal where students register for orientation events via a Blackthorn iFrame.")
    System_Ext(blackthorn, "Blackthorn Events Platform", "Third-party event registration engine, embedded as an iFrame inside My BU Portal for orientation events.")
    System_Ext(alumniPortal, "Summit / Alumni Portal", "Experience Cloud community site where alumni and guests register for Summit events directly (not iFrame-embedded).")
    System_Ext(stripe, "Stripe", "Payment gateway embedded as a secure iFrame during paid Summit event registration.")
    System_Ext(github, "GitHub Actions", "Executes the orientation suite on a daily schedule across 4 sandboxes, and on manual dispatch.")

    Rel(tester, automation, "Triggers tests", "CLI / Dashboard / GitHub Actions")
    Rel(automation, sfOrg, "JWT auth + SOQL queries", "HTTPS / REST API")
    Rel(automation, myBU, "UI automation", "Playwright browser")
    Rel(myBU, blackthorn, "Embeds registration UI", "iFrame")
    Rel(automation, blackthorn, "Interacts with iFrame", "Playwright frame locators")
    Rel(automation, alumniPortal, "UI automation", "Playwright browser")
    Rel(alumniPortal, stripe, "Embeds payment UI", "iFrame")
    Rel(automation, stripe, "Fills card details", "Playwright frame locators")
    Rel(automation, sfOrg, "Service Console UI automation (Case creation/editing)", "Playwright browser")
    Rel(github, automation, "Scheduled + manual runs", "workflow_dispatch / cron")
```

---

### C2 – Container Diagram

```mermaid
C4Container
    title Container Diagram – BU Test Automation

    Container(specs, "Test Specs", "TypeScript / Playwright", "orientationSmoke (11 tests); summitEvents/Regression + Smoke + New Regression (scenario specs); Case Management Regression + Smoke (data-driven case specs); license validation (backend)")
    Container(pom, "Page Object Model", "TypeScript classes", "Selectors for Login, Orientation admin/group/registration/attendee pages, Summit event/registration pages, Case Management New Case page")
    Container(helpers, "Domain Helpers", "TypeScript modules", "OrientationHelpers/, summitHelpers/, CaseManagementHelpers/, LicenseManagementHelpers/ — high-level workflow functions and SOQL/rule validation per feature area")
    Container(utils, "Utility Layer", "TypeScript modules", "auth, sfJwtAuth, BuLogin, apiHelper, excelReader, dataExtracter, flowStateManager, Screenshothooks")
    Container(reporting, "Reporting Layer", "Playwright reporter + docx", "WordreportReporter/wordReportBuilder — turns every test.step() and locator action into a screenshotted, human-readable Word doc attached to Allure")
    Container(dashboard, "Test Runner Dashboard", "Node.js / Express", "Local web UI (dashboard/) to pick env/browser/headed-mode and a spec or data-row selection, spawn a playwright test run, stream its live output over SSE, and browse the latest Allure report")
    ContainerDb(excelData, "Excel Test Data", "XLSX files", "orientation_test_data.xlsx, summitEvents_test_data.xlsx, caseManagement_test_data.xlsx, license-rules.xlsx — rows filtered by execute=yes / env")
    ContainerDb(jsonData, "JSON Runtime Data", "JSON files", "extractedData.json + per-scenario flowState/*.json (admin/student/summit-scenario pass-fail guards)")
    ContainerDb(reports, "Test Reports", "Allure + HTML + Word", "Live HTML and Allure reports with screenshots, videos, traces, and per-test Word docs")

    Rel(specs, pom, "Uses selectors from")
    Rel(specs, helpers, "Delegates workflows to")
    Rel(helpers, utils, "Calls auth, API, and data utilities")
    Rel(utils, excelData, "Reads test data from")
    Rel(utils, jsonData, "Reads/writes runtime state to")
    Rel(specs, jsonData, "Checks flow state (pass/fail guards)")
    Rel(specs, reporting, "Emits steps/screenshots via Screenshothooks")
    Rel(reporting, reports, "Writes Word docs into")
    Rel(specs, reports, "Produces Allure + HTML results")
    Rel(dashboard, specs, "Spawns `playwright test` with chosen args")
    Rel(dashboard, reports, "Serves + streams")
```

---

### C3 – Component Diagrams

#### C3a – Utility Layer

```mermaid
C4Component
    title Component Diagram – Utility Layer (utils/)

    Component(auth, "auth.ts", "TypeScript", "loginSF(page): opens Salesforce via frontdoor.jsp using a JWT Bearer Flow access token (the primary auth approach); falls back to solving a TOTP step-up only if SF challenges the session with a 'Verify Your Identity' screen")
    Component(sfJwt, "sfJwtAuth.ts", "TypeScript", "getSFAccessToken(): signs RS256 JWT with server.key, POSTs to SF OAuth token endpoint")
    Component(buLogin, "BuLogin.ts", "TypeScript", "userLoginByPassMFA(page, username): BU portal login with MFA bypass via BUPasscode env var")
    Component(api, "apiHelper.ts", "TypeScript", "getAccessToken(): extracts 'sid' cookie; runSOQL/createRecord/updateRecord/deleteRecord/describeObject: SOQL + DML against /services/data/v59.0")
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
    Component(caseMgmtPg, "caseManagement/newCasePage.ts", "TypeScript", "Service Console New Case flow: record-type picker, case form, Case Details inline-edit panel (Owner/Priority/Status Path), Chatter feed")
```

> License validation is backend/SOQL-only (`Licensevalidation.spec.ts`) — there's no UI-driven license spec or page object in this suite.

#### C3c – Domain Helpers

```mermaid
C4Component
    title Component Diagram – Domain Helpers (utils/*Helpers/)

    Component(adminH, "OrientationHelpers/eventAdminHelpers.ts", "TypeScript", "studentOrientationEligibilityCheck, clickRequiredEvent, fillRegistrationDetailsByAdmin — admin registration workflow + SOQL eligibility checks")
    Component(groupH, "OrientationHelpers/eventGroupHelper.ts", "TypeScript", "checkOrientationRecordExists, cloneEvent — SOQL check + clone/rename current-year orientation event group")
    Component(regH, "OrientationHelpers/eventRegistrationHelpers.ts", "TypeScript", "fillRegistrationDetailsByAttendee, addSessions, validateSessions, cancellationConfirmation, capacity tracking (SOQL vs UI parity)")
    Component(summitSetupH, "summitHelpers/summitEventSetupHelper.ts", "TypeScript", "Creates a Summit Event via API/UI from Excel-driven scenario rows; ensureSummitEventReady/reactivateSummitEvent/markSummitEventDraft/draftAllKnownSummitEvents self-heal Active↔Draft status")
    Component(summitRegH, "summitHelpers/summitRegistrationHelper.ts", "TypeScript", "getSummitRegistrationRows, makeUniqueEmail, usesNewFilterUI — registration data + Alumni-filter UI variant detection")
    Component(caseCreateH, "CaseManagementHelpers/caseCreationHelper.ts", "TypeScript", "Fills + saves the New Case form per a CaseCombination row (record type, Type/Reason/Origin, Account/Owner expectations), records the resulting Case Number/URL to flowState")
    Component(caseEditH, "CaseManagementHelpers/caseEditHelper.ts", "TypeScript", "changeCaseOwner/changeCasePriority — drives the Case Details inline-edit panel")
    Component(caseFeedH, "CaseManagementHelpers/caseFeedHelper.ts", "TypeScript", "verifyFeedLogTriggered — confirms a Chatter Feed entry was logged after creation or a Status-path transition")
    Component(caseReportH, "CaseManagementHelpers/caseResultsReportHelper.ts", "TypeScript", "Builds the combined, color-coded per-record-type results workbook from recorded run results")
    Component(licenseRulesH, "LicenseManagementHelpers/Licenserules.ts", "TypeScript", "evaluateStudent: matches a student's billing career/school/academic plan against license-rules.xlsx (priority-ordered) to compute the expected profile")
    Component(licensePrintH, "LicenseManagementHelpers/Licensereportprinter.ts", "TypeScript", "evaluateAndPrintPerson/printSummary — MATCH/MISMATCH/NO MATCH FOUND/NO USER FOUND verdicts per person")
    Component(licenseExcelH, "LicenseManagementHelpers/Excelreportwriter.ts", "TypeScript", "writeExcelReport — colored Summary sheet (green/red/yellow) of license validation results")
```

#### C3d – Test Suite

```mermaid
C4Component
    title Component Diagram – Test Suite (tests/)

    Component(orientationSpecs, "orientationSmoke/", "Playwright / serial", "3 files, 11 tests: admin registration (4), event group creation (1), student registration + cancellation (6)")
    Component(summitRegression, "summitEvents/Regression/", "Playwright / serial per file", "56 specs — 12 numbered summit_N scenario files (event-creation-first pattern: free/paid/donation/guest/card/declined-payment/duplicate) plus ~44 individual UEP-SUMMIT-NN/UEP-1556 Jira-tagged specs")
    Component(summitSmoke, "summitEvents/Smoke/", "Playwright", "1 spec (summit_Smoke.spec.ts) — a lean sanity-check subset of the core registration flows")
    Component(summitNewRegression, "summitEvents/'New Regression'/", "Playwright / serial per file", "16 newer, consolidated specs grouped by shared flow (e.g. CANC-001-to-003_Cancellation, PAY-001-to-014_Payment) covering 100+ individual test cases")
    Component(caseMgmtRegression, "Case Management/Regression/", "Playwright", "7 specs — data-driven case creation for Admissions/Financial Aid/Student Services (from caseManagement_test_data.xlsx), plus Change Owner, Change Priority, Sub-Status validation, and invalid Type/Reason negative tests")
    Component(caseMgmtSmoke, "Case Management/Smoke/", "Playwright", "1 spec (CaseCreationSmoke.spec.ts)")
    Component(caseMgmtReport, "CaseManagementResultsReport.spec.ts", "Playwright", "Regenerates + attaches the combined results workbook on demand, without running any case-creation tests")
    Component(licenseSpecs, "Licensevalidation.spec.ts", "Playwright", "Backend (SOQL-only) check that a Person's assigned profile/license matches license-rules.xlsx")

    Component(orientationHelpers, "OrientationHelpers/", "TypeScript", "see C3c")
    Component(summitHelpersC, "summitHelpers/", "TypeScript", "see C3c")
    Component(caseMgmtHelpersC, "CaseManagementHelpers/", "TypeScript", "see C3c")
    Component(licenseHelpersC, "LicenseManagementHelpers/", "TypeScript", "see C3c")

    Rel(orientationSpecs, orientationHelpers, "Delegates to")
    Rel(summitRegression, summitHelpersC, "Delegates to")
    Rel(summitSmoke, summitHelpersC, "Delegates to")
    Rel(summitNewRegression, summitHelpersC, "Delegates to")
    Rel(caseMgmtRegression, caseMgmtHelpersC, "Delegates to")
    Rel(caseMgmtSmoke, caseMgmtHelpersC, "Delegates to")
    Rel(caseMgmtReport, caseMgmtHelpersC, "Delegates to")
    Rel(licenseSpecs, licenseHelpersC, "Delegates to")
```

> Each Summit scenario file follows the same pattern: an "Event needs to be created" test first (idempotent — SOQL-checks for an existing event before creating one), then one or more registration/validation tests that depend on it. A per-scenario `flowState/summit*FlowState.json` guard skips the later tests if the event-creation test failed. Case Management's case-creation specs are independent of each other (each creates its own Case record, no shared ordering dependency), which is what lets the dashboard and `test:casemgmt:parallel` run them concurrently.

#### C3e – Test Runner Dashboard

```mermaid
C4Component
    title Component Diagram – Test Runner Dashboard (dashboard/)

    Component(server, "server.js", "Node.js / Express", "REST + SSE API: lists runnable specs and their underlying data rows, spawns `playwright test` with the chosen env/project/headed/workers args, streams live stdout/stderr, serves reports/ as static files, runs the three Case Management case-creation specs at 4 workers when they're the only files selected, and auto-shuts down ~60s after the last tab closes")
    Component(publicUI, "public/index.html + app.js + style.css", "HTML / CSS / vanilla JS", "Env, browser, headed-mode, and spec/data-row picker; flags a selection above 15 resolved tests for confirmation before launching; live log pane; link into the latest Allure report")

    Rel(publicUI, server, "Fetches spec list, posts run requests, subscribes to the log stream", "HTTP / SSE")
```

---

## Tech Stack

| Layer | Technology | Purpose |
|---|---|---|
| Test Framework | Playwright ^1.62 | Browser automation and assertions |
| Language | TypeScript | Type-safe test code |
| Auth | jsonwebtoken (JWT RS256) | Salesforce headless login via the OAuth 2.0 JWT Bearer Flow (server.key) — the one and only auth approach for Salesforce in this suite |
| HTTP Client | axios | SOQL REST API queries |
| Test Data | xlsx (read) + exceljs (write) | Excel-driven scenario data and colored result reports |
| Env Management | dotenv | Load `.env` for credentials and URLs |
| TOTP | otplib | Not a separate login approach — a fallback inside `auth.ts` that solves SF's occasional "Verify Your Identity" step-up challenge after the JWT login, plus MFA codes for the WebAuthn/passkey scratch tool |
| Word Reports | docx + image-size | Per-test, screenshotted step-by-step Word report attached to Allure |
| Reporting | allure-playwright + Playwright HTML | Rich reports with screenshots, videos, and traces |
| Dashboard | Express + cross-spawn + Server-Sent Events | Local web UI to pick env/project/specs and run Playwright with live log streaming (`npm run dashboard`) |
| CI/CD | GitHub Actions | Daily scheduled runs (4 sandboxes) + manual dispatch |

---

## Project Structure

```
BU Test Automation/
├── .github/workflows/
│   └── playwright.yml                     # CI/CD pipeline
├── config/
│   └── environments.json                  # Sandbox URLs per environment (sptest, ueptest, spdevint, uepdevint, apstage)
├── dashboard/
│   ├── server.js                          # Express app: run orchestration, SSE log streaming, static report serving
│   └── public/                            # index.html + app.js + style.css — the dashboard UI
├── data/
│   ├── orientation_test_data.xlsx         # Orientation Excel test data (execute=yes rows)
│   ├── summitEvents_test_data.xlsx        # Summit event creation + registration data
│   ├── caseManagement_test_data.xlsx      # Case Management combinations: Admissions / Financial Aid / Student Services sheets
│   ├── license-rules.xlsx                 # Billing career / school / academic plan -> profile rules
│   ├── accountData.json                   # Static config (account name, session list)
│   ├── extractedData.json                 # Runtime data shared across test steps
│   ├── SummitEventTestCases.xlsx          # Manual test case tracker
│   └── SummitTraceabilityMatrix.xlsx      # Requirement-to-test traceability matrix
├── pages/
│   ├── loginPage.ts                        # BU Portal + Salesforce login selectors
│   ├── caseManagement/
│   │   └── newCasePage.ts                  # Service Console New Case flow + Case Details inline-edit + Chatter feed
│   ├── orientationEvents/
│   │   ├── attendeeLinkPage.ts             # Blackthorn attendee portal (iFrame)
│   │   ├── eventAdminPage.ts               # Salesforce admin registration form
│   │   ├── eventGroupPage.ts               # Salesforce event group management
│   │   └── eventRegistrationPage.ts        # Blackthorn student registration (iFrame)
│   └── summitEvents/
│       ├── summitEventPage.ts              # Salesforce Summit Event admin object
│       └── summitRegistrationPage.ts       # Alumni portal registration + Stripe payment iFrame
├── utils/
│   ├── auth.ts                             # SF login via JWT Bearer Flow (frontdoor.jsp); falls back to solving a TOTP step-up if SF challenges the session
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
│   │   ├── summitEventSetupHelper.ts        # Excel-driven Summit event creation + Draft/Active self-heal
│   │   └── summitRegistrationHelper.ts      # Registration data + Alumni-filter UI detection
│   ├── CaseManagementHelpers/
│   │   ├── caseCreationHelper.ts            # Fills/saves New Case form per data-sheet combination
│   │   ├── caseEditHelper.ts                # Case Owner / Priority inline-edit actions
│   │   ├── caseFeedHelper.ts                # Chatter Feed entry verification
│   │   └── caseResultsReportHelper.ts       # Combined per-record-type results workbook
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
│   │   ├── Regression/                      # 56 specs — summit_1..12 + UEP-SUMMIT-NN/UEP-1556 Jira-tagged specs
│   │   ├── Smoke/                            # 1 spec (summit_Smoke.spec.ts)
│   │   └── New Regression/                   # 16 newer, consolidated specs grouped by shared flow
│   ├── Case Management/
│   │   ├── Regression/                       # 7 specs — see C3d
│   │   └── Smoke/                            # 1 spec (CaseCreationSmoke.spec.ts)
│   ├── CaseManagementResultsReport.spec.ts   # On-demand regeneration of the combined results workbook
│   ├── Licensevalidation.spec.ts             # Backend (SOQL-only) license assignment check
│   ├── create-event.spec.ts                  # Raw Playwright Codegen recording, kept as-is (not a maintained test)
│   └── EDF Migratioon/edfMigration.spec.ts   # Reference SOQL queries for the Contact→Person Account migration (not an executable test)
├── scripts/
│   ├── adhoc/                                # 13 ad-hoc SF diagnostic/fix/investigation scripts — see Dev & Scratch Tools
│   ├── test-with-allure.js                  # Runs tests then opens the Allure report
│   └── xpathLocatorAudit.js                 # Static audit suggesting Playwright-native locators for XPath calls
├── flowState/                               # Runtime: per-suite/per-scenario pass-fail state files
├── docs/                                    # Functional coverage docs + xpath locator audit reports
├── playwright.config.ts                     # Playwright config (serial, Allure, dotenv)
├── tsconfig.json                            # TypeScript config
└── package.json                             # Scripts and dependencies
```

> See [Dev & Scratch Tools](#dev--scratch-tools) for the one-off `scripts/adhoc/` scripts, and [Dashboard](#dashboard) for the local test-runner UI.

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
SF_APSTAGE_USERNAME=<apstage-service-account-username>
SF_APSTAGE_CLIENT_ID=<apstage-connected-app-client-id>

# BU Portal credentials
BUTestPassword=<student-portal-password>
BUPasscode=<mfa-bypass-passcode>

# Target sandbox (sptest, ueptest, spdevint, uepdevint, or apstage — defaults to sptest)
TEST_ENV=sptest
```

> **Fallback only:** if Salesforce ever shows a "Verify Your Identity" step-up challenge after the JWT login for a given env, `auth.ts` needs `SF_<ENV>_TOTP_SECRET` (a base32 TOTP seed) in `.env` to solve it — otherwise login fails with an explicit error naming the missing variable. This isn't part of the core JWT Bearer Flow and most envs don't need it; add it only for an env that actually challenges the session.

Environment URLs are resolved from [config/environments.json](config/environments.json):

| Environment | Salesforce Org | BU Portal | Summit Event URL |
|---|---|---|---|
| `sptest` | `bostonuniversity-b--sptest.sandbox.my.salesforce.com` | `.../MyBU/s/` | `.../eventshome` |
| `ueptest` | `test.salesforce.com` (login) / `...ueptest...` (org) | `.../MyBU/s/` | `.../engage/` |
| `spdevint` | `bostonuniversity-b--spdevint.sandbox.my.salesforce.com` | `.../MyBU/s/` | `.../s/eventshome` |
| `uepdevint` | `test.salesforce.com` (login) / `...uepdevint...` (org) | `.../MyBU/s/` | `.../s/eventshome` (points at spdevint) |
| `apstage` | `bu--apstage.sandbox.lightning.force.com` | not wired | not wired |

> `apstage` is backend/JWT-only for now — `MY_BU_PORTAL` and `summitEventUrl` are blank in `environments.json`, and its JWT login currently lands on an Add-Passkey page rather than the usual landing page.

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
npx playwright test "tests/summitEvents/New Regression"
npx playwright test "tests/Case Management/Regression"
npx playwright test "tests/Case Management/Smoke"
npx playwright test tests/Licensevalidation.spec.ts

# Case Management shortcuts
npm run test:casemgmt:parallel   # the 3 independent case-creation specs, 5 workers
npm run test:casemgmt:report     # regenerate the combined results workbook on demand

# Summit shortcuts
npm run test:summit:smoke
npm run test:summit:regression

# Target a different environment
TEST_ENV=ueptest npx playwright test
TEST_ENV=spdevint npx playwright test
TEST_ENV=uepdevint npx playwright test

# Run with Allure report generation (runs tests, then opens the report)
npm run test:allure
```

> Most suites run serially (1 worker) — they share Salesforce session state and have scenario-ordering dependencies (e.g. a Summit scenario's "Event needs to be created" test must pass before its registration tests run). Later tests skip automatically when an upstream test has failed, tracked via the JSON files under `flowState/`. Case Management's case-creation specs are the exception — each creates its own independent Case, so they're safe to run in parallel (tuned to 5 workers; 8 caused ~40% failures from shared-login tab collisions).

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

### Word step reports

Every test also gets a `.docx` report under `reports/word-reports/`, one per spec file (overwritten on each run) — one screenshot per `test.step()`, locator action, and assertion, with a plain-English label ("Clicked 'Register'", "Verified 'Email' has the expected value") and any console output captured in between. It's built by `Screenshothooks.ts` + `WordreportReporter.ts` and shows up as a downloadable attachment on that test's page in the Allure report.

### Case Management results workbook

Each case-creation spec (`caseCreation_Admissions`/`FinancialAid`/`StudentServices`) attaches a combined, color-coded workbook — one tab per record type, a Pass/Fail/Skipped `Result` column, and a `Date Created` column — to its own Allure run via a `test.afterAll()`. Run `npm run test:casemgmt:report` to regenerate and view that same workbook without running any case-creation tests.

### Clean all reports

```bash
npm run clean:reports
```

---

## Dashboard

A local web UI for picking an environment/browser/spec selection and running Playwright without typing CLI flags:

```bash
npm run dashboard
# opens http://localhost:5175 (override with DASHBOARD_PORT)
```

- Lists runnable specs and, for data-driven suites, their underlying Excel rows, so a run can be scoped to specific combinations
- Flags a selection resolving to more than 15 tests for confirmation before launching — guards against a stale `execute=yes` sheet silently triggering an hours-long run
- Streams the running `playwright test` child process's output live via Server-Sent Events
- Serves `reports/` as static files, so the latest Allure report is one click away
- Runs the three Case Management case-creation specs in parallel (4 workers) when they're the only files selected; any other selection falls back to the config's default (1 worker)
- Also invokes `scripts/adhoc/_draftAllSummitEvents.spec.ts` as a safety net after a run, to park any Summit event left Active
- Auto-shuts down ~60 seconds after the last browser tab closes

---

## Dev & Scratch Tools

A few files at the repo root, in `scripts/adhoc/`, and in `tests/` are development aids, not part of the maintained suite — they won't run in CI and aren't wired into any npm script. The `scripts/adhoc/` scripts are ad-hoc Salesforce diagnostic/fix/investigation tools (run individually via `npx playwright test scripts/adhoc/<file>`), kept out of `tests/` so they're never picked up by a blanket suite run:

| File | Purpose |
|---|---|
| `scripts/adhoc/_totpLoginCheck.spec.ts` | Fully automated interactive login (username → password → TOTP → forced passkey creation) via a virtual WebAuthn authenticator, for exercising the passkey flow without real hardware |
| `scripts/adhoc/_recordSalesforceSession.spec.ts` | Opens Salesforce already authenticated via JWT, then `page.pause()`s so manual steps can be recorded in the Inspector |
| `scripts/adhoc/_checkDuplicateRegistrations.spec.ts` | One-off dump of the Summit Events Registrations related-list table structure |
| `scripts/adhoc/_checkEcaConfig.spec.ts` | One-off inspection of ECA configuration |
| `scripts/adhoc/_checkSptestPersonAccountCounts.spec.ts` | One-off Person Account count check on sptest |
| `scripts/adhoc/_deleteTrackedCases.spec.ts` | One-off cleanup of tracked Case records |
| `scripts/adhoc/_diagnoseSharingVisibility.spec.ts` | One-off sharing/visibility diagnostic via the REST API |
| `scripts/adhoc/_draftAllSummitEvents.spec.ts` | Safety-net script that parks every known Summit event back to Draft; also invoked directly by the dashboard after a run |
| `scripts/adhoc/_findUntrackedAutomationCases.spec.ts` | One-off query for automation-created Cases missing from tracking |
| `scripts/adhoc/_fixAllFeaturesExternalLink.spec.ts` | One-off fix for the All Features Register button's external link config |
| `scripts/adhoc/_inspectAllFeaturesRegisterConfig.spec.ts` | One-off inspection of the All Features Register button config |
| `scripts/adhoc/_jwtLoginCheck.spec.ts` | One-off check that JWT-based SF login still works |
| `scripts/adhoc/_reproRegisterRedirect.spec.ts` | One-off repro of a Register-button redirect issue |
| `tests/create-event.spec.ts` | Raw Playwright Codegen recording, kept as-is (not a maintained test) |
| `tests/EDF Migratioon/edfMigration.spec.ts` | Reference SOQL queries for the Contact → Person Account migration audit — not an executable test |
| `scripts/xpathLocatorAudit.js` | `node scripts/xpathLocatorAudit.js` — static audit of XPath `.locator()` calls under `pages/`, `utils/`, `tests/`, suggesting Playwright-native replacements without touching source. Output: `docs/xpath-locator-audit-report.md` / `.json` |

---

## CI/CD Pipeline

The workflow at [.github/workflows/playwright.yml](.github/workflows/playwright.yml) runs:

- **Automatically** every day at 06:30 UTC
- **Manually** via GitHub Actions UI (`workflow_dispatch`)

It currently runs only the `orientationSmoke` suite, in parallel across all 4 sandboxes (`ueptest`, `sptest`, `uepdevint`, `spdevint`) via a matrix — `summit_Smoke` is temporarily commented out of the daily run, and Summit Events/Case Management/license validation are run locally or via the Dashboard for now.

### Steps (per matrix env)

1. Checkout code
2. Install npm dependencies
3. Install Playwright + system dependencies
4. Create `.env` from GitHub Secrets (including the per-env TOTP fallback secret)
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
| `SF_SPTEST_TOTP_SECRET` / `SF_UEPTEST_TOTP_SECRET` / `SF_UEPDEVINT_TOTP_SECRET` | Fallback only — base32 TOTP seed per sandbox, used solely if Salesforce challenges that sandbox's JWT-established session with a step-up identity-verification prompt |
| `BUTESTPASSWORD` | BU Portal test user password |
| `BUPASSCODE` | BU Portal MFA bypass passcode |
| `SF_PRIVATE_KEY` | Full contents of `server.key` (RSA private key for JWT) |
