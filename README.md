# Schedy admin

Deployed on Vercel (root directory = repo root).

* `index.html` + `api/send.js` – send a push notification to all app users (unchanged).
* `midweek.html` – create, publish and manage midweek meeting schedules in Firestore
  (version + change log, see `docs/MIDWEEK_SYNC.md` in the CongSchedy app repo).

Both pages use the same Firebase email/password login. Vercel env vars: `FIREBASE_SERVICE_ACCOUNT`, `ADMIN_EMAILS`.
Firestore rules live in the CongSchedy repo (`firestore.rules`); the admin emails there must match `ADMIN_EMAILS`.
