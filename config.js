import dotenv from 'dotenv';
dotenv.config();

export const GOHIGHLEVEL_CLIENT_ID = process.env.GOHIGHLEVEL_CLIENT_ID || '';
export const GOHIGHLEVEL_CLIENT_SECRET = process.env.GOHIGHLEVEL_CLIENT_SECRET || '';
console.log("GOHIGHLEVEL_CLIENT_ID", GOHIGHLEVEL_CLIENT_ID);
console.log("GOHIGHLEVEL_CLIENT_SECRET", GOHIGHLEVEL_CLIENT_SECRET);
export const GOHIGHLEVEL_REDIRECT_URI = process.env.GOHIGHLEVEL_REDIRECT_URI || '';
console.log("GOHIGHLEVEL_REDIRECT_URI", GOHIGHLEVEL_REDIRECT_URI);
export const GOHIGHLEVEL_LOCATION_ID = process.env.GOHIGHLEVEL_LOCATION_ID || '';
console.log("GOHIGHLEVEL_LOCATION_ID", GOHIGHLEVEL_LOCATION_ID);
export const GOHIGHLEVEL_CALENDAR_ID = process.env.GOHIGHLEVEL_CALENDAR_ID || '';
console.log("GOHIGHLEVEL_CALENDAR_ID", GOHIGHLEVEL_CALENDAR_ID);
export const FAILED_CALL_WORKFLOW_ID = 'ff439968-71dd-4c12-a25e-47ff396c1db9' || '';
console.log("FAILED_CALL_WORKFLOW_ID", FAILED_CALL_WORKFLOW_ID);
export const GOHIGHLEVEL_API_KEY = process.env.GOHIGHLEVEL_API_KEY || '';
console.log("GOHIGHLEVEL_API_KEY", GOHIGHLEVEL_API_KEY);

export const GOHIGHLEVEL_AUTH_URL = "https://marketplace.gohighlevel.com/oauth/chooselocation";
export const GOHIGHLEVEL_TOKEN_URL = "https://services.leadconnectorhq.com/oauth/token";
export const GOHIGHLEVEL_API_SCOPES = "calendars.readonly calendars.write calendars/events.write contacts.readonly contacts.write";

export const ITALIAN_TIMEZONE = 'Europe/Rome';

// Environment variables for OutgoingCall
export const ELEVENLABS_API_KEY = process.env.ELEVENLABS_API_KEY || '';
console.log("ELEVENLABS_API_KEY", ELEVENLABS_API_KEY);
export const OUTGOING_ELEVENLABS_AGENT_ID = process.env.OUTGOING_ELEVENLABS_AGENT_ID || '';
console.log("OUTGOING_ELEVENLABS_AGENT_ID", OUTGOING_ELEVENLABS_AGENT_ID);
export const INCOMING_ELEVENLABS_AGENT_ID = process.env.INCOMING_ELEVENLABS_AGENT_ID || '';
console.log("INCOMING_ELEVENLABS_AGENT_ID", INCOMING_ELEVENLABS_AGENT_ID);
export const ELEVENLABS_WEBHOOK_SECRET = process.env.ELEVENLABS_WEBHOOK_SECRET || '';
console.log("ELEVENLABS_WEBHOOK_SECRET", ELEVENLABS_WEBHOOK_SECRET);
export const TWILIO_ACCOUNT_SID = process.env.TWILIO_ACCOUNT_SID || '';
console.log("TWILIO_ACCOUNT_SID", TWILIO_ACCOUNT_SID);
export const TWILIO_AUTH_TOKEN = process.env.TWILIO_AUTH_TOKEN || '';
console.log("TWILIO_AUTH_TOKEN", TWILIO_AUTH_TOKEN);
export const OUTGOING_TWILIO_PHONE_NUMBER = process.env.OUTGOING_TWILIO_PHONE_NUMBER || '';
console.log("OUTGOING_TWILIO_PHONE_NUMBER", OUTGOING_TWILIO_PHONE_NUMBER);

export const OUTGOING_ROUTE_PREFIX = process.env.OUTGOING_ROUTE_PREFIX;
console.log("OUTGOING_ROUTE_PREFIX", OUTGOING_ROUTE_PREFIX);
export const INCOMING_ROUTE_PREFIX = process.env.INCOMING_ROUTE_PREFIX;
console.log("INCOMING_ROUTE_PREFIX", INCOMING_ROUTE_PREFIX);

export const PUBLIC_URL = process.env.PUBLIC_URL;
console.log("PUBLIC_URL", PUBLIC_URL);
export const PORT = process.env.PORT;
console.log("PORT", PORT);

export const SLACK_WEBHOOK_URL = process.env.SLACK_WEBHOOK_URL || '';
console.log("SLACK_WEBHOOK_URL", SLACK_WEBHOOK_URL);

// Meeting/Appointment Configuration
export const SLACK_BOOKING_CHANNEL_ID = process.env.SLACK_BOOKING_CHANNEL_ID || '';
console.log("SLACK_BOOKING_CHANNEL_ID", SLACK_BOOKING_CHANNEL_ID);
export const SLACK_CLIENT_ID = process.env.SLACK_CLIENT_ID || '';
console.log("SLACK_CLIENT_ID", SLACK_CLIENT_ID);
export const SLACK_CLIENT_SECRET = process.env.SLACK_CLIENT_SECRET || '';
console.log("SLACK_CLIENT_SECRET", SLACK_CLIENT_SECRET);
export const SLACK_SCOPES = process.env.SLACK_SCOPES || '';
console.log("SLACK_SCOPES", SLACK_SCOPES);
export const SLACK_REDIRECT_URI = process.env.SLACK_REDIRECT_URI || '';
console.log("SLACK_REDIRECT_URI", SLACK_REDIRECT_URI);

// Google Sheets Configuration
export const GOOGLE_SHEETS_SPREADSHEET_ID = process.env.GOOGLE_SHEETS_SPREADSHEET_ID || "1JBro8g3st2rJCODfOeZZntHlpkSd-Mgw1nhHNMi7LUE";
console.log("GOOGLE_SHEETS_SPREADSHEET_ID", GOOGLE_SHEETS_SPREADSHEET_ID);
export const GOOGLE_SHEETS_SHEET_NAME = process.env.GOOGLE_SHEETS_SHEET_NAME || "IMMOBILI";
console.log("GOOGLE_SHEETS_SHEET_NAME", GOOGLE_SHEETS_SHEET_NAME);