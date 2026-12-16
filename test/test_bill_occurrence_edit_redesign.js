const assert = require('assert');
const fs = require('fs');
const path = require('path');
const babel = require('@babel/core');

console.log('Testing BillOccurrenceEditScreen Full-Screen Common Form Design Contracts...');

const screenPath = path.resolve(__dirname, '../src/screens/BillOccurrenceEditScreen.js');
assert(fs.existsSync(screenPath), 'src/screens/BillOccurrenceEditScreen.js must exist');
const content = fs.readFileSync(screenPath, 'utf8');

// 1. Babel compilation check
const compiled = babel.transformSync(content, {
  presets: ['babel-preset-expo'],
  filename: screenPath,
});
assert(compiled && compiled.code, 'BillOccurrenceEditScreen.js must compile cleanly with Babel');

// 2. Full-screen header & Adaptive Light/Dark Theme support
assert(
  content.includes('useTheme()') && content.includes('isDarkMode'),
  'BillOccurrenceEditScreen must adapt to Light/Dark ThemeContext'
);
assert(
  content.includes('useLayoutEffect') &&
    content.includes('navigation?.setOptions') &&
    content.includes('headerShown: false'),
  'BillOccurrenceEditScreen must enable true full-screen presentation via headerShown: false'
);
assert(
  content.includes('topBar') && content.includes('arrow-left'),
  'Full-screen edit screen must render a custom edge-to-edge topBar with back navigation'
);

// 3. Remove legacy hardcoded light-only form & react-native-paper boilerplate
[
  'react-native-paper',
  'backgroundColor: "#FFF"',
  'backgroundColor: "#FAFAFA"',
  'borderBottomLeftRadius: 40',
  'outlineColor="#E2E8F0"',
].forEach((legacyToken) => {
  assert(!content.includes(legacyToken), `Must remove legacy token: ${legacyToken}`);
});

// 4. Responsive layout, safe area insets, and common form structure
assert(
  content.includes('useWindowDimensions') && content.includes('useSafeAreaInsets'),
  'BillOccurrenceEditScreen must use responsive dimensions and safe area insets'
);
assert(
  content.includes('isCompact') &&
    content.includes('isCompactHeight') &&
    !content.includes("justifyContent: layout.distributeCards ? 'space-between'") &&
    content.includes('maxWidth') &&
    content.includes('adjustsFontSizeToFit'),
  'BillOccurrenceEditScreen must use consistent tight card spacing without awkward space-between empty gaps'
);
assert(
  content.includes('instanceof Date'),
  'formatDisplayDate must handle Date objects returned by getOccurrenceDateConstraints cleanly'
);
assert(
  !content.includes('!isKeyboardVisible && ('),
  'bottomActionBar must stay pinned and accessible without needing to dismiss the keyboard or scroll'
);
assert(
  content.includes('heroAmountCard') &&
    content.includes('overviewCard') &&
    content.includes('groupedCard') &&
    content.includes('noteCardContainer') &&
    content.includes('seriesCard') &&
    content.includes('bottomActionBar'),
  'BillOccurrenceEditScreen must fill the screen cleanly with Hero Amount, Summary Breakdown, Grouped Details, Notes, Series Card, and Pinned Bottom Bar sections'
);

// 5. Rich editable & contextual occurrence details
assert(
  content.includes('SearchableItemPickerModal') &&
    content.includes('getCategories') &&
    content.includes('getSources'),
  'BillOccurrenceEditScreen must allow viewing/editing Category and Payment Account via SearchableItemPickerModal'
);
assert(
  content.includes('reminder_days_before') &&
    content.includes('auto_pay') &&
    content.includes('notes') &&
    content.includes('<Switch'),
  'BillOccurrenceEditScreen must include reminder lead time, auto-pay switch, and notes fields'
);
assert(
  content.includes('getBillDisplayStatus') && content.includes('formatCurrency'),
  'BillOccurrenceEditScreen must surface live occurrence status and payment breakdown'
);

// 6. Preserve existing occurrence edit business logic & navigation behavior
assert(
  content.includes('updateBill') &&
    content.includes('getOccurrenceDateConstraints') &&
    content.includes('<MuiDateTimePicker') &&
    content.includes("name: 'BillDetail'"),
  'BillOccurrenceEditScreen must preserve updateBill, date constraints, picker, and BillDetail return navigation'
);

console.log('✓ All BillOccurrenceEditScreen Full-Screen Common Form Design tests passed successfully!');
