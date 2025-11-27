import os
import base64
from datetime import datetime
from google_auth_oauthlib.flow import Flow
from google.auth.transport.requests import Request
from googleapiclient.discovery import build
import pickle
import pandas as pd
from dotenv import load_dotenv
import logging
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
    'https://www.googleapis.com/auth/gmail.modify',
    'https://www.googleapis.com/auth/gmail.labels',
    'https://www.googleapis.com/auth/spreadsheets'
]
SENDER_EMAIL = "davide.rimondi@gmail.com"

# Global variables for run summary
last_run_start_time = None
last_run_status = "Not started"
emails_processed_in_run = 0
attachments_processed_in_run = 0
errors_in_run = []

# Google Sheets constants
SPREADSHEET_ID = '1JBro8g3st2rJCODfOeZZntHlpkSd-Mgw1nhHNMi7LUE' # Ensure this is correct
SHEET_NAME = 'IMMOBILI'  # Target sheet name

def send_slack_notification(error_title, error_message, traceback_info=None):
    """Sends a formatted error notification to a Slack webhook."""
    webhook_url = os.getenv('SLACK_WEBHOOK_URL')
    if not webhook_url:
        logger.error("SLACK_WEBHOOK_URL not set. Cannot send Slack notification.")
        return

    # Construct Slack Block Kit payload using string concatenation for dynamic parts
    payload_blocks = [
        {
            "type": "header",
            "text": {
                "type": "plain_text",
                "text": ":rotating_light: Error: " + error_title, # Using concatenation
                "emoji": True
            }
        },
        {
            "type": "section",
            "fields": [
                {"type": "mrkdwn", "text": "*Timestamp:*\n" + datetime.now().isoformat()},
                {"type": "mrkdwn", "text": "*Script:*\nmanual_email_processor.py"}
            ]
        },
        {
            "type": "section",
            "text": {"type": "mrkdwn", "text": "*Error Details:*\n" + error_message}
        }
    ]

    if traceback_info:
        payload_blocks.extend([
            {"type": "divider"},
            {
                "type": "section",
                "text": {"type": "mrkdwn", "text": "*Traceback:*\n```\n" + traceback_info + "\n```"}
            }
        ])
    
    payload = {"blocks": payload_blocks}

    try:
        logger.info(f"Sending error notification to Slack: {error_title}") # f-string here is usually fine
        response = requests.post(webhook_url, json=payload, timeout=10)
        response.raise_for_status()
        logger.info("Slack notification sent successfully.")
    except requests.exceptions.RequestException as e:
        logger.error(f"Failed to send Slack notification: {e}")
    except Exception as e_slack:
        logger.error(f"An unexpected error occurred while sending Slack notification: {e_slack}")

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
                creds = None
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
                    redirect_uri='http://localhost:8080'
                )
                auth_url, _ = flow.authorization_url(prompt='consent', access_type='offline')
                # Using f-string for print, should be fine for console output
                print(f'Please go to this URL and authorize the application:\n{auth_url}') 
                print("\nAfter authorization, you will be redirected to a URL like 'http://localhost:8080/?code=...'")
                code = input('Paste the full redirect URL or just the authorization code here: ')

                if "code=" in code:
                    code = code.split("code=")[1].split("&")[0]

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
                 print(f"Authentication Error:") # f-string for print
                 print(f"Details: {e}")
                 print("\nTroubleshooting:")
                 print("1. Ensure 'client_secret.json' is correct and in the same directory.")
                 print("2. Verify the Redirect URI in 'client_secret.json' matches Google Cloud Console.")
                 print("3. Make sure you copied the *entire* authorization code correctly.")
                 print("4. Check if Google Gmail and Sheets APIs are enabled in your Google Cloud project.")
                 print("5. If you pasted the full URL, ensure it wasn't malformed.")
                 print("----------------------------------------------------")
                 return None, None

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

