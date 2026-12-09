import React, { useEffect, useMemo, useState } from 'react';
import { Alert } from 'react-native';
import LoanActionFormShell from '../components/LoanActionFormShell';
import { getLoanById, recordAdvance } from '../services/loans';
import { getSources } from '../services/sources';
import { getCategories } from '../services/categories';
import {
  safeActionDate,
  validateLoanActionForm,
} from '../utils/loanActionFormUtils';

export default function LendMoreScreen({ route, navigation }) {
  const loanId = route?.params?.id ? Number(route.params.id) : null;
  const [loan, setLoan] = useState(null);
  const [amount, setAmount] = useState('');
  const [notes, setNotes] = useState('');
  const [transactionDate, setTransactionDate] = useState(new Date().toISOString());
  const [sources, setSources] = useState([]);
  const [categories, setCategories] = useState([]);
  const [sourceId, setSourceId] = useState(null);
  const [categoryId, setCategoryId] = useState(null);
  const [errors, setErrors] = useState({});
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let mounted = true;
    (async () => {
      if (!loanId) return;
      try {
        const l = await getLoanById(loanId);
        if (mounted && l) setLoan(l);
      } catch (e) {
        console.warn('Failed to load loan details', e);
      }
    })();
    return () => {
      mounted = false;
    };
  }, [loanId]);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const [src, cats] = await Promise.all([getSources(), getCategories()]);
        if (!mounted) return;
        const safeSources = Array.isArray(src) ? src : [];
        const safeCategories = Array.isArray(cats) ? cats : [];
        setSources(safeSources);
        setCategories(safeCategories);
      } catch (e) {
        console.warn('Failed to load sources or categories', e);
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  const expenseCategories = useMemo(
    () =>
      categories.filter(
        (category) => String(category.type || '').toLowerCase() === 'expense'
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
      actionVerb: 'lending',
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
      await new Promise((resolve) => requestAnimationFrame(resolve));
      await recordAdvance({
        loanId: Number(loanId),
        date: safeActionDate(transactionDate).toISOString(),
        amount: Number(amount),
        sourceId: Number(sourceId),
        categoryId: Number(categoryId),
        notes: notes.trim() || `Additional lending: ${loan?.loan_name}`,
      });
      navigation.goBack();
    } catch (e) {
      console.error('Advance failed:', e);
      Alert.alert(
        'Lend More Failed',
        e?.message || 'Failed to record additional lending.'
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <LoanActionFormShell
      actionType="lendMore"
      selectedLoan={loan}
      allowLoanPick={false}
      loanId={loanId}
      sources={sources}
      sourceId={sourceId}
      onSelectSource={setSourceId}
      categories={expenseCategories}
      categoryId={categoryId}
      onSelectCategory={setCategoryId}
      categoryType="expense"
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
