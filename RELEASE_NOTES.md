# FUD Portal for Ahmaditech — Release Notes

**Version:** 1.1.4
**Date:** August 23, 2026

## Overview
**FUD Portal for Ahmaditech v1.1.4** introduces the **Phone Repair Services Module** (service catalog, customer repair booking, status tracking, and technician workflow) and transforms CBT exam access from scheduled-time gating to **Immediate CBT Exam Access** upon publication.

## Key Changes

### 1. Phone Repair Services Module
- **Independent Architecture**: Fully separate module providing smartphone repair services, transparent billing, and status tracking.
- **Service Catalog**: Browse repair services with pricing, categories, and descriptions (`GET /api/repairs/services`).
- **Student Booking**: Authenticated students book device repairs with model, IMEI, and notes (`POST /api/repairs/book`).
- **Booking History**: Students track repair status (Pending, In Progress, Completed, Cancelled) and payment status (`GET /api/repairs/my-bookings`).
- **Admin Management**: Administrators manage services and update repair statuses with server-authoritative timestamps (`GET /api/repairs/admin/all`, `PUT /api/repairs/:id/status`).
- **TSM-Pro Integration Boundary**: Technicians perform hardware/software fixes using local TSM-Pro tools on their own PC and record completion in FUD Portal — no external binaries on the server.

### 2. Immediate CBT Exam Access
- Students can start any published and active exam immediately, regardless of `starts_at` value.
- Removed backend time-gate check that returned "Test is not yet open" when `starts_at` was in the future.
- Removed backend late-entry window check tied to `starts_at`.
- Access control is now based on `is_published` + `is_active` status.

### 3. Frontend & Navigation Updates
- New responsive pages: `repair-services.html` and `my-repairs.html`.
- Dashboard Quick Access grid enhanced with Phone Repair modules for students and administrators.
- Sidebars updated with dedicated Services navigation across all portal pages.
- Changed "Opens: ..." label on available-tests cards to "Scheduled: ..." (informational only).

### 4. Preserved Functionality & Safety
- `starts_at` field remains in database schema and admin UI as informational scheduling metadata.
- Exam duration and `ends_at` deadline enforcement remain fully intact.
- Zero modifications to MKT, JWT authentication, RBAC authorization, Brevo email, or existing database records.
- Database migration is strictly additive (`services`, `repair_bookings`, `repair_credits`).

## Upgrade Instructions
This release is 100% backward compatible. Database tables are automatically provisioned on startup. No manual migrations or environment variable changes are required.

