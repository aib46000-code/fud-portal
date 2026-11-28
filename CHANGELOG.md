# Changelog

All notable changes to the FUD Portal Enterprise project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## v1.1.8 — Security & Bug Fix Release

### Security Fixes (Critical)

- **Arbitrary File Read via sendComposed** (`emailController.js`): The `sendComposed` endpoint accepted client-supplied filesystem paths in attachment objects. An attacker could read any server file (e.g., `/etc/passwd`, `.env`) and have its contents emailed via Brevo. **Fixed** — client-supplied `path` and `content` fields are now completely stripped; only server-managed upload references are accepted.
- **Server Path & Base64 Exposure** (`emailController.js`): The `uploadAttachment` response returned the full server filesystem path and base64-encoded file content. **Fixed** — only safe metadata (`filename`, `size`, `mimetype`, `url`) is returned.
- **Public Email Attachments** (`server.js`): All uploaded files, including private email attachments, were served publicly via `/uploads/` without authentication. **Fixed** — `/uploads/email/` now requires JWT authentication.
- **Client-Supplied AI Assessment Trust** (`repairController.js`): The `bookRepair` endpoint accepted `ai_assessment`, `ai_possible_causes`, `ai_recommended_action`, and `ai_urgency` from the browser. Users could fabricate urgency levels and assessment text. **Fixed** — AI fields are now generated server-side via `repairAiService.analyzePhoneProblem()`.

### Bug Fixes

- **EmailMessage.list() isStarred filter**: `isStarred: false` always generated `is_starred = 1` instead of `is_starred = 0`. Fixed with parameterized query.
- **Folder name injection**: Folder names were not validated, allowing arbitrary SQL fragments. Now validated against an allowlist.
- **Unbounded pagination**: No max limit on page size — clients could request `limit=999999`. Now capped at 100.
- **Attachment data leakage in list()**: API list responses included full attachment JSON (potentially with base64 content). Now returns only sanitized metadata.
- **restoreFromTrash heuristic**: Used `sent_at IS NOT NULL` to guess the original folder. Now saves the original folder during `moveToTrash` and restores it exactly.
- **batchUpdate ID validation**: IDs were not validated as positive integers. Now enforced.
- **batchUpdate action validation**: No allowlist for batch actions. Now strict.
- **getCounts inconsistency**: Badge counts did not match list() WHERE logic. Rewritten to mirror list() exactly.
- **saveDraft required fields**: Drafts required non-empty recipient/subject/body. Now all optional.
- **Attachment JSON parse safety**: Malformed attachment JSON could throw. Now uses safe parser.

### Added

- **CC/BCC support**: All 4 email providers (SMTP, Brevo, Resend, Mailgun) now pass CC and BCC recipients through to their APIs.
- **Upload rate limiter**: Email attachment upload route (`POST /api/email/attachments`) now has rate limiting applied.
- **`.env.example`**: Added `EMAIL_PROVIDER`, `BREVO_API_KEY`, `RESEND_API_KEY`, `MAILGUN_API_KEY`, `MAILGUN_DOMAIN`, `AI_PROVIDER`, `AI_API_KEY`, `AI_MODEL`, `AI_RATE_LIMIT_MAX` variables.

### Changed

- **repairAiService.js**: Comments and logs now accurately describe the system as a "Built-in Heuristic Troubleshooting Engine" — no longer misleadingly claims external AI provider integration.
- **validators.js**: `validateBookRepair` no longer accepts `ai_*` fields from the browser.

---

## v1.1.7 — Email Workspace & AI Troubleshooter

### Changed

- **Complete Removal of Time-Based CBT Exam Scheduling**:
  - Removed Start Date/Time, End Date/Time, Early Access (mins), and Late Entry Window (mins) fields from the Create/Edit Test form UI (`tests.html`).
  - Removed all `starts_at`, `ends_at`, `early_access_mins`, and `late_entry_mins` references from frontend JavaScript (`tests.js`, `cbt.js`) — no schedule metadata display, no time-based button disabling, no payload submission of scheduling fields.
  - Removed backend `ends_at` time-gate in `startTest` controller — published + active status is now the sole access control with zero time-based blocking.
  - Student Available Tests cards display a clean "Available" badge and direct "Start Exam" action with no scheduling metadata.
  - CBT Lobby "Start Exam Now" button activates immediately when test is published and active.

### Preserved

- **Duration Timer**: `duration_mins` exam countdown timer remains fully functional after student enters the exam.
- **Database Columns**: `starts_at`, `ends_at`, `early_access_mins`, `late_entry_mins` columns retained in SQLite schema for backward compatibility — never used for access gating.
- **Phone Repair Module**: Service catalog, booking, status tracking, and admin management unchanged.
- **Security & Auth**: JWT, RBAC, Brevo email, MKT module routing unchanged.
- **Anti-Cheat**: Server-side deadline calculation and session management unchanged.

---

## v1.1.5 — FUD Portal for Ahmaditech

### Improved & Fixed

- **Immediate CBT Exam Access Refinement**:
  - Enhanced student available tests card badge to explicitly state "Available Now".
  - Clarified schedule metadata display as "(Immediate Access Open)" to eliminate student ambiguity.
  - Updated CBT lobby start button to unambiguously show "Start Exam Now" immediately upon publication.
  - Verified backend authorization: Published + Active tests allow immediate student entry, while draft and inactive tests remain strictly blocked (403).
