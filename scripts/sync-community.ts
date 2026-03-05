import { parse } from 'csv-parse';
import { createObjectCsvWriter } from 'csv-writer';
import fs from 'fs';
import path from 'path';

import { fileURLToPath } from 'url';

// Constants
const MAX_ITEMS_TO_SYNC = 500; // For testing purposes

// ES module equivalent for __dirname
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CSV_FILE_PATH = path.resolve(__dirname, '../discord-communities.csv');
const API_ENDPOINT = 'http://localhost:3001/v1/intuition/';
const API_KEY = '123';

/**
 * Interface representing the structure of our CSV row.
 */
interface CommunityRow {
  communityId: string;
  communityName: string;
  totalMembersChecked: string;
  memberWithRoleCount: string;
  memberWithRoleCountFromDiscord: string;
  verifiedMembersCount: string;
  consumedPercentage: string;
  currentPlan: string;
  tpcCount: string;
  totalIgnoredDueToLimits: string;
  totalScheduledForVerification: string;
  maxAllowedVerifiedMembers: string;
  icon_url: string;
  splash_url: string;
  description: string;
  discord_status: string;
  timestamp: string;
  // New columns to be added
  intuition_sync_response_raw?: string;
  thingAtomId?: string;
  [key: string]: any; // Catch-all for extra columns
}

async function syncToIntuition(row: CommunityRow): Promise<{ rawResponse: string; thingAtomId?: string }> {
  const payload = {
    thing: {
      name: row.communityName,
      description: row.description || '',
      image: row.icon_url || '',
    },
  };

  try {
    console.log(`\nSyncing community: ${row.communityName} (${row.communityId})`);
    
    const response = await fetch(API_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': API_KEY,
      },
      body: JSON.stringify(payload),
    });

    const textResponse = await response.text();
    let jsonResponse: any = null;
    let thingAtomId = '';

    try {
      jsonResponse = JSON.parse(textResponse);
      thingAtomId = jsonResponse.thingAtomId || '';
      console.log(`Status: ${response.status} - Success: ${jsonResponse.success}`);
    } catch (e) {
      console.log(`Status: ${response.status} - Failed to parse JSON response`);
    }

    return {
      rawResponse: textResponse,
      thingAtomId: thingAtomId,
    };
  } catch (error: any) {
    console.error(`Error syncing ${row.communityName}:`, error.message);
    return {
      rawResponse: JSON.stringify({ error: error.message }),
    };
  }
}

async function main() {
  console.log(`Starting sync process from CSV: ${CSV_FILE_PATH}`);
  console.log(`MAX_ITEMS_TO_SYNC is set to: ${MAX_ITEMS_TO_SYNC}\n`);

  const results: CommunityRow[] = [];
  const modifiedRows: CommunityRow[] = [];
  let headerColumns: Set<string> = new Set();
  
  // 1. Read and parse the CSV
  const parser = fs.createReadStream(CSV_FILE_PATH).pipe(
    parse({
      columns: true, // Treat first row as headers
      skip_empty_lines: true,
      trim: true,
    })
  );

  for await (const row of parser) {
    if (Object.keys(row).length > 0) {
        // Collect all headers dynamically in case they vary slightly or we append new ones
        Object.keys(row).forEach(k => headerColumns.add(k));
        results.push(row as CommunityRow);
    }
  }

  console.log(`Successfully parsed ${results.length} rows from CSV.`);

  // 2. Iterate through records and sync
  let syncCount = 0;
  let skipCount = 0;
  for (let i = 0; i < results.length; i++) {
    const row = results[i]!;

    // If it already has a thingAtomId, it's already synced, so we skip it.
    if (row.thingAtomId && row.thingAtomId.trim() !== '') {
        skipCount++;
    } else {
        // We only want to process records up to the MAX_ITEMS_TO_SYNC limit
        if (syncCount < MAX_ITEMS_TO_SYNC) {
            const syncResult = await syncToIntuition(row);
            
            // Update the row object
            row.intuition_sync_response_raw = syncResult.rawResponse;
            row.thingAtomId = syncResult.thingAtomId || '';
            
            if (row.thingAtomId && row.thingAtomId.trim() !== '') {
                syncCount++;
            }
        } else {
             // If we've reached the limit, we still want to keep the rows for rewriting the CSV
             // Ensure the new properties exist to prevent undefined issues when writing
             if (row.intuition_sync_response_raw === undefined) row.intuition_sync_response_raw = '';
             if (row.thingAtomId === undefined) row.thingAtomId = '';
        }
    }
    
    modifiedRows.push(row);
  }

  if (skipCount > 0) {
      console.log(`\nSkipped ${skipCount} communities that were already synced (had existing thingAtomId).`);
  }
  console.log(`Finished sync loop. Processed ${syncCount} new items.`);

  // 3. Write back to CSV
  // Ensure our new columns are incorporated into the header set
  headerColumns.add('intuition_sync_response_raw');
  headerColumns.add('thingAtomId');

  // Convert Set to the format expected by csv-writer (array of objects {id, title})
  const csvHeaders = Array.from(headerColumns).map(col => ({ id: col, title: col }));

  const csvWriter = createObjectCsvWriter({
    path: CSV_FILE_PATH,
    header: csvHeaders,
    alwaysQuote: true, // Wrap stringified JSON in quotes so commas don't break the CSV
  });

  console.log(`Writing updated data back to ${CSV_FILE_PATH}...`);
  await csvWriter.writeRecords(modifiedRows);
  console.log('CSV update complete.');
}

main().catch(console.error);
