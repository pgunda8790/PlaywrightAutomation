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