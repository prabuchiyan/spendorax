# Credit Card Edit Statement Redesign & Due Date Support Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rework `CreditCardStatementEditScreen` to match the app's common single-screen mobile form design with Light/Dark theme support, add **Due Date** editing, and sync edited due dates to the linked bill and notifications.

**Architecture:** Extend `src/utils/creditCardFormUtils.js` with pure signed-amount parsing, local `YYYY-MM-DD` date formatting/parsing, and live statement balance calculation helpers. Update `src/services/creditCards.js` so `getCreditCardStatementById` exposes `minimum_due_percent` and `updateCreditCardStatement` syncs `due_date` (plus `updated_at` and notifications) onto the linked bill. Replace `CreditCardStatementEditScreen.js`'s legacy `react-native-paper` + curved-banner UI with a themed Stack header, compact Live Statement Hero Card (with inline breakdown), single Inset-Grouped Card (`Statement Date | Due Date`, signed `Opening Balance`, `Fees | Interest`, `Refunds`), and an always-pinned `bottomActionBar`.

**Tech Stack:** React Native, Expo SDK 51, React Navigation Stack, `ThemeContext`, `@expo/vector-icons` (`MaterialCommunityIcons`), `MuiDateTimePicker`, Babel (`babel-preset-expo`), Node `assert` + `vm` SQLite-shim harness.

**Spec:** `docs/superpowers/specs/2026-12-16-credit-card-statement-edit-design.md`

## Global Constraints
- Must use `useTheme()` (`isDarkMode`, `theme`) for all colors, surfaces, borders, dividers, and stack header styling — zero `react-native-paper` inputs/buttons and zero `borderBottomLeftRadius: 40` legacy banner styles.
- Must fit on a single screen on mobile (`useWindowDimensions` + `useSafeAreaInsets` responsive sizing, `maxWidth: 680` centered wide layout) with an always-pinned `bottomActionBar` (`Update Statement` accessible without scrolling or dismissing the keyboard).
- Must preserve negative `opening_balance` editing (e.g., `-0.23`), clamping `closingBalance` at `0`, recalculating `minimum_due`, setting `is_generated = 0`, refreshing card totals, and emitting `statementChanged`, `transactionsChanged`, and `billsChanged`.
- Must avoid UTC timezone off-by-one shifts when parsing or formatting `YYYY-MM-DD` dates (`statement_date` and `due_date`).
- Must preserve route parameter compatibility (`{ editData }`) for callers in `CreditCardStatementDetailScreen.js`.

## Review Focus
1. **Negative `opening_balance` handling**: Entering `-0.23` (via pre-populated `editData` or tapping the `-/+` toggle or typing `-`) must compute `opening = -0.23`, keep `closingBalance = Math.max(0, opening + purchases + fees + interest - refunds)`, and never produce `-0` or strip the minus sign on initial load.
2. **UTC off-by-one date shift**: Passing `'2026-12-13'` to `formatStatementDateLabel` or `MuiDateTimePicker` `initialDate` must always resolve to Dec 13, 2026 locally rather than Dec 12 in negative UTC offsets.
3. **Linked bill `due_date` sync when `bill_id` is soft-deleted vs active vs null**: Active linked bills (`!bill.deleted_at`) must receive updated `due_date`, `amount`, `notes`, and `updated_at`; soft-deleted bills (`deleted_at != null`) or statements without `bill_id` must not throw or resurrect deleted bills.
4. **Partial update calls (`CreditCardStatementsScreen` quick date edit)**: Calling `updateCreditCardStatement(id, { statement_date })` without `due_date` must preserve the existing `statement.due_date` on both the statement and the linked bill.
5. **Small-screen mobile fit & keyboard interaction**: `bottomActionBar` must remain pinned and clickable while the keyboard is open (no `!isKeyboardVisible && (` guard hiding the save button), and all 4 fields + hero breakdown must fit on a single mobile viewport when the keyboard is closed.

