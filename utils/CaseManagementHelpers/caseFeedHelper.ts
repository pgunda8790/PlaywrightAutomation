import { Page, expect, test } from '@playwright/test';
import { NewCasePage } from '../../pages/caseManagement/newCasePage';

// Parses the Feed panel's "N Chatter Feed Items" live-region text into a
// plain count - the only place this exact string format is relied on.
function parseFeedItemCount(text: string): number {
  const match = text.match(/(\d+)\s+Chatter Feed Items?/);
  if (!match) throw new Error(`Could not parse a Chatter Feed Item count out of: "${text}"`);
  return Number(match[1]);
}

// Confirms a new entry landed in the Case's Feed (the "All Updates" tab,
// selected by default) since the last check - used right after Case
// creation and again after every Status path transition, so each of those
// actions is proven to actually get logged rather than just assuming it
// based on how the feature is supposed to work. Deliberately checks the
// item *count* rather than matching specific post text (e.g. "Case status
// updated") - Salesforce encodes the field-level old/new values of a Status
// change as internal picklist-index codes rather than their labels, so the
// count is the one stable, label-independent signal that a log was
// triggered. Clicks "Refresh this feed" first since the live feed doesn't
// always pick up a just-made change on its own.
export async function verifyFeedLogTriggered(page: Page, previousCount: number, context: string): Promise<number> {
  const casePage = new NewCasePage(page);
  let newCount = previousCount;

  await test.step(`Verify a Feed entry was logged for: ${context}`, async () => {
    await expect(async () => {
      await casePage.refreshFeedButton.click();
      const text = (await casePage.feedItemCountStatus.innerText()).trim();
      newCount = parseFeedItemCount(text);
      expect(newCount, `Feed item count did not increase after: ${context}`).toBeGreaterThan(previousCount);
    }).toPass({ timeout: 20000 });

    console.log(`Feed now has ${newCount} Chatter Feed Item(s) logged after: ${context}.`);
  });

  return newCount;
}

// Confirms the Feed's newest post actually displays the Status field change
// (e.g. "Status: On Hold to Pending Resolution"), not just that *some* new
// post landed - only meaningful right after a Status path transition (the
// post a plain Case-creation check (verifyFeedLogTriggered) looks at isn't
// a Status change at all, so this isn't used there). The newest item in the
// feed's newest-first list renders already expanded - confirmed live - so
// its detail line is visible immediately, with no expand click needed
// (older posts below it render collapsed instead).
export async function verifyStatusChangeVisibleInFeed(page: Page, stageName: string): Promise<void> {
  const casePage = new NewCasePage(page);

  await test.step(`Verify the Feed shows the Status change to "${stageName}"`, async () => {
    // Matched by role, not a 'ul li article' CSS selector - Salesforce
    // renders the Feed's list/listitem/article structure as ARIA roles on
    // plain <div>s here, not real <ul>/<li>/<article> tags, so a tag-based
    // CSS selector silently matches nothing and just hangs.
    const topArticle = casePage.feedRegion.getByRole('article').first();

    // Closing the Case renders its post differently from every other stage
    // - confirmed live: it shows a plain "Case closed" header with no
    // "Status: ... to Closed" field-change line underneath at all, unlike
    // In Progress/On Hold/Pending Resolution, which all get that line. So
    // Closed is matched on the article's own header text instead.
    const targetLine =
      stageName === 'Closed'
        ? topArticle.getByText(/Case closed/i)
        : // The visible "Status:" label's colon is CSS-generated content
          // (::after) - confirmed live via a plain innerText() read, which
          // showed "StatusNew to In Progress" with no colon and no space at
          // all between the label and the value, even though the
          // *accessible name* (what an ariaSnapshot or a role-based name
          // match sees) does include it. A text-based locator sees real DOM
          // text, not the accessible name, so this matches on 'Status' with
          // no colon, against the listitem wrapping both the label and the
          // "<old> to <new>" value.
          topArticle.getByRole('listitem').filter({ hasText: 'Status' });
    const expectedText = stageName === 'Closed' ? 'Case closed' : stageName;

    // The item count can tick up (confirmed by verifyFeedLogTriggered)
    // before this post's own detail line has actually rendered - observed
    // live as a several-second lag - so this retries with its own refresh
    // rather than trusting one fixed-timeout check. expect(locator)
    // .toContainText(...) is patched (Screenshothooks.ts) to scroll the
    // element to the center of the viewport before its screenshot - exactly
    // what puts this line in the capture clearly, once it does appear.
    await expect(async () => {
      await casePage.refreshFeedButton.click();
      await expect(targetLine).toContainText(expectedText, { timeout: 8000, ignoreCase: true });
    }).toPass({ timeout: 30000 });
  });

  // Scrolls back up to the Case Details Status field (the same centering
  // patch applies to this positive check too) so the next stage's action
  // button - near the top of the page, not down by the Feed - is back in
  // view before the Status path advances any further.
  await expect(casePage.caseDetailsStatusValue).toBeVisible({ timeout: 15000 });
}
