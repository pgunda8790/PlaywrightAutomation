import { Page, Locator } from '@playwright/test';

export class NewCasePage {
  appLauncher: Locator;
  appSearch: Locator;
  serviceConsoleAppLink: Locator;
  casesTab: Locator;
  navMenuButton: Locator;
  newButton: Locator;
  recordTypeNextButton: Locator;
  subjectInput: Locator;
  saveButton: Locator;
  toast: Locator;
  validationError: Locator;
  pathStageLinks: Locator;
  pathActionButton: Locator;
  caseOwnerValue: Locator;
  caseDetailsStatusValue: Locator;
  priorityValue: Locator;
  editCaseOwnerButton: Locator;
  editPriorityButton: Locator;
  caseOwnerEditCombobox: Locator;
  clearCaseOwnerButton: Locator;
  ownerObjectTypeCombobox: Locator;
  priorityEditCombobox: Locator;
  caseDetailsSaveButton: Locator;
  caseDetailsCancelButton: Locator;
  feedRegion: Locator;
  refreshFeedButton: Locator;
  feedItemCountStatus: Locator;

  constructor(private page: Page) {
    this.appLauncher = page.locator("//button[@title='App Launcher']");
    this.appSearch = page.locator("//input[contains(@placeholder,'Search apps and items')]");
    this.serviceConsoleAppLink = page.locator("//a[@data-label='Service Console']");
    this.casesTab = page.getByRole('link', { name: 'Cases', exact: true });
    // On sptest the Service Console's nav bar renders with only "Accounts"
    // as a direct tab - "Cases" and the rest are collapsed behind this
    // overflow button (confirmed live, 2026-10-26, same app/profile that
    // shows Cases directly on other envs). openCasesTab() below opens this
    // first whenever the Cases link isn't already visible.
    this.navMenuButton = page.getByRole('button', { name: 'Show Navigation Menu' });
    // Was a raw a[title='New']/button[title='New'] CSS selector - the Status
    // Path's "New" stage tab-link also carries a literal title="New"
    // attribute (confirmed live, 2026-10-16), and once a prior Case record's
    // tab is left open in the same Console session (its Path staying mounted
    // in the DOM, just hidden, behind the active tab), that stale link can
    // sort before the real New-Case button and permanently win .first() -
    // the button then times out waiting to become visible since the stale
    // match never will. The Path tab-link's role is "option", not "button",
    // so scoping to role=button excludes it with no ambiguity.
    this.newButton = page.getByRole('button', { name: 'New', exact: true }).first();
    this.recordTypeNextButton = page.getByRole('button', { name: 'Next', exact: true });
    this.subjectInput = page.getByRole('textbox', { name: 'Subject', exact: true });
    this.saveButton = page.getByRole('button', { name: 'Save', exact: true });
    this.toast = page.locator('.slds-notify, .forceToastMessage');
    // A failed Save (e.g. a validation rule rejecting the record) opens a "We
    // hit a snag." modal dialog listing each error, instead of the success
    // toast above - confirmed via a live run against a Financial Aid Case
    // whose Type/Case Reason pair violates Enforce_Type_Reason_Map_FinAid
    // (error shown: "Please select a Reason that is allowed for the chosen
    // Case Type (Financial Aid)."). Matched by its fixed dialog title rather
    // than the error text itself, since that text is rule-specific.
    this.validationError = page.getByRole('dialog', { name: 'We hit a snag.' });
    // The Status path across the top of the record page: a "Path Options"
    // listbox with one role=option per stage (New/In Progress/On Hold/
    // Pending Resolution/Closed), left to right. A couple of those labels
    // render truncated in the path UI itself, but the accessible name is
    // always the full text, so stage names get read off the DOM rather than
    // hardcoded anywhere that drives this path. Confirmed via the
    // accessibility snapshot Playwright captures on a failed assertion.
    this.pathStageLinks = page.getByRole('listbox', { name: 'Path Options' }).getByRole('option');
    // Clicking a stage only selects it; this is the confirm button that
    // actually commits the Status change. It reads "Mark Status as Complete"
    // for every stage except the last (Closed), where it instead reads "Mark
    // as Current Status" - confirmed by recording the real interaction, not
    // guessed, since neither label is itself the stage name.
    this.pathActionButton = page.getByRole('button', { name: /^(Mark Status as Complete|Mark as Current Status)$/ });

    // Case Details panel's field rows. Each field's label+value render as one
    // concatenated text node ("Case Owner Financial Assistance", "Status
    // New") rather than "Label: Value", so these match on the whole row (not
    // a value-only sub-element) and callers assert with toContainText.
    // Scoped to the Case Details article specifically because other parts of
    // the page re-use the same field names elsewhere - Case History has its
    // own unrelated "Case Owner" audit-log text, and the Path next to the
    // path's action button has its own hidden (screen-reader-only) "Status:
    // New" text that looks identical in an accessibility snapshot but never
    // becomes visible.
    const caseDetailsPanel = page
      .locator('article')
      .filter({ has: page.getByRole('heading', { name: 'Case Details', level: 2 }) });
    this.caseOwnerValue = caseDetailsPanel.getByRole('listitem').filter({ hasText: 'Case Owner' });
    this.caseDetailsStatusValue = caseDetailsPanel
      .getByRole('listitem')
      .filter({ has: page.getByRole('button', { name: 'Edit Status' }) });
    this.priorityValue = caseDetailsPanel.getByRole('listitem').filter({ hasText: 'Priority' });

    // "Edit Case Owner"/"Edit Status"/"Edit Priority" all open the exact same
    // shared inline-edit mode on this one panel (Case Owner, Status, Priority,
    // Subject and Description all become editable comboboxes/textboxes at
    // once, with a single Cancel/Save pair) - confirmed live, 2026-10-22. So
    // either edit button is just a different entry point into the same form.
    this.editCaseOwnerButton = caseDetailsPanel.getByRole('button', { name: 'Edit Case Owner' });
    this.editPriorityButton = caseDetailsPanel.getByRole('button', { name: 'Edit Priority' });
    this.caseDetailsSaveButton = caseDetailsPanel.getByRole('button', { name: 'Save', exact: true });
    this.caseDetailsCancelButton = caseDetailsPanel.getByRole('button', { name: 'Cancel', exact: true });

    // Once in edit mode, Case Owner renders as a polymorphic lookup (it can
    // point at a User or a Queue) rather than the simple text lookups
    // elsewhere on this page - confirmed live. Its "Choose an object" type
    // selector defaults to whatever type the *current* Owner already is (e.g.
    // stays scoped to "Search Queues..." after clearing a Queue-owned Case),
    // so searching for a User while still scoped to Queues silently returns
    // zero results instead of erroring - the type has to be switched
    // explicitly first when changing Owner across types.
    this.caseOwnerEditCombobox = page.getByRole('combobox', { name: 'Case Owner', exact: true });
    this.clearCaseOwnerButton = page.getByRole('button', { name: 'Clear Case Owner Selection' });
    this.ownerObjectTypeCombobox = page.getByRole('combobox', { name: 'Choose an object' });
    // Unlike the New Case form's picklists (selectPicklist, an Aura
    // lightning-base-combobox needing the aria-controls/data-value trick),
    // this edit panel's Priority field opens a plain role=listbox of
    // role=option items that a direct getByRole('option', ...).click()
    // lands on with no extra wiring - confirmed live.
    this.priorityEditCombobox = page.getByRole('combobox', { name: 'Priority', exact: true });

    // The record page's Feed panel. Both an outer tabpanel and this inner
    // panel share the accessible name "Feed" - scoping to role=region (not
    // tabpanel) picks the inner one uniquely with no strict-mode collision.
    // "All Updates" (one of several filter tabs alongside it - Call Logs,
    // Text Posts, Status Changes) is selected by default on page load, which
    // is all that's needed here since every Case-level post (creation,
    // Status path changes) shows up under it.
    this.feedRegion = page.getByRole('region', { name: 'Feed', exact: true });
    // Two identically-labelled "Refresh this feed" buttons render in the
    // panel (one above the filter tabs, one below the post list) - either
    // does the same thing, so just take the first.
    this.refreshFeedButton = this.feedRegion.getByRole('button', { name: 'Refresh this feed' }).first();
    // A visually-hidden live region Salesforce keeps updated with the feed's
    // total post count (e.g. "2 Chatter Feed Items") - confirmed via a live
    // run's accessibility snapshot. Reading this is more reliable than
    // waiting on the visible post list, which can still be mid-render for a
    // post that was only just created. Matched by text, not role=status's
    // accessible *name* - that text actually lives in a nested child element
    // and the status role itself (nameFrom: author, no aria-label here) has
    // no computed name of its own, so a name-based getByRole never matches.
    this.feedItemCountStatus = this.feedRegion.getByText(/^\d+\s+Chatter Feed Items?$/);
  }

