// Vercel serverless function: GET /api/firebase-config
// Serves the Firebase *web* config (public values) from the FIREBASE_WEB_CONFIG env var.
// Never return FIREBASE_SERVICE_ACCOUNT here: it holds the private key.
module.exports = (req, res) => {
  let config;
  try {
    config = JSON.parse(process.env.FIREBASE_WEB_CONFIG);
    if (!config.apiKey || !config.projectId) throw new Error("incomplete");
  } catch {
    return res.status(500).send("FIREBASE_WEB_CONFIG is missing or invalid");
  }
  res.setHeader("Content-Type", "text/javascript; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  return res.status(200).send("export default " + JSON.stringify(config) + ";");
};