- **Phone Repair Visibility & Navigation Enhancement**:
  - Added Phone Repair and My Repairs shortcuts directly inside the student Quick Actions grid under the Profile card.
  - Verified seamless responsive sidebar and Quick Access navigation across mobile, tablet, split-screen, and desktop layouts.
  - Validated zero horizontal overflow and strict RBAC isolation for student vs administrator repair management.

---

## v1.1.4 — FUD Portal for Ahmaditech

### Added

- **Phone Repair Services Module**: Independent service catalog, customer repair booking, status tracking, and technician completion workflows.
- Database tables: `services`, `repair_bookings`, and `repair_credits` with foreign keys and performance indexes.
- Backend routes & controller: `POST/GET /api/repairs/services`, `POST /api/repairs/book`, `GET /api/repairs/my-bookings`, `GET /api/repairs/admin/all`, `PUT /api/repairs/:id/status`.
- Frontend pages: `repair-services.html` (service catalog & booking) and `my-repairs.html` (student booking history & admin repair management).
- Dashboard & Sidebar Integration: Added Quick Access cards and responsive navigation for Phone Repair across all student and admin portals.

### Changed

- **CBT Immediate Exam Access**: CBT exam access is now immediate once an exam is published — students no longer need to wait for a scheduled start time.
- Removed backend `starts_at` time-gate check in `startTest` controller; published + active status is now the sole access control.
- Removed frontend lobby blocking that disabled the "Start Exam" button when `starts_at` was in the future.
- Changed "Opens: ..." label to "Scheduled: ..." on available-tests cards (informational only, no longer blocks entry).
- `starts_at` field preserved in database and admin UI as informational scheduling metadata.
- Exam duration and `ends_at` deadline enforcement remain fully intact.

---

## v1.1.3 — FUD Portal for Ahmaditech

### Improvements

- Added responsive Portal Home / Quick Access navigation to the dashboard.
- Added direct dashboard access to authorized portal pages.
- Improved dashboard navigation on mobile, desktop, and split-screen layouts.
- Preserved existing authentication, authorization, database, CBT, and email architecture.

## v1.1.2 — FUD Portal for Ahmaditech

### Responsive Improvements

- Improved responsive behavior across mobile, tablet, desktop, and split-screen layouts.
- Improved fluid dashboard and statistics grids.
- Improved mobile navigation and sidebar behavior.
- Improved responsive tables and data containers.
- Improved responsive forms and input layouts.
- Improved modal sizing and internal scrolling.
- Improved CBT exam layout on narrow screens.
- Improved Email Management responsive behavior.
- Reduced unwanted horizontal page overflow.
- Improved support for intermediate split-screen viewport widths.
- Preserved existing authentication, database, CBT, and Brevo email architecture.

## v1.1.1 — FUD Portal for Ahmaditech

### Maintenance Improvements

- Removed development-only client-side debug logging.
- Improved Email Management provider-neutral terminology.
- Optimized Email Management background polling.
- Improved CBT timer resilience where safely applicable.
- Preserved existing authentication, CBT, database, notification, and email architecture.

## v1.1.0 — FUD Portal for Ahmaditech

### Improvements
- Improved email provider detection across backend and administrative interfaces.
- Added provider-aware email status reporting supporting Brevo, Resend, Mailgun, and SMTP.
- Improved Brevo API status display with active status recognition.
- Improved Email Management diagnostics and safe status reporting.
- Improved email test reporting with clear success/failure feedback.
- Improved email queue retry handling and provider delivery flows.
- Added and updated application version information to v1.1.0.
- Added production health/status verification (`/api/health`) with safe DB and email status.
- Implemented test rate-limit namespace isolation and dedicated refresh token limiter.
- Preserved existing authentication, CBT, database, and email architecture.

## [1.0.0] - 2026-07-23

### Added
- Complete Computer-Based Testing (CBT) engine.
- Token-based access control for exams.
- Multi-attempt exams with strict attempt tracking.
- Question Pools and Options Randomization.
- Support for Essay and Practical (File Upload) examination questions.
- Result generation via automated PDF with QR code verification.
- Advanced administrative analytics dashboard and Live Exam Monitor (5s polling).
- Security controls: Anti-cheat tracking (Tab switching, Developer Tools, Fullscreen escape).
- Accessibility overrides (High Contrast mode, dynamic font sizes).
- System health checks and full database backup modules.

### Changed
- Converted SQLite database schema to support relational components without loss of existing data.
- Upgraded Express.js backend to enforce strict Rate Limiting per endpoint.
- Optimized database indexing to ensure `O(log N)` lookups for frequent CBT operations.

### Security
- Role-Based Access Control (RBAC) across all endpoints.
- JWT rotation with short-lived access tokens (15m) and persistent refresh tokens.
- Parameterized SQL execution avoiding SQL Injection vectors.
- MIME-type enforcement preventing executable payload uploads.

### Fixed
- Fixed bug causing undefined questions array when resuming CBT sessions.
- Fixed scoping issue leading to missing analytics column tracking.
