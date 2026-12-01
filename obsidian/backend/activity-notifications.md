---
tags: [backend, stable]
updated: 2026-12-01
---

# Activity dashboard, website analytics, notifications

Decision: [[decisions-log]] ADR-0038.

## Activity — `/portal/admin/activity`

`src/views/admin/activity.tsx`, numbers from `src/server/activity.ts`
(permission `manage_all_memberships`). 7 / 30 / 90 days, each against the
period before: visitors, page views, registrations, emails verified,
agreements signed, payments received, memberships activated, sign-ins; a bar
per day for visitors / registrations / payments (server-rendered SVG with the
figures available as a table); the application → active funnel for
applications started in the period; top pages, referrers, devices, countries;
the latest 40 audit entries in plain words (`WORDS` in `activity.ts` — an
unknown action shows under its own name, so add a phrase when you add an
action).

Everything is **counted from records** — accounts, contracts, the ledger, the
audit log, `PageView`. Nothing is estimated or sampled.

**CSV:** `GET /api/admin/export?type=payments|members|activity&days=n`
(permission `export_reports_audit`). Cells a spreadsheet would run as a
formula are neutralised; each export is written to the audit log.

## Website analytics

`src/components/common/page-beacon.tsx` (in the root layout) posts the path
to `POST /api/track` on each public page view.

- No cookie, nothing stored on the device, no third party.
- `visitor` = hash of address + browser + **today's date** + the server
  secret. One person counts once a day and cannot be recognised the next day.
  The address is never stored.
- Not counted: the portal, `/api`, crawlers (`BOT_UA`), and anyone sending Do
  Not Track or Global Privacy Control.
- Tokenised pages are recorded as `/sign/…`, never with their id.
- Kept 13 months (`tick.ts`).

Country comes from the host's `x-vercel-ip-country` header, so it is empty
off Vercel. Headless browsers are treated as crawlers — give a test browser a
normal user agent or its views are not counted.

## Notifications

`Notification` rows, written by `notify(userId, …)` / `notifyMembers(…)` in
`src/server/notify.ts`, next to the email for the same event: payment
received, instalment collected, membership active, benefit unlocked, documents
need correcting, Summit slot confirmed / waitlisted / offered, article
reviewed, password changed, new gallery album.

Shown at `/portal/notifications` (every role — the proxy allows it for all),
with the unread count on the menu item (`NavItem.badge`). *Mark all as read*
is an explicit button; opening the page does not mark anything. Read
notifications are deleted after six months.

A notification never fails the action it describes — `notify` catches and
logs. It is a pointer (`href`), never the record itself.

## Not built

Email digests, per-person notification preferences, push notifications, and a
live-updating count (it refreshes on navigation).