---

### Task 1: Statement Calculation, Signed Input & Local Date Helpers (`src/utils/creditCardFormUtils.js`)

**Files:**
- Modify: `src/utils/creditCardFormUtils.js:1-76`
- Test: `test/test_credit_card_statement_edit_redesign.js`

**Interfaces:**
- Consumes: `sanitizeDecimalInput(value: string): string` (already in `src/utils/creditCardFormUtils.js`)
- Produces:
  - `parseSignedAmount(value: string | number | null | undefined, isNegative?: boolean): number`
  - `parseLocalDateOnly(dateInput: string | Date | null | undefined): Date | null`
  - `toLocalDateKey(dateInput: string | Date | null | undefined): string`
  - `formatStatementDateLabel(dateInput: string | Date | null | undefined): string`
  - `computeStatementClosingPreview(params: { openingBalance: string | number; isOpeningNegative?: boolean; purchases?: number; fees: string | number; interest: string | number; refunds: string | number; minimumDuePercent?: number }): { opening: number; purchases: number; fees: number; interest: number; feesAndInterest: number; refunds: number; closingBalance: number; minimumDue: number }`

- [ ] **Step 1: Write failing unit tests for statement helpers in `test/test_credit_card_statement_edit_redesign.js`**

Create `test/test_credit_card_statement_edit_redesign.js` (Part 1: pure utility assertions for signed decimal parsing, local date parsing/formatting, and statement calculation preview including negative opening balance and zero clamping):

```javascript
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const babel = require('@babel/core');

function loadModuleWithBabel(filePath) {
  assert(fs.existsSync(filePath), `${filePath} must exist`);
  const code = fs.readFileSync(filePath, 'utf8');
  const compiled = babel.transformSync(code, {
    presets: ['babel-preset-expo'],
    filename: filePath,
  });
  const mod = { exports: {} };
  const customRequire = (req) => {
    if (req.startsWith('@babel/runtime/')) return require(req);
    throw new Error(`Unexpected require in ${path.basename(filePath)}: ${req}`);
  };
  const fn = new Function('module', 'exports', 'require', compiled.code);
  fn(mod, mod.exports, customRequire);
  return { raw: code, exports: mod.exports };
}

const utilsPath = path.resolve(__dirname, '../src/utils/creditCardFormUtils.js');
const { exports: utils } = loadModuleWithBabel(utilsPath);

assert.strictEqual(typeof utils.parseSignedAmount, 'function', 'parseSignedAmount must be exported');
assert.strictEqual(utils.parseSignedAmount('-0.23', false), -0.23);
assert.strictEqual(utils.parseSignedAmount('0.23', true), -0.23);
assert.strictEqual(utils.parseSignedAmount('1,250.50', false), 1250.5);
assert.strictEqual(Object.is(utils.parseSignedAmount('0', true), -0), false, 'Must avoid -0');
assert.strictEqual(utils.parseSignedAmount('', true), 0);

assert.strictEqual(typeof utils.parseLocalDateOnly, 'function', 'parseLocalDateOnly must be exported');
const parsedDec = utils.parseLocalDateOnly('2026-12-13');
assert(parsedDec instanceof Date && parsedDec.getFullYear() === 2026 && parsedDec.getMonth() === 11 && parsedDec.getDate() === 13);
assert.strictEqual(utils.parseLocalDateOnly('invalid'), null);

assert.strictEqual(typeof utils.toLocalDateKey, 'function', 'toLocalDateKey must be exported');
assert.strictEqual(utils.toLocalDateKey(new Date(2026, 11, 2)), '2026-12-02');
assert.strictEqual(utils.toLocalDateKey('2026-12-13T18:30:00.000Z') !== '', true);

assert.strictEqual(typeof utils.formatStatementDateLabel, 'function', 'formatStatementDateLabel must be exported');
assert.strictEqual(utils.formatStatementDateLabel('2026-12-13'), '13 Dec 2026');
assert.strictEqual(utils.formatStatementDateLabel(''), '');

assert.strictEqual(typeof utils.computeStatementClosingPreview, 'function', 'computeStatementClosingPreview must be exported');
const previewNegOpen = utils.computeStatementClosingPreview({
  openingBalance: '0.23',
  isOpeningNegative: true,
  purchases: 11961.23,
  fees: '0',
  interest: '0',
  refunds: '0',
  minimumDuePercent: 5,
});
assert.strictEqual(previewNegOpen.opening, -0.23);
assert.strictEqual(previewNegOpen.closingBalance, 11961);
assert.strictEqual(previewNegOpen.minimumDue, 598.05);

const previewClamped = utils.computeStatementClosingPreview({
  openingBalance: '100',
  isOpeningNegative: false,
  purchases: 0,
  fees: '0',
  interest: '0',
  refunds: '250',
  minimumDuePercent: 5,
});
assert.strictEqual(previewClamped.closingBalance, 0);
assert.strictEqual(previewClamped.minimumDue, 0);
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node test/test_credit_card_statement_edit_redesign.js`
Expected: FAIL with `AssertionError: parseSignedAmount must be exported`.

