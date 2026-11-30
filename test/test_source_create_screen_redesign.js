const assert = require('assert');
const fs = require('fs');
const path = require('path');
const babel = require('@babel/core');

console.log('Testing SourceCreateScreen (Account Details) Redesign & Utilities...');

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

// 1. Test pure account form utilities (runtime behavior)
const utilsPath = path.resolve(__dirname, '../src/utils/sourceFormUtils.js');
const { exports: utils } = loadModuleWithBabel(utilsPath);

assert.strictEqual(typeof utils.sanitizeBalanceInput, 'function', 'sanitizeBalanceInput must be exported');
assert.strictEqual(utils.sanitizeBalanceInput('1,250.50'), '1250.50');
assert.strictEqual(utils.sanitizeBalanceInput('₹-450.25.9'), '450.259');
assert.strictEqual(utils.sanitizeBalanceInput('abc'), '');

assert.strictEqual(typeof utils.parseSignedBalance, 'function', 'parseSignedBalance must be exported');
assert.strictEqual(utils.parseSignedBalance('5000', false), 5000);
assert.strictEqual(utils.parseSignedBalance('2500.75', true), -2500.75);
assert.strictEqual(utils.parseSignedBalance('', true), 0);
assert.strictEqual(Object.is(utils.parseSignedBalance('0', true), -0), false, 'Should avoid negative zero');

assert.strictEqual(typeof utils.computeAccountPreviewState, 'function', 'computeAccountPreviewState must be exported');
const addPreview = utils.computeAccountPreviewState({
  initialBalanceInput: '15000',
  isNegative: false,
  editData: null,
  txDelta: null,
});
assert.deepStrictEqual(addPreview, {
  signedInitial: 15000,
  txDelta: 0,
  projectedBalance: 15000,
  isOverdrawn: false,
});

const editLiveDeltaPreview = utils.computeAccountPreviewState({
  initialBalanceInput: '3000',
  isNegative: false,
  editData: { id: 2, initial_balance: 1000, balance: 6500 },
  txDelta: null,
});
assert.deepStrictEqual(editLiveDeltaPreview, {
  signedInitial: 3000,
  txDelta: 5500,
  projectedBalance: 8500,
  isOverdrawn: false,
});

const editExplicitDeltaPreview = utils.computeAccountPreviewState({
  initialBalanceInput: '500',
  isNegative: false,
  editData: { id: 3, initial_balance: 1000 },
  txDelta: -4200,
});
assert.deepStrictEqual(editExplicitDeltaPreview, {
  signedInitial: 500,
  txDelta: -4200,
  projectedBalance: -3700,
  isOverdrawn: true,
});

assert.strictEqual(typeof utils.hasDuplicateAccountName, 'function', 'hasDuplicateAccountName must be exported');
const sampleSources = [
  { id: 1, name: 'HDFC Bank' },
  { id: 2, name: 'Cash Wallet' },
];
assert.strictEqual(
  utils.hasDuplicateAccountName({ name: ' hdfc bank ', existingSources: sampleSources, editingId: null }),
  true
);
assert.strictEqual(
  utils.hasDuplicateAccountName({ name: 'HDFC Bank', existingSources: sampleSources, editingId: 1 }),
  false
);
assert.strictEqual(
  utils.hasDuplicateAccountName({ name: 'Cash Wallet', existingSources: sampleSources, editingId: 1 }),
  true
);

assert(Array.isArray(utils.ACCOUNT_TYPE_OPTIONS) && utils.ACCOUNT_TYPE_OPTIONS.length >= 4, 'Must define ACCOUNT_TYPE_OPTIONS');

// 2. Verify SourceCreateScreen compiles cleanly and follows redesign contracts
const screenPath = path.resolve(__dirname, '../src/screens/SourceCreateScreen.js');
assert(fs.existsSync(screenPath), 'src/screens/SourceCreateScreen.js must exist');
const screenCode = fs.readFileSync(screenPath, 'utf8');
const compiledScreen = babel.transformSync(screenCode, {
  presets: ['babel-preset-expo'],
  filename: screenPath,
});
assert(compiledScreen && compiledScreen.code, 'SourceCreateScreen.js must compile cleanly with Babel');

assert(screenCode.includes('useTheme()') && screenCode.includes('isDarkMode'), 'SourceCreateScreen must adapt to Light/Dark ThemeContext');
assert(screenCode.includes('useLayoutEffect'), 'SourceCreateScreen must sync stack header colors via useLayoutEffect');
assert(
  screenCode.includes("typeof navigation?.setOptions === 'function'"),
  'SourceCreateScreen must guard navigation.setOptions for TransactionForm embedded modal usage'
);
assert(screenCode.includes('useWindowDimensions') && screenCode.includes('useSafeAreaInsets'), 'SourceCreateScreen must use responsive width and safe area insets');
assert(screenCode.includes('isCompact') && screenCode.includes('maxWidth'), 'SourceCreateScreen must handle compact phones and centered wide layouts');

// Legacy hardcoded patterns must be removed
[
  'react-native-paper',
  'backgroundColor: "#FFF"',
  'borderBottomLeftRadius: 40',
  'outlineColor="#E2E8F0"',
  "color: '#1E293B'",
].forEach((legacyToken) => {
  assert(!screenCode.includes(legacyToken), `Must remove legacy token: ${legacyToken}`);
});

