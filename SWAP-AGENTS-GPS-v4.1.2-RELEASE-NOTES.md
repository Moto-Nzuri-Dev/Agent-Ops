# Moto Nzuri Swap Agents GPS capture — v4.1.2

## What changed
- Added automatic high-accuracy GPS capture to the existing Swap Agents onboarding form.
- If browser location permission is already granted, capture starts automatically when the page opens. If permission has not been granted, the user starts capture with the **Capture GPS location** button so the browser can show its permission prompt.
- Uses `watchPosition` with `enableHighAccuracy: true`, `maximumAge: 0`, and tracks the best reported horizontal accuracy.
- Accuracy checkpoints run at 15, 30, and 60 seconds. The form accepts a fix early when it meets the checkpoint threshold (25 m at 15 s, 35 m at 30 s, 50 m at 60 s). Otherwise, after 60 seconds it offers the best available fix for explicit acceptance or manual coordinate entry.
- Latitude and longitude must be entered together. Manual coordinates are clearly marked as manual and do not claim a GPS accuracy value.
- Stores GPS accuracy in metres, capture method, and capture timestamp with the onboarding record; includes these fields in the CSV export and shared records table.
- Does not track users in the background. GPS runs only during the onboarding capture workflow and is stopped when a fix is accepted or the attempt ends.

## Deployment
1. Back up the current project.
2. In Supabase SQL Editor, run `supabase/v4.1.2_swap_agents_gps_metadata_migration.sql`.
3. Replace the project files with this release and deploy/restart the application.
4. Open **Moto Nzuri Swap Agents** over HTTPS, physically at a shop, allow location permission, and test the 15/30/60-second flow on a phone with location enabled.

## Accuracy note
Browser GPS accuracy is an estimate supplied by the device and can vary with phone hardware, permission settings, indoor conditions, and satellite/network reception. The app records the reported accuracy; it cannot guarantee survey-grade coordinates. For best results, test outdoors or near an open area and verify the pin corresponds to the shop.
