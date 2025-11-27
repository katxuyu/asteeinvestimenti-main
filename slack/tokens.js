import { openTokenDb, closeTokenDb, runToken, getToken } from '../tokenDb.js';
import { sendNonFatalSlackNotification } from './notifications.js';

/**
 * Saves or updates a Slack installation's tokens in the database.
 * @param {object} installationData Parsed data from Slack's oauth.v2.access response.
 * @returns {Promise<boolean>} Success status
 */
export async function saveSlackInstallation(installationData) {
    if (!installationData || !installationData.team_id || !installationData.bot_access_token) {
        console.error("[DB Slack Install] Error saving Slack installation: team_id and bot_access_token are required.", installationData);
        sendNonFatalSlackNotification(
            "DB SlackInstall Arg Missing",
            `[DB Slack Install] Error saving Slack installation: team_id ('${installationData?.team_id}') and bot_access_token are required.`,
            { installationDataProvided: !!installationData, team_id_provided: !!installationData?.team_id, token_provided: !!installationData?.bot_access_token, function: "saveSlackInstallation" }
        );
        return false;
    }
    let db;
    try {
        db = await openTokenDb();
        const now = new Date().toISOString();
        // Use INSERT OR REPLACE to handle both new inserts and updates based on team_id
        const sql = `INSERT OR REPLACE INTO slack_installation_tokens
                     (team_id, app_id, bot_user_id, bot_access_token, bot_scope, token_type, enterprise_id, authed_user_id, is_enterprise_install, token_details_json, updated_at)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
        await runToken(db, sql, [
            installationData.team_id,
            installationData.app_id,
            installationData.bot_user_id,
            installationData.bot_access_token,
            installationData.bot_scope,
            installationData.token_type,
            installationData.enterprise_id,
            installationData.authed_user_id,
            installationData.is_enterprise_install,
            installationData.token_details_json,
            now
        ]);
        // For new inserts, created_at is handled by DEFAULT CURRENT_TIMESTAMP. For replacements, we only update 'updated_at'.
        // If precise created_at on conflict is needed, a more complex query or application logic would be required.

        console.log(`[DB Slack Install] Saved Slack installation tokens for team_id: ${installationData.team_id}`);
        return true;

    } catch (error) {
        console.error(`[DB Slack Install] Error saving Slack installation for team ${installationData.team_id}: ${error.message}`, { error });
        sendNonFatalSlackNotification(
            "DB SlackInstall Save Error",
            `[DB Slack Install] Error saving Slack installation for team ${installationData.team_id}. Error: ${error.message}`,
            { team_id: installationData.team_id, error: error.stack, function: "saveSlackInstallation" }
        );
        return false;
    } finally {
        await closeTokenDb(db);
    }
}

/**
 * Retrieves a Slack installation's details for a specific team from the database.
 * @param {string} team_id The Slack Team ID.
 * @returns {Promise<Object|null>} Installation data or null if not found/error.
 */
export async function getSlackInstallation(team_id) {
    if (!team_id) {
        console.error("[DB Slack Install] Error retrieving Slack installation: team_id is required.");
        sendNonFatalSlackNotification(
            "DB SlackInstall Get Arg Missing",
            `[DB Slack Install] Error retrieving Slack installation: team_id is required. Provided: '${team_id}'.`,
            { team_id, function: "getSlackInstallation" }
        );
        return null;
    }
    let db;
    try {
        db = await openTokenDb();
        const row = await getToken(db,
            `SELECT team_id, app_id, bot_user_id, bot_access_token, bot_scope, token_type, enterprise_id, authed_user_id, is_enterprise_install, token_details_json, created_at, updated_at
             FROM slack_installation_tokens
             WHERE team_id = ?`,
            [team_id]
        );

        if (row) {
            // Parse token_details_json if needed, or return as is
            // For now, just return the row.
            return row;
        }
        console.log(`[DB Slack Install] No Slack installation found for team_id: ${team_id}`);
        return null;
    } catch (error) {
        console.error(`[DB Slack Install] Error retrieving Slack installation for team ${team_id}: ${error.message}`, { error });
        sendNonFatalSlackNotification(
            "DB SlackInstall Get Error",
            `[DB Slack Install] Error retrieving Slack installation for team ${team_id}. Error: ${error.message}`,
            { team_id, error: error.stack, function: "getSlackInstallation" }
        );
        return null;
    } finally {
        await closeTokenDb(db);
    }
}

/**
 * Retrieves any available Slack bot token from the database.
 * Useful for single-workspace installations where any stored token is the correct one.
 * @returns {Promise<{token: string, team_id: string}|null>} Token and team_id or null.
 */
export async function getAnySlackBotToken() {
    let db;
    try {
        db = await openTokenDb();
        // Fetch the first available bot token.
        // Add ORDER BY if there's a preference (e.g., most recently updated).
        const row = await getToken(db,
            `SELECT team_id, bot_access_token
             FROM slack_installation_tokens
             WHERE bot_access_token IS NOT NULL
             LIMIT 1`
        );

        if (row && row.bot_access_token) {
            console.log(`[DB Slack Token] Using Slack bot token for team_id: ${row.team_id}`);
            return { token: row.bot_access_token, team_id: row.team_id };
        }
        console.warn("[DB Slack Token] No Slack bot token found in the database. OAuth might be needed.");
        sendNonFatalSlackNotification(
            "DB SlackToken GetAny Not Found",
            "[DB Slack Token] No Slack bot token found in the database. OAuth might be needed.",
            { function: "getAnySlackBotToken" }
        );
        return null;
    } catch (error) {
        console.error("[DB Slack Token] Error retrieving any Slack bot token:", error);
        sendNonFatalSlackNotification(
            "DB SlackToken GetAny Error",
            `[DB Slack Token] Error retrieving any Slack bot token. Error: ${error.message}`,
            { error: error.stack, function: "getAnySlackBotToken" }
        );
        return null;
    } finally {
        await closeTokenDb(db);
    }
} 