// Add/Edit features & data integrity
assert(screenCode.includes('sourceFormUtils'), 'SourceCreateScreen must use sourceFormUtils');
assert(screenCode.includes('getSourceTransactionBalances'), 'SourceCreateScreen must compute or load live transaction delta in Edit mode');
assert(screenCode.includes('ACCOUNT_TYPE_OPTIONS'), 'SourceCreateScreen must provide optional account type selection');
assert(screenCode.includes('<IconPicker') && screenCode.includes('<ColorPickerModal'), 'SourceCreateScreen must open themed IconPicker and ColorPickerModal from calm tap rows');
assert(
  screenCode.includes('ICON_SUGGESTIONS') && screenCode.includes('COLOR_SUGGESTIONS') && !screenCode.includes('BALANCE_PRESETS'),
  'Screen must include quiet inline icon and color suggestions without hero preset clutter'
);
assert(screenCode.includes('events.emit') && screenCode.includes('sourcesChanged'), 'SourceCreateScreen must emit sourcesChanged after save');
assert(screenCode.includes('onSourceCreated'), 'SourceCreateScreen must preserve onSourceCreated modal callback');

// Single-page fixed non-scrolling layout contracts matched to TransactionForm
assert(
  !screenCode.includes('<ScrollView'),
  'SourceCreateScreen must use a non-scrollable fixed single-page container matching TransactionForm'
);
const formBodyIdx = screenCode.indexOf('styles.fixedFormBody');
const bottomBarIdx = screenCode.indexOf('styles.bottomActionBar');
assert(
  formBodyIdx !== -1 && bottomBarIdx > formBodyIdx,
  'Primary Save CTA must sit in bottomActionBar below fixedFormBody'
);
assert(
  screenCode.includes('heroAmountCard') &&
  screenCode.includes('noteCardContainer') &&
  screenCode.includes('groupedCard') &&
  screenCode.includes('isTallScreen') &&
  screenCode.includes('isCompactHeight'),
  'SourceCreateScreen must match TransactionForm card proportions and adapt to both compact and tall mobile screens'
);

// 3. Verify IconPicker and ColorPickerModal use ResponsiveBottomSheet with measured viewportWidth & Dark/Light themes
const iconPickerPath = path.resolve(__dirname, '../src/components/IconPicker.js');
const iconPickerCode = fs.readFileSync(iconPickerPath, 'utf8');
const compiledIconPicker = babel.transformSync(iconPickerCode, {
  presets: ['babel-preset-expo'],
  filename: iconPickerPath,
});
assert(compiledIconPicker && compiledIconPicker.code, 'IconPicker.js must compile cleanly with Babel');
assert(iconPickerCode.includes('useTheme()') && iconPickerCode.includes('isDarkMode'), 'IconPicker must support Dark/Light ThemeContext');
assert(iconPickerCode.includes('<ResponsiveBottomSheet'), 'IconPicker must render inside ResponsiveBottomSheet for viewport containment');
assert(!iconPickerCode.includes('<Modal'), 'IconPicker must not use raw Modal outside Portal.Host bounds');
assert(iconPickerCode.includes('viewportWidth') && iconPickerCode.includes('tileWidth'), 'IconPicker must size grid columns and tileWidth dynamically from viewportWidth');
assert(
  iconPickerCode.includes('height: maxHeight') && iconPickerCode.includes('flex: 1'),
  'IconPicker must lock sheet height to maxHeight with flex: 1 FlatList so filtering never shrinks sheet height while typing'
);
assert(
  iconPickerCode.includes('iconCircle') && iconPickerCode.includes('checkBadge') && iconPickerCode.includes('ICON_CATEGORIES'),
  'IconPicker must render attractive circular avatar cards, selected checkBadge, and curated category filter pills'
);
assert(!iconPickerCode.includes('Colors.background'), 'IconPicker must not hardcode light-only Colors.background');

const colorPickerPath = path.resolve(__dirname, '../src/components/ColorPickerModal.js');
const colorPickerCode = fs.readFileSync(colorPickerPath, 'utf8');
const compiledColorPicker = babel.transformSync(colorPickerCode, {
  presets: ['babel-preset-expo'],
  filename: colorPickerPath,
});
assert(compiledColorPicker && compiledColorPicker.code, 'ColorPickerModal.js must compile cleanly with Babel');
assert(colorPickerCode.includes('useTheme()') && colorPickerCode.includes('isDarkMode'), 'ColorPickerModal must support Dark/Light ThemeContext');
assert(colorPickerCode.includes('<ResponsiveBottomSheet'), 'ColorPickerModal must render inside ResponsiveBottomSheet for viewport containment');
assert(!colorPickerCode.includes('<Modal'), 'ColorPickerModal must not use raw Modal outside Portal.Host bounds');
assert(colorPickerCode.includes('viewportWidth') && colorPickerCode.includes('swatchSize'), 'ColorPickerModal must size palette swatches dynamically from viewportWidth');
assert(!colorPickerCode.includes("backgroundColor: '#fff'") && !colorPickerCode.includes('Colors.background'), 'ColorPickerModal must remove light-only surfaces');

console.log('✓ All SourceCreateScreen (Account Details) Redesign tests passed successfully!');
