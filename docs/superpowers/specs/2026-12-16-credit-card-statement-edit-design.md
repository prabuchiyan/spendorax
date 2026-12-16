# Design Document: Credit Card Edit Statement Redesign & Due Date Support

**Date**: 2026-12-16  
**Status**: Pending Approval  
**Size**: Small Change  
**Topic**: Rework `CreditCardStatementEditScreen` to match the common single-screen mobile form design and add Due Date editing with linked bill sync

---

## 1. Intent & Why
[CreditCardStatementEditScreen.js](../../../src/screens/CreditCardStatementEditScreen.js) currently still uses the legacy pre-redesign UI (large rounded colored header banner, `react-native-paper` `TextInput`/`Button`, hardcoded light-only text/divider colors, and a tall vertical `STATEMENT CALCULATION PREVIEW` box below the inputs). On mobile viewports, the form overflows vertically and pushes the **Update Statement** button below the fold, and it only exposes **Statement Date** without allowing the user to edit **Due Date**.

This change brings **Edit Statement** onto the app's common responsive form design, adds **Due Date** editing (synced to the linked bill and reminders), and structures the layout so everything fits on a single mobile screen.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- **Common Form Design & Light/Dark Theme**: Replace `react-native-paper` form boilerplate and the legacy `borderBottomLeftRadius: 40` header with the shared `ThemeContext` (`useTheme()` + `isDarkMode`) palette, readable accent tinting (`getReadableColor` / `getSoftTint`), inset-grouped card layout, and a pinned bottom action bar.
- **Edit Due Date + Linked Bill Sync**: Add an editable **Due Date** field beside **Statement Date** (both using `MuiDateTimePicker`), and update `updateCreditCardStatement` in [creditCards.js](../../../src/services/creditCards.js) so changing `due_date` updates both `credit_card_statements.due_date` and the linked bill's `due_date` (plus `updated_at` and bill notification sync).
- **Single Screen on Mobile**: Fit the live balance & calculation preview, dates, amount inputs, and submit action cleanly within a single mobile screen without requiring scrolling when the keyboard is closed, while keeping `ScrollView` fallback for extreme small screens or active keyboards and `maxWidth: 680` centering on tablets/web.

### Non-Goals
- Reworking **Edit Card** (`CreditCardCreateScreen.js`), which already uses the common inset-grouped card design.
- Changing how statement cycles, purchases, or automatic scheduler recalculations are computed.

### Anti-Goals
- Keeping the separate vertical `STATEMENT CALCULATION PREVIEW` box below the inputs or stacking `Statement Date` and `Due Date` vertically (causes mobile overflow).
- Stripping negative opening balance support (balances like `-0.23` must remain editable via a `-/+` toggle or signed input).

---

## 3. Constraints
- Must preserve existing `updateCreditCardStatement` calculations (`closing_balance`, `minimum_due`, `is_generated = 0`, `status`, `refreshCreditCardTotals`) and emitted events (`statementChanged`, `transactionsChanged`, `billsChanged`).
- Must avoid timezone off-by-one shifts when parsing or formatting `YYYY-MM-DD` dates.
- `MuiDateTimePicker` and `CreditCardStatementEdit` route parameters (`{ editData }`) must remain backward compatible with callers in [CreditCardStatementDetailScreen.js](../../../src/screens/CreditCardStatementDetailScreen.js).

---

## 4. Approaches Considered

| Approach | Summary | Trade-offs | Outcome |
|---|---|---|---|
| **Approach 1: Themed Stack Header + Live Hero Preview + Single Grouped Card** | Keeps the native Stack header styled via `useLayoutEffect` (`Edit Statement`), merges the calculation preview into a compact top Hero Card with a 1-row inline KPI breakdown (`Opening`, `Purchases`, `Fees+Int`, `Refunds`), groups `Statement Date \| Due Date`, signed `Opening Balance`, `Fees \| Interest`, and `Refunds` into one inset-grouped card, and pins `Update Statement` in `bottomActionBar`. | Matches `CreditCardCreateScreen`, `SourceCreateScreen`, `BudgetCreateScreen`, and `CreditCardStatementDetailScreen` header chrome seamlessly and keeps total height ~500dp for single-screen mobile fit. Slightly less custom header metadata than a custom `topBar`. | **Selected** |
| **Approach 2: Full-Screen Custom TopBar (`headerShown: false`) + Two-Button Footer** | Same compact Hero Card + single Grouped Card, but hides the native Stack header and renders a custom `topBar` (back button, subtitle, status pill) and `Cancel` + `Save Changes` footer like `BillOccurrenceEditScreen`. | Surfaces cycle/status directly in the header, but adds custom safe-area top-inset handling and diverges from the Stack header pattern used by neighboring Credit Card screens. | Not selected |
| *(Ruled out)* Separate Bottom Calculation Card | Keeps `STATEMENT CALCULATION PREVIEW` below the inputs or stacks dates on separate rows. | Exceeds standard mobile viewport height and violates single-screen requirement. | Ruled out |

