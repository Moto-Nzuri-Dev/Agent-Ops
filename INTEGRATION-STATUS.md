# Integration Status — v4.1.0

Implemented in this source package:
- Shared Shops Map & Route Plan page, linked from all active portals and embedded as a tab below Shops & Agents in Admin.
- Map aggregation from the bundled master map dataset, master seed, agent form submissions, representative submissions and onboarding records.
- Admin-only shop GPS override create/update/delete without rewriting original submissions.
- In-app route builder with stop sequencing, route calculation, save/update, route status and stop progress.
- Day/week/month/year submission history.
- Activity audit trail, login events, write-action events and active-session heartbeat.
- Admin overview clickable totals and global search.
- Explicit GPS capture helper for coordinate forms.

Requires deployment:
- Apply `supabase/v4.1.0_operations_routes_activity_migration.sql`.
- Deploy and restart the Node.js service.

Not verified against live infrastructure:
- Supabase migration execution and production data permissions.
- Real device GPS and browser geolocation permissions.
- Availability and routing accuracy of public OpenStreetMap / OSRM services.
