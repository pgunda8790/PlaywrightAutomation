import { Page, Locator, expect } from '@playwright/test';

export class summitEventSF {
  newElement: Locator;
  appLauncher: Locator;
  appSearch: Locator;
  summitEvents: Locator;
  summitEventsTab: Locator;
  recentView: Locator;
  printableView: Locator;
  summitEventsAllHeading: Locator;
  all: Locator;
  summitEventRegistration: Locator;
  summitEventsInstancesPanel: Locator;
  summitEventsQuestionsPanel: Locator;
  summitEventsSessionTypesPanel: Locator;
  summitEventsRegistrationsPanel: Locator;
  editRegistrationStatus: Locator;
  registrationStatusField:Locator;
  cancelledStatusValue: Locator;
  saveEdit:Locator;
  cancelRegistrationLink:Locator;
  cancelRegistrationButton:Locator;
  cancelConfirmationtext:Locator;
  eventLinkOnRegistration:Locator;
  editButton: Locator;
  saveButton: Locator;
  regionCombobox: Locator;
  areaCombobox: Locator;
  responsibleDepartmentCombobox: Locator;
  costCenterCodeTextbox: Locator;
  personAccountField: Locator;

  constructor(private page: Page, registerData: any) {
    
    this.newElement = page.locator("(//a[@role='button']//div[normalize-space()='New'])[1]");
    this.appLauncher = page.locator("//span[normalize-space(text())='App Launcher']");
    this.appSearch = page.locator("//input[contains(@placeholder,'Search apps and items')]");
    this.summitEvents = page.locator("//a[@data-label='Summit Events']");
    this.summitEventsTab = page.locator("//a[@title='Summit Events']/parent::one-app-nav-bar-item-root");
    this.recentView = page.locator("//button[@title='Select a List View: Summit Events']");
    this.all = page.locator("//span[@title='All']");
    this.printableView = page.locator("//div[@title='Printable View']");
    // "Printable View" only exists inside the "List View Controls" dropdown
    // menu (never directly visible unless that menu is opened), so waiting
    // on it as a "we've landed on the list" signal times out even once the
    // list has fully loaded — confirmed live: the list itself (this heading,
    // correct columns, correct sort) was already rendered while that wait
    // kept failing. This heading is the reliable equivalent: it's the
    // page's own title for the "Summit Events All" list view, directly
    // visible with no menu to open.
    this.summitEventsAllHeading = page.getByRole('heading', { name: 'Summit Events All', exact: true });
    this.summitEventRegistration = page.locator("//slot[contains(text(),'Summit Events Registrations')]/ancestor::a");
    // Right-panel related-list cards render their header as
    // <h2 class="slds-card__header-title">Label\n(Count)</h2> — label and
    // count are separate child nodes, so a plain XPath text() match (like
    // summitEventRegistration above) only catches the "Related List Quick
    // Links" bar higher up the page, which renders "Label (Count)" as one
    // combined text node instead. hasText matches against full innerText
    // across child nodes, so it correctly finds the actual card header
    // instead. Normally resolves to exactly 1 element, but these cards
    // lazy-mount as they scroll into view and can transiently remount
    // (old node torn down, new one mounting) while still loading — for
    // an instant that leaves 2 matching nodes in the DOM, which throws a
    // strict-mode violation instead of just being treated as "not ready
    // yet". .first() keeps the assertion polling through that instant
    // instead of hard-failing on it.
    this.summitEventsInstancesPanel = page.locator('h2.slds-card__header-title', { hasText: 'Summit Events Instances' }).first();
    this.summitEventsQuestionsPanel = page.locator('h2.slds-card__header-title', { hasText: 'Summit Events Questions' }).first();
    this.summitEventsSessionTypesPanel = page.locator('h2.slds-card__header-title', { hasText: 'Summit Events Session Types' }).first();
    this.summitEventsRegistrationsPanel = page.locator('h2.slds-card__header-title', { hasText: 'Summit Events Registrations' }).first();
    this.editRegistrationStatus=page.locator("//button[@title='Edit Status']"); 
    this.registrationStatusField=page.locator("//button[@aria-label='Status']");
    this.cancelledStatusValue=page.locator("//lightning-base-combobox-item[@data-value='Cancelled']");
    this.saveEdit=page.locator("//button[@name='SaveEdit']");
    this.cancelRegistrationLink=page.locator("//records-record-layout-item[@field-label='Experience Cancel Link']//a");
    this.cancelRegistrationButton=page.locator("//button[normalize-space()='Cancel My Registration']");
    this.cancelConfirmationtext=page.locator("//h1[normalize-space()='Registration Cancelled']");
    // The Event Person Record's (Summit_Events_Registration__c) own lookup to
    // the main Person Account (REG-017 / UEP-1869) — same
    // records-record-layout-item[@field-label='...'] pattern already proven
    // by cancelRegistrationLink above. Its value renders inside a
    // force-lookup LWC's shadow DOM, so this only confirms the field itself
    // is present on the layout, not its specific value.
    this.personAccountField=page.locator("//records-record-layout-item[@field-label='Person Account']");
    // Cancelling lands on the Registration's own record page (cancelRegistration
    // clicks into it via the EVR link), not back on the parent Event record —
    // this is the "Event" field's link on that Registration page, used to
    // navigate back before checking the event's related-list panels.
    this.eventLinkOnRegistration=page.locator("//records-record-layout-item[@field-label='Event']//a");

    // Edit/Save on a Summit_Events__c record page — "Edit" opens the full
    // edit-layout modal (same one summit_10/summit_12 explored via codegen,
    // confirmed live for Region/Area/Responsible Department/Cost Center Code
    // 2026-11-11). .first() since the record page header also renders a
    // duplicate "Edit" action in a dropdown further down.
    this.editButton = page.getByRole('button', { name: 'Edit', exact: true }).first();
    this.saveButton = page.getByRole('button', { name: 'Save', exact: true });
    // Area is a true dependent picklist (controlledBy=Region__c) — confirmed
    // live: disabled (data-value="--None--") until Region has a value, then
    // narrows to only that Region's valid Areas (e.g. Region="New England"
    // -> exactly "Boston, MA"/"Providence, RI", not the full ~50-option list).
    this.regionCombobox = page.getByRole('combobox', { name: 'Region', exact: true });
    this.areaCombobox = page.getByRole('combobox', { name: 'Area', exact: true });
    // Page-layout marks this required (a leading "*" on its label) even
    // though the API field itself is nillable — a layout-level requirement,
    // not a database one.
    this.responsibleDepartmentCombobox = page.getByRole('combobox', { name: 'Responsible Department', exact: true });
    this.costCenterCodeTextbox = page.getByRole('textbox', { name: 'Cost Center Code', exact: true });
  }

