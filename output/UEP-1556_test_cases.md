# UEP-1556 — Manual Test Cases

**Jira:** [UEP-1556](https://bu-team-o10ze4tw.atlassian.net/browse/UEP-1556) — UEP-1016 Donation inputs not retained on Previous button navigation
**Type:** Bug | **Status:** PPV | **Parent epic:** UEP-494 (LWC Conversions)
**Related:** UEP-1016 (Build summitEventsDonation LWC), UEP-2447 (Wizard retains data on back navigation), UEP-2448 (Donation storage on Event Fee for multi-level events)
**Environment:** UEPTest (Salesforce sandbox `sptest`) — deployed 10/6/2026, branch `UEP-1566_registration_guests_fees_payment` (PR #321)
**Generated:** 2026-10-09

---

## Scope

| Area | In scope | Notes |
|---|---|---|
| Bug 1: Donation selection/amount retained on Previous → Next | Yes | Fixed and deployed under UEP-2447. Donation is now captured on its own wizard step. |
| Bug 2: Which Event Fee record stores the donation (multi-level events) | Partial | Carried forward to UEP-2448 (in Refinement). TC-015 to TC-017 record current behaviour only; expected results are pending a data-model decision. |
| Browser refresh / abandoned-session resume | No | Out of scope per UEP-2447. TC-014 confirms the behaviour without treating data loss as a defect. |
| Guest data back-navigation | No | Covered by UEP-2447 / UEP-1566. |

## Preconditions (apply to all test cases unless stated)

1. Tester has access to the UEPTest Summit Events site and the `sptest` Salesforce org.
2. At least one published single-level event with donations enabled (e.g. "BU Summit Events – Chess Competition").
3. At least one published multi-level event with donations enabled (for TC-015 to TC-017).
4. Donation step offers predefined amounts plus an "Other / additional amount" input.
5. Paid flows use Stripe test mode with test cards only (e.g. `4242 4242 4242 4242`, any future expiry, any CVC).
6. Test data per run: unique email, e.g. `qa+uep1556+<timestamp>@example.com`.

---

## Test Cases

### TC-001 — Predefined donation amount retained after Previous
**Priority:** High | **Type:** Positive | **Covers:** Bug 1

**Steps:**
1. Navigate to the Summit Events Home page.
2. Open the "BU Summit Events – Chess Competition" registration page.
3. Enter First Name, Last Name and Email; click **Next** until the Donation step.
4. Select a predefined donation amount (e.g. $25).
5. Click **Next**.
6. Click **Previous**.

**Expected Result:**
- The Donation step is displayed.
- The $25 option is still selected/highlighted.
- No other amount is selected and the custom amount field is empty.

---

### TC-002 — Custom donation amount retained after Previous
**Priority:** High | **Type:** Positive | **Covers:** Bug 1

**Steps:**
1. Open the event registration and complete the required attendee fields.
2. On the Donation step, enter a custom amount of `37.50` in the additional/other amount field.
3. Click **Next**.
4. Click **Previous**.

**Expected Result:**
- The custom amount field shows `37.50` (formatted consistently with the original entry).
- The "Other" option (if a selector exists) remains selected.

---

### TC-003 — Donation retained across Previous then Next (round trip)
**Priority:** High | **Type:** Positive | **Covers:** Bug 1 (fix note in Jira comment, 10/6)

**Steps:**
1. Complete attendee details and select a $50 donation.
2. Click **Next**, then **Previous**, then **Next** again.
3. Continue to the Review/Summary step.

**Expected Result:**
- Donation remains $50 after the round trip.
- The Review/Summary step shows a $50 donation line and the correct total (event fee + $50).

---

### TC-004 — Donation retained across multiple Previous clicks
**Priority:** Medium | **Type:** Positive | **Covers:** Bug 1

**Steps:**
1. Complete attendee details, select a $25 donation and click **Next** to the step after Donation (and further steps if available, e.g. Review/Payment).
2. Click **Previous** repeatedly until you reach the first step (attendee details).
3. Click **Next** repeatedly until you return to the Donation step.

**Expected Result:**
- Attendee details (First Name, Last Name, Email) are retained.
- The $25 donation remains selected on the Donation step.

---

### TC-005 — Edit donation after navigating back is applied (no stale value)
**Priority:** High | **Type:** Positive / Data integrity | **Covers:** UEP-2447 risk (stale cache overwrite)

**Steps:**
1. Complete attendee details, select a $25 donation and click **Next**.
2. Click **Previous**; confirm $25 is selected.
3. Change the selection to $100 and click **Next**.
4. Go to the Review/Summary step.
5. Click **Previous** back to the Donation step.

**Expected Result:**
- Review/Summary shows $100, not $25.
- Total reflects $100.
- On returning to the Donation step, $100 is selected (the old $25 is not restored).

---

### TC-006 — Switch from predefined amount to custom amount after back navigation
**Priority:** Medium | **Type:** Positive | **Covers:** Bug 1, UEP-2447 risk

**Steps:**
1. Select a $25 predefined donation and click **Next**.
2. Click **Previous**.
3. Clear the predefined selection (or choose "Other") and enter a custom amount of `15`.
4. Click **Next**, then **Previous**.

**Expected Result:**
- Only the custom amount `15` is shown/selected; $25 is no longer highlighted.
- Summary (when reached) shows a $15 donation.

---

### TC-007 — Switch from custom amount to predefined amount after back navigation
**Priority:** Medium | **Type:** Positive | **Covers:** Bug 1, UEP-2447 risk

**Steps:**
1. Enter a custom donation of `40` and click **Next**.
2. Click **Previous**.
3. Select the $50 predefined amount.
4. Click **Next**, then **Previous**.

**Expected Result:**
- $50 is highlighted; the custom field is cleared (or ignored) and does not show `40`.
- Summary shows a $50 donation, not $40 or $90.

---

### TC-008 — Remove donation after navigating back
**Priority:** High | **Type:** Positive / Data integrity | **Covers:** UEP-2447 risk

**Steps:**
1. Select a $25 donation and click **Next**.
2. Click **Previous**.
3. Deselect the donation / clear the amount (choose "No donation" if available).
4. Click **Next** to Review/Summary.

**Expected Result:**
- No donation is shown on the Review/Summary step and the total excludes it.
- Clicking **Previous** shows the Donation step with no amount selected.

---

### TC-009 — No donation selected: Previous shows an empty Donation step
**Priority:** Medium | **Type:** Negative | **Covers:** Bug 1

**Steps:**
1. Complete attendee details; on the Donation step leave all amounts unselected.
2. Click **Next**, then **Previous**.

**Expected Result:**
- No donation amount is highlighted or pre-filled.
- No default or previously used value appears.
- The tester can continue without a donation (donation is optional).

---

### TC-010 — Invalid custom amount validation after back navigation
**Priority:** Medium | **Type:** Validation | **Covers:** Bug 1, UEP-1016

**Steps:**
1. Enter a valid custom amount `20`, click **Next**, then **Previous**.
2. Replace the value with each invalid input in turn: `0`, `-5`, `abc`, `10.999`, blank (with "Other" selected).
3. Click **Next** after each.

**Expected Result:**
- A validation message is shown for each invalid value and the user cannot proceed (or the value is rejected per the component's rules).
- The previously retained value `20` is not silently used in place of the invalid entry.

---

### TC-011 — Boundary amounts retained exactly
**Priority:** Low | **Type:** Boundary | **Covers:** Bug 1

**Steps:**
1. Enter the minimum allowed custom amount (e.g. `1` or `0.01`, per configuration); click **Next**, then **Previous**.
2. Repeat with a large amount (e.g. `9999.99` or the configured maximum).

**Expected Result:**
- Each value is retained exactly, with no rounding, truncation or formatting change.
- The Summary total is calculated correctly for each value.

---

### TC-012 — Attendee details still retained alongside donation
**Priority:** Medium | **Type:** Regression | **Covers:** Bug 1

**Steps:**
1. Enter First Name `Test`, Last Name `Donor`, a unique Email.
2. Select a $25 donation, click **Next**.
3. Click **Previous** back to the attendee details step.

**Expected Result:**
- First Name, Last Name and Email are retained.
- Returning forward, the $25 donation is still selected.

---

### TC-013 — End-to-end registration with donation after back navigation (paid)
**Priority:** High | **Type:** End-to-end | **Covers:** Bug 1

**Steps:**
1. Register for a paid single-level event; select a $25 donation.
2. Click **Next**, **Previous**, change the donation to $30, then **Next**.
3. Complete payment with Stripe test card `4242 4242 4242 4242`.
4. In Salesforce (`sptest`), open the new Summit Events Registration record and related fee/payment records.

**Expected Result:**
- Registration completes successfully with a confirmation.
- The amount charged in Stripe test mode = event fee + $30.
- Salesforce records show a $30 donation (not $25, and not a duplicate donation).

---

### TC-014 — Browser refresh on Donation step (out of scope, behaviour check)
**Priority:** Low | **Type:** Exploratory | **Covers:** UEP-2447 scope boundary

**Steps:**
1. Select a $25 donation, click **Next**, then **Previous**.
2. Refresh the browser (F5).

**Expected Result:**
- Record observed behaviour only. Losing data on refresh is **out of scope** per UEP-2447 and should not be logged against UEP-1556.
- The page must not error, and no partial/duplicate registration should be created.

---

### TC-015 — Multi-level event: donation retained on Previous
**Priority:** High | **Type:** Positive | **Covers:** Bug 1 (multi-level)

**Steps:**
1. Open a multi-level event registration page.
2. Select one or more levels/instances and enter valid attendee details.
3. On the Donation step, enter a $20 donation; click **Next**, then **Previous**.

**Expected Result:**
- $20 is retained on the Donation step.
- Level selections made earlier are also retained.

---

### TC-016 — Multi-level event: single donation record, no duplication
**Priority:** High | **Type:** Data integrity | **Covers:** Bug 2 (current behaviour; final rule in UEP-2448)

**Steps:**
1. Register for a multi-level event selecting 2+ levels, with a $20 donation.
2. Complete registration.
3. In Salesforce, review the Summit Events Registration record(s) and related Event Fee records.

**Expected Result:**
- The donation total across all Event Fee records is exactly $20 (it is not duplicated per level).
- Record which registration/Event Fee record holds the donation and attach screenshots.
- ⚠️ **Pending UEP-2448:** whether the donation should sit on a single primary record or be split per level, and whether a `Summit_Fee_Allocation__c` record is created, is still undecided. Do not fail this test on record placement alone.

---

### TC-017 — Multi-level event: donation edited after back navigation is stored correctly
**Priority:** Medium | **Type:** Data integrity | **Covers:** Bug 1 + Bug 2

**Steps:**
1. Register for a multi-level event; enter a $20 donation, click **Next**, **Previous**, change it to $35, then complete registration.
2. Check the Event Fee records in Salesforce.

**Expected Result:**
- Only $35 is stored; no Event Fee record holds $20.
- Placement of the record is per TC-016 (pending UEP-2448).

---

## Traceability

| TC | Requirement / Source | Priority |
|---|---|---|
| TC-001 – TC-004 | UEP-1556 Bug 1 steps; Jira fix comment (10/6) | High / Medium |
| TC-005 – TC-008 | UEP-2447 risk: stale cached value overwriting edits | High / Medium |
| TC-009 – TC-011 | UEP-1016 donation input validation & boundaries | Medium / Low |
| TC-012 – TC-013 | Regression + end-to-end payment | Medium / High |
| TC-014 | UEP-2447 scope (refresh is out of scope) | Low |
| TC-015 – TC-017 | UEP-1556 Bug 2 → UEP-2448 (Refinement) | High / Medium |

## Open Questions

1. Minimum/maximum custom donation amounts and allowed decimals (needed to finalise TC-010 / TC-011).
2. UEP-2448: where a donation should be stored for multi-level events, and whether `Summit_Fee_Allocation__c` records are created (needed to finalise TC-016 / TC-017).
