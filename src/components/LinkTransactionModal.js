import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Feather, MaterialCommunityIcons } from '@expo/vector-icons';
import ResponsiveBottomSheet from './ResponsiveBottomSheet';
import CurrencyText from './CurrencyText';
import { getTransactionsForBillLink } from '../services/bills';
import { getSources } from '../services/sources';
import { useTheme } from '../context/ThemeContext';

export default function LinkTransactionModal({
  visible,
  bill,
  onLink,
  onClose,
  palette: propPalette,
  isDarkMode: propIsDark,
}) {
  const { isDarkMode: globalIsDark, theme } = useTheme();
  const isDarkMode = propIsDark !== undefined ? propIsDark : globalIsDark;

  const palette = useMemo(() => {
    if (propPalette) return propPalette;
    if (isDarkMode) {
      return {
        cardBg: theme?.cardBg || '#182234',
        cardBorder: theme?.cardBorder || '#334155',
        surfaceSubtle: '#1E293B',
        inputBg: '#131C2E',
        divider: '#253248',
        textPrimary: theme?.textPrimary || '#F3F4F6',
        textSecondary: theme?.textSecondary || '#9CA3AF',
        textMuted: '#64748B',
        positive: '#34D399',
      };
    }
    return {
      cardBg: theme?.cardBg || '#FFFFFF',
      cardBorder: theme?.cardBorder || '#E2E8F0',
      surfaceSubtle: '#F1F5F9',
      inputBg: '#FFFFFF',
      divider: '#F1F5F9',
      textPrimary: theme?.textPrimary || '#0B1C30',
      textSecondary: theme?.textSecondary || '#64748B',
      textMuted: '#94A3B8',
      positive: '#059669',
    };
  }, [propPalette, isDarkMode, theme]);

  const [candidates, setCandidates] = useState([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [linkingId, setLinkingId] = useState(null);

  useEffect(() => {
    if (!visible || !bill) return;
    setSearch('');
    setLoading(true);
    Promise.all([getTransactionsForBillLink(bill), getSources(true)])
      .then(([txs]) => setCandidates(txs || []))
      .catch(() => setCandidates([]))
      .finally(() => setLoading(false));
  }, [visible, bill?.id]);

  const filteredCandidates = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return candidates;
    return candidates.filter((tx) => {
      const notes = String(tx.notes || '').toLowerCase();
      const source = String(tx.source_name || '').toLowerCase();
      const category = String(tx.category_name || '').toLowerCase();
      const amount = String(tx.amount || '').toLowerCase();
      const date = tx.date
        ? new Date(tx.date)
            .toLocaleDateString('en-IN', {
              day: 'numeric',
              month: 'short',
              year: 'numeric',
            })
            .toLowerCase()
        : '';
      return (
        notes.includes(query) ||
        source.includes(query) ||
        category.includes(query) ||
        amount.includes(query) ||
        date.includes(query)
      );
    });
  }, [candidates, search]);

  return (
    <ResponsiveBottomSheet
      visible={visible}
      animationType="slide"
      maxHeightRatio={0.82}
      backdropColor={isDarkMode ? 'rgba(0, 0, 0, 0.72)' : 'rgba(15, 23, 42, 0.55)'}
      onRequestClose={onClose}
      sheetStyle={[
        styles.pickerSheetContainer,
        {
          backgroundColor: palette.cardBg,
          borderColor: palette.cardBorder,
        },
      ]}
    >
      {({ maxHeight }) => (
        <View style={{ maxHeight }}>
          <View
            style={[
              styles.sheetHandle,
              { backgroundColor: isDarkMode ? '#475569' : '#CBD5E1' },
            ]}
          />

          <View style={styles.sheetHeaderRow}>
            <View style={styles.sheetHeaderTextWrap}>
              <Text style={[styles.sheetTitle, { color: palette.textPrimary }]}>
                Link Transaction
              </Text>
              <Text style={[styles.sheetSubtitle, { color: palette.textSecondary }]}>
                For "{bill?.name}" · {filteredCandidates.length} available
              </Text>
            </View>
            <TouchableOpacity
              onPress={onClose}
              activeOpacity={0.75}
              style={[styles.sheetCloseBtn, { backgroundColor: palette.surfaceSubtle }]}
            >
              <MaterialCommunityIcons name="close" size={18} color={palette.textSecondary} />
            </TouchableOpacity>
          </View>

          <View
            style={[
              styles.sheetSearchBox,
              {
                backgroundColor: palette.inputBg || palette.surfaceSubtle,
                borderColor: palette.cardBorder,
              },
            ]}
          >
            <MaterialCommunityIcons name="magnify" size={20} color={palette.textSecondary} />
            <TextInput
              placeholder="Search by note, amount, account..."
              placeholderTextColor={palette.textMuted}
              value={search}
              onChangeText={setSearch}
              style={[styles.sheetSearchInput, { color: palette.textPrimary }]}
              autoCorrect={false}
            />
            {!!search && (
              <TouchableOpacity onPress={() => setSearch('')}>
                <MaterialCommunityIcons name="close-circle" size={18} color={palette.textMuted} />
              </TouchableOpacity>
            )}
          </View>

          {loading ? (
            <View style={styles.modalLoadingWrap}>
              <ActivityIndicator size="small" color={palette.positive} />
              <Text style={[styles.modalLoadingText, { color: palette.textSecondary }]}>
                Finding unlinked transactions...
              </Text>
            </View>
          ) : filteredCandidates.length === 0 ? (
            <View style={styles.emptyCandidatesBox}>
              <MaterialCommunityIcons
                name="text-box-search-outline"
                size={36}
                color={palette.textMuted}
              />
              <Text style={[styles.emptyCandidatesTitle, { color: palette.textPrimary }]}>
                No matching transactions
              </Text>
              <Text style={[styles.emptyCandidatesSub, { color: palette.textSecondary }]}>
                {search
                  ? 'Try a different search term'
                  : 'No unlinked expense transactions found for this bill period.'}
              </Text>
              {search ? (
                <TouchableOpacity onPress={() => setSearch('')} style={{ marginTop: 10 }}>
                  <Text style={{ color: palette.positive, fontWeight: '800', fontSize: 12.5 }}>
                    Clear Search
                  </Text>
                </TouchableOpacity>
              ) : null}
            </View>
          ) : (
            <FlatList
              data={filteredCandidates}
              keyExtractor={(t) => String(t.id)}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              style={{ maxHeight: Math.max(200, maxHeight - 165) }}
              renderItem={({ item: tx }) => {
                const iconColor = tx.category_color || palette.positive;
                const iconBg = isDarkMode ? `${iconColor}2E` : `${iconColor}18`;
                return (
                  <TouchableOpacity
                    onPress={() => {
                      setLinkingId(tx.id);
                      setTimeout(async () => {
                        try {
                          await onLink(tx);
                        } finally {
                          setLinkingId(null);
                        }
                      }, 0);
                    }}
                    disabled={linkingId !== null}
                    activeOpacity={0.75}
                    style={[
                      styles.candidateRow,
                      { borderBottomColor: palette.divider },
                      linkingId !== null && linkingId !== tx.id && { opacity: 0.5 },
                    ]}
                  >
                    <View style={[styles.candidateIconWrap, { backgroundColor: iconBg }]}>
                      <MaterialCommunityIcons
                        name={tx.category_icon || 'cash'}
                        size={20}
                        color={iconColor}
                      />
                    </View>

                    <View style={styles.candidateBody}>
                      <Text
                        numberOfLines={1}
                        style={[styles.candidateNotes, { color: palette.textPrimary }]}
                      >
                        {tx.notes || 'Payment Transaction'}
                      </Text>
                      <View style={styles.candidateMetaRow}>
                        <Text style={[styles.candidateDate, { color: palette.textSecondary }]}>
                          {tx.date
                            ? new Date(tx.date).toLocaleDateString('en-IN', {
                                day: 'numeric',
                                month: 'short',
                                year: 'numeric',
                              })
                            : '—'}
                        </Text>
                        {tx.source_name ? (
                          <View
                            style={[
                              styles.candidateSourceTag,
                              { backgroundColor: palette.surfaceSubtle },
                            ]}
                          >
                            <Text
                              style={[
                                styles.candidateSourceText,
                                { color: palette.textSecondary },
                              ]}
                            >
                              {tx.source_name}
                            </Text>
                          </View>
                        ) : null}
                      </View>
                    </View>

                    <View style={styles.candidateRight}>
                      <CurrencyText
                        amount={tx.amount}
                        style={[styles.candidateAmount, { color: palette.textPrimary }]}
                      />
                      {linkingId === tx.id ? (
                        <ActivityIndicator size="small" color={palette.positive} />
                      ) : (
                        <Feather name="chevron-right" size={17} color={palette.textMuted} />
                      )}
                    </View>
                  </TouchableOpacity>
                );
              }}
            />
          )}
        </View>
      )}
    </ResponsiveBottomSheet>
  );
}