  // Selects an option from one of this form's Lightning comboboxes (Region/
  // Area/Responsible Department all use this same component) by its exact
  // data-value. Reuses the retry pattern confirmed live in
  // summit_10_CreateEventViaUI.spec.ts's own selectComboboxOption: a
  // freshly-opened panel occasionally fails to render in time under a
  // long-running session, and checking aria-expanded first avoids a retry
  // re-closing a panel that's already open from the previous attempt.
  async selectComboboxOption(combobox: Locator, value: string) {
    await combobox.scrollIntoViewIfNeeded();
    const item = this.page.locator(`lightning-base-combobox-item[data-value="${value}"]`).last();
    await expect(async () => {
      if ((await combobox.getAttribute('aria-expanded')) !== 'true') {
        await combobox.click();
      }
      await item.waitFor({ state: 'visible', timeout: 2000 });
    }).toPass({ timeout: 15000, intervals: [500] });
    await item.click();
  }

  
  async getEVRLinkByName(firstName: string, lastName: string) {
  const fn = firstName.trim();
  const ln = lastName.trim();
  const evrLink = this.page.locator(
    `//tr[@role='row'][.//td[normalize-space()='${fn}']][.//td[normalize-space()='${ln}']][.//td[normalize-space()='Registered']]//a[starts-with(normalize-space(),'EVR')]`
  ).last();

  // mouse.wheel() dispatches at the current cursor position, which defaults to
  // (0,0) — on a Lightning record page that's inside the fixed global header,
  // not the scrollable related-list pane, so the wheel event never reaches the
  // list and nothing scrolls. Move the cursor into the content area first.
  const viewport = this.page.viewportSize();
  if (viewport) {
    await this.page.mouse.move(viewport.width / 2, viewport.height / 2);
  }

  // Scroll distance/timeout sized for a long-lived shared fixture — confirmed
  // live 2026-11-04 the real "Free Event Automation" registrations list has
  // accumulated 90+ rows from past runs, and a fresh row lands at the end of
  // it (list order looks CreatedDate-ascending). The previous 300px/30s
  // budget was tuned against a near-empty list and timed out well before
  // reaching that far down; a long-lived fixture only accumulates more rows
  // over time, never fewer.
  await expect(async () => {
    await this.page.mouse.wheel(0, 800);
    await this.page.waitForTimeout(1000);
    const isVisible = await evrLink.isVisible();
    if (!isVisible) throw new Error('EVR link not visible yet');
  }).toPass({ timeout: 60000, intervals: [2000] });
  await evrLink.scrollIntoViewIfNeeded();

  return evrLink;
}
}