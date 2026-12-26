# Server Memory and Freezes

The host has 3.8 GB RAM, 2 GB swap, and 2 CPUs. It runs prod, dev, n8n,
netdata, and all remote development tooling side by side.

## Symptom

The VS Code connection hangs, the websites stop responding, and SSH no longer
works. Only a restart from the hosting provider's web panel helps. The cause is
memory exhaustion and swap thrashing, not CPU load.

## Known Incidents

| Date | Finding |
|---|---|
| 2026-12-18 | The prod gameserver grew past 3 GB and was OOM-killed several times; the host later froze. Likely cause: the replay recorder buffered 15 minutes of battle updates in RAM. |
| 2026-12-19 | Development load exhausted memory: VS Code server processes (about 2.2 GB incl. swap) and headless Chrome from Playwright (about 1.4 GB). The gameserver was not the cause. |
| 2026-12-26 | A Playwright run used up the memory. earlyoom killed the browser and then the systemd user manager, which took another project's gameserver down. Since then the E2E run checks memory itself (`web/e2e/globalSetup.js`). |

## Safeguards

- **Replay buffer cap:** `MAX_BUFFERED_EVENTS` in
  `python_server/src/gameserver/persistence/replay.py` flushes to disk after at
  most 240 buffered events.
- **Container limits:** `mem_limit` is 1 GB for the prod gameserver and 768 MB
  for the dev gameserver. A container that hits its limit is killed and
  restarted; the host stays reachable. Takes effect after a deploy.
- **earlyoom:** installed on the host (`sudo apt install earlyoom`) with default
  settings. It sends SIGTERM when both available memory and free swap drop to
  10% or less, and SIGKILL at 5%. This is host setup, not part of the repository:
  repeat it on a new server.

## Diagnosing a Freeze

Reading the logs requires membership in the `adm` and `systemd-journal` groups.

```bash
journalctl --list-boots                                   # find the boot that froze
journalctl -b -1 -k -g "Out of memory|oom-kill"           # kernel OOM kills
journalctl -b -1 -g "memory pressure"                     # thrashing phase
journalctl -u earlyoom                                    # what earlyoom killed
sar -r -S -f /var/log/sysstat/saDD                        # RAM and swap history (DD = day)
```

## Memory Monitor

`~/mem-monitor.sh` (host only, not in the repository) logs prod gameserver
memory, swap, the largest process, and OOM kills to `~/mem-monitor.log` every
2 minutes for 24 hours. It does not survive a reboot.

```bash
setsid nohup ~/mem-monitor.sh >/dev/null 2>&1 < /dev/null &
```

## Reducing Load

- Close unused VS Code windows and agent sessions, especially before running
  Playwright.
- To cap a test run, start it in its own scope:
  `systemd-run --user --scope -p MemoryMax=1G npx playwright test`
