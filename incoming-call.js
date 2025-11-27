import WebSocket from "ws";
import Twilio from "twilio";
import xmlEscape from "xml-escape";
import fetch from "node-fetch";
import { openDataDb, closeDataDb, runData, getData as getDbRecord } from './dataDb.js';
import { getValidGoHighlevelToken } from './ghl/tokens.js';
import { getGHLContactDetails, fetchGHLCalendarSlots } from './ghl/api.js';
import { sendNonFatalSlackNotification } from './slack/notifications.js';
import { createRobustFetch } from './utils.js';
import {
  ELEVENLABS_API_KEY,
  INCOMING_ELEVENLABS_AGENT_ID,
  TWILIO_ACCOUNT_SID,
  TWILIO_AUTH_TOKEN,
  INCOMING_ROUTE_PREFIX,
  PUBLIC_URL,
  PORT,
  GOHIGHLEVEL_LOCATION_ID,
  ITALIAN_TIMEZONE,
  GOHIGHLEVEL_CALENDAR_ID
} from './config.js';

const CALL_STATUS = {
    INITIATED_TWILIO: 'initiated_twilio',
    ERROR_ELEVENLABS_URL_FETCH: 'error_elevenlabs_url_fetch',
    ERROR_TWIML_HANDLER: 'error_twiML_handler',
    MEDIA_STREAMING_ACTIVE: 'media_streaming_active',
    ELEVENLABS_CONNECTED: 'elevenlabs_connected',
    ELEVENLABS_CONVERSATION_STARTED: 'elevenlabs_conversation_started',
    TWILIO_WEBSOCKET_CLOSED: 'twilio_websocket_closed',
    TWILIO_WEBSOCKET_ERROR: 'twilio_websocket_error',
    TWILIO_COMPLETED: 'twilio_completed',
    TWILIO_FAILED: 'twilio_failed',
    TWILIO_CANCELED: 'twilio_canceled',
    TWILIO_BUSY: 'twilio_busy',
    TWILIO_NO_ANSWER: 'twilio_no-answer',
};

async function getSignedUrl() {
  console.log(`[ELEVENLABS] Requesting signed URL for agent ID: ${INCOMING_ELEVENLABS_AGENT_ID}`);
  const elevenlabsUrl = `https://api.elevenlabs.io/v1/convai/conversation/get_signed_url?agent_id=${INCOMING_ELEVENLABS_AGENT_ID}`;
  const robustFetch = createRobustFetch('[ELEVENLABS Incoming]');
  const response = await robustFetch(elevenlabsUrl, {
    method: "GET",
    headers: {
      "xi-api-key": ELEVENLABS_API_KEY,
      "Content-Type": "application/json"
    }
  });
  if (!response.ok) {
    const errorBody = await response.text();
    const errorMessage = `Failed to get signed URL from ElevenLabs API: ${response.status} ${response.statusText}. Agent ID: ${INCOMING_ELEVENLABS_AGENT_ID}. Response: ${errorBody}`;
    console.error('[ELEVENLABS] ' + errorMessage);
    sendNonFatalSlackNotification(
      "Incoming Call: ElevenLabs Get Signed URL API Error",
      `ElevenLabs API (incoming call flow) returned ${response.status} ${response.statusText} when requesting a signed URL for agent ${INCOMING_ELEVENLABS_AGENT_ID}.`,
      { status: response.status, statusText: response.statusText, agentId: INCOMING_ELEVENLABS_AGENT_ID, function: 'getSignedUrl (incoming-call.js)', responseBody: errorBody }
    );
    throw new Error(errorMessage);
  }
  console.log('[ELEVENLABS] Successfully received signed URL response');
  const data = await response.json();
  console.log('[ELEVENLABS] Returning signed URL for WebSocket connection');
  return data.signed_url;
}

// --- Database Helpers for incoming_calls table (simplified for Twilio-only flow) ---

// callSid in these functions now refers to Twilio's CallSid
async function getIncomingCallData(twilioCallSid) {
  let db;
  try {
    if (!twilioCallSid) {
      console.error('Twilio CallSid is required for getIncomingCallData');
      return null;
    }
    db = await openDataDb();
    const query = "SELECT * FROM incoming_calls WHERE callSid = ?";
    const row = await getDbRecord(db, query, [twilioCallSid]);
    if (!row) {
      return null;
    }
    return row;
  } catch (error) {
    console.error(`Error getting incoming call data for Twilio CallSid ${twilioCallSid} from SQLite:`, error);
    return null;
  } finally {
    if (db) await closeDataDb(db);
  }
}

async function setIncomingCallData(twilioCallSid, data) {
  let db;
  try {
    if (!twilioCallSid) {
      console.error('Twilio CallSid is required for setIncomingCallData');
      return;
    }
    if (!data || typeof data !== 'object') {
      console.error('Valid data object is required for setIncomingCallData');
      return;
    }

    db = await openDataDb();
    
    // Simplified columns: callSid IS the Twilio CallSid
    const columns = [
      'callSid', 'caller_number', 'callee_number', 'status', 'created_at',
      'signedUrl', 'signedUrlTimestamp', 'availableSlots', 'conversationId',
      'ghl_contact_id', 'ghl_full_name', 'ghl_email'
    ];

    const fields = [];
    const values = [];
    const placeholders = [];

    // Ensure callSid (Twilio's CallSid) is part of the data
    data.callSid = twilioCallSid;

    for (const col of columns) {
      if (data.hasOwnProperty(col)) {
        fields.push(col);
        values.push(data[col]);
        placeholders.push('?');
      }
    }
    
    if (fields.length === 0) {
        console.error('No valid fields to insert/update for setIncomingCallData', twilioCallSid);
        return;
    }

    const sql = `INSERT OR REPLACE INTO incoming_calls (${fields.join(', ')}) VALUES (${placeholders.join(', ')})`;
    await runData(db, sql, values);

  } catch (error) {
    console.error(`Error setting incoming call data for Twilio CallSid ${twilioCallSid} in SQLite:`, error);
    throw error;
  } finally {
    if (db) await closeDataDb(db);
  }
}