- [ ] **Step 3: Implement pure helpers in `src/utils/creditCardFormUtils.js`**

Add `parseSignedAmount`, `parseLocalDateOnly`, `toLocalDateKey`, `formatStatementDateLabel`, and `computeStatementClosingPreview` to `src/utils/creditCardFormUtils.js`, reusing `sanitizeDecimalInput` for numeric cleaning and local calendar year/month/day parsing for `YYYY-MM-DD` strings.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node test/test_credit_card_statement_edit_redesign.js` and `node test/test_credit_card_create_screen_redesign.js`
Expected: PASS on both.

- [ ] **Step 5: Commit**

```bash
git add src/utils/creditCardFormUtils.js test/test_credit_card_statement_edit_redesign.js
git commit -m "feat(credit-cards): add statement calculation and local date helpers"
```

---

### Task 2: Linked Bill `due_date` Sync & `minimum_due_percent` Lookup (`src/services/creditCards.js`)

**Files:**
- Modify: `src/services/creditCards.js:650-696` (`getCreditCardStatementById`) and `src/services/creditCards.js:971-1041` (`updateCreditCardStatement`)
- Test: `test/test_credit_card_statement_due_date_sync.js`

**Interfaces:**
- Produces:
  - `getCreditCardStatementById(statementId)` returns statement object including `minimum_due_percent: Number(card.minimum_due_percent || 0)`.
  - `updateCreditCardStatement(statementId, fields)` updates `credit_card_statements.due_date` & `statement_date`, updates `bills` (`amount`, `notes`, `due_date`, `updated_at`) when `statement.bill_id` points to a non-deleted bill, calls `syncBillPaymentStatus(statement.bill_id)`, and triggers `syncBillNotifications()` best-effort.

- [ ] **Step 1: Write failing integration test in `test/test_credit_card_statement_due_date_sync.js`**

Use the real `src/database/db.js` Web SQL shim inside `vm.runInNewContext` (matching `test/test_bill_recurrence_due_date_update.js`) to test `getCreditCardStatementById` and `updateCreditCardStatement` against real SQLite/shim tables (`credit_cards`, `credit_card_statements`, `bills`, `sources`, `transactions`, `bill_linked_transactions`):
1. Seed a credit card (`minimum_due_percent = 5`), an active linked bill (`due_date = '2026-12-25'`, `notes = 'Statement 2026-12-13\n\nTemplate'`, `amount = 11961`), and a statement (`statement_date = '2026-12-13'`, `due_date = '2026-12-25'`, `purchases = 11961.23`, `opening_balance = -0.23`).
2. Assert `getCreditCardStatementById(stmtId).minimum_due_percent === 5`.
3. Call `updateCreditCardStatement(stmtId, { opening_balance: -0.23, fees: 100, interest: 0, refunds: 0, statement_date: '2026-12-14', due_date: '2026-12-30' })`.
4. Assert:
   - Statement row has `due_date === '2026-12-30'`, `statement_date === '2026-12-14'`, `closing_balance === 12061`, `minimum_due === 603.05`, `is_generated === 0`.
   - Linked bill row has `due_date === '2026-12-30'`, `amount === 12061`, `notes.includes('Statement 2026-12-14')`, and non-empty `updated_at`.
   - `syncBillNotifications` spy was invoked.
5. Call `updateCreditCardStatement(stmtId, { statement_date: '2026-12-15' })` (without `due_date`) and assert `due_date` remains `'2026-12-30'` on both statement and linked bill.
6. Test statement whose linked bill has `deleted_at` set — verify no error is thrown and `deleted_at` bill is untouched.

- [ ] **Step 2: Run test to verify it fails**

Run: `node test/test_credit_card_statement_due_date_sync.js`
Expected: FAIL because `minimum_due_percent` is `undefined`, linked `bills.due_date` remains `'2026-12-25'`, and `syncBillNotifications` is not called.

- [ ] **Step 3: Update `getCreditCardStatementById` and `updateCreditCardStatement` in `src/services/creditCards.js`**

- In `getCreditCardStatementById`, add `minimum_due_percent: Number(card.minimum_due_percent || 0)` to the returned object.
- In `updateCreditCardStatement`, normalize `newDueDate`, include `due_date = ?, updated_at = ?` in the `UPDATE bills SET ... WHERE id = ?` query when `!bill.deleted_at`, and trigger `try { const { syncBillNotifications } = require('./notificationService'); syncBillNotifications().catch(() => {}); } catch (_) {}` after syncing payment status.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node test/test_credit_card_statement_due_date_sync.js`
Expected: PASS with all assertions green.

