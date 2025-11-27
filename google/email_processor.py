import os
import base64
from datetime import datetime
from google_auth_oauthlib.flow import Flow
from google.auth.transport.requests import Request
from googleapiclient.discovery import build
from apscheduler.schedulers.blocking import BlockingScheduler
import pickle
import pandas as pd
from dotenv import load_dotenv
import logging
import threading
from flask import Flask, request, jsonify
import io
import requests
import traceback

# Set up logging
logging.basicConfig(level=logging.INFO, 
                   format='%(asctime)s - %(name)s - %(levelname)s - %(message)s')
logger = logging.getLogger(__name__)

load_dotenv()

# Gmail API setup
SCOPES = [
    'https://www.googleapis.com/auth/gmail.readonly',
    'https://www.googleapis.com/auth/gmail.modify',  # Add permission to modify emails
    'https://www.googleapis.com/auth/gmail.labels',   # Add permission to modify labels
    'https://www.googleapis.com/auth/spreadsheets'  # Added Sheets scope
]
SENDER_EMAIL = "davide.rimondi@gmail.com"

# Global variables for status tracking
last_check_time = None
last_check_status = "Not started"
emails_processed = 0
attachments_processed = 0
errors = []

# Create Flask app
app = Flask(__name__)

# Added constants
SPREADSHEET_ID = '1JBro8g3st2rJCODfOeZZntHlpkSd-Mgw1nhHNMi7LUE'
SHEET_NAME = 'IMMOBILI'  # Target sheet name

# Function to send Slack notifications
def send_slack_notification(error_title, error_message, traceback_info=None):
    """Sends a formatted error notification to a Slack webhook."""
    webhook_url = os.getenv('SLACK_WEBHOOK_URL')
    if not webhook_url:
        logger.error("SLACK_WEBHOOK_URL not set. Cannot send Slack notification.")
        return

    # Construct Slack Block Kit payload
    payload = {
        "blocks": [
            {
                "type": "header",
                "text": {
                    "type": "plain_text",
                    "text": f":rotating_light: Fatal Error: {error_title}",
                    "emoji": True
                }
            },
            {
                "type": "section",
                "fields": [
                    {
                        "type": "mrkdwn",
                        "text": f"*Timestamp:*\n{datetime.now().isoformat()}"
                    }
                    # Add more context if needed, e.g., script name
                    # { "type": "mrkdwn", "text": "*Script:* email_processor.py" }
                ]
            },
            {
                "type": "section",
                "text": {
                    "type": "mrkdwn",
                    "text": f"*Error Details:*\n{error_message}"
                }
            }
        ]
    }

    # Add traceback block if available
    if traceback_info:
        payload["blocks"].extend([
            {
                "type": "divider"
            },
            {
                "type": "section",
                "text": {
                    "type": "mrkdwn",
                    "text": f"*Traceback:*\n```\n{traceback_info}\n```"
                }
            }
        ])

    try:
        logger.info(f"Sending fatal error notification to Slack: {error_title}")
        response = requests.post(webhook_url, json=payload, timeout=10) # 10 second timeout
        response.raise_for_status() # Raise an exception for bad status codes (4xx or 5xx)
        logger.info("Fatal error Slack notification sent successfully.")
    except requests.exceptions.RequestException as e:
        logger.error(f"Failed to send Slack notification: {e}")
    except Exception as e_slack:
        # Catch any other unexpected errors during Slack sending
        logger.error(f"An unexpected error occurred while sending Slack notification: {e_slack}")

def start_web_server():
    app.run(host='0.0.0.0', port=8001, debug=False, use_reloader=False)

