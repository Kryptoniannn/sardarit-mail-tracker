# Sardarit Mail Tracker

Gmail sent/open tracker extension (MV3). Shows **gray single tick** when sent and **green double tick** when recipient opens (real mail-proxy open).

## Install (new PC)

1. Install [Git for Windows](https://git-scm.com/download/win).
2. Run `INSTALL_EXTENSION.cmd`, or manually:

```bat
git clone https://github.com/Kryptoniannn/sardarit-mail-tracker.git
```

3. Load unpacked extension:
   - **Edge:** `edge://extensions` > Developer mode > Load unpacked > select `sardarit-mail-tracker` folder.
   - **OpenCode browser:** install/load unpacked from the same folder.

## Update (all PCs)

When code is updated on GitHub:

1. Run `UPDATE_EXTENSION.cmd` in the extension folder (it runs `git pull origin main`).
2. Reload the extension:
   - **Edge:** `edge://extensions` > Sardarit Mail Tracker > Reload
   - **OpenCode:** restart OpenCode or remove/re-add the extension folder.
3. Refresh Gmail tabs.

You can also click **Check for updates** in the extension popup. If a newer version is available, run `UPDATE_EXTENSION.cmd` and reload.

## Tracking behavior

- **Gray single tick:** mail sent/tracked.
- **Green double tick:** recipient opened (counted only for mail-proxy opens like GoogleImageProxy; direct browser/self-opens are ignored).
- 90-second guard ignores very early opens after send to reduce false positives.

## Notes

- Tracker server: `https://smt.srv2197079.hstgr.cloud`
- After extension reload, use popup **Reset local tracking cache** if old marks look wrong.
