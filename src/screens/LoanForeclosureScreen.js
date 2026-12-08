import React, { useEffect, useMemo, useState } from 'react';
import { Alert } from 'react-native';
import LoanActionFormShell from '../components/LoanActionFormShell';
import { forecloseLoan, getLoans } from '../services/loans';
import { getSources } from '../services/sources';
import { getCategories } from '../services/categories';
import {
  formatInrPlain,
  safeActionDate,
  validateLoanActionForm,
} from '../utils/loanActionFormUtils';

export default function LoanForeclosureScreen({ route, navigation }) {
  const routeLoanId = route?.params?.id ?? route?.params?.loanId;
  const loanIdParam = routeLoanId != null ? Number(routeLoanId) : null;

  const [loanId, setLoanId] = useState(loanIdParam);
  const [amount, setAmount] = useState('');
  const [charges, setCharges] = useState('');
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(false);
  const [transactionDate, setTransactionDate] = useState(new Date().toISOString());
  const [errors, setErrors] = useState({});

  const [loans, setLoans] = useState([]);
  const [sources, setSources] = useState([]);
  const [categories, setCategories] = useState([]);
  const [sourceId, setSourceId] = useState(null);
  const [categoryId, setCategoryId] = useState(null);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const rows = await getLoans();
        if (!mounted) return;
        const safeLoans = Array.isArray(rows) ? rows : [];
        setLoans(safeLoans);
        if (!loanIdParam && safeLoans.length > 0) {
          setLoanId(safeLoans[0].id);
        }
      } catch (e) {
        console.warn(e);
      }
    })();
    return () => {
      mounted = false;
    };
  }, [loanIdParam]);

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
        console.warn(e);
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  const selectedLoan = useMemo(
    () => loans.find((l) => String(l.id) === String(loanId)) || null,
    [loans, loanId]
  );

  const expenseCategories = useMemo(
    () =>
      categories.filter(
        (category) => String(category.type || '').toLowerCase() === 'expense'
      ),
    [categories]
  );

  const quickAmounts = useMemo(() => {
    const outVal = Number(selectedLoan?.outstanding_amount || 0);
    if (outVal <= 0) return [];
    return [{ label: `Fill ${formatInrPlain(outVal)}`, value: String(outVal) }];
  }, [selectedLoan]);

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
      actionVerb: 'foreclosure payment',
    });

    setErrors(res.errors);

    if (!res.valid) {
      const errorCount = Object.keys(res.errors).length;
      Alert.alert(
        'Almost there! ✨',
        errorCount === 1
          ? 'Please fix the highlighted field before continuing.'
          : `Please complete the ${errorCount} highlighted fields before continuing.`,
        [{ text: 'Got it' }]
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
      await forecloseLoan({
        loanId,
        date: safeActionDate(transactionDate).toISOString(),
        finalPaymentAmount: Number(amount),
        foreclosureCharges: Number(charges || 0),
        sourceId,
        categoryId,
        notes,
      });

      navigation.goBack();
    } catch (e) {
      console.error(e);
      Alert.alert('Foreclosure Failed', e?.message || 'Failed to foreclose loan');
    } finally {
      setLoading(false);
    }
  }

  return (
    <LoanActionFormShell
      actionType="foreclose"
      selectedLoan={selectedLoan}
      loans={loans}
      allowLoanPick
      loanId={loanId}
      onSelectLoan={setLoanId}
      sources={sources}
      sourceId={sourceId}
      onSelectSource={setSourceId}
      categories={expenseCategories}
      categoryId={categoryId}
      onSelectCategory={setCategoryId}
      categoryType="expense"
      amount={amount}
      onChangeAmount={setAmount}
      quickAmounts={quickAmounts}
      showCharges
      charges={charges}
      onChangeCharges={setCharges}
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