def get_google_services():
    """Gets authorized Gmail and Sheets service objects."""
    creds = None
    if os.path.exists('token.pickle'):
        with open('token.pickle', 'rb') as token:
            creds = pickle.load(token)

    if not creds or not creds.valid:
        if creds and creds.expired and creds.refresh_token:
            try:
                logger.info("Refreshing expired credentials...")
                creds.refresh(Request())
                logger.info("Credentials refreshed successfully.")
            except Exception as e:
                error_msg = f"Error refreshing token: {e}. Need to re-authenticate."
                logger.error(error_msg)
                tb_info = traceback.format_exc()
                send_slack_notification("Credential Refresh Failed", error_msg, tb_info)
                creds = None # Force re-authentication
                # Attempt to delete the potentially corrupted token file
                try:
                    os.remove('token.pickle')
                    logger.info("Removed potentially corrupted token.pickle.")
                except OSError as delete_error:
                    logger.error(f"Error removing token.pickle: {delete_error}")

        if not creds:
            logger.info("No valid credentials found, starting authentication flow...")
            try:
                flow = Flow.from_client_secrets_file(
                    'client_secret.json',
                    scopes=SCOPES,
                    redirect_uri='http://localhost:8080' # Ensure this matches your GCP console setup
                )
                # Force refresh token generation for offline access
                auth_url, _ = flow.authorization_url(prompt='consent', access_type='offline')
                print(f'Please go to this URL and authorize the application:\n{auth_url}')
                print("\nAfter authorization, you will be redirected to a URL like 'http://localhost:8080/?code=...'")
                code = input('Paste the full redirect URL or just the authorization code here: ')

                # Extract code if full URL is pasted
                if "?code=" in code:
                    code = code.split("?code=")[1].split("&")[0]

                flow.fetch_token(code=code)
                creds = flow.credentials
                logger.info("Authentication successful, credentials obtained.")

                with open('token.pickle', 'wb') as token:
                    pickle.dump(creds, token)
                logger.info("Credentials saved to token.pickle.")
            except Exception as e:
                 error_msg = f"Authentication failed: {e}"
                 logger.error(error_msg)
                 tb_info = traceback.format_exc()
                 send_slack_notification("Authentication Failed", error_msg, tb_info)
                 print("----------------------------------------------------")
                 print("Authentication Error:")
                 print(f"Details: {e}")
                 print("\nTroubleshooting:")
                 print("1. Ensure 'client_secret.json' is correct and in the same directory.")
                 print("2. Verify the Redirect URI in 'client_secret.json' matches the one configured in Google Cloud Console (e.g., http://localhost:8080).")
                 print("3. Make sure you copied the *entire* authorization code correctly.")
                 print("4. Check if the Google Gmail and Sheets APIs are enabled in your Google Cloud project.")
                 print("5. If you pasted the full URL, ensure it wasn't malformed.")
                 print("----------------------------------------------------")
                 return None, None # Return None if auth fails

    try:
        gmail_service = build('gmail', 'v1', credentials=creds)
        sheets_service = build('sheets', 'v4', credentials=creds)
        logger.info("Successfully built Gmail and Sheets service objects.")
        return gmail_service, sheets_service
    except Exception as e:
        error_msg = f"Failed to build Google services: {e}"
        logger.error(error_msg)
        tb_info = traceback.format_exc()
        send_slack_notification("Service Build Failed", error_msg, tb_info)
        return None, None

def get_attachments_from_payload(payload):
    """
    Recursively finds all parts with a filename in an email payload.
    This handles nested multipart messages.
    """
    attachments = []
    parts = payload.get('parts', [])
    if not parts: # Handle non-multipart messages that might be attachments
        filename = payload.get('filename')
        if filename:
            attachments.append(payload)
        return attachments

    for part in parts:
        if part.get('filename'):
            attachments.append(part)
        # Recursive call for nested multipart parts (e.g., multipart/mixed)
        if part.get('parts'):
            attachments.extend(get_attachments_from_payload(part))
            
    return attachments

