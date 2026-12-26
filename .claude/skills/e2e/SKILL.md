---
name: e2e
description: Run the Playwright E2E smoke tests against the dev environment (never prod) including test-user cleanup.
---

# Playwright E2E tests (dev only)

**Never run against prod** (`localhost:8000` / `localhost:8080`) — tests create
accounts and mutate state. Prod is read-only.

```bash
cd web
npm run test:e2e:smoke             # smoke tier: after every dev deploy, 2 min at most
npx playwright test world_army     # one area: the spec of what was changed
npm run test:e2e                   # full tier: before a prod deploy, 20 min at most
```

The defaults target dev (`BASE_URL=http://localhost:8100 API_URL=http://localhost:8180`).
Prerequisite: the dev stack must be running (`./deploy.sh dev`).

- Run one Playwright process at a time. Dev and prod share a small host; the run stops at
  the start when memory is short (`E2E_MIN_FREE_MB`). To protect prod, cap the run:
  `systemd-run --user --scope -p MemoryMax=1G npm run test:e2e`
- The full tier runs the dev server at high game speed for some seconds
  (`world_pvp.spec.js`): other dev empires advance by some hours of game time.
- The last lines show how many player actions the run covered (`web/e2e/api_coverage.js`).

Cleanup of the test users runs automatically via `web/e2e/globalTeardown.js` (admin token
from `ADMIN_TOKEN` or `data/dev/admin_token`).
If a run aborts before teardown, delete manually:

```bash
curl -s -X DELETE http://localhost:8180/api/admin/users/smoke_test_user \
  -H "Authorization: Bearer $(cat data/dev/admin_token 2>/dev/null)"
```
