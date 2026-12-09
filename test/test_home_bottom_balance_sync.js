const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const babel = require('@babel/core');

console.log('Testing Home Screen Bottom Balance Immediate Sync on Account Updates...');

const root = path.join(__dirname, '..');
const homePath = path.join(root, 'src/screens/HomeScreen.js');
const sourcesServicePath = path.join(root, 'src/services/sources.js');
const selectorsPath = path.join(root, 'src/redux/selectors.js');
const bottomBarPath = path.join(root, 'src/components/BottomStatsBar.js');

const homeSrc = fs.readFileSync(homePath, 'utf8');
const sourcesSrc = fs.readFileSync(sourcesServicePath, 'utf8');
const bottomBarSrc = fs.readFileSync(bottomBarPath, 'utf8');

// 1. Verify sources.js emits sourcesChanged on create, update, and delete
assert.ok(
  sourcesSrc.includes("events.emit('sourcesChanged', { action: 'create'") &&
    sourcesSrc.includes("events.emit('sourcesChanged', { action: 'update'") &&
    sourcesSrc.includes("events.emit('sourcesChanged', { action: 'delete'"),
  'sources.js must emit sourcesChanged on createSource, updateSource, and deleteSource'
);

// 2. Verify HomeScreen listens for sourcesChanged and invalidates stale cached sources
assert.ok(
  homeSrc.includes('events.on("sourcesChanged"') || homeSrc.includes("events.on('sourcesChanged'"),
  'HomeScreen must subscribe to sourcesChanged events so account initial balance edits refresh immediately'
);
assert.ok(
  homeSrc.includes('sourcesLoadedRef.current = false'),
  'HomeScreen sourcesChanged handler must reset sourcesLoadedRef.current to false instead of returning stale Redux sources'
);
assert.ok(
  homeSrc.includes('sourcesVersionRef'),
  'HomeScreen should guard async ensureSources completion against concurrent sourcesChanged updates'
);

// Verify HomeScreen compiles cleanly with Babel after edits
babel.transformSync(homeSrc, {
  filename: homePath,
  presets: ['babel-preset-expo'],
  babelrc: false,
  configFile: false,
});

// 3. Verify BottomStatsBar reads selectTotalBalance and selectTotalBalance reflects updated initial_balance
assert.ok(
  bottomBarSrc.includes('useSelector(selectTotalBalance)'),
  'BottomStatsBar must stay subscribed to selectTotalBalance from Redux'
);

const compiledSelectors = babel.transformFileSync(selectorsPath, {
  presets: ['@babel/preset-env'],
  babelrc: false,
  configFile: false,
}).code;
const sandboxModule = { exports: {} };
vm.runInNewContext(compiledSelectors, {
  module: sandboxModule,
  exports: sandboxModule.exports,
});
const { selectTotalBalance } = sandboxModule.exports;

const initialTotal = selectTotalBalance({
  home: {
    sourceBalances: [
      { id: 1, name: 'Cash', type: 'cash', balance: 5000 },
      { id: 2, name: 'Bank', type: 'bank', balance: 12000 },
      { id: 3, name: 'Card', type: 'credit_card', balance: 4000 },
    ],
  },
});
assert.strictEqual(initialTotal, 17000, 'selectTotalBalance should sum non-credit-card balances');

const updatedTotal = selectTotalBalance({
  home: {
    sourceBalances: [
      { id: 1, name: 'Cash', type: 'cash', balance: 8500 },
      { id: 2, name: 'Bank', type: 'bank', balance: 12000 },
      { id: 3, name: 'Card', type: 'credit_card', balance: 4000 },
    ],
  },
});
assert.strictEqual(updatedTotal, 20500, 'selectTotalBalance should immediately reflect updated account balance');

console.log('✓ All Home Bottom Balance Sync tests passed successfully!');
