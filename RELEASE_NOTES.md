# FUD Portal for Ahmaditech — Release Notes

**Version:** 1.1.2
**Date:** August 22, 2026

## Overview
**FUD Portal for Ahmaditech v1.1.2** is a responsive frontend release delivering complete responsiveness across all mobile, tablet, laptop, desktop, ultra-wide, and Windows Snap split-screen displays.

## Key Improvements

### 1. Universal Fluid Responsive Layouts
- Replaced rigid pixel columns with CSS Grid `repeat(auto-fit, minmax(min(100%, ...), 1fr))` across statistics cards, widget grids, and dashboard views.
- Implemented fluid adaptation for intermediate split-screen widths (600px, 700px, 800px, 900px, 960px).

### 2. Navigation & Mobile Drawer System
- Added smooth `.sidebar-backdrop` overlay and touch-friendly toggle for mobile drawer navigation.
- Auto-closes mobile drawer on navigation link selection and outside taps.

### 3. Data Tables & Data Grids
- Standardized horizontal scroll wrappers (`-webkit-overflow-scrolling: touch`) across all 12 portal pages, completely eliminating horizontal page blowout.

### 4. Form & Modal Sizing
- Fluid form grids that collapse to single column on mobile without column overflow.
- Modals bounded to `width: min(95vw, 700px)` and `max-height: 90vh` with internal scrolling.

### 5. CBT & Email Management Optimization
- Responsive CBT exam header preserving persistent timer and submission controls on small screens.
- Normalized email composer layout and preview modal.

### 6. 100% Architecture Preservation
- Zero modifications to SQLite database schema, JWT authentication, CBT scoring, or Brevo HTTPS API email delivery flows.

## Upgrade Instructions
This release is 100% backward compatible. No database migrations, schema modifications, or environment variable changes are required.