def process_emails_manually():
    global last_run_start_time, last_run_status, emails_processed_in_run, attachments_processed_in_run, errors_in_run

    emails_processed_in_run = 0
    attachments_processed_in_run = 0
    errors_in_run = []
    last_run_start_time = datetime.now().isoformat()
    last_run_status = "In progress"

    logger.info(f"Starting manual email check for sender: {SENDER_EMAIL}...")
    try:
        gmail_service, sheets_service = get_google_services()

        if not gmail_service or not sheets_service:
             error_msg = "Failed to get Google services. Aborting email processing."
             logger.error(error_msg)
             last_run_status = "Failed - Service Initialization Error"
             errors_in_run.append({"time": datetime.now().isoformat(), "error": error_msg})
             send_slack_notification("Service Initialization Error", error_msg)
             return

        query = f"from:{SENDER_EMAIL} is:unread"
        results = gmail_service.users().messages().list(userId='me', q=query).execute()
        messages = results.get('messages', [])

        if not messages:
            logger.info("No new unread messages found.")
            last_run_status = "Completed - No new messages"
            return

        logger.info(f"Found {len(messages)} new unread message(s).")

        for message_info in messages:
            message_id = message_info['id']
            logger.info(f"Processing message ID: {message_id}")
            try:
                msg = gmail_service.users().messages().get(userId='me', id=message_id, format='full').execute()
                payload = msg.get('payload', {})
                parts = payload.get('parts', [])

                if not parts:
                     logger.warning(f"Message {message_id} has no parts. Skipping attachment processing for this message.")
                
                found_csv_for_this_email = False
                for part in parts:
                    filename = part.get('filename')
                    body = part.get('body', {})
                    attachment_id = body.get('attachmentId')

                    if filename and attachment_id and filename.lower().endswith('.csv'):
                        logger.info(f"Found CSV attachment: {filename} in message {message_id}")
                        found_csv_for_this_email = True
                        try:
                            attachment_data_encoded = gmail_service.users().messages().attachments().get(
                                userId='me', messageId=message_id, id=attachment_id
                            ).execute()
                            file_data_bytes = base64.urlsafe_b64decode(attachment_data_encoded.get('data').encode('UTF-8'))
                            logger.info(f"Successfully decoded attachment: {filename}")

                            csv_file_like_object = io.StringIO(file_data_bytes.decode('utf-8'))
                            columns_to_import = [
                                'Id', 'Categoria', 'Tipologia', 'Offerta minima',
                                'Città', 'Indirizzo', 'Civico', 'Cap', 'Data vendita'
                            ]
                            df = pd.read_csv(csv_file_like_object, sep='\t', usecols=columns_to_import, engine='python')
                            logger.info(f"Successfully parsed CSV '{filename}' into DataFrame ({len(df)} rows).")

                            df = df.fillna('') 
                            values_to_write = [df.columns.values.tolist()] + df.values.tolist()

                            if len(values_to_write) <= 1:
                                 logger.warning(f"CSV file '{filename}' has no data rows. Sheet will not be updated by this CSV.")
                            else:
                                logger.info(f"Clearing existing data from sheet '{SHEET_NAME}'...")
                                clear_body = {}
                                try:
                                    clear_result = sheets_service.spreadsheets().values().clear(
                                        spreadsheetId=SPREADSHEET_ID, range=SHEET_NAME, body=clear_body
                                    ).execute()
                                    logger.info(f"Successfully cleared sheet '{SHEET_NAME}'. Response: {clear_result}")
                                except Exception as e_clear:
                                     clear_error_msg = f"Error clearing sheet '{SHEET_NAME}': {e_clear}"
                                     logger.error(clear_error_msg)
                                     tb_clear = traceback.format_exc()
                                     send_slack_notification(f"Sheet Clearing Error ({SHEET_NAME})", clear_error_msg, tb_clear)
                                     raise 

                                update_body = {'values': values_to_write}
                                result_sheets = sheets_service.spreadsheets().values().update(
                                    spreadsheetId=SPREADSHEET_ID, range=f"{SHEET_NAME}!A1",
                                    valueInputOption='USER_ENTERED', body=update_body
                                ).execute()
                                logger.info(f"Successfully updated sheet '{SHEET_NAME}' with data from '{filename}'. Range: {result_sheets.get('updatedRange')}, Cells: {result_sheets.get('updatedCells')}")
                            
                            attachments_processed_in_run += 1
                        
                        except pd.errors.EmptyDataError:
                             logger.warning(f"CSV file '{filename}' is empty. Skipping sheet update for this file.")
                        except UnicodeDecodeError as ude:
                            decode_error_msg = f"Error decoding CSV '{filename}': {ude}. Check encoding (expected UTF-8)."
                            logger.error(decode_error_msg)
                            errors_in_run.append({"time": datetime.now().isoformat(), "error": decode_error_msg, "file": filename})
                            tb_decode = traceback.format_exc()
                            send_slack_notification(f"CSV Decode Error: {filename}", decode_error_msg, tb_decode)
                        except pd.errors.ParserError as pe:
                            parse_error_msg = f"Error parsing CSV '{filename}' (delimiter issue or malformed CSV?): {pe}"
                            logger.error(parse_error_msg)
                            errors_in_run.append({"time": datetime.now().isoformat(), "error": parse_error_msg, "file": filename})
                            tb_parse = traceback.format_exc()
                            send_slack_notification(f"CSV Parse Error: {filename}", parse_error_msg, tb_parse)
                        except KeyError as ke:
                            key_error_msg = f"Error processing CSV '{filename}': A required column might be missing. Expected columns: {columns_to_import}. Error: {ke}"
                            logger.error(key_error_msg)
                            errors_in_run.append({"time": datetime.now().isoformat(), "error": key_error_msg, "file": filename})
                            tb_key = traceback.format_exc()
                            send_slack_notification(f"CSV Key Error (Missing Column): {filename}", key_error_msg, tb_key)
                        except Exception as e_attach:
                            attach_error_msg = f"Error processing attachment {filename} in message {message_id}: {e_attach}"
                            logger.error(attach_error_msg)
                            tb_attach = traceback.format_exc()
                            send_slack_notification(f"Attachment Processing Error: {filename}", attach_error_msg, tb_attach)
                            errors_in_run.append({"time": datetime.now().isoformat(), "error": attach_error_msg, "file": filename})
                        break 
                
                if not found_csv_for_this_email:
                    logger.info(f"No CSV attachment found in message {message_id}.")

                emails_processed_in_run += 1

            except Exception as e_msg:
                msg_error_msg = f"Error processing message {message_id}: {e_msg}"
                logger.error(msg_error_msg)
                tb_msg = traceback.format_exc()
                send_slack_notification(f"Message Processing Error: {message_id}", msg_error_msg, tb_msg)
                errors_in_run.append({"time": datetime.now().isoformat(), "error": msg_error_msg, "message_id": message_id})
            finally:
                try:
                    gmail_service.users().messages().modify(
                        userId='me', id=message_id, body={'removeLabelIds': ['UNREAD']}
                    ).execute()
                    logger.info(f"Marked message {message_id} as read.")
                except Exception as e_mark:
                    mark_error_msg = f"Error marking message {message_id} as read: {e_mark}"
                    logger.error(mark_error_msg)
                    errors_in_run.append({"time": datetime.now().isoformat(), "error": mark_error_msg, "message_id": message_id})

        logger.info(f"Finished processing batch of {len(messages)} message(s).")
        if not errors_in_run :
            last_run_status = "Completed successfully"
        else:
            last_run_status = f"Completed with {len(errors_in_run)} error(s)"

    except Exception as e_main:
        main_loop_error_msg = f"A major error occurred during the email processing run: {e_main}"
        logger.exception(main_loop_error_msg)
        tb_main = traceback.format_exc()
        errors_in_run.append({"time": datetime.now().isoformat(), "error": main_loop_error_msg})
        last_run_status = "Failed with critical error"
        send_slack_notification("Email Processing Main Error", main_loop_error_msg, tb_main)

    finally:
        logger.info("--- Manual Run Summary ---")
        logger.info(f"Run Start Time: {last_run_start_time}")
        logger.info(f"Run Status: {last_run_status}")
        logger.info(f"Total Emails Checked/Processed: {emails_processed_in_run}")
        logger.info(f"Total CSV Attachments Processed (and attempted sheet update): {attachments_processed_in_run}")
        if errors_in_run:
            logger.info(f"Errors encountered during this run: {len(errors_in_run)}")
            for i, err in enumerate(errors_in_run):
                logger.error(f"  Error {i+1}: Time: {err['time']}, Details: {err['error']}")
                if 'file' in err: logger.error(f"     File: {err['file']}")
                if 'message_id' in err: logger.error(f"     Message ID: {err['message_id']}")
        else:
            logger.info("No errors recorded during this run.")
        logger.info("-------------------------")