def check_emails():
    global last_check_time, last_check_status, emails_processed, attachments_processed, errors

    last_check_time = datetime.now().isoformat()
    last_check_status = "In progress"

    logger.info(f"Checking for new emails from {SENDER_EMAIL}...")
    try:
        gmail_service, sheets_service = get_google_services()

        if not gmail_service or not sheets_service:
             error_msg = "Failed to get Google services. Aborting check."
             logger.error(error_msg)
             last_check_status = "Failed - Service Initialization Error"
             errors.append({
                 "time": datetime.now().isoformat(),
                 "error": error_msg # Already includes details
             })
             # Send Slack notification here as well, as this is a critical failure
             send_slack_notification("Service Initialization Error", error_msg)
             return # Stop execution

        query = f"from:{SENDER_EMAIL} is:unread in:anywhere"
        results = gmail_service.users().messages().list(userId='me', q=query).execute()
        messages = results.get('messages', [])

        if not messages:
            logger.info("No new messages found.")
            last_check_status = "Completed - No new messages"
            return

        logger.info(f"Found {len(messages)} new message(s).")

        for message_info in messages:
            message_id = message_info['id']
            try:
                msg = gmail_service.users().messages().get(userId='me', id=message_id, format='full').execute()
                payload = msg.get('payload', {})

                # Find all attachments and check for 'merge' in filename
                all_attachments = get_attachments_from_payload(payload)
                
                merge_attachments = [
                    p for p in all_attachments 
                    if p.get('filename') and 'merge' in p.get('filename').lower()
                ]

                if not merge_attachments:
                    logger.info(f"Message {message_id} has no attachment with 'merge' in the filename. Skipping.")
                    # Mark as read and continue
                    try:
                        gmail_service.users().messages().modify(
                            userId='me',
                            id=message_id,
                            body={'removeLabelIds': ['UNREAD']}
                        ).execute()
                        logger.info(f"Marked skipped message {message_id} as read.")
                    except Exception as e_mark_skipped:
                        error_msg = f"Error marking skipped message {message_id} as read: {str(e_mark_skipped)}"
                        logger.error(error_msg)
                        errors.append({"time": datetime.now().isoformat(), "error": error_msg})
                    continue  # Move to the next email

                logger.info(f"Message {message_id} contains 'merge' in an attachment name. Processing {len(merge_attachments)} attachment(s).")

                for part in merge_attachments:
                    filename = part.get('filename')
                    body = part.get('body', {})
                    attachment_id = body.get('attachmentId')

                    if filename and attachment_id and filename.lower().endswith('.csv'):
                        logger.info(f"Found CSV attachment with 'merge': {filename} in message {message_id}")
                        try:
                            attachment = gmail_service.users().messages().attachments().get(
                                userId='me', messageId=message_id, id=attachment_id
                            ).execute()
                            data = attachment.get('data')
                            if data:
                                file_data = base64.urlsafe_b64decode(data.encode('UTF-8'))
                                logger.info(f"Successfully decoded attachment: {filename}")

                                # Use io.StringIO to read the decoded bytes as a file
                                csv_file = io.StringIO(file_data.decode('utf-8')) # Assuming UTF-8 encoding

                                # Read CSV into pandas DataFrame, specifying tab as the separator and selecting specific columns
                                columns_to_import = [
                                    'Id',           # ID
                                    'Categoria',    # Categoria
                                    'Tipologia',   # Tipologia
                                    'Offerta minima', # Offerta minima
                                    'Città',       # città
                                    'Indirizzo',   # indirizzo
                                    'Civico',      # civico
                                    'Cap'          # cap
                                ]
                                df = pd.read_csv(csv_file, sep='\t', usecols=columns_to_import)
                                logger.info(f"Successfully parsed CSV '{filename}' into DataFrame ({len(df)} rows).")

                                # Replace NaN values with empty strings for JSON compatibility
                                df = df.fillna('')

                                # Prepare data for Google Sheets API (list of lists)
                                # Include header row + data rows
                                values_to_write = [df.columns.values.tolist()] + df.values.tolist()

                                if len(values_to_write) <= 1: # Only header or empty dataframe
                                     logger.warning(f"CSV file '{filename}' has no data rows. Sheet will not be updated.")
                                     # Optional: Decide if you want to clear the sheet even if the CSV is empty
                                     # clear_body = {}
                                     # clear_result = sheets_service.spreadsheets().values().clear(
                                     #     spreadsheetId=SPREADSHEET_ID,
                                     #     range=SHEET_NAME, # Clear the entire sheet
                                     #     body=clear_body
                                     # ).execute()
                                     # logger.info(f"Cleared sheet '{SHEET_NAME}' because CSV was empty.")
                                     continue # Move to next part/attachment

                                # 1. Clear the existing sheet content
                                logger.info(f"Clearing existing data from sheet '{SHEET_NAME}'...")
                                clear_body = {}
                                try:
                                    clear_result = sheets_service.spreadsheets().values().clear(
                                        spreadsheetId=SPREADSHEET_ID,
                                        range=SHEET_NAME, # Clear the entire sheet
                                        body=clear_body
                                    ).execute()
                                    logger.info(f"Successfully cleared sheet '{SHEET_NAME}'. Response: {clear_result}")
                                except Exception as e_clear:
                                     logger.error(f"Error clearing sheet '{SHEET_NAME}': {e_clear}")
                                     # Decide if you want to stop or try writing anyway
                                     raise  # Re-raise the error to stop processing this file


                                # 2. Update the sheet with new data (including header)
                                update_body = {
                                    'values': values_to_write
                                }
                                result_sheets = sheets_service.spreadsheets().values().update(
                                    spreadsheetId=SPREADSHEET_ID,
                                    range=f"{SHEET_NAME}!A1", # Start writing from the top-left cell
                                    valueInputOption='USER_ENTERED', # Interpret data as if user typed it
                                    body=update_body
                                ).execute()

                                # The result now contains info about updated cells, range, etc.
                                updated_range = result_sheets.get('updatedRange')
                                updated_cells = result_sheets.get('updatedCells')
                                logger.info(f"Successfully updated sheet '{SHEET_NAME}' with data from '{filename}'. Range: {updated_range}, Cells: {updated_cells}")

                                attachments_processed += 1
                            else:
                                 logger.warning(f"Attachment {filename} (ID: {attachment_id}) in message {message_id} has no data.")

                        except pd.errors.EmptyDataError:
                             logger.warning(f"CSV file '{filename}' is empty or invalid. Skipping.")
                        except UnicodeDecodeError as ude:
                            logger.error(f"Error decoding CSV '{filename}': {ude}. Check encoding (expected UTF-8). Skipping.")
                            errors.append({"time": datetime.now().isoformat(), "error": f"UnicodeDecodeError for {filename}: {ude}"})
                        except Exception as e_attach:
                            error_msg = f"Error processing attachment {filename} in message {message_id}: {str(e_attach)}"
                            logger.error(error_msg)
                            errors.append({"time": datetime.now().isoformat(), "error": error_msg})

                # Processed all parts of the current email message
                emails_processed += 1

            except Exception as e_msg:
                error_msg = f"Error processing message {message_id}: {str(e_msg)}"
                logger.error(error_msg)
                errors.append({"time": datetime.now().isoformat(), "error": error_msg})
            finally:
                # Always attempt to mark email as read, regardless of processing outcome
                try:
                    gmail_service.users().messages().modify(
                        userId='me',
                        id=message_id,
                        body={'removeLabelIds': ['UNREAD']}
                    ).execute()
                    logger.info(f"Marked message {message_id} as read.")
                except Exception as e_mark:
                    error_msg = f"Error marking message {message_id} as read: {str(e_mark)}"
                    logger.error(error_msg)
                    errors.append({"time": datetime.now().isoformat(), "error": error_msg})

        logger.info(f"Finished processing batch of {len(messages)} message(s).")
        last_check_status = "Completed successfully"

    except Exception as e_main:
        error_msg = f"An error occurred during email check: {str(e_main)}"
        logger.exception(error_msg) # Log the full traceback
        tb_info = traceback.format_exc()
        errors.append({"time": datetime.now().isoformat(), "error": error_msg})
        last_check_status = "Failed with error"
        # Send Slack notification for the main exception
        send_slack_notification("Email Check Main Loop Error", error_msg, tb_info)

def main():
    # Start web server in a separate thread
    web_thread = threading.Thread(target=start_web_server)
    web_thread.daemon = True
    web_thread.start()
    
    print(f"[{datetime.now().strftime('%Y-%m-%d %H:%M:%S')}] Web server started on port 8001")
    print(f"[{datetime.now().strftime('%Y-%m-%d %H:%M:%S')}] Visit http://localhost:8001 for status")
    
    print(f"[{datetime.now().strftime('%Y-%m-%d %H:%M:%S')}] Initial email check starting...")
    # Make sure to handle potential None return from get_google_services if auth fails on startup
    check_emails() # Initial check

    scheduler = BlockingScheduler()
    scheduler.add_job(check_emails, 'interval', minutes=10)

    print(f"[{datetime.now().strftime('%Y-%m-%d %H:%M:%S')}] Starting scheduler... Will check for unread emails every 10 minutes.")
    try:
         scheduler.start()
    except (KeyboardInterrupt, SystemExit):
        logger.info("Scheduler stopped.")

if __name__ == "__main__":
    if os.path.exists('token.pickle'):
        print("Found existing 'token.pickle'.")
        print("--> Please delete 'token.pickle' manually before running <--")
        print("    This is necessary to grant permissions for Google Sheets.")

    main() 