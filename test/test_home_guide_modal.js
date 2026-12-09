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

console.log('Running Home App Guide Modal & Screen Integration Tests...');

// 1. Pure app guide content module covers all core Spendorax modules clearly & concisely
const appGuideData = require('../src/utils/appGuideData');
assert.strictEqual(typeof appGuideData.getHomeGuideContent, 'function', 'getHomeGuideContent must be exported');

const guide = appGuideData.getHomeGuideContent();
assert.ok(Array.isArray(guide.quickCards) && guide.quickCards.length === 2, 'Should have 2 top quick overview cards');
assert.ok(Array.isArray(guide.sections) && guide.sections.length >= 4, 'Should have 4 logical app sections');

const combinedText = JSON.stringify(guide).toLowerCase();
const expectedTopics = [
  'account',
  'smart notepad',
  'budget',
  'bill',
  'loan',
  'credit card',
  'report',
  'search',
  'backup',
  'bottom bar',
];
for (const topic of expectedTopics) {
  assert.ok(combinedText.includes(topic), `Expected Home App Guide to explain "${topic}"`);
}

for (const card of guide.quickCards) {
  assert.ok(card.title && card.badge && card.icon && card.accent);
  assert.ok(
    card.description && card.description.length >= 45 && card.description.length <= 95,
    `Quick card "${card.title}" description should be 45..95 chars (got ${card.description?.length})`
  );
}

for (const section of guide.sections) {
  assert.ok(section.id && section.title && section.icon && section.accent);
  assert.ok(Array.isArray(section.items) && section.items.length >= 2);
  for (const item of section.items) {
    assert.ok(item.title && item.icon && item.accent);
    assert.ok(
      item.description && item.description.length >= 45 && item.description.length <= 95,
      `Guide item "${item.title}" description should be 45..95 chars (got ${item.description?.length}): "${item.description}"`
    );
  }
}

// 2. HomeGuideModal compiles cleanly and keeps balanced neutral-surface design
const modalSrc = assertCompiles('src/components/HomeGuideModal.js');
assert.ok(modalSrc.includes('ResponsiveBottomSheet'), 'HomeGuideModal must use ResponsiveBottomSheet');
assert.ok(modalSrc.includes('onRequestClose={onClose}'), 'HomeGuideModal must wire onRequestClose');
assert.ok(modalSrc.includes('useTheme') && modalSrc.includes('isDarkMode'), 'HomeGuideModal must adapt to dark/light mode');
assert.ok(modalSrc.includes('guideHeroHeader') && modalSrc.includes('stepNumberBadge'), 'HomeGuideModal should render soft-tinted hero header and numbered steps');
assert.ok(!modalSrc.includes('borderLeftWidth: 4'), 'HomeGuideModal should keep clean borders without heavy colored stripes');
assert.ok(modalSrc.includes('Got It'), 'HomeGuideModal must include Got It button');

// 3. HomeScreen compiles cleanly and places Guide pill at top header beside Search
const homeSrc = assertCompiles('src/screens/HomeScreen.js');
assert.ok(homeSrc.includes('HomeGuideModal'), 'HomeScreen must import/render HomeGuideModal');
assert.ok(homeSrc.includes('showGuideModal'), 'HomeScreen must track showGuideModal state');
assert.ok(homeSrc.includes('headerRight'), 'HomeScreen must configure headerRight with Guide pill and Search icon');
assert.ok(homeSrc.includes('headerGuidePill'), 'HomeScreen must render top headerGuidePill button');
assert.ok(homeSrc.includes('"Search"'), 'HomeScreen headerRight must preserve Search navigation');

console.log('✓ All Home App Guide Modal & Integration Tests Passed Successfully!');
