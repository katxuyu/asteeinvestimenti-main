import { google } from 'googleapis';
import { sendNonFatalSlackNotification } from '../slack/notifications.js';

const SCOPES = ['https://www.googleapis.com/auth/spreadsheets.readonly'];

/**
 * Get authenticated Google Sheets service
 * Tries multiple authentication methods in order of preference
 * @returns {Promise<Object>} Google Sheets service instance
 */
export async function getSheetsService() {
    try {
        // Method 1: Try Service Account authentication first (serviceAccountKey.json)
        try {
            console.log("[GOOGLE SHEETS AUTH] Attempting service account authentication...");
            
            let serviceAccountAuth;
            
            // Check if GOOGLE_APPLICATION_CREDENTIALS env var is set
            if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
                console.log("[GOOGLE SHEETS AUTH] Using GOOGLE_APPLICATION_CREDENTIALS environment variable");
                serviceAccountAuth = new google.auth.GoogleAuth({
                    scopes: SCOPES,
                    keyFilename: process.env.GOOGLE_APPLICATION_CREDENTIALS
                });
            } else {
                // Try to use serviceAccountKey.json directly
                console.log("[GOOGLE SHEETS AUTH] Using serviceAccountKey.json file");
                const fs = await import('fs');
                const path = await import('path');
                
                const serviceAccountPath = path.resolve('./serviceAccountKey.json');
                if (fs.existsSync(serviceAccountPath)) {
                    serviceAccountAuth = new google.auth.GoogleAuth({
                        scopes: SCOPES,
                        keyFilename: serviceAccountPath
                    });
                } else {
                    throw new Error("serviceAccountKey.json not found");
                }
            }
            
            const authClient = await serviceAccountAuth.getClient();
            console.log("[GOOGLE SHEETS AUTH] Service account authentication successful");
            return google.sheets({ version: 'v4', auth: authClient });
            
        } catch (serviceAccountError) {
            console.warn("[GOOGLE SHEETS AUTH] Service account authentication failed:", serviceAccountError.message);
            
            // Method 2: Try OAuth2 authentication with stored tokens
            console.log("[GOOGLE SHEETS AUTH] Attempting OAuth2 authentication...");
            
            const fs = await import('fs');
            const path = await import('path');
            
            // Load client secrets
            const clientSecretPath = path.resolve('./client_secret.json');
            if (!fs.existsSync(clientSecretPath)) {
                throw new Error("client_secret.json not found for OAuth2 authentication");
            }
            
            const clientSecretContent = fs.readFileSync(clientSecretPath, 'utf8');
            const clientSecret = JSON.parse(clientSecretContent);
            const { client_id, client_secret: secret, redirect_uris } = clientSecret.installed;
            
            // Create OAuth2 client
            const oauth2Client = new google.auth.OAuth2(
                client_id,
                secret,
                redirect_uris[0]
            );
            
            // Try to load existing token from token.json (if available)
            const tokenJsonPath = path.resolve('./token.json');
            const tokenPicklePath = path.resolve('./token.pickle');
            
            // If token.json doesn't exist but token.pickle does, try to convert it
            if (!fs.existsSync(tokenJsonPath) && fs.existsSync(tokenPicklePath)) {
                console.log("[GOOGLE SHEETS AUTH] token.json not found, attempting to convert token.pickle");
                try {
                    const { spawn } = await import('child_process');
                    
                    // Try to convert pickle to JSON using Python script
                    console.log("[GOOGLE SHEETS AUTH] Converting token.pickle to token.json...");
                    const pythonProcess = spawn('python3', ['./google/convert_pickle_token.py'], {
                        stdio: ['pipe', 'pipe', 'pipe']
                    });
                    
                    let stdout = '';
                    let stderr = '';
                    
                    pythonProcess.stdout.on('data', (data) => {
                        stdout += data.toString();
                    });
                    
                    pythonProcess.stderr.on('data', (data) => {
                        stderr += data.toString();
                    });
                    
                    await new Promise((resolve, reject) => {
                        pythonProcess.on('close', (code) => {
                            if (code === 0) {
                                console.log("[GOOGLE SHEETS AUTH] Pickle conversion successful:", stdout);
                                resolve();
                            } else {
                                console.error("[GOOGLE SHEETS AUTH] Pickle conversion failed:", stderr);
                                reject(new Error(`Python conversion failed with code ${code}: ${stderr}`));
                            }
                        });
                    });
                } catch (conversionError) {
                    console.warn("[GOOGLE SHEETS AUTH] Failed to convert token.pickle:", conversionError.message);
                }
            }
            
            // Now try to load token.json (either existing or newly converted)
            if (fs.existsSync(tokenJsonPath)) {
                console.log("[GOOGLE SHEETS AUTH] Loading token from token.json");
                const tokenContent = fs.readFileSync(tokenJsonPath, 'utf8');
                const tokens = JSON.parse(tokenContent);
                oauth2Client.setCredentials(tokens);
                
                console.log("[GOOGLE SHEETS AUTH] OAuth2 authentication successful with token.json");
                return google.sheets({ version: 'v4', auth: oauth2Client });
            }
            
            // If no token.json, check for environment variables with OAuth tokens
            if (process.env.GOOGLE_OAUTH_ACCESS_TOKEN && process.env.GOOGLE_OAUTH_REFRESH_TOKEN) {
                console.log("[GOOGLE SHEETS AUTH] Using OAuth tokens from environment variables");
                oauth2Client.setCredentials({
                    access_token: process.env.GOOGLE_OAUTH_ACCESS_TOKEN,
                    refresh_token: process.env.GOOGLE_OAUTH_REFRESH_TOKEN,
                    token_type: 'Bearer',
                    expiry_date: process.env.GOOGLE_OAUTH_EXPIRY_DATE ? parseInt(process.env.GOOGLE_OAUTH_EXPIRY_DATE) : undefined
                });
                
                console.log("[GOOGLE SHEETS AUTH] OAuth2 authentication successful with environment variables");
                return google.sheets({ version: 'v4', auth: oauth2Client });
            }
            
            // If we reach here, we need to generate a new OAuth token
            throw new Error("No valid OAuth2 tokens found. Please run the OAuth2 setup process.");
        }
        
    } catch (error) {
        console.error("[GOOGLE SHEETS AUTH] All authentication methods failed:", error.message);
        
        // Send detailed error notification
        const fs = await import('fs');
        await sendNonFatalSlackNotification(
            "Google Sheets Authentication Failed",
            `Failed to authenticate with Google Sheets API. All authentication methods failed. Error: ${error.message}`,
            { 
                error: error.stack,
                availableFiles: {
                    serviceAccountKey: fs.existsSync('./serviceAccountKey.json'),
                    clientSecret: fs.existsSync('./client_secret.json'),
                    tokenJson: fs.existsSync('./token.json'),
                    tokenPickle: fs.existsSync('./token.pickle')
                },
                environmentVariables: {
                    GOOGLE_APPLICATION_CREDENTIALS: !!process.env.GOOGLE_APPLICATION_CREDENTIALS,
                    GOOGLE_OAUTH_ACCESS_TOKEN: !!process.env.GOOGLE_OAUTH_ACCESS_TOKEN,
                    GOOGLE_OAUTH_REFRESH_TOKEN: !!process.env.GOOGLE_OAUTH_REFRESH_TOKEN
                }
            }
        );
        
        throw new Error(`Failed to authenticate with Google Sheets API: ${error.message}`);
    }
} 