async function updateIncomingCallData(twilioCallSid, dataToUpdate) {
  let db;
  try {
    if (!twilioCallSid || !dataToUpdate || typeof dataToUpdate !== 'object' || Object.keys(dataToUpdate).length === 0) {
      console.error('Twilio CallSid and valid dataToUpdate object are required for updateIncomingCallData');
      return;
    }

    db = await openDataDb();
    const fields = [];
    const values = [];
    
    for (const key in dataToUpdate) {
      if (dataToUpdate.hasOwnProperty(key)) {
        fields.push(`${key} = ?`);
        values.push(dataToUpdate[key]);
      }
    }

    if (fields.length === 0) {
      console.error('No fields to update for Twilio CallSid:', twilioCallSid);
      return;
    }

    values.push(twilioCallSid); // For the WHERE clause
    const sql = `UPDATE incoming_calls SET ${fields.join(', ')} WHERE callSid = ?`;
    await runData(db, sql, values);
  } catch (error)
{
    console.error(`Error updating incoming call data for Twilio CallSid ${twilioCallSid} in SQLite:`, error);
    throw error;
  } finally {
    if (db) await closeDataDb(db);
  }
}

async function deleteIncomingCallData(twilioCallSid) {
  let db;
  try {
    if (!twilioCallSid) {
      console.error('Twilio CallSid required for deleteIncomingCallData');
      return;
    }
    db = await openDataDb();
    await runData(db, `DELETE FROM incoming_calls WHERE callSid = ?`, [twilioCallSid]);
  } catch (error) {
    console.error(`Error deleting incoming call data for Twilio CallSid ${twilioCallSid} from SQLite:`, error);
    throw error;
  } finally {
    if (db) await closeDataDb(db);
  }
}

// Helper function to get/create GHL contact by phone
async function getGHLContactByPhone(locationId, phoneNumber) {
  try {
    const accessToken = await getValidGoHighlevelToken(locationId);
    if (!accessToken) {
      return { success: false, error: "No valid GHL token available" };
    }

    // Search for existing contact by phone
    const searchUrl = `https://services.leadconnectorhq.com/contacts/search/duplicate`;
    const robustFetch = createRobustFetch('[GHL Contact Search]');
    const searchResponse = await robustFetch(searchUrl, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Version': '2021-07-28',
        'Accept': 'application/json',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        locationId: locationId,
        phone: phoneNumber
      })
    });

    if (searchResponse.ok) {
      const searchData = await searchResponse.json();
      if (searchData.contact) {
        return {
          success: true,
          contactId: searchData.contact.id,
          fullName: searchData.contact.fullName || `${searchData.contact.firstName || ''} ${searchData.contact.lastName || ''}`.trim(),
          email: searchData.contact.email
        };
      }
    }

    // If not found, create new contact
    const createUrl = `https://services.leadconnectorhq.com/contacts/`;
    const createResponse = await robustFetch(createUrl, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Version': '2021-07-28',
        'Accept': 'application/json',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        locationId: locationId,
        phone: phoneNumber,
        tags: ['inbound_ai']
      })
    });

    if (createResponse.ok) {
      const createData = await createResponse.json();
      return {
        success: true,
        contactId: createData.contact.id,
        fullName: createData.contact.fullName || '',
        email: createData.contact.email
      };
    } else {
      const errorText = await createResponse.text();
      let errorDetails = {};
      try {
        // Try to parse the error response as JSON for more details
        errorDetails = JSON.parse(errorText);
      } catch (e) {
        // Not a JSON error, we will use the raw text.
      }
      return { 
        success: false, 
        error: `Failed to create contact: ${errorDetails.message || errorText}`,
        details: errorDetails // Return the full details object
      };
    }
  } catch (error) {
    console.error('[GHL Contact] Error in getGHLContactByPhone:', error);
    return { success: false, error: error.message };
  }
}

// Helper function to ensure contact has a specific tag
async function ensureContactHasTag(locationId, contactId, tag) {
  try {
    const accessToken = await getValidGoHighlevelToken(locationId);
    if (!accessToken) {
      console.error('[GHL Tag] No valid token available');
      return false;
    }

    const url = `https://services.leadconnectorhq.com/contacts/${contactId}`;
    const robustFetch = createRobustFetch('[GHL Tag Update]');
    const response = await robustFetch(url, {
      method: 'PUT',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Version': '2021-07-28',
        'Accept': 'application/json',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        tags: [tag]
      })
    });

    return response.ok;
  } catch (error) {
    console.error('[GHL Tag] Error ensuring contact has tag:', error);
    return false;
  }
}

// ---------------------------------------------------------------------------
// REFACTORED HELPER FUNCTIONS for IncomingCall
// ---------------------------------------------------------------------------

