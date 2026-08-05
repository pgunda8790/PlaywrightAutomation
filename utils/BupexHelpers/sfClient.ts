
import { runSOQL } from '../apiHelper';
import { getSFAccessToken } from '../sfJwtAuth';

export type Rec = Record<string, unknown>;

/**
 * Runs a single SOQL query using the project's existing auth + query
 * helpers. Salesforce returns up to 2,000 records per query by default —
 * comfortably covers this suite's ~1,000-record scope in one batch, so no
 * queryMore/pagination loop is implemented here.
 */
export async function fetchRecords(query: string): Promise<Rec[]> {
  const accessToken = await getSFAccessToken();
  const records = await runSOQL(query, accessToken);

  if (Array.isArray(records)) return records as Rec[];
  if (records && Array.isArray((records as any).records)) return (records as any).records;
  if (records && Array.isArray((records as any).rows)) return (records as any).rows;

  throw new Error(
    'Unexpected runSOQL() return shape — expected an array, { records: [...] }, or { rows: [...] }.'
  );
}
