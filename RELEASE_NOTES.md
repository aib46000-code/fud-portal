# FUD Portal for Ahmaditech — Release Notes

**Version:** 1.1.4
**Date:** August 23, 2026

## Overview
**FUD Portal for Ahmaditech v1.1.4** changes CBT exam access from scheduled-time gating to immediate access upon publication. Once an administrator publishes an exam, students can enter it right away — the configured `starts_at` time no longer blocks entry.

## Key Changes

### 1. Immediate CBT Exam Access
- Students can now start any published and active exam immediately, regardless of `starts_at` value.
- Removed the backend time-gate check that returned "Test is not yet open" when `starts_at` was in the future.
- Removed the backend late-entry window check tied to `starts_at`.
- Access control is now based solely on `is_published` + `is_active` status.

### 2. Frontend Updates
- Removed lobby blocking that disabled the "Start Exam" button when `starts_at` was in the future.
- Added explicit `is_published` / `is_active` checks in the CBT lobby — unpublished or inactive exams show "Test Not Available".
- Changed the "Opens: ..." label on available-tests cards to "Scheduled: ..." (informational only).

### 3. Preserved Functionality
- `starts_at` field remains in the database schema and admin UI as informational scheduling metadata.
- Exam duration enforcement is fully intact — timer begins when the student clicks "Start Exam".
- `ends_at` deadline enforcement is fully intact — tests that have passed their end date are still blocked.
- No changes to JWT authentication, RBAC authorization, Brevo email, or database schema.

## Upgrade Instructions
This release is 100% backward compatible. No database migrations, schema modifications, or environment variable changes are required.

