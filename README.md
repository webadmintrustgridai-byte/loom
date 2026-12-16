# Loom Studio

A Loom-inspired video recording and CMS application built with React 19, TypeScript,
TanStack Start/Router, Tailwind CSS v4, and Lucide.

## Run locally (Antigravity / any editor)

```bash
npm install
npm run dev
```

Open the URL Vite prints. Screen capture requires `localhost` or HTTPS and a desktop Chromium/Firefox browser.

## Structure

```
src/
  routes/            pages (file-based routes)
    login.tsx, signup.tsx
    _shell.tsx       sidebar layout wrapping the app pages
    _shell.dashboard.tsx, _shell.record.tsx, _shell.videos.index.tsx,
    _shell.videos.$videoId.tsx, _shell.shared.tsx, _shell.favorites.tsx, _shell.settings.tsx
  components/        app-shell, video-card, video-library, auth-form, logo
  lib/
    use-recorder.ts  real MediaRecorder + getDisplayMedia/getUserMedia hook
    video-store.tsx  in-memory library (swap for a cloud store later)
    videos.ts        types, helpers, clearly labelled SAMPLE_VIDEOS
  styles.css         design tokens
```

## Current implementation

- Recording, pause/resume/stop, playback preview and download use real browser APIs.
- The server includes registration/login APIs, hashed passwords, and HttpOnly session cookies.
- Uploaded video files use the configured server storage adapter; local filesystem storage is not durable on serverless hosting.
- Sample videos are marked "Sample" and have no media files.
- Screen + Cam mode shows a live webcam bubble; the saved file contains the screen + mic. Canvas compositing is a next step in `use-recorder.ts`.

## Google Sheets and Apps Script

The server can write CMS metadata to Google Sheets using a service account. Share the
spreadsheet with that service account and configure `GOOGLE_SHEETS_SPREADSHEET_ID`,
`GOOGLE_SERVICE_ACCOUNT_EMAIL`, and `GOOGLE_PRIVATE_KEY` as server-side environment
variables. The Apps Script endpoint is an optional webhook mirror for user, video,
transcript, and CMS metadata; it does not store video files or replace the app's
primary user/video storage. At present, core user and video records still use the
existing JSON stores and synchronize to Sheets; Sheets is not yet the primary store
for those records.
On Vercel, default JSON files use the writable `/tmp` directory instead of the read-only
deployment directory. Vercel's `/tmp` storage is ephemeral and not shared across instances,
so configure a persistent database before relying on registrations across deployments.

Assigned video submissions can create/update private WordPress posts using a
dedicated WordPress account and Application Password. Configure
`CMS_WORDPRESS_URL`, `CMS_WORDPRESS_USERNAME`, `CMS_WORDPRESS_APP_PASSWORD`, and
`APPLICATION_BASE_URL` server-side. The integration stores reviewer metadata and a
link to the authenticated app; it deliberately does not upload student video bytes
to the public WordPress Media Library. CMS posts use WordPress `private` visibility,
so reviewers also need an authorized WordPress account to open those post links.

The student assessment dashboard contains five required topics. Each assessment is
limited to 120–180 seconds, remains private in application storage, and is complete
only when the CMS returns a video media ID that is persisted with the submission.
`CMS_WORDPRESS_UPLOAD_MEDIA=true` enables the existing WordPress media upload path;
WordPress media URLs may be publicly accessible unless the CMS separately protects
attachments. Keep this option disabled until private media delivery and authorized
reviewer access have been verified on the CMS. With media upload disabled or
unsuccessful, the assessment is deliberately shown as failed/incomplete and can be
retried; a metadata-only private post does not count as a completed video assessment.
Student registration now uses a password-protected account instead of an unverified
name-and-contact check-in.

- CMS site: https://cms.govenics.com/
- WordPress posts API: https://cms.govenics.com/wp-json/wp/v2/posts
- Apps Script source: [google-apps-script/Code.gs](./google-apps-script/Code.gs)

An individual private CMS post URL is generated only after WordPress credentials
are configured and an assignment video is submitted.

To configure the Apps Script mirror:

1. Open the target spreadsheet, then **Extensions → Apps Script**, and paste
   [google-apps-script/Code.gs](./google-apps-script/Code.gs).
2. In **Project Settings → Script Properties**, add `SPREADSHEET_ID` with the
   spreadsheet ID, `API_SHARED_SECRET` with a long random secret,
   `REVIEWER_EMAILS` with comma-separated reviewer addresses, and
   `APPLICATION_BASE_URL` with the app's origin.
3. `authorizeRequiredServices` removes any legacy `password_hash` column from
   `Users`; back up the sheet first if you need to retain that column.
4. Run `authorizeRequiredServices` once from the Apps Script editor to create tabs
   and authorize spreadsheet/email access.
5. Deploy as a **Web app**, executing as the spreadsheet owner. For an external app
   server to call it, the deployment may need "Anyone" access; the shared secret is
   required for every write request. Keep the script source and properties private.
6. Configure `GOOGLE_SHEETS_WEBHOOK_URL` with the deployed `/exec` URL and
   `GOOGLE_SHEETS_WEBHOOK_SECRET` with the same secret in the server's environment.
   Never place either value in frontend code or commit real credentials.

The webhook rejects requests without the shared secret. User password hashes are
never written to Sheets. The `Submissions`, `Reviews`, and `Notifications` tabs
provide a schema for the review workflow; this webhook schema alone does not
implement or deploy the reviewer portal. When configured, the script emails
reviewers after an uploaded video sync and the student after a recognized review
status change; email results are recorded in `Notifications`.

## Production authentication

Demo persona login and role preview are development-only. Production session
authentication requires a `SESSION_SECRET` of at least 32 characters; production
API identity is resolved from the signed HttpOnly session cookie, not
caller-supplied user ID headers. Missing configuration no longer prevents public
pages from rendering, but sign-in cannot issue sessions until the secret is set.
Use a unique random secret and rotate any credentials that have been shared
outside your deployment secret manager.