  // The New Case form now opens behind a record-type picker (Student
  // Services / Admissions / Financial Aid) before showing any fields. Each
  // radio's hit-tested top element is its styled Aura <label> wrapper, not
  // the (visually hidden) <input> itself, so a plain .check() treats the
  // label as intercepting the click and times out retrying - force:true
  // skips that actionability check and clicks through to the input, which
  // mirrors how a real user's click on the label behaves anyway. This only
  // went unnoticed for "Student Services" because it's pre-checked by
  // default, so .check() never needed to actually click it.
  async selectRecordType(name: string) {
    await this.page.getByRole('radio', { name: new RegExp(name) }).check({ force: true });
    await this.recordTypeNextButton.click();
  }

  // Type/Case Reason/Reason for Request/etc. all render as standard Lightning
  // comboboxes, and a couple of values (e.g. "Missing Materials") appear on
  // more than one of those fields' option lists. A bare
  // `lightning-base-combobox-item[data-value=...]` selector would therefore
  // match more than one element (strict-mode violation) since a closed
  // combobox's listbox stays in the DOM. Scoping the click to the trigger's
  // own aria-controls listbox avoids that collision.
  // Confirmed live (two distinct failure modes, both needing a full
  // close-and-reopen rather than just waiting longer on the same open
  // dropdown):
  //  1. A Type-dependent field (e.g. Case Reason right after Type changes)
  //     can open with its listbox mounted but genuinely empty.
  //  2. Even an always-populated field like Type can open normally, show the
  //     target option, and still have the click on it silently not register
  //     - the dropdown closes but the combobox's displayed value never
  //     actually changes, as if the click landed a beat before Salesforce's
  //     own handler was ready for it.
  // So every attempt here re-opens from scratch and verifies the combobox's
  // displayed text actually updated to `value` before calling it done,
  // rather than trusting that a visible option + a click means it was
  // selected.
  async selectPicklist(label: string, value: string) {
    const combobox = this.page.getByRole('combobox', { name: label, exact: true });

    for (let attempt = 0; attempt < 5; attempt++) {
      await combobox.click();
      // The dropdown panel's options render asynchronously after the click
      // (a Lightning open animation) - reading aria-controls and clicking an
      // option immediately after can grab a listbox that hasn't finished
      // rendering yet. Same hard-pause pattern already proven for the "Edit
      // Dependencies" dialog comboboxes in advanceCaseThroughStatusPath and
      // for the async lookup listbox in selectLookup() below.
      await this.page.waitForTimeout(1000);

      const listboxId = await combobox.getAttribute('aria-controls');
      const option = this.page.locator(`#${listboxId} lightning-base-combobox-item[data-value="${value}"]`);

      const appeared = await option
        .waitFor({ state: 'visible', timeout: 5000 })
        .then(() => true)
        .catch(() => false);

      if (appeared) {
        await option.click();
        await this.page.waitForTimeout(300);
        const selected = (await combobox.innerText()).trim();
        if (selected === value) return;
      }

      // Either the option never appeared or the click on it didn't actually
      // register - closing (Escape, since the combobox may or may not still
      // be open depending on which of those two happened) and starting the
      // next attempt fresh is what recovers both cases.
      await this.page.keyboard.press('Escape').catch(() => {});
      await this.page.waitForTimeout(300);
    }

    throw new Error(`Could not select "${value}" on the "${label}" picklist after 5 attempts.`);
  }

