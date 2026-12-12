# LabOS from the terminal

How to start LabOS, check it, back it up, set up email, and explore the code with graphify.

All paths start at the LabOS folder:

```bash
cd ~/Documents/1/app/App_1/LabOS-main
```

---

## 1. Start the app

### After you shut down or restart the Mac

Nothing keeps running after a shutdown, so start LabOS again each time:

1. In Finder, open `Documents/1/app/App_1/LabOS-main` and double-click **Start LabOS.command**.
   Or in Terminal: `cd ~/Documents/1/app/App_1/LabOS-main && ./run-local.sh`
2. Wait until it says **LabOS is ready**. The browser opens http://localhost:5173 by itself, or open it yourself.
3. Sign in. Your data is still there; it is saved on the Mac in `~/.convex`.
4. Keep that Terminal window open while you use LabOS. Press **Ctrl+C** in it to stop.

### On this Mac (local database, free, no accounts)

Double-click **Start LabOS.command**, or run:

```bash
./run-local.sh
```

Open http://localhost:5173 when it says "ready". Press **Ctrl+C** to stop.
Data is kept between runs, in `~/.convex` on this Mac. The cloud is not touched.

| Need | Command |
|---|---|
| Create the first admin account | `./run-local.sh --admin` |
| One-time sign-in link (no password, works once, 10 minutes) | `./run-local.sh --login-link` |
| Locked out: set a new password | `./run-local.sh --reset-password` |
| Keep the site on this Mac only (phones on Wi-Fi can't open it) | `./run-local.sh --local-only` |
| Back up all data to `backups/` (while the app is running) | `./run-local.sh --backup` |
| Restore a backup (replaces current data) | `cd frontend && npx convex import --replace ../backups/<file>.zip` |

By default, phones on the same Wi-Fi can open the Network address it prints, so label QR codes
open samples on a phone camera.

Local AI uses Ollama if it is running (`ollama serve`). To pick a model: `OLLAMA_MODEL=llama3.1 ./run-local.sh`.

`start.sh` is the old Python launcher. The app no longer uses it.

### Against the cloud dev database

Run these in two terminal windows:

```bash
cd frontend && npx convex dev
```

```bash
cd frontend && npm run dev
```

`npx convex dev` pushes the backend code and watches for changes. Use `npx convex dev --once` to push
one time and stop.

---

## 2. Check that nothing is broken

Run these from `frontend/`:

| Check | Command |
|---|---|
| Website type check | `npm run typecheck` |
| Backend type check | `npx tsc --noEmit -p convex` |
| All tests | `npm test` |
| Tests that re-run on save | `npm run test:watch` |
| One test file | `npx vitest run tests/unit/suppliers.test.ts` |
| Production build | `npm run build` |

`npm run lint` doesn't work yet: ESLint isn't installed or configured in this project.

---

## 3. Email (invites, quotes, purchase orders, alerts)

LabOS sends email through Brevo. It needs three settings on the Convex deployment:
`BREVO_API_KEY`, `INVITE_FROM_EMAIL` (a sender verified in Brevo) and `APP_URL` (where LabOS runs).

```bash
cd frontend
npx convex env list                        # see what is set (dev)
npx convex env set INVITE_FROM_EMAIL       # asks for the value
pbpaste | npx convex env set BREVO_API_KEY # copy the key first; keeps it out of shell history
npx convex env set APP_URL --prod          # add --prod for the live site
```

Then check it in the app: **Settings > Email** shows "Configured" or lists what is missing.
"Send Test Email" works for managers.

Until email is set up, PO PDFs can still be downloaded and sent with **Open in my email app**.

---

## 4. Explore the code with graphify

graphify maps the code into a graph of files, functions and how they connect. It needs no API key.
There are two graphs:

| Graph | Folder | Covers |
|---|---|---|
| Whole project | `graphify-out/` (run from `LabOS-main`) | frontend, backend, scripts (about 7,600 nodes) |
| Website + database code | `frontend/graphify-out/` (run from `frontend/`) | the app itself (about 4,700 nodes), with an interactive map |

Pick the folder first, then run the commands there.

### Keep it up to date

| When | Command |
|---|---|
| After you change code | `graphify update .` |
| After deleting or renaming a lot of code | `graphify update . --force` |
| Rebuild by itself while you work (Ctrl+C to stop) | `graphify watch .` |

"No code-graph topology changes detected" means the graph is already current.

### Ask questions

| Question | Command |
|---|---|
| How does a feature work? | `graphify query "how is a purchase order emailed"` |
| Longer answer | `graphify query "supplier excel import" --budget 3000` |
| Follow one thread in depth | `graphify query "university details on a PO" --dfs` |
| What is this file or function connected to? | `graphify explain "emailOrder"` |
| How are two parts linked? | `graphify path "SuppliersPage" "poPdf"` |

Tips:
- Use exact file or function names with `explain` and `path`. Vaguer names can match the wrong thing.
- `[EXTRACTED]` links come straight from the code. `[INFERRED]` links are graphify's guesses.

### See it

```bash
cd frontend
open graphify-out/graph.html        # interactive map (frontend graph only; the whole-project one is too big)
open graphify-out/GRAPH_REPORT.md   # summary: key files, groups, surprises
```

---

## 5. Recent features: where they live

| Feature | Names to look up |
|---|---|
| Supplier directory: add, edit, delete, sales rep, Excel download and upload | `suppliers.ts`, `SuppliersPage.tsx`, `supplierSheet.ts`, `SupplierFormModal.tsx`, `importMany` |
| Vendor name suggestions | `VendorNameInput.tsx` |
| University purchasing contact: email, cc, institution, department, ship-to | `UniversityDetailsModal.tsx`, `setPurchasingContact`, `purchasingContact` |
| New purchase order: PDF, emailed to university, vendor or anyone | `poPdf.ts`, `poText.ts`, `poEmail.ts`, `EmailPoDialog.tsx`, `emailOrder`, `createOrder` |
| Email status and test email (Settings > Email) | `emailStatus.ts`, `EmailSettingsPage.tsx` |
| Vendor Intelligence with real orders | `VendorIntelligencePage.tsx` |
| Dates stored as numbers, shown as dates | `localIso`, `day.ts` |

Example:

```bash
cd frontend
graphify explain "poPdf.ts"
graphify query "who can change the university purchasing contact"
```

In the app: **Reagent Cart** > open a row > **Ask vendors for quotes** > **Change vendors or emails**
opens Suppliers & Procurement. Its **Purchase Orders** tab has **University details**, **New Purchase Order**
and **PDF & email** on each order.

---

## 6. If something goes wrong

| Problem | Try |
|---|---|
| `graphify: command not found` | `which graphify` should print `~/.local/bin/graphify` |
| A new file is missing from graphify results | `graphify update .` in the right folder |
| Local database won't start | read `.convex-local.log` in `LabOS-main` |
| Port 5173 is busy | another LabOS window is open; stop it with Ctrl+C |
| A page says "Something went wrong" | reload; if it repeats, note the page and the red message |

Old graph snapshots are kept in dated folders inside each `graphify-out/`.
