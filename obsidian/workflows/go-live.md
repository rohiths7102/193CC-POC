---
tags: [workflow, stable]
updated: 2026-11-30
---

# Go-live — from a demo database to a live one

The production database was first filled by the demo seed: about 25 accounts
on the made-up `.demo` domain (`admin@platform.demo`, `alice@member.demo` …),
all sharing one password that is in this repository. This is how to hand the
site to its real owner. Decision: [[decisions-log]] ADR-0036.

## What the code does on its own

From the deploy that contains this note, **demo accounts cannot sign in or act
on a production build** — not at the sign-in form, not with an old cookie, not
through password reset. (`demoAccountsBlocked()` in `src/server/go-live.ts`;
the one switch that re-enables them is `SHOW_DEMO_LOGINS=true`, which must
never be set on a public host.) Their data is still in the database until
step 3.

## The steps

**0. Back up the database.** Step 3 cannot be undone.

**1. Create the first real administrator.** There is nobody who could invite
them, so this is done once, from a terminal, with a secret only you hold:

```bash
# on the host: set BOOTSTRAP_TOKEN to 24+ random characters, redeploy, then
curl -X POST https://193cc.co.uk/api/bootstrap-admin \
  -H "Authorization: Bearer <BOOTSTRAP_TOKEN>" -H "Content-Type: application/json" \
  -d '{"email":"owner@193cc.co.uk","name":"Owner Name"}'
```

The answer contains a one-time link (30 minutes). Open it, choose a password,
sign in. The endpoint refuses once any real administrator exists. **Remove
`BOOTSTRAP_TOKEN` afterwards.**

**2. Read Admin → Settings → Go-live checklist.** Every line is read from the
running system: demo accounts, card payments, signed webhooks, email delivery,
site address, scheduled jobs, file storage, company checks, agreement text.
Each "To do" says which setting is missing.

**3. Remove the demo data.** Same page → *Remove demo data* → type
`REMOVE DEMO DATA`. One transaction deletes the demo accounts and everything
they own (memberships, contracts, ledger and audit rows, applications,
articles, pitches, leads, mail). Real members, their payments, and the
products, events, settings and assistant knowledge are not touched. A real
member who was assigned to a demo mentor loses that assignment — the page says
how many before you confirm.

**4. Invite the staff.** Same page → *Staff accounts*. Each person gets a link
to choose their own password (72 hours, once). While email is not being
delivered the link is shown to you to pass on. *Deactivate* signs someone out
at once.

## How the removal is safe

`purgeDemoData()` — the ledger and audit log are append-only by trigger, so
the triggers are disabled **inside the transaction** and re-enabled before it
commits; a failure rolls back the deletes and the trigger state together. Only
a real administrator can run it, and it writes its own audit row
(`golive.demo_purged`, with counts).

## Checked

40 scripted-browser checks on a copy of a seeded database holding 25 demo and
53 other accounts: demo sign-in refused; bootstrap (wrong token, demo address,
second use); checklist; wrong confirmation phrase; after removal — 0 demo
accounts, every other account/membership/ledger total unchanged, no orphaned
rows, triggers enabled, ledger still uneditable; 6 public and 12 admin pages
load; staff invite → set password → role console; deactivate → signed out.
`yarn test:integrity` passes on the cleaned database. **Not run against the
production database.**
