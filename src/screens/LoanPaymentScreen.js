import React, { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { Alert } from 'react-native';
import LoanActionFormShell from '../components/LoanActionFormShell';
import { getLoans, recordPayment, recordPrepayment } from '../services/loans';
import { getSources } from '../services/sources';
import { getCategories } from '../services/categories';
import {
  formatInrPlain,
  getActionFormMeta,
  safeActionDate,
  validateLoanActionForm,
} from '../utils/loanActionFormUtils';

export default function LoanPaymentScreen({ route, navigation }) {
  const routeLoanId = route?.params?.id ?? route?.params?.loanId;
  const loanIdParam = routeLoanId != null ? Number(routeLoanId) : null;
  const mode = route?.params?.mode || 'payment';
  const actionType =
    mode === 'receive' ? 'receive' : mode === 'prepayment' ? 'prepayment' : 'payment';
  const meta = getActionFormMeta(actionType);

  const [loanId, setLoanId] = useState(loanIdParam);
  const [amount, setAmount] = useState('');
  const [notes, setNotes] = useState('');
  const [transactionDate, setTransactionDate] = useState(new Date().toISOString());
  const [reduceEMI, setReduceEMI] = useState(false);
  const [loans, setLoans] = useState([]);
  const [sources, setSources] = useState([]);
  const [categories, setCategories] = useState([]);
  const [sourceId, setSourceId] = useState(null);
  const [categoryId, setCategoryId] = useState(null);
  const [errors, setErrors] = useState({});
  const [loading, setLoading] = useState(false);

  useLayoutEffect(() => {
    if (typeof navigation?.setOptions !== 'function') return;
    navigation.setOptions({ title: meta.title });
  }, [navigation, meta.title]);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const loanRows = await getLoans();
        if (!mounted) return;
        const safeLoans = Array.isArray(loanRows) ? loanRows : [];
        setLoans(safeLoans);
        if (!loanIdParam && safeLoans.length > 0) {
          setLoanId(safeLoans[0].id);
        }
      } catch (e) {
        console.warn('Failed to load loans', e);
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
        console.warn('Failed to load payment pickers', e);
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  const categoryType = mode === 'receive' ? 'income' : 'expense';

  const availableCategories = useMemo(
    () =>
      categories.filter(
        (category) => String(category.type || '').toLowerCase() === categoryType
      ),
    [categories, categoryType]
  );

  const selectedLoan = useMemo(
    () => loans.find((l) => String(l.id) === String(loanId)) || null,
    [loans, loanId]
  );

  const quickAmounts = useMemo(() => {
    if (!selectedLoan) return [];
    const list = [];
    const emiVal = Number(selectedLoan.emi_amount || 0);
    const outVal = Number(selectedLoan.outstanding_amount || 0);
    if ((mode === 'payment' || mode === 'receive') && emiVal > 0) {
      list.push({ label: `EMI ${formatInrPlain(emiVal)}`, value: String(emiVal) });
    }
    if (outVal > 0 && (mode === 'prepayment' || outVal !== emiVal)) {
      list.push({ label: `Full ${formatInrPlain(outVal)}`, value: String(outVal) });
    }
    return list;
  }, [selectedLoan, mode]);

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
      actionVerb: meta.actionVerb,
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

    const value = Number(amount);

    try {
      setLoading(true);
      await new Promise((resolve) => {
        requestAnimationFrame(resolve);
      });

      if (mode === 'prepayment') {
        await recordPrepayment({
          loanId,
          date: safeActionDate(transactionDate).toISOString(),
          amount: value,
          reduceEMI,
          sourceId,
          categoryId,
          notes,
        });
      } else {
        await recordPayment({
          loanId,
          date: safeActionDate(transactionDate).toISOString(),
          amount: value,
          paymentType: 'EMI',
          sourceId,
          categoryId,
          notes,
        });
      }

      navigation.goBack();
    } catch (e) {
      console.error('Payment failed', e);
      Alert.alert('Unable to save', e?.message || 'Failed to record payment', [
        { text: 'OK' },
      ]);
    } finally {
      setLoading(false);
    }
  }

  return (
    <LoanActionFormShell
      actionType={actionType}
      selectedLoan={selectedLoan}
      loans={loans}
      allowLoanPick
      loanId={loanId}
      onSelectLoan={setLoanId}
      sources={sources}
      sourceId={sourceId}
      onSelectSource={setSourceId}
      categories={availableCategories}
      categoryId={categoryId}
      onSelectCategory={setCategoryId}
      categoryType={categoryType}
      amount={amount}
      onChangeAmount={setAmount}
      quickAmounts={quickAmounts}
      transactionDate={transactionDate}
      onChangeDate={setTransactionDate}
      showReduceEmiToggle={mode === 'prepayment'}
      reduceEMI={reduceEMI}
      onToggleReduceEMI={setReduceEMI}
      notes={notes}
      onChangeNotes={setNotes}
      errors={errors}
      onClearError={clearError}
      loading={loading}
      onSubmit={save}
    />
  );
}
