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
| Members | `members` (+ `users`) | – | `meta_data/members_updates` |

All pages use the same Firebase email/password login. Vercel env vars: `FIREBASE_SERVICE_ACCOUNT`, `FIREBASE_WEB_CONFIG` (web app config as one-line JSON), `ADMIN_EMAILS`.
Firestore rules live in the CongSchedy repo (`firestore.rules`); the admin emails there must match `ADMIN_EMAILS`.
Deploy the updated rules before using the Sunday and Field service pages.

## Look and feel

All pages share the Schedy dashboard design: violet primary `#673de6`, DM Sans, white rounded cards on a light grey page, 14px-radius buttons,
a pill section nav and a dark violet sign-in screen. Tokens live at the top of `admin.css`; `index.html` carries the same tokens in its own `<style>`.
`nav-scroll.js` keeps the current section visible in the scrollable nav on phones.

## Members, linking and families (`members.html`)

* **Members** – add / edit / delete. Each save is one transaction (member doc + change-log entry + version bump).
* **Signed-up users** – everyone who signed in to the app (`users/{uid}`, written by the app). Link an email to a member here,
  or from *Edit member > Linked email*. One email per member. The app then shows that member's meeting parts to that person.
* **Families** – create a family from a set of members. The family name is copied onto each member (`familyId`, `family`),
  so the app gets it through the normal members sync. A person sees their own parts and their family's.

## Member details and groups (`members.html`)

* **Add member flow** – name, gender, then Baptised / Unbaptised / Enrolled in school. *Baptised* asks Pioneer yes/no; *male + baptised* also asks
  Ministerial servant / Elder (leave as None = publisher). Saved as `gender`, `status`, `pioneer`, `appointment`, plus a readable `role` label for the app.
* **Phone numbers** – every member needs a mobile number and an emergency contact number. They are stored in `member_contacts/{memberId}`
  (`mobile`, `emergency`), NOT on the member doc, because members are readable by every app user. Admin-only rules needed, e.g.
  `match /member_contacts/{id} { allow read, write: if isAdmin(); }` (use the same admin check as the other collections).
* **Groups tab** – create a group (name + members), edit it, delete it, and see every group's members. A member is in one group
  (`groupId` + `group` name on the member doc, same pattern as families, so it syncs through the normal members change log).

## Who-does-what dropdowns (`midweek.html`, `sunday.html`)

Every "who" field is a dropdown of Members, with **Other (type a name)** for a visiting speaker or someone not in Members.
A part is saved as the name plus `<field>Id` (the member id). Schedules saved before this change still open: a typed name that
matches a member (ignoring case) is pre-selected, anything else stays under *Other*, and nothing is lost.
Members are read once when you sign in; reload the page after adding a member.

Deploy the updated `firestore.rules` (new `users/` block) from the CongSchedy repo before using the *Signed-up users* tab.
