const assert = require('assert');
const fs = require('fs');
const path = require('path');
const babel = require('@babel/core');

const root = path.join(__dirname, '..');

function assertCompiles(relPath) {
  const fullPath = path.join(root, relPath);
  assert.ok(fs.existsSync(fullPath), `Expected file to exist: ${relPath}`);
  const src = fs.readFileSync(fullPath, 'utf8');
  babel.transformSync(src, {
    filename: fullPath,
    presets: ['babel-preset-expo'],
    babelrc: false,
    configFile: false,
  });
  return src;
}

console.log('Running Loan & Lent Guide Modal & Screen Integration Tests...');

// 1. Pure guide data module exists and covers all required topics accurately
const guideData = require('../src/utils/loanGuideData');

assert.strictEqual(typeof guideData.getLoanGuideContent, 'function', 'getLoanGuideContent should be exported');
assert.ok(Array.isArray(guideData.LOAN_GUIDE_SECTIONS), 'LOAN_GUIDE_SECTIONS should be an array');
assert.ok(guideData.LOAN_GUIDE_SECTIONS.length >= 4, 'Should have at least 4 clear sections');

const borrowedGuide = guideData.getLoanGuideContent('BORROWED');
const lentGuide = guideData.getLoanGuideContent('LENT');

assert.strictEqual(borrowedGuide.activeDirection, 'BORROWED');
assert.strictEqual(lentGuide.activeDirection, 'LENT');
assert.ok(borrowedGuide.directionSummary && borrowedGuide.directionSummary.title.length > 0);
assert.ok(lentGuide.directionSummary && lentGuide.directionSummary.title.length > 0);
assert.notStrictEqual(
  borrowedGuide.directionSummary.title,
  lentGuide.directionSummary.title,
  'Active focus summary should adapt cleanly between BORROWED and LENT'
);

// Check coverage of the 4 core topics in plain language
const allGuideText = JSON.stringify(borrowedGuide.sections).toLowerCase();
const expectedKeywords = [
  'loans',
  'money lent',
  'add loan',
  'lend money',
  'transaction',
  'pay emi',
  'prepay',
  'reduce emi',
  'top up',
  'receive payment',
  'lend more',
  'closed',
  'foreclos',
];
for (const kw of expectedKeywords) {
  assert.ok(
    allGuideText.includes(kw),
    `Expected Loan guide content to clearly explain "${kw}"`
  );
}

// Verify each section and item has visual metadata and hits the clear-but-concise range (45..90 chars)
for (const card of borrowedGuide.modeCards) {
  assert.ok(
    card.description && card.description.length >= 45 && card.description.length <= 90,
    `Mode card "${card.title}" should be 45..90 chars (got ${card.description?.length}): "${card.description}"`
  );
}
for (const section of borrowedGuide.sections) {
  assert.ok(section.id, 'Section id required');
  assert.ok(section.title, 'Section title required');
  assert.ok(section.icon, 'Section icon required');
  assert.ok(section.accent, 'Section accent color required');
  assert.ok(Array.isArray(section.items) && section.items.length > 0, `Section ${section.id} needs items`);
  for (const item of section.items) {
    assert.ok(item.title && item.description, `Item in ${section.id} needs title and description`);
    assert.ok(item.icon && item.accent, `Item ${item.title} needs icon and accent color`);
    assert.ok(
      item.description.length >= 45 && item.description.length <= 90,
      `Guide item "${item.title}" should be 45..90 chars (got ${item.description.length}): "${item.description}"`
    );
  }
}

// 2. Guide modal component compiles cleanly and follows app architecture
const modalSrc = assertCompiles('src/components/LoanGuideModal.js');
assert.ok(modalSrc.includes('ResponsiveBottomSheet'), 'LoanGuideModal should use ResponsiveBottomSheet');
assert.ok(modalSrc.includes('onRequestClose={onClose}'), 'LoanGuideModal should wire ResponsiveBottomSheet onRequestClose');
assert.ok(modalSrc.includes('useTheme'), 'LoanGuideModal should support light and dark mode via useTheme');
assert.ok(modalSrc.includes('isDarkMode'), 'LoanGuideModal should style light and dark surfaces cleanly');
assert.ok(modalSrc.includes('lightbulb-on'), 'LoanGuideModal should use SmartNotepad-style lightbulb header badge');
assert.ok(modalSrc.includes('guideHeroHeader'), 'LoanGuideModal should render colorful hero header');
assert.ok(modalSrc.includes('stepNumberBadge'), 'LoanGuideModal sections should render numbered colorful badges');
assert.ok(!modalSrc.includes('borderLeftWidth: 4'), 'LoanGuideModal should keep subtle clean borders without heavy stripes');
assert.ok(modalSrc.includes('Got It'), 'LoanGuideModal should include Got It close button');

// 3. LoanDashboardScreen top header integrates Guide button & modal
const dashboardSrc = assertCompiles('src/screens/LoanDashboardScreen.js');
assert.ok(dashboardSrc.includes('LoanGuideModal'), 'LoanDashboardScreen should import/render LoanGuideModal');
assert.ok(dashboardSrc.includes('showGuideModal'), 'LoanDashboardScreen should manage showGuideModal state');
assert.ok(dashboardSrc.includes('headerGuidePill'), 'LoanDashboardScreen should place headerGuidePill at the top header');
assert.ok(dashboardSrc.includes('headerActionsRow'), 'LoanDashboardScreen headerRow should align Guide and All buttons cleanly');

// Verify header Guide pill appears inside the top headerRow above DirectionTabs
const headerIdx = dashboardSrc.indexOf('styles.headerRow');
const tabsIdx = dashboardSrc.indexOf('<DirectionTabs');
const guideBtnIdx = dashboardSrc.indexOf('styles.headerGuidePill');
assert.ok(
  headerIdx !== -1 && tabsIdx !== -1 && guideBtnIdx > headerIdx && guideBtnIdx < tabsIdx,
  'Guide button must sit at the top of the Loan/Lent screen (in headerRow before DirectionTabs)'
);

// 4. LoanFormScreen top navigation header integrates Guide button & modal safely
const formSrc = assertCompiles('src/screens/LoanFormScreen.js');
assert.ok(formSrc.includes('LoanGuideModal'), 'LoanFormScreen should import/render LoanGuideModal');
assert.ok(formSrc.includes('showGuideModal'), 'LoanFormScreen should manage showGuideModal state');
assert.ok(formSrc.includes('headerRight'), 'LoanFormScreen should add top headerRight Guide button');

// Critical React Rules of Hooks check on LoanFormScreen: no hooks after if (loadingLoan)
const loadingGuardIdx = formSrc.indexOf('if (loadingLoan)');
assert.ok(loadingGuardIdx !== -1, 'LoanFormScreen loadingLoan guard missing');
const afterGuard = formSrc.slice(loadingGuardIdx);
const hookAfterGuardMatch = afterGuard.match(/\buse(State|Effect|Memo|Callback|LayoutEffect|Ref)\s*\(/);
assert.strictEqual(
  hookAfterGuardMatch,
  null,
  `Hook called after early return in LoanFormScreen: ${hookAfterGuardMatch?.[0]}`
);

console.log('✓ All Loan & Lent Guide Modal Tests Passed Successfully!');
