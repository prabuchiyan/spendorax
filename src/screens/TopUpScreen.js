import React, { useEffect, useMemo, useState } from 'react';
import { Alert } from 'react-native';
import LoanActionFormShell from '../components/LoanActionFormShell';
import { getLoanById, recordTopUp } from '../services/loans';
import { getSources } from '../services/sources';
import { getCategories } from '../services/categories';
import {
  safeActionDate,
  validateLoanActionForm,
} from '../utils/loanActionFormUtils';

export default function TopUpScreen({ route, navigation }) {
  const loanId = route?.params?.id ?? route?.params?.loanId;
  const loanName = route?.params?.loanName || 'Loan';

  const [loan, setLoan] = useState(null);
  const [amount, setAmount] = useState('');
  const [notes, setNotes] = useState('');
  const [transactionDate, setTransactionDate] = useState(new Date().toISOString());
  const [sources, setSources] = useState([]);
  const [categories, setCategories] = useState([]);
  const [sourceId, setSourceId] = useState(null);
  const [categoryId, setCategoryId] = useState(null);
  const [loading, setLoading] = useState(false);
  const [errors, setErrors] = useState({});

  useEffect(() => {
    let mounted = true;
    async function loadData() {
      try {
        const [sourceData, categoryData, loadedLoan] = await Promise.all([
          getSources(),
          getCategories(),
          loanId ? getLoanById(Number(loanId)).catch(() => null) : Promise.resolve(null),
        ]);

        if (!mounted) return;
        const loadedSources = Array.isArray(sourceData) ? sourceData : [];
        const loadedCategories = Array.isArray(categoryData) ? categoryData : [];
        setSources(loadedSources);
        setCategories(loadedCategories);
        if (loadedLoan) setLoan(loadedLoan);
      } catch (error) {
        console.warn('Failed to load top up data:', error);
      }
    }
    loadData();
    return () => {
      mounted = false;
    };
  }, [loanId]);

  const incomeCategories = useMemo(
    () =>
      categories.filter(
        (category) => String(category.type || '').toLowerCase() === 'income'
      ),
    [categories]
  );

  function clearError(field) {
    setErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  }

  function validate() {
    const res = validateLoanActionForm({
      loanId,
      requireLoan: true,
      amount,
      sourceId,
      categoryId,
      transactionDate,
      actionVerb: 'top up',
    });

    setErrors(res.errors);

    if (!res.valid) {
      const errorCount = Object.keys(res.errors).length;
      Alert.alert(
        'Almost there! ✨',
        errorCount === 1
          ? 'Please fix the highlighted field before continuing.'
          : `Please complete the ${errorCount} highlighted fields before continuing.`,
        [{ text: 'Got it', style: 'default' }]
      );
      return false;
    }

    return true;
  }

  async function save() {
    if (loading) return;
    if (!validate()) return;

    try {
      setLoading(true);
      await new Promise((resolve) => {
        requestAnimationFrame(resolve);
      });

      await recordTopUp({
        loanId: Number(loanId),
        date: safeActionDate(transactionDate).toISOString(),
        amount: Number(amount),
        sourceId: Number(sourceId),
        categoryId: Number(categoryId),
        notes: notes.trim() || `Loan top up: ${loan?.loan_name || loanName}`,
      });

      navigation.goBack();
    } catch (error) {
      console.error('Top Up failed:', error);
      Alert.alert(
        'Top Up Failed',
        error?.message || 'Failed to record loan top up.'
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <LoanActionFormShell
      actionType="topUp"
      selectedLoan={loan}
      loanNameFallback={loanName}
      allowLoanPick={false}
      loanId={loanId}
      sources={sources}
      sourceId={sourceId}
      onSelectSource={setSourceId}
      categories={incomeCategories}
      categoryId={categoryId}
      onSelectCategory={setCategoryId}
      categoryType="income"
      amount={amount}
      onChangeAmount={setAmount}
      transactionDate={transactionDate}
      onChangeDate={setTransactionDate}
      notes={notes}
      onChangeNotes={setNotes}
      errors={errors}
      onClearError={clearError}
      loading={loading}
      onSubmit={save}
    />
  );
}
