const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const babel = require('@babel/core');

console.log('=== Testing Backup UI Selection & Progress Helpers (TDD) ===');

const sliceUtilsPath = path.resolve(__dirname, '../src/utils/backupSliceUtils.js');
const selectorModalPath = path.resolve(__dirname, '../src/components/BackupSelectorModal.js');
const progressOverlayPath = path.resolve(__dirname, '../src/components/BackupProgressOverlay.js');
const backupScreenPath = path.resolve(__dirname, '../src/screens/BackupScreen.js');

function compile(filePath, filename) {
  const src = fs.readFileSync(filePath, 'utf8');
  return babel.transformSync(src, {
    filename,
    presets: ['babel-preset-expo'],
    plugins: ['@babel/plugin-transform-modules-commonjs'],
  });
}

function loadSliceUtils() {
  const transformed = compile(sliceUtilsPath, 'backupSliceUtils.js');
  const mod = { exports: {} };
  vm.runInNewContext(transformed.code, {
    module: mod,
    exports: mod.exports,
    console, Date, Math, Number, String, Array, Object, Map, Set, JSON,
    require: (r) => {
      if (r.startsWith('@babel/runtime')) return require(r);
      throw new Error(`Unexpected require: ${r}`);
    },
  });
  return mod.exports;
}

const utils = loadSliceUtils();

// 1. Test toggleYearInSelection & toggleMonthInSelection state transitions
const mockAnalysis = {
  years: [
    {
      year: '2026',
      status: 'partial',
      months: [
        { monthKey: '2026-10', status: 'synced' },
        { monthKey: '2026-11', status: 'pending' },
        { monthKey: '2026-12', status: 'pending' },
      ],
    },
    {
      year: '2025',
      status: 'pending',
      months: [
        { monthKey: '2025-01', status: 'pending' },
        { monthKey: '2025-02', status: 'pending' },
      ],
    },
  ],
  flatMonths: [
    { monthKey: '2026-12', fullLabel: 'Dec 2026', status: 'pending' },
    { monthKey: '2026-11', fullLabel: 'Nov 2026', status: 'pending' },
    { monthKey: '2026-10', fullLabel: 'Oct 2026', status: 'synced' },
    { monthKey: '2025-02', fullLabel: 'Feb 2025', status: 'pending' },
    { monthKey: '2025-01', fullLabel: 'Jan 2025', status: 'pending' },
  ],
};

// Toggle whole year 2026 ON
let state = { years: [], months: [] };
state = utils.toggleYearSelection(state, '2026', mockAnalysis);
assert.deepEqual(state.years, ['2026']);
assert.deepEqual(state.months, []);

// Now uncheck one month ('2026-10') inside selected year 2026 -> splits year into remaining months!
state = utils.toggleMonthSelection(state, '2026-10', '2026', mockAnalysis);
assert.deepEqual(state.years, []);
assert.deepEqual(state.months, ['2026-11', '2026-12']);

// Now re-check '2026-10' -> collapses cleanly back into full year '2026'!
state = utils.toggleMonthSelection(state, '2026-10', '2026', mockAnalysis);
assert.deepEqual(state.years, ['2026']);
assert.deepEqual(state.months, []);

// Check getYearSelectionState
assert.strictEqual(utils.getYearSelectionState({ years: ['2026'], months: [] }, mockAnalysis.years[0]), 'all');
assert.strictEqual(utils.getYearSelectionState({ years: [], months: ['2026-11'] }, mockAnalysis.years[0]), 'partial');
assert.strictEqual(utils.getYearSelectionState({ years: [], months: [] }, mockAnalysis.years[0]), 'none');

// Check resolveRestoreStepIndex
assert.strictEqual(utils.resolveRestoreStepIndex('preparing'), 0);
assert.strictEqual(utils.resolveRestoreStepIndex('indexing'), 0);
assert.strictEqual(utils.resolveRestoreStepIndex('masters'), 1);
assert.strictEqual(utils.resolveRestoreStepIndex('transactions'), 2);
assert.strictEqual(utils.resolveRestoreStepIndex('bills_loans'), 2);
assert.strictEqual(utils.resolveRestoreStepIndex('cards'), 2);
assert.strictEqual(utils.resolveRestoreStepIndex('notepads'), 2);
assert.strictEqual(utils.resolveRestoreStepIndex('finalizing'), 3);
assert.strictEqual(utils.resolveRestoreStepIndex('done'), 4);

// 2. Verify all UI components exist and compile cleanly with Babel
for (const [label, filePath] of [
  ['BackupSelectorModal', selectorModalPath],
  ['BackupProgressOverlay', progressOverlayPath],
  ['BackupScreen', backupScreenPath],
]) {
  assert.ok(fs.existsSync(filePath), `${label} file must exist at ${filePath}`);
  const compiled = compile(filePath, path.basename(filePath));
  assert.ok(compiled && compiled.code && compiled.code.length > 0, `${label} must compile cleanly`);
}

// 3. Regression check: Confirm Replace All must live inside BackupSelectorModal (never in a separate Portal/Dialog behind the Modal)
const selectorSrc = fs.readFileSync(selectorModalPath, 'utf8');
const screenSrc = fs.readFileSync(backupScreenPath, 'utf8');
assert.ok(
  selectorSrc.includes('confirmReplacePending') && selectorSrc.includes('Confirm Replace All'),
  'BackupSelectorModal must render the Confirm Replace All prompt inside its own overlay'
);
assert.ok(
  !screenSrc.includes('showConfirmReplace'),
  'BackupScreen must not render a competing Portal Dialog while BackupSelectorModal is open'
);

console.log('✓ All Backup UI Flow & Compilation tests passed!');
