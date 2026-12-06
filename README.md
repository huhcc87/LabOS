# LabOS v2 — Centralized Lab Management System

This starter project provides a modular lab operations platform designed for research environments such as cancer biology, genomics, pathology, and shared core facilities.

## Included modules

### Core operations
- Authentication with JWT login
- Role-based access foundation
- Protocol and workflow management
- Instrument registry and booking management
- Tasks, compliance logs, and user feedback
- Training and certification tracking
- Inventory and reagent management
- Incident and deviation reporting
- Study or project workspaces
- Notification rule management

### New in v2
- **Sample registry** with barcode-ready identifiers
- **Sample event log** for chain-of-custody and transfer history
- **Lab calendar** for maintenance windows, protocol deadlines, and milestones
- **Reminder queue** for dashboard, email, or SMS routing

## Tech stack
- **Backend:** FastAPI + SQLAlchemy + SQLite
- **Frontend:** React + Vite + TypeScript

## Accounts
There are no built-in demo accounts. Create the first admin with the `seedProdAdmin:createAdmin` Convex function (pass a strong password of 12+ characters), then invite everyone else from the app.

## Run locally

Everything runs on this Mac: a local Convex database plus the website. No cloud, no hosting bill.
(The old Python `backend/` folder is no longer used.)

**Start (every time, including after a restart or shutdown):**
- Double-click **`Start LabOS.command`** in this folder, or in a terminal:
  ```bash
  cd ~/Documents/1/app/App_1/LabOS-main && ./run-local.sh
  ```
- Wait for `LabOS is ready`, then open http://localhost:5173 and sign in.
- Keep that terminal window open while you work. Press **Ctrl+C** in it to stop.

Your data stays on this Mac (in `~/.convex`) between runs and restarts.

| Need | Command |
|---|---|
| First admin account | `./run-local.sh --admin` |
| Sign in without a password | `./run-local.sh --login-link` (prints and opens a link that works once, for 10 minutes; also works while LabOS is already running) |
| Locked out / forgot password | `./run-local.sh --reset-password` |
| Back up all data | `./run-local.sh --backup` (while LabOS is running, in a 2nd terminal) |

Passwords need 12+ characters, a mix of 3 of lower/UPPER/numbers/symbols (or 16+ characters), and must not
contain the app name or common words. Five wrong tries locks an account for 30 minutes (`--reset-password` clears it).

## Suggested next upgrades
- Browser/mobile barcode scanner integration
- Background job worker for real reminder delivery
- Google Calendar / Outlook sync
- SOP approvals with signatures and audit exports
- Sample attachment uploads (images, PDFs, run sheets)
- Dashboard analytics for turnaround time and instrument utilization

## Notes
This is a solid starter codebase rather than a production-hardened deployment. Before production use, add:
- database migrations
- secrets management
- stronger authorization policies
- audit trails for all writes
- async workers for reminders
- object storage for files
- backup and disaster recovery configuration
