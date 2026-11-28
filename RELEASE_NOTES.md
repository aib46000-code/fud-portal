# FUD Portal for Ahmaditech — Release Notes

**Version:** 1.1.8
**Date:** November 28, 2026

## Overview
**FUD Portal v1.1.8** is a **security-focused maintenance release** that patches 4 critical/high-severity vulnerabilities and fixes 10 bugs in the Email Workspace module. No new features are added — this release strengthens the existing production system.

## Critical Security Fixes

### 1. Arbitrary File Read via Email Compose (CRITICAL)
The `sendComposed` API endpoint previously accepted client-supplied filesystem paths in email attachment objects. An authenticated admin/staff user could craft a request to read any file on the server (e.g., `.env`, `/etc/passwd`) and have its contents emailed to any address.

**Impact:** Complete server file disclosure to any authenticated staff user.
**Fix:** Client-supplied `path` and `content` fields are stripped from attachment objects. Only server-managed upload references (`url` from `/api/email/attachments`) are accepted.

### 2. Server Path & Content Exposure (CRITICAL)
The `uploadAttachment` response included the full server filesystem path and base64-encoded file content in the API response.

**Impact:** Information disclosure — attacker learns server directory structure.
**Fix:** Response now returns only `{filename, originalname, size, mimetype, url}`.

### 3. Public Email Attachments (CRITICAL)
All uploaded files were served via `/uploads/` as a public Express static directory, with no authentication required. Private email attachments were accessible to anyone who guessed the URL pattern.

**Impact:** Unauthorized access to private email attachments.
**Fix:** `/uploads/email/` sub-path now requires JWT authentication. General public uploads (avatars, shared media) remain accessible.

### 4. Client-Supplied AI Assessment Trust (HIGH)
The `bookRepair` endpoint accepted `ai_assessment`, `ai_possible_causes`, `ai_recommended_action`, and `ai_urgency` directly from the browser. Any user could fabricate an `ai_urgency: 'safety_warning'` to escalate a trivial repair.

**Impact:** Data integrity — fake AI assessments stored in production database.
**Fix:** AI assessment fields are now regenerated server-side via `repairAiService.analyzePhoneProblem()`. Browser-supplied AI fields are completely ignored.

## Bug Fixes

- **isStarred filter bug**: Filtering unstarred messages always returned starred ones instead.
- **Folder name validation**: Email folder names now validated against an allowlist (prevents injection).
- **Pagination cap**: Maximum 100 messages per page (was unlimited).
- **Attachment metadata leakage**: List API no longer returns base64 content or server paths.
- **Trash restore accuracy**: Messages now restore to their exact original folder.
- **Batch operation safety**: IDs validated as positive integers; actions validated against allowlist.
- **Badge count consistency**: Folder counts now match list view logic exactly.
- **Draft flexibility**: Drafts can now be saved with empty recipient, subject, or body.
- **CC/BCC delivery**: CC and BCC recipients are now properly passed to all email providers (SMTP, Brevo, Resend, Mailgun).
- **Upload rate limiting**: Email attachment uploads now have rate limiting applied.

## AI Troubleshooter Clarification

The Phone Repair AI Troubleshooter uses a **built-in heuristic diagnostic engine** — not an external AI API. Previous code comments and logs misleadingly claimed external AI provider integration. This has been corrected to accurately reflect the system's behavior. The `AI_API_KEY` environment variable is reserved for future external provider integration.

## Test Results

| Suite | Passed | Failed | Score |
|---|---|---|---|
| Email Workspace & Delivery | 21/21 | 0 | 100% |
| Phone Repair + AI + CBT | 57/57 | 0 | 100% |
| Full Audit (npm test) | 73/74 | 1* | 99% |
| Security Audit | 56/56 | 0 | 100% |

*The 1 failure is a pre-existing test for a `result_fail` email template that has never existed.

## Upgrade Instructions

This release is **100% backward compatible**. No manual database migrations, environment variable changes, or schema modifications required.

1. Pull the latest code.
2. Run `npm install` (no new dependencies added).
3. Restart the server.

**Recommended:** Add the new variables from `.env.example` to your production `.env` for documentation purposes (all have safe defaults).
