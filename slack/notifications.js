import { SLACK_WEBHOOK_URL, SLACK_BOOKING_CHANNEL_ID } from '../config.js';
import { getAnySlackBotToken } from './tokens.js';
import { createSlackFetch } from '../utils.js';

export async function sendSlackNotification(error) {
	if (!SLACK_WEBHOOK_URL) {
		console.error('SLACK_WEBHOOK_URL not set. Cannot send Slack notification.');
		return;
	}

	// Construct a Slack Block Kit payload for better formatting
	const payload = {
		blocks: [
			{
				"type": "header",
				"text": {
					"type": "plain_text",
					"text": "🚨 Fatal Server Error Occurred",
					"emoji": true
				}
			},
			{
				"type": "section",
				"text": {
					"type": "mrkdwn",
					"text": "<!channel> 🚨 FATAL ERROR - Immediate attention required!"
				}
			},
			{
				"type": "section",
				"fields": [
					{
						"type": "mrkdwn",
						"text": `*Timestamp:*\n${new Date().toISOString()}`
					}
				]
			},
			{
				"type": "section",
				"text": {
					"type": "mrkdwn",
					"text": `*Error Message:*\n${error.message || 'Unknown error'}`
				}
			},
			{
				"type": "divider"
			},
			{
				"type": "section",
				"text": {
					"type": "mrkdwn",
					"text": `*Stack Trace:*\n\`\`\`${error.stack || 'No stack trace available'}\`\`\``
				}
			}
		]
	};

	try {
		console.log(`Sending fatal error notification to Slack: ${error.message}`);
		const robustFetch = createSlackFetch('[SLACK Fatal Error]');
		
		const response = await robustFetch(SLACK_WEBHOOK_URL, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(payload)
		});

		if (!response.ok) {
			// Log Slack's error response if possible
			const responseBody = await response.text();
			console.error(`Error sending Slack notification: ${response.status} ${response.statusText} - Response: ${responseBody}`);
		} else {
			console.log('Fatal error Slack notification sent successfully.');
		}
	} catch (webhookError) {
		console.error('Failed to send Slack notification:', webhookError);
	}
}

// Function to send Slack notification for successful bookings
export async function sendSlackBookingNotification(contactId, fullName, callType) {
	const channelId = SLACK_BOOKING_CHANNEL_ID;
	const locationIdForUrl = 'qt0U1JiBJpfcwqtT7TdV';

	if (!channelId) {
		console.error('[Slack Booking Notify] SLACK_BOOKING_CHANNEL_ID not set. Cannot send notification.');
		return;
	}

	const tokenInfo = await getAnySlackBotToken();
	if (!tokenInfo || !tokenInfo.token) {
		console.error('[Slack Booking Notify] No Slack Bot Token available/configured through OAuth. Please complete Slack App OAuth flow.');
		return;
	}
	const botToken = tokenInfo.token;

	let prefix = "";
	if (callType === "inbound") {
		prefix = "[Flavia] ";
	} else if (callType === "outbound") {
		prefix = "[Giulio] ";
	}

	const messageText = `${prefix}✅ Nuovo Appuntamento prenotato dall\'AI con <https://app.delera.io/v2/location/${locationIdForUrl}/contacts/detail/${contactId}|${fullName}>`;

	const payload = {
		channel: channelId,
		text: messageText,
	};

	try {
		console.log(`[Slack Booking Notify] Sending notification for contact ${contactId} to channel ${channelId} using token for team ${tokenInfo.team_id}.`);
		const robustFetch = createSlackFetch('[SLACK Booking]');

		const response = await robustFetch('https://slack.com/api/chat.postMessage', {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				'Authorization': `Bearer ${botToken}`
			},
			body: JSON.stringify(payload)
		});

		const responseBody = await response.json();

		if (!response.ok || !responseBody.ok) {
			console.error(`[Slack Booking Notify] Error sending notification: ${response.status} ${response.statusText} - Slack Error: ${responseBody.error || JSON.stringify(responseBody)}`);
		} else {
			console.log('[Slack Booking Notify] Booking notification sent successfully.');
		}
	} catch (error) {
		console.error('[Slack Booking Notify] Failed to send notification:', error);
	}
}

