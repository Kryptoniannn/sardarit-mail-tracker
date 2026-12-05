# Sardarit Mail Tracker

Gmail sent/open tracker extension (MV3) with **per-user accounts** (Google sign-in via PocketBase). Each user sees only their own tracking history.

## How it works
- Install extension and click **Continue with Google** in the popup.
- When you send a tracked Gmail message, a 1x1 tracking pixel is inserted.
- **Gray single tick** = sent/tracked.
- **Green double tick** = recipient opened (mail-proxy open; self-opens are filtered).

## Install (new PC)
1. Install [Git for Windows](https://git-scm.com/download/win).
2. Clone:
   ```bat
   git clone https://github.com/Kryptoniannn/sardarit-mail-tracker.git
   ```
3. Load unpacked:
   - **Edge:** `edge://extensions` > Developer mode > Load unpacked > select the `sardarit-mail-tracker` folder.
   - **Chrome:** `chrome://extensions` > Developer mode > Load unpacked > same folder.

## Update (all PCs)
1. Run `UPDATE_EXTENSION.cmd` (runs `git pull origin main`).
2. Reload the extension (Edge: `edge://extensions` > Reload).
3. Refresh Gmail tabs.

## Backend
- Tracker API: `https://smt.srv2197079.hstgr.cloud` (Node server, per-user)
- Auth/DB: `https://pb.srv2197079.hstgr.cloud` (PocketBase, Google OAuth)
- Data is stored per user (PocketBase collection `mail_events` with owner rules). Users cannot see each other's history.