---

## 5. Decided Design Details

### A. UI Layout (`src/screens/CreditCardStatementEditScreen.js`)
1. **Stack Header (`useLayoutEffect`)**: Dynamic light/dark header matching `CreditCardCreateScreen` / `SourceCreateScreen` (`title: 'Edit Statement'`, `elevation: 0`, `borderBottomWidth: 1`).
2. **Compact Live Statement Hero Card**:
   - Accent-tinted card using the card's `card_color` (softened cleanly via `getSoftTint` / `getReadableColor`).
   - Header row: card name (or `"Statement Adjustment"`) + billing cycle / status pill (`PAID` / `DUE`).
   - Primary readout: live computed **New Statement Balance** (`₹...`, `tabular-nums`, `adjustsFontSizeToFit`) and optional **Min Due** chip if `minimum_due_percent > 0`.
   - Compact 1-row inline calculation strip inside the hero card (`Opening`, `Purchases`, `Fees+Int`, `Refunds`) replacing the old vertical preview card.
3. **Single Inset-Grouped Form Card**:
   - **Row 1 (`splitRow`)**: **Statement Date** | **Due Date** — tappable date cells with calendar icons opening `MuiDateTimePicker` (`hideTime={true}`).
   - **Row 2**: **Opening Balance** — numeric input with `₹` prefix, clear button, and a `+/-` sign toggle pill (like `SourceCreateScreen`) so negative balances such as `-0.23` are easy to toggle and edit on mobile decimal keyboards.
   - **Row 3 (`splitRow`)**: **Fees** | **Interest** — side-by-side `₹` numeric inputs.
   - **Row 4**: **Refunds** — `₹` numeric input.
4. **Always-Pinned Bottom Action Bar (`bottomActionBar`)**:
   - Full-width primary **Update Statement** button (with loading spinner state) pinned outside the `ScrollView` so it stays accessible without scrolling or dismissing the keyboard.

### B. Due Date Persistence & Linked Bill Sync (`src/services/creditCards.js`)
- `getCreditCardStatementById`: also expose `minimum_due_percent: card.minimum_due_percent` so the live preview can display accurate live minimum due if configured.
- `updateCreditCardStatement(statementId, fields)`:
  - Updates `statement_date` and `due_date` on `credit_card_statements`.
  - When `statement.bill_id` points to a non-deleted bill, updates `bills` with `amount = closingBalance`, `notes = updatedNotes`, `due_date = newDueDate`, and `updated_at = nowIso()`, then runs `syncBillPaymentStatus(statement.bill_id)`.
  - Best-effort refreshes `syncBillNotifications()` after the update so due-date reminders track the new `due_date`.

### C. Pure Helpers & Tests
- Add pure date/sanitization/calculation helpers in `src/utils/creditCardFormUtils.js` (including signed decimal parsing and local `YYYY-MM-DD` formatting/parsing).
- Add a focused test file `test/test_credit_card_statement_edit_redesign.js` covering Babel compilation, light/dark theme contracts, single-screen layout markers, `Due Date` UI + service bill sync, and calculation edge cases (e.g., negative opening balance).

### D. Left to Builder
- Exact responsive spacing constants (`useWindowDimensions` breakpoints for `isCompact` / `isCompactHeight` / `isTallScreen`) tuned so all sections + pinned bottom bar fit cleanly on compact mobile viewports without clipping.
- Running existing credit card / verification test suites (`scratch/verify-tasks-5-to-9.js`, `test/test_credit_card_create_screen_redesign.js`, and new test) to confirm zero regressions.