  // Reads a picklist's currently displayed value (its trigger's visible
  // text).
  async getPicklistValue(label: string): Promise<string> {
    const combobox = this.page.getByRole('combobox', { name: label, exact: true });
    return (await combobox.innerText()).trim();
  }

  // Clicks the "Cases" nav link, opening the overflow "Show Navigation Menu"
  // first if Cases isn't already a direct tab (the case on sptest - see
  // navMenuButton above). That dropdown renders its items as role=menuitem
  // (confirmed live, 2026-10-26), not role=link like the direct tab, so the
  // fallback has to click a different locator rather than just re-trying
  // casesTab.
  async openCasesTab() {
    const directlyVisible = await this.casesTab
      .waitFor({ state: 'visible', timeout: 3000 })
      .then(() => true)
      .catch(() => false);

    if (directlyVisible) {
      await this.casesTab.click();
      return;
    }

    await this.navMenuButton.click();
    const casesMenuItem = this.page.getByRole('menuitem', { name: 'Cases', exact: true });
    await casesMenuItem.waitFor({ state: 'visible', timeout: 5000 });
    await casesMenuItem.click();
  }

  // Unlike the static picklists above, a lookup field (e.g. "Account Name")
  // populates its listbox asynchronously from the typed search text, so the
  // matching option has to be waited for rather than clicked immediately.
  // Still scoped to the input's own aria-controls listbox to avoid matching
  // a stale listbox left over from a previous search.
  async selectLookup(label: string, searchText: string, optionText: string) {
    const combobox = this.page.getByRole('combobox', { name: label, exact: true });
    await combobox.click();
    await combobox.fill(searchText);
    const listboxId = await combobox.getAttribute('aria-controls');
    const option = this.page.locator(`#${listboxId}`).getByText(optionText, { exact: true });
    await option.waitFor({ state: 'visible', timeout: 10000 });
    await option.click();
  }