def main():
    print(f"[{datetime.now().strftime('%Y-%m-%d %H:%M:%S')}] Manual email check for {SENDER_EMAIL} starting...")
    process_emails_manually()
    print(f"[{datetime.now().strftime('%Y-%m-%d %H:%M:%S')}] Manual email check finished.")
    if errors_in_run:
        print(f"[{datetime.now().strftime('%Y-%m-%d %H:%M:%S')}] Completed with {len(errors_in_run)} errors. Check logs and Slack for details.")
    elif last_run_status == "Completed - No new messages":
         print(f"[{datetime.now().strftime('%Y-%m-%d %H:%M:%S')}] No new messages found to process.")
    else:
        print(f"[{datetime.now().strftime('%Y-%m-%d %H:%M:%S')}] Process completed. Status: {last_run_status}")

if __name__ == "__main__":
    print("Starting manual email processor script...")
    if os.path.exists('token.pickle'):
        print("INFO: Found existing 'token.pickle'.")
        print("      If you encounter authentication issues (e.g., errors related to permissions or scopes),")
        print("      or if this is the first time granting Google Sheets access with this client_secret.json,")
        print("      you might need to delete 'token.pickle' manually and re-run the script to re-authorize.")
    else:
        print("INFO: 'token.pickle' not found. You will likely be prompted to authenticate with Google.")
    
    main() 