- [ ] **Step 5: Commit**

```bash
git add src/services/creditCards.js test/test_credit_card_statement_due_date_sync.js
git commit -m "feat(credit-cards): sync edited statement due date to linked bill"
```

---

### Task 3: Redesign `CreditCardStatementEditScreen.js` (Common Single-Screen Mobile Form + Due Date Picker)

**Files:**
- Modify: `src/screens/CreditCardStatementEditScreen.js:1-338`
- Modify: `test/test_credit_card_statement_edit_redesign.js`

**Interfaces:**
- Consumes:
  - `updateCreditCardStatement` from `../services/creditCards`
  - `parseSignedAmount`, `parseLocalDateOnly`, `toLocalDateKey`, `formatStatementDateLabel`, `computeStatementClosingPreview`, `sanitizeDecimalInput` from `../utils/creditCardFormUtils`
  - `getReadableColor`, `getSoftTint` from `../utils/budgetDashboardUtils`
  - `formatCurrency`, `formatAmount` from `../utils/numberUtils`
  - `MuiDateTimePicker` from `../components/MuiDateTimePicker`
  - `useTheme` from `../context/ThemeContext`
- Produces:
  - `CreditCardStatementEditScreen({ route, navigation })` accepting `{ editData }` route params, editing `statementDate`, `dueDate`, signed `openingBalance`, `fees`, `interest`, and `refunds`, and calling `updateCreditCardStatement(editData.id, payload)` with `{ opening_balance, fees, interest, refunds, statement_date, due_date }`.

- [ ] **Step 1: Extend `test/test_credit_card_statement_edit_redesign.js` with screen contract assertions**

