# FUD Portal for Ahmaditech — Release Notes

**Version:** 1.1.5
**Date:** August 23, 2026

## Overview
**FUD Portal for Ahmaditech v1.1.5** delivers finalized UI & access refinements for **Immediate CBT Exam Access** and prominent **Phone Repair Services** integration across the student and administrator navigation architecture.

## Key Highlights

### 1. CBT Exam Immediate Access Refinements
- **Clear Immediate Availability**: Student test cards feature an "Available Now" badge with explicit schedule notes (`Immediate Access Open`).
- **Lobby Start Action**: When an exam is published and active, the lobby button dynamically displays "Start Exam Now" with immediate action enabled.
- **Strict Authorization Model**:
  - Published + Active exam = Immediate student entry.
  - Draft / Unpublished exam = Access blocked (`403 Forbidden`).
  - Inactive exam = Access blocked (`403 Forbidden`).
  - Expired / Passed `ends_at` = Access blocked (`403 Forbidden`).
- **Duration & Anti-Cheat**: Exam timer begins upon student entry; server-side deadline calculation and anti-cheat monitoring remain fully authoritative.

### 2. Phone Repair Visibility & Access
- **Student Profile Quick Actions**: Added direct shortcuts for **Phone Repair** (`repair-services.html`) and **My Repairs** (`my-repairs.html`) right inside the profile card on the dashboard.
- **Portal Pages Grid**: Maintained prominent quick access cards on the dashboard for students and administrators.
- **Sidebar Integration**: Responsive sidebar navigation updated across all portal views with active state indicators and zero mobile overflow.

### 3. Preserved Architecture & Safety
- Unaltered JWT/RBAC security, Brevo email queues, and MKT module routing.
- Zero data loss; database migration remains additive (`services`, `repair_bookings`, `repair_credits`).
- TSM-Pro operations strictly isolated to technician client machines.

## Upgrade Instructions
This release is 100% backward compatible. Database tables are automatically provisioned on startup. No manual migrations or environment variable changes are required.

