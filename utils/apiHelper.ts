// utils/apiHelper.ts
import { Page } from '@playwright/test';
import axios from 'axios';
import dotenv from 'dotenv';

dotenv.config();

const instanceUrl = process.env.OrgURL!;

export async function getAccessToken(page: Page): Promise<string> {
  const cookies = await page.context().cookies();
  const sid = cookies.find(c => c.name === 'sid');
  if (!sid?.value) throw new Error('Access token (sid cookie) not found. Are you logged in?');

  const accessToken = sid.value.includes('!')
    ? sid.value.split('!')[1]
    : sid.value;
  return accessToken;
}

export async function runSOQL(soqlQuery: string, accessToken: string): Promise<any[]> {
  let url: string | null = `${process.env.orgURL}/services/data/v59.0/query?q=${encodeURIComponent(soqlQuery)}`;
  const records: any[] = [];

  try {
    // Salesforce's Query resource paginates (batch size shrinks below the
    // usual 2000 when the query has subqueries, sometimes down to 1000) -
    // follow nextRecordsUrl until done=true so callers get every row, not
    // just the first page.
    while (url) {
      const response: { data: { records: any[]; done: boolean; nextRecordsUrl?: string } } = await axios.get(url, {
        headers: { Authorization: `Bearer ${accessToken}` }
      });

      records.push(...response.data.records);
      url = response.data.done
        ? null
        : `${process.env.orgURL}${response.data.nextRecordsUrl}`;
      console.log(`SOQL: fetched ${records.length} record(s) so far${url ? '...' : ' (done).'}`);
    }

    return records;
  } catch (error: any) {
    if (axios.isAxiosError(error) && error.response?.data) {
      console.error(`❌ SOQL query failed: ${soqlQuery}`);
      console.error(`❌ Salesforce error response: ${JSON.stringify(error.response.data)}`);
    }
    throw error;
  }
}

