# FUD Portal for Ahmaditech — Release Notes

**Version:** 1.1.6
**Date:** August 25, 2026

## Overview
**FUD Portal for Ahmaditech v1.1.6** completes the removal of all time-based CBT exam scheduling. The Create/Edit Test form no longer contains Start Date/Time, End Date/Time, Early Access, or Late Entry fields. Published and active exams are immediately accessible to students with zero time-based access gates.

## Key Highlights

### 1. Complete CBT Scheduling Removal
- **Form Fields Removed**: Start Date/Time (`t-starts`), End Date/Time (`t-ends`), Early Access (`t-early-access`), and Late Entry Window (`t-late-entry`) have been completely removed from the Create/Edit Test modal in `tests.html`.
- **Frontend Logic Cleaned**: All `starts_at`, `ends_at`, `early_access_mins`, and `late_entry_mins` references removed from `tests.js` and `cbt.js` — no schedule display, no time-based button disabling, no payload submission.
- **Backend Access Gate Removed**: The `ends_at` time-gate in `startTest` controller has been removed. The only access checks are `is_published` and `is_active`.
- **Simple CBT Flow**:
  1. Admin creates test & adds questions.
  2. Admin publishes test.
  3. Student sees "Available" badge and clicks "Start Exam".
  4. Duration timer starts upon entry.
  5. Student submits or auto-submit on expiry.

### 2. Preserved Functionality
- **Duration Timer**: `duration_mins` countdown remains fully operational after student starts the exam.
- **Database Backward Compatibility**: Legacy columns (`starts_at`, `ends_at`, `early_access_mins`, `late_entry_mins`) retained in SQLite schema but never used for access control.
- **Phone Repair Module**: Service catalog, booking, status tracking, and admin management fully intact.
- **Security & Auth**: JWT authentication, RBAC authorization, Brevo email integration, and MKT module unchanged.
- **Anti-Cheat**: Server-side session management, deadline enforcement, and submission validation unchanged.

### 3. Authorization Model
- Published + Active exam → Immediate student entry.
- Unpublished exam → Access blocked (403 Forbidden).
- Inactive exam → Access blocked (403 Forbidden).
- Future or past `starts_at`/`ends_at` values → **No effect** on access.

## Upgrade Instructions
This release is 100% backward compatible. No manual database migrations, environment variable changes, or schema modifications required. Database tables are automatically provisioned on startup.