  // Opens the Case Details panel's inline edit mode (via whichever "Edit X"
  // button is passed in - they all land on the same shared form) and swaps
  // the Owner lookup to a new User or Queue, switching the "Choose an
  // object" type selector first since it stays scoped to whatever type the
  // current Owner already is. Leaves the edit form open on the caller's Save
  // click so the caller can assert the save actually went through.
  async changeCaseOwner(ownerType: 'User' | 'Queue', searchText: string, optionText: string) {
    await this.editCaseOwnerButton.click();
    await this.page.waitForTimeout(1500);

    if (await this.clearCaseOwnerButton.count()) {
      await this.clearCaseOwnerButton.click();
      await this.page.waitForTimeout(1000);
    }

    await this.ownerObjectTypeCombobox.click();
    await this.page.waitForTimeout(1000);
    await this.page.getByRole('option', { name: ownerType, exact: true }).click();
    await this.page.waitForTimeout(1000);

    await this.caseOwnerEditCombobox.click();
    await this.caseOwnerEditCombobox.fill(searchText);
    await this.page.waitForTimeout(1500);
    // Exact match matters here - a non-exact "contains" match also catches
    // the listbox's own "Show more results for ..." option, which sorts
    // ahead of the real match and opens an Advanced Search dialog instead of
    // picking the Owner directly (confirmed live).
    await this.page.getByRole('option', { name: optionText, exact: true }).click();

    await this.caseDetailsSaveButton.click();
  }

  // Opens the Case Details panel's inline edit mode via "Edit Priority" and
  // picks a new Priority value, leaving the Save click to the caller.
  async changeCasePriority(priority: string) {
    await this.editPriorityButton.click();
    await this.page.waitForTimeout(1500);

    await this.priorityEditCombobox.click();
    await this.page.waitForTimeout(1000);
    await this.page.getByRole('option', { name: priority, exact: true }).click();

    await this.caseDetailsSaveButton.click();
  }
}