export async function updateRecord(objectApiName: string, recordId: string, fields: Record<string, any>, accessToken: string) {
  const url = `${process.env.orgURL}/services/data/v59.0/sobjects/${objectApiName}/${recordId}`;

  try {
    await axios.patch(url, fields, {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
  } catch (error: any) {
    if (axios.isAxiosError(error) && error.response?.data) {
      console.error(`❌ updateRecord failed for ${objectApiName}/${recordId}: ${JSON.stringify(fields)}`);
      console.error(`❌ Salesforce error response: ${JSON.stringify(error.response.data)}`);
    }
    throw error;
  }
}

export async function describeObject(objectApiName: string, accessToken: string) {
  const url = `${process.env.orgURL}/services/data/v59.0/sobjects/${objectApiName}/describe/`;

  try {
    const response = await axios.get(url, {
      headers: { Authorization: `Bearer ${accessToken}` }
    });

    return response.data;
  } catch (error: any) {
    if (axios.isAxiosError(error) && error.response?.data) {
      console.error(`❌ describeObject failed for ${objectApiName}`);
      console.error(`❌ Salesforce error response: ${JSON.stringify(error.response.data)}`);
    }
    throw error;
  }
}

export async function createRecord(objectApiName: string, fields: Record<string, any>, accessToken: string): Promise<string> {
  const url = `${process.env.orgURL}/services/data/v59.0/sobjects/${objectApiName}`;

  try {
    const response = await axios.post(url, fields, {
      headers: { Authorization: `Bearer ${accessToken}` }
    });

    return response.data.id;
  } catch (error: any) {
    if (axios.isAxiosError(error) && error.response?.data) {
      console.error(`❌ createRecord failed for ${objectApiName}: ${JSON.stringify(fields)}`);
      console.error(`❌ Salesforce error response: ${JSON.stringify(error.response.data)}`);
    }
    throw error;
  }
}

export async function deleteRecord(objectApiName: string, recordId: string, accessToken: string): Promise<void> {
  const url = `${process.env.orgURL}/services/data/v59.0/sobjects/${objectApiName}/${recordId}`;

  try {
    await axios.delete(url, {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
  } catch (error: any) {
    if (axios.isAxiosError(error) && error.response?.data) {
      console.error(`❌ deleteRecord failed for ${objectApiName}/${recordId}`);
      console.error(`❌ Salesforce error response: ${JSON.stringify(error.response.data)}`);
    }
    throw error;
  }
}

// --- Tooling API: executeAnonymous + debug log retrieval ---
// First use of the Tooling API anywhere in this suite (everything else is
// the plain REST sobjects/Query API) — needed for PAY-012, which calls a
// real Apex method (SummitEventsPaymentService.calculateFees) rather than
// going through any page. Confirmed live 2026-11-12 that this org's JWT
// connection has Tooling API access with no extra setup.

export async function runToolingQuery(soql: string, accessToken: string): Promise<any[]> {
  const url = `${process.env.orgURL}/services/data/v59.0/tooling/query?q=${encodeURIComponent(soql)}`;
  const response = await axios.get(url, { headers: { Authorization: `Bearer ${accessToken}` } });
  return response.data.records;
}

// Runs anonymous Apex and returns the raw executeAnonymous response
// (compiled/success/exceptionMessage — NOT the return value of whatever ran,
// which the Tooling API never surfaces directly). Pair with
// getLatestApexDebugLine to recover an actual return value via a
// System.debug(marker + ...) call inside anonymousBody.
export async function executeAnonymousApex(anonymousBody: string, accessToken: string): Promise<any> {
  const url = `${process.env.orgURL}/services/data/v59.0/tooling/executeAnonymous?anonymousBody=${encodeURIComponent(anonymousBody)}`;
  const response = await axios.get(url, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!response.data.success) {
    throw new Error(`executeAnonymous failed: ${response.data.exceptionMessage ?? response.data.compileProblem}`);
  }
  return response.data;
}

// executeAnonymous only logs anything if the running user has an ACTIVE
// TraceFlag (confirmed live 2026-11-12: with none, ApexLog stays completely
// empty even on a successful run). Idempotent — reuses an unexpired
// TraceFlag already covering this user instead of minting a new one every
// call; reuses any existing DebugLevel rather than creating a duplicate.
export async function ensureTraceFlagForCurrentUser(accessToken: string): Promise<void> {
  const userInfoRes = await axios.get(`${process.env.LoginURL}/services/oauth2/userinfo`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const userId = userInfoRes.data.user_id;

  const existing = await runToolingQuery(
    `SELECT Id, ExpirationDate FROM TraceFlag WHERE TracedEntityId = '${userId}' AND LogType = 'USER_DEBUG'`,
    accessToken
  );
  const stillValid = existing.find((tf: any) => new Date(tf.ExpirationDate).getTime() > Date.now() + 5 * 60 * 1000);
  if (stillValid) return;

  const debugLevels = await runToolingQuery(`SELECT Id FROM DebugLevel LIMIT 1`, accessToken);
  let debugLevelId: string;
  if (debugLevels.length > 0) {
    debugLevelId = debugLevels[0].Id;
  } else {
    const createDl = await axios.post(
      `${process.env.orgURL}/services/data/v59.0/tooling/sobjects/DebugLevel`,
      {
        DeveloperName: 'SummitAutomationDebug',
        MasterLabel: 'SummitAutomationDebug',
        ApexCode: 'DEBUG', ApexProfiling: 'NONE', Callout: 'NONE', Database: 'NONE',
        System: 'NONE', Validation: 'NONE', Visualforce: 'NONE', Workflow: 'NONE',
      },
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    debugLevelId = createDl.data.id;
  }

  const now = new Date();
  const expiration = new Date(now.getTime() + 2 * 60 * 60 * 1000);
  await axios.post(
    `${process.env.orgURL}/services/data/v59.0/tooling/sobjects/TraceFlag`,
    {
      TracedEntityId: userId,
      DebugLevelId: debugLevelId,
      LogType: 'USER_DEBUG',
      StartDate: now.toISOString(),
      ExpirationDate: expiration.toISOString(),
    },
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
}

// [PAY-017 / POSTREG-003] Generic field-name discovery via describeObject —
// added so a test can resolve an uncertain-but-real field's exact API name at
// RUN TIME instead of a spec file hardcoding a guessed one. Two call sites
// needed this: (1) Summit_Events_Appointments__c's own lookup back to
// Summit_Events_Registration__c (never queried anywhere in this suite before
// — Fee/Payment both use "Event_Registration__c" for the equivalent lookup,
// but nothing confirms the Appointments junction follows that same
// convention), and (2) whatever field actually backs the "Parking Pass" link
// named in UEP-2715's AC (no spec in this suite has ever queried it — only
// "Experience Cancel Link" and Experience_Registration_Link__c are
// previously confirmed). Returns null (never throws) when no match is found,
// so a caller can assert/skip on that explicitly rather than chase a
// confusing downstream SOQL "no such column" error.
export async function findLookupFieldApiName(
  objectApiName: string,
  referenceToObjectApiName: string,
  accessToken: string
): Promise<string | null> {
  const described = await describeObject(objectApiName, accessToken);
  const field = (described?.fields ?? []).find(
    (f: any) => f.type === 'reference' && (f.referenceTo ?? []).includes(referenceToObjectApiName)
  );
  return field ? field.name : null;
}

// Same idea as findLookupFieldApiName, but matched by (case-insensitive,
// substring) field LABEL instead of reference target — for a field whose
// underlying API name isn't guessable at all (e.g. a Status-style picklist
// that, elsewhere in this exact org, is never just "Status__c" — it's
// Event_Status__c/Active_Status__c/Payment_Status__c/Appointment_Type_Status__c,
// one differently-prefixed name per object). Returns the FIRST matching
// field — fine for a label distinctive enough to only match one field
// (confirmed case-by-case at each call site), not meant for a generic/common
// label likely to collide.
export async function findFieldApiNameByLabel(
  objectApiName: string,
  labelSubstring: string,
  accessToken: string
): Promise<string | null> {
  const described = await describeObject(objectApiName, accessToken);
  const needle = labelSubstring.toLowerCase();
  const field = (described?.fields ?? []).find((f: any) => (f.label ?? '').toLowerCase().includes(needle));
  return field ? field.name : null;
}

// Fetches the most recent ApexLog and returns the text after `marker` on its
// first matching USER_DEBUG line (the convention this suite uses:
// System.debug(marker + JSON.serialize(result)) inside the anonymousBody
// passed to executeAnonymousApex). Returns null if no such line is found —
// callers should treat that as "nothing to assert on" rather than guess.
export async function getLatestApexDebugLine(marker: string, accessToken: string): Promise<string | null> {
  const logs = await runToolingQuery(`SELECT Id FROM ApexLog ORDER BY StartTime DESC LIMIT 1`, accessToken);
  if (logs.length === 0) return null;

  const bodyRes = await axios.get(
    `${process.env.orgURL}/services/data/v59.0/tooling/sobjects/ApexLog/${logs[0].Id}/Body`,
    { headers: { Authorization: `Bearer ${accessToken}` }, responseType: 'text' }
  );
  const logBody: string = typeof bodyRes.data === 'string' ? bodyRes.data : JSON.stringify(bodyRes.data);
  // Matched on |USER_DEBUG| specifically — Execute Anonymous also echoes the
  // literal source line (which contains the same marker text verbatim as
  // part of the quoted System.debug(...) call), and a naive marker-only
  // search matches that echo instead of the real output line.
  const line = logBody.split('\n').find(l => l.includes('|USER_DEBUG|') && l.includes(marker));
  if (!line) return null;
  return line.slice(line.indexOf(marker) + marker.length);
}