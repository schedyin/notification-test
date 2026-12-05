// Vercel serverless function: POST /api/send
// Verifies the admin's Firebase login, then sends an FCM push to the "all_users" topic.
const admin = require("firebase-admin");

if (!admin.apps.length) {
  admin.initializeApp({
    credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)),
  });
}

const TOPIC = "all_users";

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
    const id = await admin.messaging().send({
      topic: TOPIC,
      notification: { title: String(title).slice(0, 100), body: String(body).slice(0, 500) },
      android: { priority: "high" },
    });

    return res.status(200).json({ ok: true, id });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: err.message || "Failed to send" });
  }
};
