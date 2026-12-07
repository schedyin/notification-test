# Schedy admin

Deployed on Vercel (root directory = repo root).

* `index.html` + `api/send.js` – send a push notification to all app users.
* `midweek.html`, `sunday.html`, `field-service.html` – create, publish and manage schedules in Firestore
  (version + change log, see `docs/MIDWEEK_SYNC.md` in the CongSchedy app repo).
* `schedule-admin.js` + `admin.css` – the shared core (login, schedules, publish/unpublish, atomic version + change-log
  transaction). Each page only supplies its collection names and its form: `formHtml`, `collect()`, `fill()`, `summary()`.
  To add another type: copy `sunday.html`, change the config and the form.

| Page | Collection | Items | Meta doc |
|------|------------|-------|----------|
| Midweek | `midweek_schedule` | `weeks` | `meta_data/midweek_updates` |
| Sunday | `sunday_schedule` | `meetings` | `meta_data/sunday_updates` |
| Field service | `field_service_schedule` | `days` | `meta_data/field_service_updates` |

All pages use the same Firebase email/password login. Vercel env vars: `FIREBASE_SERVICE_ACCOUNT`, `ADMIN_EMAILS`.
Firestore rules live in the CongSchedy repo (`firestore.rules`); the admin emails there must match `ADMIN_EMAILS`.
Deploy the updated rules before using the Sunday and Field service pages.
