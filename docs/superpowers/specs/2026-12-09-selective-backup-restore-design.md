# Design Document: Selective Year/Month Backup & High-Speed Restore

**Date**: 2026-12-09  
**Status**: Approved (Implementation)  
**Topic**: Flexible Year-wise / Month-wise / Module-wise Restore, High-Speed Batch Engine, and Rich Progress UI

---

## 1. Intent & Context
With 18,000+ transactions along with Categories, Sources, Smart Notepads, Loans, Bills, Credit Cards, and Budgets, restoring a full backup all at once currently takes **2+ hours** on mobile. Two bottlenecks cause this:
1. `src/services/backup.js` processes only 25 items per chunk (`MOBILE_BATCH_SIZE = 25`), wraps each row in individual async `executeSql` promises (plus an unindexed per-row `SELECT` during `merge` mode), and awaits `yieldToUI()` **twice** per chunk using `InteractionManager.runAfterInteractions()` while `BackupScreen` animates `<ProgressBar>`.
2. `src/screens/BackupScreen.js` forces an all-or-nothing **Merge** or **Replace** across the entire backup file, offering no way to restore one year, one month, or specific modules (such as Smart Notepads, Loans, Bills) one by one.

This design implements **Approach 1 (Single Full Backup + Selective Year / Month / Module Restore + High-Speed Batch Engine)** so all existing and automatic backups work out of the box, restores complete in seconds instead of hours, and users can restore incrementally year-wise or month-wise with clear progress feedback.

---

## 2. Goals & Non-Goals

### Goals
- **Year-wise & Month-wise Interactive Selection**: Index loaded backup files by `Year -> Month` and by `Module` (Categories, Sources, Credit Cards, Loans, Bills, Budgets, Smart Notepads, Reminders/Settings).
- **Local DB Sync Status Detection**: Compare backup periods against live local SQLite/Web DB counts so users immediately see which years/months are `Synced`, `Partial`, or `Not Restored`, with a 1-tap **"Select Next Missing"** helper.
- **Safe Incremental Dependencies**: Automatically include and merge referenced `categories`, `sources`, `credit_cards`, parent `loans`, recurring `bills`, and transfer-pair legs whenever a specific year or month is selected, preventing broken foreign keys.
- **High-Speed Batch Restore Engine**:
  - Use `executeBatch` (`withTransactionSync` on native; cached atomic batch commit on Web) with 250-row mobile / 500-row web chunks.
  - Pre-load merge deduplication indexes in memory once instead of running 18,000+ individual `SELECT` queries.
  - Replace `InteractionManager.runAfterInteractions()` yields with non-blocking `setTimeout(0)` yields and throttled progress callbacks.
  - Avoid copying 18,000+ existing rows into JS memory for rollback during incremental `merge` restores (track newly inserted IDs / undo cleanly on failure).
- **Rich Progress & Multi-Step Restore Session**:
  - Show animated progress bar, stage stepper, processed/total counters, restored vs skipped counts, elapsed time, and ETA for both **Backup Export** and **Restore**.
  - Keep the parsed backup session open after a partial restore (refreshing DB sync badges) so users can restore the next year or month immediately without re-picking the file.

### Non-Goals
- Changing the backup JSON version or breaking backward compatibility with existing v1–v4 backups or daily `automaticBackupService.js` exports.
- Raw `.db` binary file copying (incompatible with selective year/month restore, merging, and Web `localStorage`).

---

## 3. Architecture & Components

### A. Backup Indexing & Slicing (`src/utils/backupSliceUtils.js`)
Pure utility module responsible for:
1. **`parseBackupPeriod(rawDate)`**: Local-calendar `year` (`"2026"`) and `monthKey` (`"2026-11"`) extraction matching `reports.js` (`YYYY-MM-DD` parsed locally; full timestamps converted to local year/month; invalid/missing mapped to `"undated"`).
2. **`analyzeBackupContents(backupData, dbSummary = null)`**:
   - Indexes `transactions`, `budgets`, `category_budgets`, non-template `bills`, `loan_payments`, `credit_card_statements`, and `credit_card_payments` into a sorted tree: `years[] -> months[]` with per-period record counts and income/expense breakdown.
   - Summarizes module totals (`categories`, `sources`, `credit_cards`, `loans`, `bills`, `budgets`, `smart_notepads`, `notifications`).
   - Optionally merges live DB counts (`getLocalPeriodSummary`) to compute per-year and per-month sync badges (`synced`, `partial`, `pending`).