Add assertions verifying `src/screens/CreditCardStatementEditScreen.js`:
1. Compiles cleanly with `babel.transformSync(..., { presets: ['babel-preset-expo'] })`.
2. Adapts to Light/Dark theme via `useTheme()` + `isDarkMode`, syncs Stack header via `useLayoutEffect`, and uses `useWindowDimensions` + `useSafeAreaInsets` + `maxWidth` + `isCompact` / `isCompactHeight`.
3. Removes all legacy tokens: `react-native-paper`, `borderBottomLeftRadius: 40`, `color: "#334155"`, `color: "#1E293B"`, `color: "#0F172A"`, `backgroundColor: "#E2E8F0"`.
4. Includes `dueDate` state, `due_date:` in save payload, `MuiDateTimePicker` supporting both statement and due dates, signed opening balance (`isOpeningNegative` + `computeStatementClosingPreview`), and `bottomActionBar` always rendered (no `!isKeyboardVisible && (` guard hiding CTA).
5. Uses `formatCurrency` / `adjustsFontSizeToFit` inside the compact inline hero breakdown strip and updates `statementChanged` event flow cleanly.

- [ ] **Step 2: Run test to verify it fails**

Run: `node test/test_credit_card_statement_edit_redesign.js`
Expected: FAIL on legacy `react-native-paper` / `borderBottomLeftRadius: 40` / missing `dueDate` & `bottomActionBar` assertions.

- [ ] **Step 3: Rewrite `src/screens/CreditCardStatementEditScreen.js` following Approach 1**

Implement:
- `useLayoutEffect` Stack header synced to `palette` (`title: 'Edit Statement'`).
- Responsive `layout` memo (`isCompact`, `isCompactHeight`, `isTallScreen`, `isWide`, tight padding/heights, `safeBottom`).
- `palette` memo for Light & Dark modes + readable card tint via `getReadableColor` / `getSoftTint`.
- Compact **Live Statement Hero Card**:
  - Card name + statement period/status badge (`PAID` / `DUE`).
  - Live `New Statement Balance` (`₹...`, `adjustsFontSizeToFit`) + delta or `Min Due` chip.
  - 1-row inline 4-column breakdown (`Opening`, `Purchases`, `Fees+Int`, `Refunds`).
- Single **Inset-Grouped Form Card**:
  - `splitRow`: **Statement Date** | **Due Date** (both opening `MuiDateTimePicker`).
  - **Opening Balance** row with `-/+` toggle pill (`isOpeningNegative`) + `₹` prefix + clear button + signed input handling (if user enters `-`, flips sign cleanly).
  - `splitRow`: **Fees** | **Interest**.
  - **Refunds** row with clear button.
- Always-pinned **`bottomActionBar`** (`Update Statement` with `ActivityIndicator` while `saving`).
- Single `<MuiDateTimePicker />` switching cleanly between `'statement'` and `'due'`.

- [ ] **Step 4: Run tests and verify they pass**

Run: `node test/test_credit_card_statement_edit_redesign.js` and `node test/test_credit_card_statement_due_date_sync.js` and `node test/test_credit_card_create_screen_redesign.js` and `node test/test_credit_cards_screen_redesign.js`
Expected: All pass with exit code 0.

- [ ] **Step 5: Commit**

```bash
git add src/screens/CreditCardStatementEditScreen.js test/test_credit_card_statement_edit_redesign.js
git commit -m "feat(credit-cards): redesign Edit Statement single-screen mobile form with Due Date"
```

---

## Self-Review Checklist
- **Spec coverage**: Common design (`ThemeContext`, Stack header, Hero card, single Inset-Grouped card, pinned `bottomActionBar`), Due Date UI + `bills.due_date` & notification sync, single-screen mobile fit, negative opening balance support — all mapped to Tasks 1–3.
- **Type & signature consistency**: `parseSignedAmount`, `parseLocalDateOnly`, `toLocalDateKey`, `formatStatementDateLabel`, `computeStatementClosingPreview` match identically across Tasks 1 and 3.
- **Review Focus coverage**: Negative opening balance, local `YYYY-MM-DD` parsing, active vs deleted vs absent `bill_id`, partial update preserving `due_date`, and always-pinned `bottomActionBar` all have explicit tests in Tasks 1–3.
