import { getSheetsService } from './auth.js';
import { GOOGLE_SHEETS_SPREADSHEET_ID, GOOGLE_SHEETS_SHEET_NAME } from '../config.js';

/**
 * Fetch property details from Google Sheets
 * @param {string} idImmobile - The property ID to search for
 * @returns {Promise<Object|null>} Property details or null if not found
 */
export async function fetchPropertyDetails(idImmobile) {
    const spreadsheetId = GOOGLE_SHEETS_SPREADSHEET_ID;
    const sheetName = GOOGLE_SHEETS_SHEET_NAME;

    if (!spreadsheetId) {
        console.error('[GOOGLE SHEETS] Missing GOOGLE_SHEETS_SPREADSHEET_ID environment variable.');
        return null;
    }

    try {
        console.log(`[GOOGLE SHEETS] Fetching details for property ID: ${idImmobile} from Sheet ID: ${spreadsheetId}, Sheet Name: ${sheetName}`);
        const sheetsService = await getSheetsService();

        // Define the range to read - assuming data is in the first 8 columns (A-H) based on email_processor.py
        const range = `${sheetName}!A:H`;

        const response = await sheetsService.spreadsheets.values.get({
            spreadsheetId: spreadsheetId,
            range: range,
        });

        const rows = response.data.values;

        if (!rows || rows.length === 0) {
            console.log(`[GOOGLE SHEETS] No data found in sheet: ${sheetName}`);
            return null;
        }

        const header = rows[0];
        const dataRows = rows.slice(1);

        // Find column indices - case-insensitive matching for robustness
        const findIndex = (colName) => header.findIndex(h => h && h.trim().toLowerCase() === colName.toLowerCase());

        const idIndex = findIndex('Id');
        const offertaMinimaIndex = findIndex('Offerta minima');
        const indirizzoIndex = findIndex('Indirizzo');
        const civicoIndex = findIndex('Civico');
        const cittaIndex = findIndex('Città');
        const capIndex = findIndex('Cap');
        const tipologiaIndex = findIndex('Tipologia');

        if (idIndex === -1) {
             console.error(`[GOOGLE SHEETS] 'Id' column not found in header: ${JSON.stringify(header)}. Cannot perform lookup.`);
             return null;
        }
         // Warn if expected columns used for details are missing
         if (offertaMinimaIndex === -1) console.warn("[GOOGLE SHEETS] 'Offerta minima' column not found in header.");
         if (indirizzoIndex === -1) console.warn("[GOOGLE SHEETS] 'Indirizzo' column not found in header.");
         if (civicoIndex === -1) console.warn("[GOOGLE SHEETS] 'Civico' column not found in header.");
         if (cittaIndex === -1) console.warn("[GOOGLE SHEETS] 'Città' column not found in header.");
         if (capIndex === -1) console.warn("[GOOGLE SHEETS] 'Cap' column not found in header.");
         if (tipologiaIndex === -1) console.warn("[GOOGLE SHEETS] 'Tipologia' column not found in header.");

        for (const row of dataRows) {
            // Ensure row has enough columns and ID is not empty/null before comparing
             if (row.length > idIndex && row[idIndex] != null && row[idIndex] !== '' && row[idIndex].toString().trim() === idImmobile.toString().trim()) {
                console.log(`[GOOGLE SHEETS] Found match for ID ${idImmobile} at row index ${dataRows.indexOf(row) + 1} (Data row number)`); // +1 for 1-based data row index

                // Extract individual address components
                const address = indirizzoIndex !== -1 ? row[indirizzoIndex] || '' : '';
                const civico = civicoIndex !== -1 ? row[civicoIndex] || '' : '';
                const citta = cittaIndex !== -1 ? row[cittaIndex] || '' : '';
                const cap = capIndex !== -1 ? row[capIndex] || '' : '';

                const propertyDetails = {
                    idImmobile: row[idIndex],
                    offertaMinima: offertaMinimaIndex !== -1 ? (row[offertaMinimaIndex] || null) : null,
                    indirizzo: address.trim() || null,
                    civico: civico.trim() || null,
                    citta: citta.trim() || null,
                    cap: cap.trim() || null,
                    tipologia: tipologiaIndex !== -1 ? (row[tipologiaIndex] || null) : null,
                };

                console.log(`[GOOGLE SHEETS] Successfully retrieved property details:`, propertyDetails);
                return propertyDetails;
            }
        }

        console.log(`[GOOGLE SHEETS] No match found for property ID: ${idImmobile} in sheet ${sheetName}`);
        return null;

    } catch (error) {
        console.error(`[GOOGLE SHEETS] Error fetching property details for ID ${idImmobile}:`, error.message);
         if (error.response?.status === 403 || error.message.includes("permission denied")) {
             console.error("[GOOGLE SHEETS] Permission Denied. Ensure the service account (specified by GOOGLE_APPLICATION_CREDENTIALS) has viewer access to the Spreadsheet and the Google Sheets API is enabled in your GCP project.");
         } else if (error.response?.status === 404 || error.message.includes("Requested entity was not found")) {
             console.error(`[GOOGLE SHEETS] Spreadsheet or Sheet not found. Verify SPREADSHEET_ID ('${spreadsheetId}') and SHEET_NAME ('${sheetName}') are correct.`);
         } else if (error.message.includes("invalid_grant") || error.message.includes("Invalid Credentials")) {
            console.error("[GOOGLE SHEETS AUTH] Authentication failed. Check if the service account key file specified by GOOGLE_APPLICATION_CREDENTIALS is valid and hasn't been revoked.");
         }
         // Log stack for other errors
         if (!error.response) { // Log stack for non-API errors (e.g., auth setup)
            console.error(error.stack);
         }
        return null;
    }
} 