3. **`sliceBackupForRestore(backupData, selection)`**:
   - Supports `scope: 'all'` or `scope: 'custom'` (`years`, `months`, `modules`).
   - Filters period-bound records (`transactions`, `budgets`, `category_budgets`, `bills`, `loan_payments`, `credit_card_statements`, `credit_card_payments`) to selected periods.
   - Keeps transfer pairs intact (`transfer_group_id` partner legs included if one leg falls inside a selected period).
   - Resolves and includes referenced `categories`, `sources`, `credit_cards`, parent `loans`, recurring parent `bills`, `bill_linked_transactions`, and `bill_deleted_occurrences` as dependency records so foreign keys always map cleanly without duplicating existing DB entries.

### B. Fast Backup & Restore Engine (`src/services/backup.js` & `src/database/db.js`)
1. **Web `executeBatch` optimization (`src/database/db.js`)**: Buffer table mutations in memory during `executeBatch` on Web and flush each touched table to `localStorage` once at the end of the batch (eliminating $O(N^2)$ `JSON.stringify` overhead), discarding the buffer on error.
2. **Local DB period summary (`getLocalBackupSummary()` in `src/services/backup.js`)**: Queries lightweight `GROUP BY` counts per `YYYY-MM` (native SQLite) or single-pass scan (Web) so the selector displays what is already restored.
3. **Export Progress (`generateBackupData(options, onProgress)` & `exportBackup(onProgress)`)**: Emits step-by-step progress while gathering tables and serializing JSON; zero-arg calls remain backward compatible for `automaticBackupService.js`.
4. **Batched `restoreBackup(backupData, modeOrOptions = 'replace', onProgress = null)`**:
   - Accepts either legacy `'replace' | 'merge'` string or `{ mode, selection }`.
   - Applies `sliceBackupForRestore` when `selection.scope === 'custom'`.
   - Pre-loads merge lookup Maps/Sets once (`categories`, `sources`, `credit_cards`, `bills`, `loans`, `transactions`, `budgets`, `category_budgets`, `credit_card_statements`, `credit_card_payments`, `loan_payments`, `bill_linked_transactions`, `smart_notepads`).
   - Inserts new rows in 250-row (mobile) / 500-row (web) `executeBatch` chunks and updates `id` remapping tables directly from `results[i].insertId`.
   - Emits throttled rich progress `(percentage, message, details)` with `phase`, `processedItems`, `totalItems`, `elapsedMs`, `estimatedRemainingMs`, `counts`, and `stepIndex`/`totalSteps`.
   - Tracks newly inserted row IDs in `merge` mode for lightweight rollback without snapshotting all 18,000+ pre-existing rows into memory.
   - Emits all relevant app refresh events (`transactionsChanged`, `categoriesChanged`, `sourcesChanged`, `billsChanged`, `loansChanged`, `loanPaymentsChanged`, `budgetsChanged`, `statementChanged`).

### C. Interactive UI & Rich Progress (`src/screens/BackupScreen.js`, `src/components/BackupSelectorModal.js`, `src/components/BackupProgressOverlay.js`)
1. **`BackupSelectorModal.js`** (built on `ResponsiveBottomSheet`):
   - **Summary Banner**: Backup timestamp, total records, date span, and estimated restore time.
   - **View Mode Switcher**: `By Year` | `By Month` | `All Data` + quick actions (`Select Next Missing`, `Clear`).
   - **Interactive Year Cards**: Expandable/collapsible cards showing year count, module breakdown, DB sync status pill (`Synced`, `Partial`, `New`), whole-year toggle, and quick `"Expand Months"` toggle.
   - **Interactive Month Grid**: Inside each expanded year (or flat in `By Month` mode), tappable month chips (`Jan`–`Dec`) with transaction count and sync indicator.
   - **Modules Strip**: Toggle chips for Categories & Sources (shows `Auto-linked` note when period data is chosen), Smart Notepads, Loans, Bills, Credit Cards, Budgets, and Settings/Reminders.
   - **Sticky Footer**: Live selection summary, safe `Merge` default (with `Replace All` option when full restore or explicitly chosen), balance note for partial restores, and primary **"Restore Now"** button.
2. **`BackupProgressOverlay.js`**:
   - Clean card overlay for both Backup Export and Restore showing:
     - Animated progress bar & large percentage readout
     - Multi-step stage checklist (`Preparing` -> `Masters & Links` -> `Period Records` -> `Finalizing`)
     - Live counters (`Processed`, `Added`, `Skipped`), Elapsed time, and ETA
     - Completion summary state with **"Restore Another Period"** button (returns to `BackupSelectorModal` with refreshed DB sync badges) and **"Done"** button.
