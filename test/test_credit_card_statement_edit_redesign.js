const assert = require('assert');
const fs = require('fs');
const path = require('path');
const babel = require('@babel/core');

console.log('Testing CreditCardStatementEditScreen & Statement Form Utilities...');

function loadModuleWithBabel(filePath) {
  assert(fs.existsSync(filePath), `${filePath} must exist`);
  const code = fs.readFileSync(filePath, 'utf8');
  const compiled = babel.transformSync(code, {
    presets: ['babel-preset-expo'],
    filename: filePath,
  });
  assert(compiled && compiled.code, `${filePath} must compile cleanly with Babel`);

  const mod = { exports: {} };
  const customRequire = (req) => {
    if (req.startsWith('@babel/runtime/')) return require(req);
    throw new Error(`Unexpected require in ${path.basename(filePath)}: ${req}`);
  };
  const fn = new Function('module', 'exports', 'require', compiled.code);
  fn(mod, mod.exports, customRequire);
  return { raw: code, exports: mod.exports };
}

// 1. Pure statement form & date helpers in creditCardFormUtils
const utilsPath = path.resolve(__dirname, '../src/utils/creditCardFormUtils.js');
const { exports: utils } = loadModuleWithBabel(utilsPath);

assert.strictEqual(typeof utils.parseSignedAmount, 'function', 'parseSignedAmount must be exported');
assert.strictEqual(utils.parseSignedAmount('-0.23', false), -0.23);
assert.strictEqual(utils.parseSignedAmount('0.23', true), -0.23);
assert.strictEqual(utils.parseSignedAmount('1,250.50', false), 1250.5);
assert.strictEqual(Object.is(utils.parseSignedAmount('0', true), -0), false, 'Must avoid -0');
assert.strictEqual(utils.parseSignedAmount('', true), 0);
assert.strictEqual(utils.parseSignedAmount('--12.5', false), -12.5);

assert.strictEqual(typeof utils.parseLocalDateOnly, 'function', 'parseLocalDateOnly must be exported');
const parsedDec = utils.parseLocalDateOnly('2026-12-13');
assert(
  parsedDec instanceof Date &&
    parsedDec.getFullYear() === 2026 &&
    parsedDec.getMonth() === 11 &&
    parsedDec.getDate() === 13,
  'YYYY-MM-DD must parse as local calendar date without timezone shift'
);
assert.strictEqual(utils.parseLocalDateOnly('invalid'), null);
assert.strictEqual(utils.parseLocalDateOnly('2026-02-31'), null, 'Must reject overflow calendar dates');

assert.strictEqual(typeof utils.toLocalDateKey, 'function', 'toLocalDateKey must be exported');
assert.strictEqual(utils.toLocalDateKey(new Date(2026, 11, 2)), '2026-12-02');
assert.strictEqual(utils.toLocalDateKey('2026-12-13'), '2026-12-13');
assert.strictEqual(utils.toLocalDateKey(''), '');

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
assert.strictEqual(previewNegOpen.purchases, 11961.23);
assert.strictEqual(previewNegOpen.feesAndInterest, 0);
assert.strictEqual(previewNegOpen.closingBalance, 11961);
assert.strictEqual(previewNegOpen.minimumDue, 598.05);

const previewWithFeesRefunds = utils.computeStatementClosingPreview({
  openingBalance: '500',
  isOpeningNegative: false,
  purchases: 1000,
  fees: '100',
  interest: '50',
  refunds: '200',
  minimumDuePercent: 5,
});
assert.strictEqual(previewWithFeesRefunds.feesAndInterest, 150);
assert.strictEqual(previewWithFeesRefunds.closingBalance, 1450);
assert.strictEqual(previewWithFeesRefunds.minimumDue, 72.5);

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

console.log('✓ All Statement Form Utilities tests passed!');
