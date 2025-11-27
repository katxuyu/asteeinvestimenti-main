import { saveSlackInstallation } from './tokens.js';
import { sendNonFatalSlackNotification } from './notifications.js';
import { SLACK_CLIENT_ID, SLACK_CLIENT_SECRET, SLACK_SCOPES, SLACK_REDIRECT_URI } from '../config.js';
import { createSlackFetch } from '../utils.js';

export function registerSlackRoutes(fastify) {
    // Route to start Slack OAuth flow
    fastify.get('/slack/auth', async (request, reply) => {
        const clientId = SLACK_CLIENT_ID;
        const scopes = SLACK_SCOPES; // e.g., "chat:write,commands"
        const redirectUri = SLACK_REDIRECT_URI;

        if (!clientId || !scopes || !redirectUri) {
            console.error("[Slack OAuth] Missing SLACK_CLIENT_ID, SLACK_SCOPES, or SLACK_REDIRECT_URI in config");
            sendNonFatalSlackNotification(
                "Slack OAuth Config Error",
                "[Slack OAuth] Missing SLACK_CLIENT_ID, SLACK_SCOPES, or SLACK_REDIRECT_URI in config. Cannot initiate OAuth flow.",
                { clientIdMissing: !clientId, scopesMissing: !scopes, redirectUriMissing: !redirectUri, function: "/slack/auth route" }
            );
            return reply.code(500).send({ status: "error", message: "Slack OAuth not configured on server." });
        }

        const params = new URLSearchParams({
            client_id: clientId,
            scope: scopes,
            redirect_uri: redirectUri,
            // state: 'some-random-state-string' // Optional: for security, generate and validate
        });

        const slackAuthUrl = `https://slack.com/oauth/v2/authorize?${params.toString()}`;
        console.log(`[Slack OAuth] Redirecting user to Slack authorization URL: ${slackAuthUrl}`);
        return reply.redirect(slackAuthUrl);
    });

    // Slack OAuth Callback Route
    fastify.get('/slack/callback', async (request, reply) => {
        const code = request.query.code;
        const error = request.query.error;

        if (error) {
            console.error(`[Slack OAuth Callback] Error received from Slack: ${error}`);
            return reply.code(400).send({ status: "error", message: `Slack OAuth failed: ${error}` });
        }

        if (!code) {
            console.warn("[Slack OAuth Callback] Callback received without authorization code.");
            return reply.code(400).send({ status: "error", message: "OAuth failed: No code provided by Slack" });
        }

        const clientId = SLACK_CLIENT_ID;
        const clientSecret = SLACK_CLIENT_SECRET;
        const redirectUri = SLACK_REDIRECT_URI;

        if (!clientId || !clientSecret || !redirectUri) {
            console.error("[Slack OAuth Callback] Missing SLACK_CLIENT_ID, SLACK_CLIENT_SECRET, or SLACK_REDIRECT_URI in config for token exchange.");
            sendNonFatalSlackNotification(
                "Slack OAuth Callback Config Error",
                "[Slack OAuth Callback] Missing SLACK_CLIENT_ID, SLACK_CLIENT_SECRET, or SLACK_REDIRECT_URI in config for token exchange.",
                { clientIdMissing: !clientId, clientSecretMissing: !clientSecret, redirectUriMissing: !redirectUri, function: "/slack/callback route" }
            );
            return reply.code(500).send({ status: "error", message: "Slack OAuth configuration incomplete on server for token exchange." });
        }

        const tokenPayload = new URLSearchParams({
            client_id: clientId,
            client_secret: clientSecret,
            code: code,
            redirect_uri: redirectUri,
        });

        console.log("[Slack OAuth Callback] Exchanging authorization code for Slack tokens...");
        try {
            const robustFetch = createSlackFetch('[SLACK OAuth]');
            const response = await robustFetch("https://slack.com/api/oauth.v2.access", {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body: tokenPayload,
            });

            const responseText = await response.text();
            console.log(`[Slack OAuth Callback] Token Exchange Response Status: ${response.status}`);
            
            let tokenData;
            try {
                tokenData = JSON.parse(responseText);
            } catch (parseErr) {
                console.error(`[Slack OAuth Callback] Failed to parse JSON response from Slack token exchange: ${responseText}`, parseErr);
                return reply.code(500).send({ status: "error", message: "Failed to parse Slack token response." });
            }

            if (!tokenData.ok || !tokenData.access_token) {
                console.error(`[Slack OAuth Callback] Slack token exchange failed or access_token missing. Details: ${responseText}`);
                return reply.code(500).send({ status: "error", message: `Slack token exchange failed: ${tokenData.error || responseText}` });
            }
            
            // Assuming bot token based on typical bot scope requests like chat:write
            const installationDetails = {
                team_id: tokenData.team?.id,
                app_id: tokenData.app_id,
                bot_user_id: tokenData.bot_user_id,
                bot_access_token: tokenData.access_token, // This is the bot token
                bot_scope: tokenData.scope,
                token_type: tokenData.token_type, // Should be 'bot'
                enterprise_id: tokenData.enterprise?.id || null,
                authed_user_id: tokenData.authed_user?.id, // User who installed
                is_enterprise_install: tokenData.is_enterprise_install || false,
                token_details_json: responseText, // Store the raw response
            };

            if (!installationDetails.team_id) {
                console.error(`[Slack OAuth Callback] team.id missing in Slack token response. Cannot save installation. Response: ${responseText}`);
                return reply.code(500).send({ status: "error", message: "Token exchange response missing team.id." });
            }
            if (installationDetails.token_type !== 'bot') {
                 console.warn(`[Slack OAuth Callback] Expected token_type 'bot' but received '${installationDetails.token_type}'. Ensure your SLACK_SCOPES are bot scopes.`);
            }

            const saveSuccess = await saveSlackInstallation(installationDetails);

            if (saveSuccess) {
                console.log(`[Slack OAuth Callback] Successfully obtained and saved Slack tokens for team ${installationDetails.team_id}.`);
                return reply.send({ status: "success", message: `Slack OAuth successful for team ${installationDetails.team_id} and tokens stored. Your app is now connected to this Slack workspace.` });
            } else {
                console.error(`[Slack OAuth Callback] Failed to save Slack tokens to database for team ${installationDetails.team_id} after successful exchange.`);
                return reply.code(500).send({ status: "error", message: `Token exchange successful for team ${installationDetails.team_id} but failed to save tokens.` });
            }

        } catch (e) {
            console.error(`[Slack OAuth Callback] Unexpected error during Slack token exchange: ${e.message}`, e);
            sendNonFatalSlackNotification(
                "Slack OAuth Callback Exception",
                `[Slack OAuth Callback] Unexpected error during Slack token exchange: ${e.message}`,
                { code, error: e.stack, function: "/slack/callback route" }
            );
            return reply.code(500).send({ status: "error", message: `Internal server error during Slack token exchange: ${e.message}` });
        }
    });
} 