const styles = StyleSheet.create({
  pickerSheetContainer: {
    width: '100%',
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    borderWidth: 1,
    borderBottomWidth: 0,
    paddingHorizontal: 18,
    paddingTop: 12,
    paddingBottom: Platform.OS === 'ios' ? 24 : 18,
  },
  sheetHandle: {
    width: 42,
    height: 4,
    borderRadius: 2,
    alignSelf: 'center',
    marginBottom: 14,
  },
  sheetHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  sheetHeaderTextWrap: {
    flex: 1,
    minWidth: 0,
    paddingRight: 10,
  },
  sheetTitle: {
    fontSize: 18,
    fontWeight: '800',
  },
  sheetSubtitle: {
    fontSize: 12,
    fontWeight: '500',
    marginTop: 2,
  },
  sheetCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  sheetSearchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 44,
    borderRadius: 13,
    borderWidth: 1,
    paddingHorizontal: 12,
    marginBottom: 12,
  },
  sheetSearchInput: {
    flex: 1,
    minWidth: 0,
    fontSize: 14,
    marginLeft: 8,
    paddingVertical: 0,
  },
  modalLoadingWrap: {
    paddingVertical: 40,
    alignItems: 'center',
    gap: 8,
  },
  modalLoadingText: {
    fontSize: 13,
    fontWeight: '600',
  },
  emptyCandidatesBox: {
    paddingVertical: 32,
    alignItems: 'center',
  },
  emptyCandidatesTitle: {
    fontSize: 14.5,
    fontWeight: '800',
    marginTop: 8,
  },
  emptyCandidatesSub: {
    fontSize: 12,
    textAlign: 'center',
    marginTop: 4,
    paddingHorizontal: 20,
  },
  candidateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 11,
    borderBottomWidth: 1,
  },
  candidateIconWrap: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 11,
  },
  candidateBody: {
    flex: 1,
    minWidth: 0,
  },
  candidateNotes: {
    fontWeight: '700',
    fontSize: 13.5,
  },
  candidateMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 3,
    gap: 6,
  },
  candidateDate: {
    fontSize: 11.5,
  },
  candidateSourceTag: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 5,
  },
  candidateSourceText: {
    fontSize: 10,
    fontWeight: '700',
  },
  candidateRight: {
    flexDirection: 'row',
    alignItems: 'center',
    marginLeft: 8,
    gap: 6,
  },
  candidateAmount: {
    fontWeight: '800',
    fontSize: 14,
  },
});
