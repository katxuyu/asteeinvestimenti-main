# Google Services Module

This folder contains all Google-related functionality for the application, including Google Sheets integration and email processing.

## Files Overview

### JavaScript/Node.js Files

- **`auth.js`** - Google API authentication handler
  - Supports both service account and OAuth2 authentication
  - Handles token refresh and conversion from pickle to JSON format
  - Integrates with Slack notifications for error reporting

- **`sheets.js`** - Google Sheets data operations
  - Fetches property details from Google Sheets
  - Configurable spreadsheet ID and sheet name
  - Robust error handling and logging

### Python Files

- **`email_processor.py`** - Automated email processing with Google Sheets integration
  - Processes emails from specified senders
  - Extracts attachments and uploads data to Google Sheets
  - Runs as a scheduled service with web interface on port 8001
  - Includes Gmail API integration and Slack notifications

- **`manual_email_processor.py`** - Manual email processing script
  - Similar functionality to email_processor.py but for manual execution
  - Processes unread emails from specified senders
  - Uploads extracted data to Google Sheets

- **`convert_pickle_token.py`** - Token conversion utility
  - Converts legacy token.pickle files to token.json format
  - Used by the Node.js authentication system for compatibility

- **`requirements.txt`** - Python dependencies
  - Lists all required Python packages for Google services
  - Includes Google API client libraries, pandas, flask, etc.

## Configuration

The Google services are configured through environment variables and config files:

- `GOOGLE_SHEETS_SPREADSHEET_ID` - Target spreadsheet ID (defaults to hardcoded value)
- `GOOGLE_SHEETS_SHEET_NAME` - Target sheet name (defaults to "IMMOBILI")
- `GOOGLE_APPLICATION_CREDENTIALS` - Path to service account key file
- `GOOGLE_OAUTH_ACCESS_TOKEN` - OAuth access token (if using OAuth)
- `GOOGLE_OAUTH_REFRESH_TOKEN` - OAuth refresh token (if using OAuth)

## Authentication Methods

1. **Service Account** (Recommended for production)
   - Uses `serviceAccountKey.json` or `GOOGLE_APPLICATION_CREDENTIALS`
   - No user interaction required

2. **OAuth2** (For development/testing)
   - Uses `client_secret.json` and stored tokens
   - Supports token refresh and conversion from pickle format

## Usage

### From Node.js Application
```javascript
import { fetchPropertyDetails } from './google/sheets.js';

const propertyData = await fetchPropertyDetails('PROPERTY_ID');
```

### Python Scripts
```bash
# Install dependencies
pip install -r google/requirements.txt

# Run email processor
python google/email_processor.py

# Run manual email processor
python google/manual_email_processor.py
```

## Error Handling

All Google services include comprehensive error handling with:
- Detailed logging
- Slack notification integration
- Graceful fallbacks
- Authentication retry logic

## Security Notes

- Keep `serviceAccountKey.json` and `client_secret.json` secure
- Never commit authentication files to version control
- Use environment variables for sensitive configuration
- Regularly rotate service account keys 