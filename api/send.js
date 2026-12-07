// Vercel serverless function: POST /api/send
// Verifies the admin's Firebase login, then sends an FCM push to the "all_users" topic.
const admin = require("firebase-admin");

if (!admin.apps.length) {
  admin.initializeApp({
    credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)),
  });
}

const TOPIC = "all_users";
const FCM_CHANNEL_ID = "fcm_default";   // must match AppNotifications.FCM_CHANNEL_ID in the CongSchedy app (main)
const TTL_MS = 28 * 24 * 60 * 60 * 1000;          // FCM maximum: 28 days
const RETRYABLE = new Set([
  "messaging/internal-error", "messaging/server-unavailable", "messaging/message-rate-exceeded",
  "messaging/device-message-rate-exceeded", "messaging/topics-message-rate-exceeded",
]);

const sleep = ms => new Promise(r => setTimeout(r, ms));

// Retry transient FCM failures a few times so a hiccup never silently drops an announcement.
async function sendWithRetry(message, attempts = 4) {
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    try {
      return await admin.messaging().send(message);
    } catch (err) {
      lastErr = err;
      if (!RETRYABLE.has(err.code)) throw err;
      await sleep(500 * 2 ** i);
    }
  }
  throw lastErr;
}

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  try {
    // 1. Verify who is calling
    const token = (req.headers.authorization || "").replace("Bearer ", "");
    if (!token) return res.status(401).json({ error: "Not signed in" });
    const decoded = await admin.auth().verifyIdToken(token);

    // 2. Only allow listed admin emails
    const allowed = (process.env.ADMIN_EMAILS || "")
      .split(",").map(e => e.trim().toLowerCase()).filter(Boolean);
    if (!decoded.email || !allowed.includes(decoded.email.toLowerCase())) {
      return res.status(403).json({ error: "This account is not an admin" });
    }

    // 3. Validate input
    const { title, body } = req.body || {};
    if (!title || !body) return res.status(400).json({ error: "Title and message are required" });

    // 4. Send to everyone subscribed to the topic
    const id = await sendWithRetry({
      topic: TOPIC,
      notification: { title: String(title).slice(0, 100), body: String(body).slice(0, 500) },
      android: {
        priority: "high",
        // Keep the message for up to 28 days (the FCM maximum) so a phone that is offline or switched off
        // still receives it as soon as it is back online. No collapseKey: every notification is kept
        // (FCM stores up to 100 pending messages per device), none replaces another.
        ttl: TTL_MS,
        notification: { channelId: FCM_CHANNEL_ID, priority: "high", defaultSound: true },
      },
      data: { type: "announcement", sentAt: String(Date.now()) },
    });

    return res.status(200).json({ ok: true, id });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: err.message || "Failed to send" });
  }
};