async function fetchAndFormatGhlSlots(twilioCallSid, callerNumber, calledNumber) {
    let availableSlotsString = "Slot information could not be retrieved at this time.";
    let slotsCount = 0;

    try {
        const goHighLevelToken = await getValidGoHighlevelToken(GOHIGHLEVEL_LOCATION_ID);
        if (!goHighLevelToken) {
            const errorMessage = `No GoHighLevel tokens found for location ${GOHIGHLEVEL_LOCATION_ID}. Cannot fetch calendar slots or process calls for ${callerNumber}.`;
            console.error(`[INBOUND CALL] ${errorMessage}`);
            sendNonFatalSlackNotification(
                'GoHighLevel Token Missing - Inbound Call Blocked',
                errorMessage,
                { callerNumber, calledNumber, locationId: GOHIGHLEVEL_LOCATION_ID }
            );
            return { availableSlotsString, slotsCount };
        }

        if (!GOHIGHLEVEL_CALENDAR_ID) {
            console.error("[GHL] CALENDAR_ID not set, cannot fetch GHL slots.");
            availableSlotsString = "Calendar ID not configured for slot checking.";
            return { availableSlotsString, slotsCount };
        }

        const now = new Date();
        const startDate = new Date(now);
        startDate.setDate(startDate.getDate() + 1);
        startDate.setHours(8, 30, 0, 0);
        const endDate = new Date(startDate);
        endDate.setDate(startDate.getDate() + 21);
        endDate.setHours(21, 30, 0, 0);

        console.log(`[GHL] Fetching slots for calendar ${GOHIGHLEVEL_CALENDAR_ID} from ${startDate.toISOString()} to ${endDate.toISOString()} for inbound call.`);
        const allSlots = await fetchGHLCalendarSlots(GOHIGHLEVEL_LOCATION_ID, GOHIGHLEVEL_CALENDAR_ID, startDate.toISOString(), endDate.toISOString());

        if (allSlots && Array.isArray(allSlots) && allSlots.length > 0) {
            const groupedSlots = {};
            let totalSlotsCount = 0;
            allSlots.forEach(slotObj => {
                try {
                    const isoString = slotObj.datetime || slotObj;
                    const dateObj = new Date(isoString);
                    if (isNaN(dateObj.getTime())) {
                        console.warn(`[GHL] Invalid date string encountered in GHL slots: ${isoString}`);
                        return;
                    }
                    totalSlotsCount++;
                    const italianDateKey = dateObj.toLocaleDateString('en-CA', { timeZone: ITALIAN_TIMEZONE });
                    const timePart = dateObj.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit', timeZone: ITALIAN_TIMEZONE });
                    if (!groupedSlots[italianDateKey]) {
                        const datePartStr = dateObj.toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: ITALIAN_TIMEZONE }).replace(/\//g, '-');
                        let weekdayStr = dateObj.toLocaleDateString('it-IT', { weekday: 'short', timeZone: ITALIAN_TIMEZONE });
                        weekdayStr = weekdayStr.charAt(0).toUpperCase() + weekdayStr.slice(1).replace('.', '');
                        groupedSlots[italianDateKey] = { header: `${weekdayStr} ${datePartStr}`, times: [] };
                    }
                    groupedSlots[italianDateKey].times.push(timePart);
                } catch (parseError) {
                    console.warn(`[GHL] Error parsing date string from GHL slots: ${slotObj}`, parseError);
                }
            });
            const sortedDateKeys = Object.keys(groupedSlots).sort();
            const formattedLines = sortedDateKeys.map(dateKey => {
                const group = groupedSlots[dateKey];
                group.times.sort((a, b) => a.localeCompare(b));
                return `${group.header}: ${group.times.join(', ')}`;
            });

            if (totalSlotsCount > 0) {
                availableSlotsString = formattedLines.join('\n');
                slotsCount = totalSlotsCount;
                console.log(`[GHL] Formatted GHL slots (${totalSlotsCount} total):\n${availableSlotsString}`);
            } else {
                availableSlotsString = "Nessuno slot disponibile nell'intervallo richiesto (dopo elaborazione).";
                console.log("[GHL] No valid slots found after processing the received array.");
            }
        } else if (allSlots === null) {
            availableSlotsString = "Errore nel recupero degli slot GHL.";
            console.error("[GHL] Slot fetching returned null, indicating a fetch error.");
        } else {
            availableSlotsString = "Nessuno slot disponibile nell'intervallo richiesto (vuoto o non valido).";
            console.log("[GHL] No slots returned (array is empty) or data is not an array.");
        }

        if (slotsCount === 0) {
            sendNonFatalSlackNotification(
                "Incoming Call: No GHL Slots Available",
                `[GHL Slots Fetch ${twilioCallSid}] The direct GHL slot fetch returned 0 available slots. The call will proceed, and the AI will inform the user.`,
                { twilioCallSid, callerNumber, calledNumber, locationId: GOHIGHLEVEL_LOCATION_ID }
            );
        }
    } catch (internalFetchError) {
        console.error(`[INBOUND CALL] Exception during GHL slot fetch:`, internalFetchError);
        sendNonFatalSlackNotification(
            "Incoming Call: GHL Slots Fetch Exception (Direct)",
            `[INBOUND CALL] Exception during direct GHL slot fetch. Error: ${internalFetchError.message}`,
            { twilioCallSid, callerNumber, calledNumber, locationId: GOHIGHLEVEL_LOCATION_ID, error: internalFetchError.stack }
        );
    }
    return { availableSlotsString, slotsCount };
}

async function findOrCreateGhlContactForIncomingCall(twilioCallSid, callerNumber) {
    const GHL_INBOUND_CALL_TAG = "inbound_ai";
    if (!GOHIGHLEVEL_LOCATION_ID) {
        console.warn(`[TWILIO INBOUND ${twilioCallSid}] GOHIGHLEVEL_LOCATION_ID not configured. Cannot check/create GHL contact.`);
        return { ghlContactId: null, ghlContactFullName: null, ghlContactEmail: null };
    }

    try {
        console.log(`[TWILIO INBOUND ${twilioCallSid}] Checking/Creating GHL contact with phone: ${callerNumber}`);
        const contactResult = await getGHLContactByPhone(GOHIGHLEVEL_LOCATION_ID, callerNumber);

        if (contactResult.success && contactResult.contactId) {
            await ensureContactHasTag(GOHIGHLEVEL_LOCATION_ID, contactResult.contactId, GHL_INBOUND_CALL_TAG);
            return {
                ghlContactId: contactResult.contactId,
                ghlContactFullName: contactResult.fullName,
                ghlContactEmail: contactResult.email
            };
        }

        // Handle the specific "duplicate contact" case from GHL
        if (contactResult.details?.message === "This location does not allow duplicated contacts." && contactResult.details?.meta?.contactId) {
            const ghlContactId = contactResult.details.meta.contactId;
            console.warn(`[TWILIO INBOUND ${twilioCallSid}] GHL indicated duplicate contact. Using existing contactId from error: ${ghlContactId}. Fetching details...`);
            
            const existingContactDetails = await getGHLContactDetails(GOHIGHLEVEL_LOCATION_ID, ghlContactId);
            if (existingContactDetails) {
                await ensureContactHasTag(GOHIGHLEVEL_LOCATION_ID, ghlContactId, GHL_INBOUND_CALL_TAG);
                return {
                    ghlContactId: ghlContactId,
                    ghlContactFullName: existingContactDetails.fullName,
                    ghlContactEmail: existingContactDetails.email
                };
            } else {
                console.error(`[TWILIO INBOUND ${twilioCallSid}] Failed to fetch details for GHL contact ${ghlContactId} that was identified as a duplicate.`);
            }
        } else {
            console.error(`[TWILIO INBOUND ${twilioCallSid}] Failed to get or create GHL contact for ${callerNumber}. Reason: ${contactResult.error}`, contactResult.details || '');
        }

    } catch (contactProcessingError) {
        console.error(`[TWILIO INBOUND ${twilioCallSid}] Error processing GHL contact (lookup/create/tag):`, contactProcessingError);
        sendNonFatalSlackNotification(
            "Incoming Call: GHL Contact Processing Error",
            `[TWILIO INBOUND ${twilioCallSid}] Error processing GHL contact for ${callerNumber}. Error: ${contactProcessingError.message}`,
            { twilioCallSid, callerNumber, locationId: GOHIGHLEVEL_LOCATION_ID, error: contactProcessingError.stack }
        );
    }

    return { ghlContactId: null, ghlContactFullName: null, ghlContactEmail: null };
}