export async function sendNonFatalSlackNotification(errorTitle, errorMessage, details = null) {
	if (!SLACK_WEBHOOK_URL) {
		console.error('[SLACK NOTIFY] SLACK_WEBHOOK_URL not set. Cannot send Slack notification.');
		return;
	}

	const blocks = [
		{
			"type": "header",
			"text": {
				"type": "plain_text",
				"text": `⚠️ Non-Fatal Issue: ${errorTitle}`,
				"emoji": true
			}
		},
		{
			"type": "section",
			"text": {
				"type": "mrkdwn",
				"text": "<!channel> Non-fatal issue detected"
			}
		},
		{
			"type": "section",
			"fields": [
				{
					"type": "mrkdwn",
					"text": `*Timestamp:*\n${new Date().toISOString()}`
				}
			]
		},
		{
			"type": "section",
			"text": {
				"type": "mrkdwn",
				"text": `*Message:*\n${errorMessage}`
			}
		}
	];

	if (details) {
		blocks.push({ "type": "divider" });
		blocks.push({
			"type": "section",
			"text": {
				"type": "mrkdwn",
				"text": `*Details:*\n\`\`\`\n${typeof details === 'string' ? details : JSON.stringify(details, null, 2)}\n\`\`\``
			}
		});
	}

	const payload = { blocks };

	try {
		console.log(`[SLACK NOTIFY] Sending non-fatal notification to Slack: ${errorTitle}`);
		const robustFetch = createSlackFetch('[SLACK Non-Fatal]');

		const response = await robustFetch(SLACK_WEBHOOK_URL, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(payload)
		});

		if (!response.ok) {
			const responseBody = await response.text();
			console.error(`[SLACK NOTIFY] Error sending Slack notification: ${response.status} ${response.statusText} - Response: ${responseBody}`);
		} else {
			console.log(`[SLACK NOTIFY] Non-fatal Slack notification sent successfully: ${errorTitle}`);
		}
	} catch (webhookError) {
		console.error('[SLACK NOTIFY] Failed to send Slack notification:', webhookError);
	}
}

export async function sendSlackFatalNotification(error) {
	if (!SLACK_WEBHOOK_URL) {
		console.error('SLACK_WEBHOOK_URL not set. Cannot send Slack notification.');
		return;
	}

	// Construct a Slack Block Kit payload for better formatting
	const payload = {
		blocks: [
			{
				"type": "header",
				"text": {
					"type": "plain_text",
					"text": "🚨 Fatal Server Error Occurred",
					"emoji": true
				}
			},
			{
				"type": "section",
				"text": {
					"type": "mrkdwn",
					"text": "<!channel> 🚨 FATAL ERROR - Immediate attention required!"
				}
			},
			{
				"type": "section",
				"fields": [
					{
						"type": "mrkdwn",
						"text": `*Timestamp:*\n${new Date().toISOString()}`
					}
				]
			},
			{
				"type": "section",
				"text": {
					"type": "mrkdwn",
					"text": `*Error Message:*\n${error.message || 'Unknown error'}`
				}
			},
			{
				"type": "divider"
			},
			{
				"type": "section",
				"text": {
					"type": "mrkdwn",
					"text": `*Stack Trace:*\n\`\`\`${error.stack || 'No stack trace available'}\`\`\``
				}
			}
		]
	};

	try {
		console.log(`Sending fatal error notification to Slack: ${error.message}`);
		const robustFetch = createSlackFetch('[SLACK Fatal Error Alt]');

		const response = await robustFetch(SLACK_WEBHOOK_URL, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(payload)
		});

		if (!response.ok) {
			// Log Slack's error response if possible
			const responseBody = await response.text();
			console.error(`Error sending Slack notification: ${response.status} ${response.statusText} - Response: ${responseBody}`);
		} else {
			console.log('Fatal error Slack notification sent successfully.');
		}
	} catch (webhookError) {
		console.error('Failed to send Slack notification:', webhookError);
	}
}

export async function sendNormalSlackNotification(title, message, details = null) {
	if (!SLACK_WEBHOOK_URL) {
		console.error('[SLACK NOTIFY] SLACK_WEBHOOK_URL not set. Cannot send Slack notification.');
		return;
	}

	const blocks = [
		{
			"type": "header",
			"text": {
				"type": "plain_text",
				"text": `⏸️ ${title}`,
				"emoji": true
			}
		},
		{
			"type": "section",
			"fields": [
				{
					"type": "mrkdwn",
					"text": `*Timestamp:*\n${new Date().toISOString()}`
				}
			]
		},
		{
			"type": "section",
			"text": {
				"type": "mrkdwn",
				"text": `*Message:*\n${message}`
			}
		}
	];

	if (details) {
		blocks.push({ "type": "divider" });
		blocks.push({
			"type": "section",
			"text": {
				"type": "mrkdwn",
				"text": `*Details:*\n\`\`\`\n${typeof details === 'string' ? details : JSON.stringify(details, null, 2)}\n\`\`\``
			}
		});
	}

	const payload = { blocks };

	try {
		console.log(`[SLACK NOTIFY] Sending normal notification to Slack: ${title}`);
		const robustFetch = createSlackFetch('[SLACK Normal]');

		const response = await robustFetch(SLACK_WEBHOOK_URL, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(payload)
		});

		if (!response.ok) {
			const responseBody = await response.text();
			console.error(`[SLACK NOTIFY] Error sending Slack notification: ${response.status} ${response.statusText} - Response: ${responseBody}`);
		} else {
			console.log(`[SLACK NOTIFY] Normal Slack notification sent successfully: ${title}`);
		}
	} catch (webhookError) {
		console.error('[SLACK NOTIFY] Failed to send Slack notification:', webhookError);
	}
} 