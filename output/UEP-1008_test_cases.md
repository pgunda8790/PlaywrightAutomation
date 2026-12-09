# UEP-1008 — Manual Test Cases

**Jira:** [UEP-1008](https://bu-team-o10ze4tw.atlassian.net/browse/UEP-1008) — Build summitEventsRegistrationContainer LWC
**Type:** Story | **Status:** Done | **Parent epic:** UEP-494 (LWC Conversions)
**Labels:** Events-Core, Summit-LWC, Summit_9.1
**User story:** As an Attendee registering for an event, I want a seamless multi-step flow that guides me through each step in sequence and retains my data across steps.
**Generated:** 2026-10-21

---

## Acceptance Criteria

| # | Criterion |
|---|---|
| AC1 | Renders the correct child step component based on current step state |
| AC2 | Next/Back navigation is controlled by the container; child components cannot independently advance the flow |
| AC3 | Aggregates form data from all steps and submits the complete payload on completion |
| AC4 | Prevents advancing to the next step if the current step fails validation |
| AC5 | Integrates Header, Footer, Breadcrumb, Event Info, and Fees Summary as persistent frame components |

## Preconditions (apply to all test cases unless stated)

1. Tester has access to a Summit Events site where `summitEventsRegistrationContainer` is deployed (e.g. UEPTest `sptest`/`ueptest`).
2. At least one published, multi-step event is available for registration — wizard steps vary by event type but are drawn from: **Your Information → Tickets → Appointments/Sessions → Guests → Donation → Billing/Payment → Review** (the "Complete registration" step).
3. Test data per run uses a unique email, e.g. `qa+uep1008+<timestamp>@example.com`.

---

## Test Cases

### TC-001 — Container drives step rendering, navigation, persistent frame, and submits one aggregated payload
**Priority:** High | **Type:** Positive / End-to-end | **Covers:** AC1, AC2, AC3, AC5

**Steps:**
1. Open the registration page for a multi-step event (one that includes at least Your Information, Tickets, Donation, and Billing/Payment steps).
2. On the first step ("Your Information"), confirm the Header, Footer, Breadcrumb, Event Info panel, and Fees Summary panel are all visible alongside the step content, and that "Your Information" is shown as the active breadcrumb step.
3. Enter valid attendee details and click **Next**.
4. Confirm only the **Tickets** step content is now rendered (the previous step's fields are gone), the breadcrumb's active step updates to "Tickets", and Header/Footer/Event Info/Fees Summary are still present.
5. Select a ticket/quantity (so the Fees Summary total updates) and click **Next**, repeating step 4's checks for each subsequent step the event includes (Appointments/Sessions, Guests, Donation), noting that only one step's content is ever rendered at a time.
6. On the Donation step, select or enter a donation amount, click **Next**, then click **Back**.
7. Confirm navigation returned to the Donation step (not skipped elsewhere), the previously selected donation amount is still shown, and the Fees Summary reflects it — i.e. the container, not the step itself, owns the transition and the data survives it.
8. Click **Next** to return to Billing/Payment, enter valid test payment details, and proceed to the Review step.
9. On Review, confirm every value entered across all prior steps (attendee info, ticket/guest selections, donation amount, fee total) appears correctly, then click **Complete registration**.
10. After submission, confirm a single confirmation/registration is created (in Salesforce or the confirmation screen) containing the data from every step as one combined record — not a partial or per-step submission.

**Expected Results:**
- (AC1) At every step, only that step's child component is rendered; no other step's fields are visible at the same time.
- (AC2) Step changes occur only via the container's Next/Back controls; clicking Back returns to the exact prior step with no skipped or duplicated transitions.
- (AC5) Header, Footer, Breadcrumb, Event Info, and Fees Summary remain visible and update correctly (active breadcrumb step, running fee total) across every step without being re-rendered or dropped.
- (AC3) On completion, one submission is made containing the aggregated data from all steps (attendee info + selections + donation + payment), matching what was entered.

---

### TC-002 — Invalid or incomplete step blocks advancement
**Priority:** High | **Type:** Negative | **Covers:** AC4

**Preconditions:** Same as above; start from a step with at least one required field (e.g. "Your Information") or a field with format validation (e.g. Donation custom amount).

**Steps:**
1. Open the registration page for a multi-step event and land on the "Your Information" step.
2. Leave a required field blank (e.g. Email) and click **Next**.
3. Confirm the wizard does not advance; re-fill the required field with an invalid format (e.g. a malformed email) and click **Next** again.
4. Correct the field with valid data and click **Next**; confirm the wizard now advances normally to the Tickets step.
5. Proceed to the Donation step and enter an invalid custom donation amount (e.g. `0`, a negative value, or non-numeric text), then click **Next**.
6. If the wizard exposes a breadcrumb that allows jumping to a later step, click a step ahead of the current (invalid) one.

**Expected Results:**
- (AC4) In steps 2–3, the container keeps the user on the current step, surfaces a validation error, and does not render the next step's component.
- (AC4) In step 4, once the current step's data is valid, Next successfully advances to the following step.
- (AC4) In step 5, the invalid donation amount blocks advancement the same way, with an appropriate validation message shown.
- (AC4) In step 6, a breadcrumb jump ahead is also blocked while the current step is invalid (the container does not allow bypassing validation via an alternate navigation control).

---

## Traceability

| AC | Covered by |
|---|---|
| AC1 | TC-001 |
| AC2 | TC-001 |
| AC3 | TC-001 |
| AC4 | TC-002 |
| AC5 | TC-001 |

**Final count: 2 test cases** — ACs 1, 2, 3, and 5 all exercise the same single-pass walkthrough of the wizard (same precondition, same role, all positive assertions), so they're consolidated into TC-001. AC4 is split out because it requires a contaminating precondition (invalid/incomplete step data) and is a negative path mutually exclusive with the happy-path flow in TC-001.
