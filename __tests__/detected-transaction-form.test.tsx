/**
 * The detected-transaction pop-up: what the user edits is what gets saved.
 *
 * The bug: `useDetectedTransactions.refresh()` re-reads the queue on every
 * capture event / foreground and hands back a new object for the same capture.
 * The form re-seeded itself on that new object, so the user's changes were
 * wiped and Confirm saved the alert's original values.
 */
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { DetectedTransactionForm } from '../components/home/DetectedTransactionForm';
import { DetectedTransactionIsland } from '../components/home/DetectedTransactionIsland';
import { ToastProvider } from '../components/ui/ToastProvider';
import type { DetectedTransaction } from '../src/services/autoFile';

// The island imports `detectedName` from the filing service; keep its I/O
// (Supabase, AsyncStorage) out of a render test.
jest.mock('../src/services/autoFile', () => ({
  detectedName: (d: any) => d.suggestedName || d.parsed.merchant || d.sourceLabel,
}));

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } };

const accounts: any[] = [
  { id: 'acc-cimb', name: 'CIMB Savings', type: 'bank', balance: 100, bank_accounts: { bank_name: 'CIMB', account_number: '1234' } },
  { id: 'acc-may', name: 'Maybank Current', type: 'bank', balance: 200, bank_accounts: { bank_name: 'Maybank', account_number: '9876' } },
];

/** A fresh object every call, like each pass of `processQueue`. */
function detection(): DetectedTransaction {
  return {
    id: 'cap-1',
    parsed: { amount: 25, type: 'expense', typeConfident: true, packageId: 'com.cimb.cimbocto', merchant: 'ZUS COFFEE', bankId: 'cimb', wallet: false, postedAt: Date.now() },
    sourceLabel: 'CIMB OCTO',
    accountId: 'acc-cimb',
    answeredFromShade: false,
  };
}

const wrap = (node: React.ReactNode) => (
  <SafeAreaProvider initialMetrics={metrics}>
    <ToastProvider>{node}</ToastProvider>
  </SafeAreaProvider>
);

describe('DetectedTransactionForm', () => {
  it('saves the edited type, name, category and account, even after the queue re-reads', async () => {
    const onSave = jest.fn(async () => ({ ok: true }));
    const form = (d: DetectedTransaction) => wrap(
      <DetectedTransactionForm visible detected={d} accounts={accounts} onSave={onSave} onDismiss={jest.fn()} onClose={jest.fn()} />,
    );
    const { rerender } = render(form(detection()));

    fireEvent.press(screen.getByText('Income'));
    fireEvent.changeText(screen.getByDisplayValue('ZUS COFFEE'), 'Freelance job');
    fireEvent.press(screen.getByText('Freelance'));
    fireEvent.press(screen.getByLabelText('Account: CIMB Savings'));
    fireEvent.press(screen.getByText('Maybank Current'));

    // Same capture, new object: a capture event or foreground mid-edit.
    rerender(form(detection()));

    await act(async () => { fireEvent.press(screen.getByText('Confirm')); });
    expect(onSave).toHaveBeenCalledTimes(1);
    expect((onSave.mock.calls as any)[0][1]).toEqual({ name: 'Freelance job', type: 'income', accountId: 'acc-may', category: 'freelance' });
  });

  it('starts from the alert again when a different detection opens', () => {
    const onSave = jest.fn(async () => ({ ok: true }));
    const form = (d: DetectedTransaction) => wrap(
      <DetectedTransactionForm visible detected={d} accounts={accounts} onSave={onSave} onDismiss={jest.fn()} onClose={jest.fn()} />,
    );
    const { rerender } = render(form(detection()));
    fireEvent.changeText(screen.getByDisplayValue('ZUS COFFEE'), 'Edited');
    rerender(form({ ...detection(), id: 'cap-2', parsed: { ...detection().parsed, merchant: 'TEALIVE' } }));
    expect(screen.getByDisplayValue('TEALIVE')).toBeOnTheScreen();
  });
});

describe('DetectedTransactionIsland → Edit', () => {
  it('opens the form, and Confirm saves what was edited there', async () => {
    const onSave = jest.fn(async () => ({ ok: true }));
    const island = (d: DetectedTransaction) => wrap(
      <DetectedTransactionIsland detected={d} accounts={accounts} onSave={onSave} onDismiss={jest.fn()} onSnooze={jest.fn()} />,
    );
    const { rerender } = render(island(detection()));

    fireEvent.press(screen.getByLabelText(/New detected transaction/));
    fireEvent.press(screen.getByText('Edit'));
    expect(screen.getByText('Edit detected')).toBeOnTheScreen();

    fireEvent.press(screen.getByText('Income'));
    rerender(island(detection()));
    await act(async () => { fireEvent.press(screen.getByText('Confirm')); });

    expect((onSave.mock.calls as any)[0][1]).toMatchObject({ type: 'income', category: 'salary', accountId: 'acc-cimb' });
  });
});
