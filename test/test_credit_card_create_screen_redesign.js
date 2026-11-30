const assert = require('assert');
const fs = require('fs');
const path = require('path');
const babel = require('@babel/core');

console.log('Testing CreditCardCreateScreen & creditCardFormUtils Redesign...');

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

// 1. Test pure creditCardFormUtils runtime logic
const utilsPath = path.resolve(__dirname, '../src/utils/creditCardFormUtils.js');
const { exports: utils } = loadModuleWithBabel(utilsPath);

assert(Array.isArray(utils.CARD_NETWORK_OPTIONS) && utils.CARD_NETWORK_OPTIONS.length >= 4, 'Must define CARD_NETWORK_OPTIONS');
assert.strictEqual(utils.sanitizeLast4('ab12cd3456'), '1234', 'sanitizeLast4 must keep at most 4 digits');
assert.strictEqual(utils.sanitizeDecimalInput('₹1,50,000.50.9'), '150000.509');
assert.strictEqual(utils.sanitizeCycleDay('45'), '31', 'Statement day input must clamp above 31');
assert.strictEqual(utils.sanitizeCycleDay('0'), '', 'Statement day should reject leading 0');
assert.strictEqual(utils.parseStatementDay('5'), 5);
assert.strictEqual(utils.parseStatementDay('99'), 31);
assert.strictEqual(utils.parseStatementDay(''), null);
assert.strictEqual(utils.parseDueDays('20'), 20);
assert.strictEqual(utils.parseDueDays(''), null);
assert.strictEqual(utils.formatCardNumberPreview('4321'), '•••• •••• •••• 4321');
assert.strictEqual(utils.formatCardNumberPreview(''), '•••• •••• •••• XXXX');

// 2. Verify CreditCardCreateScreen compiles cleanly and follows redesign contracts
const screenPath = path.resolve(__dirname, '../src/screens/CreditCardCreateScreen.js');
assert(fs.existsSync(screenPath), 'src/screens/CreditCardCreateScreen.js must exist');
const screenCode = fs.readFileSync(screenPath, 'utf8');
const compiledScreen = babel.transformSync(screenCode, {
  presets: ['babel-preset-expo'],
  filename: screenPath,
});
assert(compiledScreen && compiledScreen.code, 'CreditCardCreateScreen.js must compile cleanly with Babel');

// Theme & Responsive Contracts
assert(screenCode.includes('useTheme()') && screenCode.includes('isDarkMode'), 'Must adapt to Light/Dark ThemeContext');
assert(screenCode.includes('useLayoutEffect'), 'Must sync stack header colors via useLayoutEffect');
assert(screenCode.includes('useWindowDimensions') && screenCode.includes('useSafeAreaInsets'), 'Must use responsive width/height and safe area insets');
assert(screenCode.includes('isCompact') && screenCode.includes('maxWidth'), 'Must handle compact mobile screens and centered tablet width');

// Legacy hardcoded tokens & react-native-paper must be removed
[
  'react-native-paper',
  'backgroundColor: "#FFF"',
  'borderBottomLeftRadius: 40',
  "backgroundColor: '#FAFAFA'",
  "color: '#1E293B'",
  'outlineColor="#E2E8F0"',
].forEach((legacyToken) => {
  assert(!screenCode.includes(legacyToken), `Must remove legacy token: ${legacyToken}`);
});

// Edit-only Active/Inactive Status + Expandable Rates + Modern ColorPicker Integration
assert(
  screenCode.includes('isEditMode &&') && screenCode.includes('Card Status'),
  'Active/Inactive status control must render specifically in Edit mode'
);
assert(
  screenCode.includes('showRates') && screenCode.includes('minimumDuePercent') && screenCode.includes('interestRatePercent'),
  'Min Due % and Interest Rate % must tuck cleanly under expandable toggle'
);
assert(screenCode.includes('COLOR_SUGGESTIONS') && screenCode.includes('<ColorPickerModal'), 'Must provide quick color swatches and themed ColorPickerModal');
assert(screenCode.includes('creditCardFormUtils'), 'Must reuse pure creditCardFormUtils');
assert(screenCode.includes('createCreditCard') && screenCode.includes('updateCreditCard'), 'Must preserve credit card persistence');
assert(screenCode.includes('bottomActionBar'), 'Primary CTA must live inside pinned bottomActionBar');

console.log('✓ All CreditCardCreateScreen Redesign tests passed successfully!');