// ---------------------------------------------------------------------------
// MAIN INBOUND CALL HANDLING FUNCTION
// ---------------------------------------------------------------------------
export function IncomingCall(fastify) {
  const requiredEnvVars = {
    ELEVENLABS_API_KEY, INCOMING_ELEVENLABS_AGENT_ID,
    TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN,
    INCOMING_ROUTE_PREFIX, PUBLIC_URL, PORT,
    GOHIGHLEVEL_LOCATION_ID
  };

  for (const [key, value] of Object.entries(requiredEnvVars)) {
    if (!value) {
      console.error(`Missing required environment variable for inbound calls: ${key}`);
      throw new Error(`Missing required environment variable for inbound calls: ${key}`);
    }
  }
  
  console.log("Inbound Call System Initializing (Twilio Direct Flow). Key ENV VARS Loaded.");
  console.log("PUBLIC_URL:", PUBLIC_URL);
  console.log("INCOMING_ROUTE_PREFIX:", INCOMING_ROUTE_PREFIX);
  console.log("PORT:", PORT);
  console.log("GOHIGHLEVEL_LOCATION_ID FOR INBOUND:", GOHIGHLEVEL_LOCATION_ID);

  // ---------------------------------------------------------------------------
  // 1. HTTP ENDPOINT FOR TWILIO TO REQUEST TwiML (Primary entry point for incoming calls)
  // This endpoint is called when a call hits your Twilio number.
  // It fetches GHL slots, ElevenLabs URL, stores data, and provides TwiML for media streaming.
  // ---------------------------------------------------------------------------
  fastify.post(`${INCOMING_ROUTE_PREFIX}/twilio-twiML-handler`, async (request, reply) => {
    const twilioCallSid = request.body.CallSid;
    const callerNumber = request.body.From;
    const calledNumber = request.body.To;

    console.log(`[TWILIO INBOUND ${twilioCallSid}] Received TwiML request. Caller: ${callerNumber}, Called: ${calledNumber}, Location: ${GOHIGHLEVEL_LOCATION_ID}`);

    if (!twilioCallSid || !callerNumber || !calledNumber) {
      console.error(`[TWILIO INBOUND ${twilioCallSid}] Missing CallSid, From, or To in request. Body:`, request.body);
      const twimlError = new Twilio.twiml.VoiceResponse();
      twimlError.say("We are currently unable to process your call due to missing information.");
      twimlError.hangup();
      return reply.type("text/xml").send(twimlError.toString());
    }

    try {
      // Step 1: Fetch GHL Slots using the refactored helper
      const { availableSlotsString } = await fetchAndFormatGhlSlots(twilioCallSid, callerNumber, calledNumber);

      // Step 2: Check for existing GHL Contact or create a new one
      const { ghlContactId, ghlContactFullName, ghlContactEmail } = await findOrCreateGhlContactForIncomingCall(twilioCallSid, callerNumber);

      // CRITICAL: Ensure we have a contact ID before proceeding with the call.
      if (!ghlContactId) {
        console.error(`[TWILIO INBOUND ${twilioCallSid}] CRITICAL: Failed to obtain GHL contact ID for caller ${callerNumber}. The most likely cause is an invalid GHL token or API issue. Call cannot proceed.`);
        const twimlError = new Twilio.twiml.VoiceResponse();
        twimlError.say({ voice: 'alice', language: 'it-IT' }, "Ci scusiamo, ma non siamo riusciti a identificare il suo contatto nel nostro sistema. Impossibile procedere.");
        twimlError.hangup();
        sendNonFatalSlackNotification(
          "Incoming Call: GHL Contact ID Fail",
          `[TWILIO INBOUND ${twilioCallSid}] Critically failed to get or create a GHL contact ID for caller ${callerNumber}. Call was terminated.`,
          { twilioCallSid, callerNumber, locationId: GOHIGHLEVEL_LOCATION_ID }
        );
        return reply.type("text/xml").send(twimlError.toString());
      }
      
      // Step 3: Get ElevenLabs Signed URL
      let elevenLabsSignedUrl;
      try {
        elevenLabsSignedUrl = await getSignedUrl();
        console.log(`[TWILIO INBOUND ${twilioCallSid}] Obtained ElevenLabs signed URL.`);
      } catch (elevenLabsError) {
        console.error(`[TWILIO INBOUND ${twilioCallSid}] Failed to get ElevenLabs signed URL:`, elevenLabsError);
        const twimlError = new Twilio.twiml.VoiceResponse();
        twimlError.say("There was an issue preparing our AI voice service. Please try again later.");
        twimlError.hangup();
        sendNonFatalSlackNotification(
          "Incoming Call: ElevenLabs Signed URL Critical Fail",
          `[TWILIO INBOUND ${twilioCallSid}] Critically failed to get ElevenLabs signed URL. Error: ${elevenLabsError.message}. Call cannot proceed with AI.`,
          { twilioCallSid, callerNumber, error: elevenLabsError.stack }
        );
        await updateIncomingCallData(twilioCallSid, { status: CALL_STATUS.ERROR_ELEVENLABS_URL_FETCH });
        return reply.type("text/xml").send(twimlError.toString());
      }

      // Step 4: Store initial call data in SQLite
      const callDataToStore = {
        caller_number: callerNumber,
        callee_number: calledNumber,
        status: CALL_STATUS.INITIATED_TWILIO,
        created_at: new Date().toISOString(),
        signedUrl: elevenLabsSignedUrl,
        signedUrlTimestamp: new Date().toISOString(),
        availableSlots: availableSlotsString,
        ghl_contact_id: ghlContactId,
        ghl_full_name: ghlContactFullName,
        ghl_email: ghlContactEmail,
      };
      
      try {
        await setIncomingCallData(twilioCallSid, callDataToStore);
        console.log(`[TWILIO INBOUND ${twilioCallSid}] Initial call data stored in SQLite.`);
      } catch (dbError) {
        console.error(`[TWILIO INBOUND ${twilioCallSid}] SQLite error storing initial call data:`, dbError);
        const twimlError = new Twilio.twiml.VoiceResponse();
        twimlError.say("An internal error occurred while setting up your call. Please try again.");
        twimlError.hangup();
        sendNonFatalSlackNotification(
          "Incoming Call: SQLite Initial Store Fail",
          `[TWILIO INBOUND ${twilioCallSid}] SQLite error storing initial call data. Error: ${dbError.message}. Call setup failed.`,
          { twilioCallSid, callerNumber, callDataToStore, error: dbError.stack }
        );
        return reply.type("text/xml").send(twimlError.toString());
      }
      
      // Step 5: Respond with TwiML to connect to WebSocket media stream
      const twiml = new Twilio.twiml.VoiceResponse();
      const connect = twiml.connect();
      const streamUrl = `wss://${PUBLIC_URL.replace(/^https?:\/\//, '')}${INCOMING_ROUTE_PREFIX}/inbound-media-stream`;
      
      console.log(`[TWILIO INBOUND ${twilioCallSid}] Instructing Twilio to connect to WebSocket: ${streamUrl}`);
      const stream = connect.stream({ url: streamUrl });

      // Pass twilioCallSid to the WebSocket stream, so it knows which call it's handling
      stream.parameter({ name: 'twilioCallSid', value: xmlEscape(twilioCallSid) }); 

      reply.type("text/xml").send(twiml.toString());
      console.log(`[TWILIO INBOUND ${twilioCallSid}] TwiML response sent to Twilio to connect media stream.`);

    } catch (error) {
      console.error(`[TWILIO INBOUND ${twilioCallSid || 'UnknownSid'}] Error in /twilio-twiML-handler:`, error);
      const twimlError = new Twilio.twiml.VoiceResponse();
      twimlError.say("We are currently unable to connect your call due to an internal error. Please try again later.");
      twimlError.hangup();
      sendNonFatalSlackNotification(
        "Incoming Call: TwiML Handler General Error",
        `[TWILIO INBOUND ${twilioCallSid || 'UnknownSid'}] General error in /twilio-twiML-handler. Error: ${error.message}`,
        { twilioCallSid: twilioCallSid || 'N/A', callerNumber: callerNumber || 'N/A', calledNumber: calledNumber || 'N/A', requestBody: request.body, error: error.stack }
      );
      // Attempt to update status if twilioCallSid is available
      if (twilioCallSid) {
        try {
            await updateIncomingCallData(twilioCallSid, { status: CALL_STATUS.ERROR_TWIML_HANDLER });
        } catch (statusUpdateError) {
            console.error(`[TWILIO INBOUND ${twilioCallSid}] Further error trying to update status on error:`, statusUpdateError);
        }
      }
      if (!reply.sent) {
        reply.type("text/xml").send(twimlError.toString());
      }
    }
  });

  // ---------------------------------------------------------------------------
  // 2. WEBSOCKET ENDPOINT FOR INBOUND MEDIA STREAMING (Connected by Twilio)
  // ---------------------------------------------------------------------------
  fastify.register(async (fastifyInstance) => {
    fastifyInstance.get(`${INCOMING_ROUTE_PREFIX}/inbound-media-stream`, { websocket: true }, (ws, request) => {
      console.info("[SERVER WEBSOCKET] Client (Twilio) attempting to connect to INBOUND media stream.");
      
      const connectionState = {
        streamSid: null,
        twilioCallSid: null, // This will be set from stream parameters
        elevenLabsWs: null,
        callerIdentifier: "Unknown Caller", 
        availableSlotsForAI: "Availability not determine use getAvailableSlots to retrieve slots."
      };

      const setupElevenLabsConnection = async () => {
        if (!connectionState.twilioCallSid) {
            console.error(`[ELEVENLABS SETUP] Twilio CallSid is not available. Cannot setup ElevenLabs.`);
            if (ws.readyState === WebSocket.OPEN) ws.close();
            return;
        }
        console.log(`[ELEVENLABS SETUP ${connectionState.twilioCallSid}] Starting setup.`);

        try {
          // Fetch the most recent call data, including signedUrl and availableSlots
          const callData = await getIncomingCallData(connectionState.twilioCallSid);

          if (!callData) {
            console.error(`[ELEVENLABS SETUP ${connectionState.twilioCallSid}] CRITICAL: No call data found in DB. Terminating connection.`);
            if (ws.readyState === WebSocket.OPEN) ws.close();
            return;
          }

          // **Defense-in-depth**: Ensure we have a contact ID. This should have been caught
          // by the TwiML handler, but this check prevents the AI from ever getting a call
          // without a valid contact context.
          if (!callData.ghl_contact_id) {
            console.error(`[ELEVENLABS SETUP ${connectionState.twilioCallSid}] CRITICAL: No GHL contact ID found in call data. This should have been caught earlier. Terminating connection.`);
            sendNonFatalSlackNotification(
              "Incoming Call: WebSocket Halted - No Contact ID",
              `WebSocket connection for Twilio CallSid ${connectionState.twilioCallSid} was terminated because no GHL contact ID was found in the database.`,
              { twilioCallSid: connectionState.twilioCallSid, streamSid: connectionState.streamSid }
            );
            if (ws.readyState === WebSocket.OPEN) ws.close();
            return;
          }

          // Prepare dynamic variables for ElevenLabs based on what was stored
          // This ensures that if they were found and stored, they are used.
          const dynamicVariablesForElevenLabs = {
            phone: callData.caller_number, 
            nowDate: new Date().toLocaleDateString('en-GB', {
              weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric',
              hour: '2-digit', minute: '2-digit'
            }).replace(/[/]/g, '-'),
            availableSlots: callData.availableSlots || connectionState.availableSlotsForAI,
            contact_id: callData.ghl_contact_id, // No fallback to "no" needed due to the check above
            full_name: callData.ghl_full_name || null,
            email: callData.ghl_email || null,
          };

          // Log what will be sent, ensuring sensitive parts are handled if necessary for production
          console.log(`[ElevenLabs ${connectionState.twilioCallSid}] Preparing to send dynamic variables: `,
            JSON.stringify({
                contact_id: dynamicVariablesForElevenLabs.contact_id || 'no',
                full_name: dynamicVariablesForElevenLabs.full_name || null,
                email: dynamicVariablesForElevenLabs.email || null,
                phone: dynamicVariablesForElevenLabs.phone,
                nowDate: dynamicVariablesForElevenLabs.nowDate,
                // availableSlots can be long, so maybe summarize or omit from this specific log
                availableSlots_length: dynamicVariablesForElevenLabs.availableSlots?.length || 0 
            }, null, 2)
          );

          // Always get a fresh signed URL to avoid authorization errors
          let signedUrlToUse;
          try {
            signedUrlToUse = await getSignedUrl();
            console.log(`[ELEVENLABS SETUP ${connectionState.twilioCallSid}] Got fresh signed URL for WebSocket connection`);
          } catch (fetchError) {
            console.error(`[ELEVENLABS SETUP ${connectionState.twilioCallSid}] Failed to get fresh signed URL:`, fetchError);
            if (ws.readyState === WebSocket.OPEN) ws.close();
            return;
          }
          
          if (callData.caller_number) connectionState.callerIdentifier = callData.caller_number; 
          if (callData.availableSlots) connectionState.availableSlotsForAI = callData.availableSlots;
          if (callData.ghl_contact_id) connectionState.ghl_contact_id = callData.ghl_contact_id;
          // connectionState.voxloudOriginalCallId removed

          connectionState.elevenLabsWs = new WebSocket(signedUrlToUse);

          connectionState.elevenLabsWs.on("open", () => {
            console.log(`[ElevenLabs ${connectionState.twilioCallSid}] Connected to Conversational AI.`);
            updateIncomingCallData(connectionState.twilioCallSid, { status: CALL_STATUS.ELEVENLABS_CONNECTED });

            const initialConfig = {
              type: "conversation_initiation_client_data",
              dynamic_variables: dynamicVariablesForElevenLabs
            };
            console.log(`[ElevenLabs ${connectionState.twilioCallSid}] Sending initial config:`, JSON.stringify(initialConfig, null, 2));
            connectionState.elevenLabsWs.send(JSON.stringify(initialConfig));
          });

          connectionState.elevenLabsWs.on("message", async (data) => {
            try {
              const message = JSON.parse(data);
              switch (message.type) {
                case "conversation_initiation_metadata":
                  const conversationId = message.conversation_initiation_metadata_event?.conversation_id;
                  console.log(`[ElevenLabs ${connectionState.twilioCallSid}] Received conversationId: ${conversationId}`);
                  if (connectionState.twilioCallSid && conversationId) {
                    connectionState.conversationId = conversationId; // Store in connectionState for post-call summary
                    try {
                      await updateIncomingCallData(connectionState.twilioCallSid, { conversationId, status: CALL_STATUS.ELEVENLABS_CONVERSATION_STARTED }); 
                      console.log(`[ElevenLabs ${connectionState.twilioCallSid}] Saved conversationId to SQLite.`);
                    } catch (sqliteError) {
                      console.error(`[ElevenLabs ${connectionState.twilioCallSid}] Failed to save conversationId to SQLite:`, sqliteError);
                    }
                  }
                  break;
                case "audio":
                  let payload;
                  if (message.audio?.chunk) payload = message.audio.chunk;
                  else if (message.audio_event?.audio_base_64) payload = message.audio_event.audio_base_64;
                  
                  if (connectionState.streamSid && payload) {
                    ws.send(JSON.stringify({ event: "media", streamSid: connectionState.streamSid, media: { payload } }));
                  }
                  break;
                case "interruption":
                  console.log(`[ElevenLabs ${connectionState.twilioCallSid}] Received interruption event. Sending clear to Twilio.`);
                  if (connectionState.streamSid) {
                      ws.send(JSON.stringify({ event: "clear", streamSid: connectionState.streamSid }));
                  }
                  break;
                case "ping":
                  if (message.ping_event?.event_id && connectionState.elevenLabsWs.readyState === WebSocket.OPEN) {
                    connectionState.elevenLabsWs.send(JSON.stringify({ type: "pong", event_id: message.ping_event.event_id }));
                  }
                  break;
                case "user_transcript":
                  // Handle user transcript silently - no action needed
                  break;
                case "agent_response":
                  // Handle agent response silently - no action needed
                  break;
                default:
                  console.log(`[ElevenLabs ${connectionState.twilioCallSid}] Received unhandled message type: ${message.type}`);
              }
            } catch (error) {
              console.error(`[ElevenLabs ${connectionState.twilioCallSid}] Error processing message:`, error);
              sendNonFatalSlackNotification(
                "Incoming Call: ElevenLabs Message Processing Error",
                `[ElevenLabs ${connectionState.twilioCallSid}] Error processing ElevenLabs message. Error: ${error.message}`,
                { twilioCallSid: connectionState.twilioCallSid, streamSid: connectionState.streamSid, rawMessage: data?.toString(), error: error.stack }
              );
            }
          });

          connectionState.elevenLabsWs.on("error", (error) => {
            console.error(`[ElevenLabs ${connectionState.twilioCallSid}] WebSocket error:`, error);
            sendNonFatalSlackNotification(
              "Incoming Call: ElevenLabs WebSocket Error",
              `[ElevenLabs ${connectionState.twilioCallSid}] WebSocket error: ${error.message}`,
              { twilioCallSid: connectionState.twilioCallSid, streamSid: connectionState.streamSid, errorMessage: error.message, errorStack: error.stack, wsState: connectionState.elevenLabsWs?.readyState }
            );
            // Consider closing Twilio ws connection if ElevenLabs connection fails critically
            if (ws.readyState === WebSocket.OPEN) {
                // Potentially send a message or hangup TwiML if possible, or just close
                // ws.send(... TwiML with Say Hangup ...)
                // ws.close(); 
            }
          });

          connectionState.elevenLabsWs.on("close", async (code, reason) => {
            const reasonString = reason?.toString() || 'No reason given';
            console.log(`[ElevenLabs ${connectionState.twilioCallSid}] WebSocket closed with code ${code}: ${reasonString}`);

            if (code !== 1000 && code !== 1005) { // Unexpected close
              sendNonFatalSlackNotification(
                "Incoming Call: ElevenLabs WebSocket Closed Unexpectedly",
                `[ElevenLabs ${connectionState.twilioCallSid}] WebSocket closed unexpectedly with code ${code}. Reason: ${reasonString}`,
                { twilioCallSid: connectionState.twilioCallSid, streamSid: connectionState.streamSid, closeCode: code, closeReason: reasonString, wsState: connectionState.elevenLabsWs?.readyState }
              );
            }
          });

        } catch (error) {
          console.error(`[ELEVENLABS SETUP ${connectionState.twilioCallSid}] Error:`, error);
          sendNonFatalSlackNotification(
            "Incoming Call: ElevenLabs Setup Error",
            `[ELEVENLABS SETUP ${connectionState.twilioCallSid}] Error: ${error.message}`,
            { twilioCallSid: connectionState.twilioCallSid, streamSid: connectionState.streamSid, error: error.stack }
          );
          if (ws.readyState === WebSocket.OPEN) {
             console.log(`[ELEVENLABS SETUP ${connectionState.twilioCallSid}] Closing Twilio WebSocket due to ElevenLabs setup error.`);
             ws.close();
          }
        }
      };

      ws.on("message", async (message) => {
        try {
          const msg = JSON.parse(message);
          switch (msg.event) {
            case "start":
              console.log(`[TWILIO MEDIA PRE-ASSIGN] Received 'start' event:`, JSON.stringify(msg.start, null, 2));
              connectionState.streamSid = msg.start.streamSid;

              // Retrieve twilioCallSid from customParameters passed in TwiML
              if (msg.start.customParameters && msg.start.customParameters.twilioCallSid) {
                connectionState.twilioCallSid = msg.start.customParameters.twilioCallSid;
              } else {
                 // Fallback, though customParameters should be reliable
                 connectionState.twilioCallSid = msg.start.callSid; 
              }
              
              if (!connectionState.twilioCallSid) {
                  console.error("[TWILIO MEDIA] CRITICAL: Twilio CallSid not found in 'start' event. Cannot proceed.");
                  if (ws.readyState === WebSocket.OPEN) ws.close(); 
                  return;
              }
              console.log(`[TWILIO MEDIA ${connectionState.twilioCallSid}] Stream started. StreamSid: ${connectionState.streamSid}.`);
              try {
                  await updateIncomingCallData(connectionState.twilioCallSid, { status: CALL_STATUS.MEDIA_STREAMING_ACTIVE });
              } catch (dbError) {
                  console.error(`[TWILIO MEDIA ${connectionState.twilioCallSid}] Error updating status to media_streaming_active:`, dbError);
              }
              
              await setupElevenLabsConnection(); // This will now use the twilioCallSid to fetch data
              break;
            case "media":
              if (connectionState.elevenLabsWs?.readyState === WebSocket.OPEN) {
                connectionState.elevenLabsWs.send(JSON.stringify({
                  type: "user_audio",
                  user_audio_chunk: msg.media.payload
                }));
              }
              break;
            case "stop":
              console.log(`[Twilio IN] Stream ${connectionState.streamSid} ended for call ${connectionState.twilioCallSid}`);

              // Trigger post-call summary processing with 2-minute delay
              if (connectionState.conversationId && connectionState.ghl_contact_id) {
                console.log(`[${connectionState.twilioCallSid}] Triggering post-call summary process for conversation ${connectionState.conversationId}`);
              } else {
                console.warn(`[${connectionState.twilioCallSid}] Missing data for post-call summary: convId=${connectionState.conversationId}, contactId=${connectionState.ghl_contact_id}`);
                sendNonFatalSlackNotification(
                  "Post-Call Summary Missing Data",
                  `Missing required data for post-call summary processing for CallSid ${connectionState.twilioCallSid}.`,
                  { CallSid: connectionState.twilioCallSid, conversationId: connectionState.conversationId, contactId: connectionState.ghl_contact_id, locationId: GOHIGHLEVEL_LOCATION_ID }
                );
              }

              connectionState.elevenLabsWs?.readyState === WebSocket.OPEN && connectionState.elevenLabsWs.close();
              break;
            case "mark": 
                console.log(`[TWILIO MEDIA ${connectionState.twilioCallSid}] Received mark event: ${msg.mark.name}`);
              break;
            default:
              console.log(`[TWILIO MEDIA ${connectionState.twilioCallSid}] Unhandled event: ${msg.event}`);
          }
        } catch (error) {
          console.error(`[TWILIO MEDIA ${connectionState.twilioCallSid || 'UNKNOWN'}] Error processing message:`, error);
          sendNonFatalSlackNotification(
            "Incoming Call: Twilio Media Message Processing Error",
            `[TWILIO MEDIA ${connectionState.twilioCallSid || 'UNKNOWN'}] Error processing Twilio media message. Error: ${error.message}`,
            { twilioCallSid: connectionState.twilioCallSid, streamSid: connectionState.streamSid, rawMessage: message?.toString(), error: error.stack }
          );
        }
      });

      ws.on("close", async () => {
        console.log(`[TWILIO MEDIA ${connectionState.twilioCallSid || 'NO_SID_ON_CLOSE'}] Twilio client WebSocket connection closed.`);
        if (connectionState.elevenLabsWs?.readyState === WebSocket.OPEN || connectionState.elevenLabsWs?.readyState === WebSocket.CONNECTING) {
          connectionState.elevenLabsWs.close();
          console.log(`[ElevenLabs ${connectionState.twilioCallSid}] Connection closed due to Twilio client disconnect.`);
        }
        if (connectionState.twilioCallSid) {
            try {
                await updateIncomingCallData(connectionState.twilioCallSid, { status: CALL_STATUS.TWILIO_WEBSOCKET_CLOSED });
            } catch (err) {
                console.error(`[TWILIO MEDIA ${connectionState.twilioCallSid}] Error updating status on close:`, err);
            }
        }
      });

      ws.on("error", async (error) => {
        console.error(`[TWILIO MEDIA ${connectionState.twilioCallSid || 'NO_SID_ON_ERROR'}] Twilio client WebSocket error: ${error.message}.`);
        sendNonFatalSlackNotification(
          "Incoming Call: Twilio WebSocket Connection Error",
          `[TWILIO MEDIA ${connectionState.twilioCallSid || 'NO_SID_ON_ERROR'}] Twilio client WebSocket error: ${error.message}.`,
          { twilioCallSid: connectionState.twilioCallSid, streamSid: connectionState.streamSid, error: error.stack }
        );
        if (connectionState.elevenLabsWs?.readyState === WebSocket.OPEN || connectionState.elevenLabsWs?.readyState === WebSocket.CONNECTING) {
          connectionState.elevenLabsWs.close();
        }
        if (connectionState.twilioCallSid) {
            try {
                await updateIncomingCallData(connectionState.twilioCallSid, { status: CALL_STATUS.TWILIO_WEBSOCKET_ERROR });
            } catch (err) {
                console.error(`[TWILIO MEDIA ${connectionState.twilioCallSid}] Error updating status on error:`, err);
            }
        }
      });
    });
  });

  // ---------------------------------------------------------------------------
  // 3. CALL STATUS ENDPOINT (Receives status updates from Twilio about its CallSid)
  // ---------------------------------------------------------------------------
  fastify.post(`${INCOMING_ROUTE_PREFIX}/inbound-call-status`, async (request, reply) => {
    const { CallSid, CallStatus, ErrorCode } = request.body; // From, To also available
    console.log(`[TWILIO STATUS ${CallSid}] Received status: ${CallStatus}`, request.body);

    if (!CallSid) {
      console.warn("[TWILIO STATUS] Received status update without CallSid.");
      return reply.code(200).send(); 
    }

    try {
      // Check if call data exists; useful for logging but update will create if not (due to INSERT OR REPLACE behavior)
      // However, for status updates, we usually expect the record to exist.
      const callData = await getIncomingCallData(CallSid); 
      
      if (!callData) {
        // This might happen if the call was never properly initiated in our system or cleaned up too early.
        console.warn(`[TWILIO STATUS ${CallSid}] No call data found in SQLite for Twilio CallSid. Status: ${CallStatus}. This might be an old call or a lookup issue.`);
        // We might still want to record this event if necessary, or just ignore.
        // For now, we'll attempt an update, which might not be ideal if the record is truly gone.
        // A dedicated "logTwilioEvent" table might be better for orphaned events.
      } else {
        console.log(`[TWILIO STATUS ${CallSid}] Matched Twilio CallSid. Current DB status: ${callData.status}`);
      }
      
      // Update status. The specific format `twilio_${CallStatus}` is consistent.
      await updateIncomingCallData(CallSid, { status: `twilio_${CallStatus}`.toLowerCase() });

      const terminalStatuses = ["completed", "failed", "canceled", "busy", "no-answer"];
      if (terminalStatuses.includes(CallStatus.toLowerCase())) {
        console.log(`[TWILIO STATUS ${CallSid}] Call reached terminal Twilio status: ${CallStatus}. Scheduling cleanup.`);
        

        
        // Delay cleanup to ensure any final processing or logging can occur
        setTimeout(async () => {
            try {
                await deleteIncomingCallData(CallSid);
                console.log(`[TWILIO STATUS ${CallSid}] SQLite data cleaned up for terminal call.`);
            } catch (dbDeleteError) {
                console.error(`[TWILIO STATUS ${CallSid}] Error cleaning up SQLite data:`, dbDeleteError);
            }
        }, 10000); // 10-second delay
      }
      if (CallStatus.toLowerCase() === "failed" && ErrorCode) {
          console.error(`[TWILIO STATUS ${CallSid}] Call failed with Twilio error code ${ErrorCode}. Details: https://www.twilio.com/docs/api/errors/${ErrorCode}`);
          // Potentially store ErrorCode in the DB as well
          await updateIncomingCallData(CallSid, { status: `twilio_failed_err${ErrorCode}` });
      }

    } catch (error) {
      console.error(`[TWILIO STATUS ${CallSid}] Error processing Twilio status update:`, error);
      sendNonFatalSlackNotification(
        "Incoming Call: Twilio Status Update Error",
        `[TWILIO STATUS ${CallSid}] Error processing Twilio status update (${CallStatus || 'N/A'}). Error: ${error.message}`,
        { CallSid, CallStatus: CallStatus || 'N/A', requestBody: request.body, error: error.stack }
      );
    }
    
    reply.code(200).send(); 
  });

}
