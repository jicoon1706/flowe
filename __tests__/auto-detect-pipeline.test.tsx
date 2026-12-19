/**
 * CIMB and Setel through the real auto-detect pipeline, with only the Android
 * listener faked: `injectDevCapture` (modules/flowe-notifications) → watch-list
 * membership → `processQueue` (parse, account resolution, auto-save rule) →
 * the island the user sees.
 *
 * The alert wording is the fixtures already in tests/parseTransactionNotification
 * — NOT verified CIMB / Setel text. What this pins down is the routing: the
 * package id each app really posts from, and that a capture from it reaches
 * the pop-up.
 */
import { act, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import * as FloweNotifications from '../modules/flowe-notifications';
import { NOTIFICATION_SOURCES, RENAMED_PACKAGES, sourceForPackage } from '../constants/notificationSources';
import { accountsForSource } from '../src/utils/accountMatching';
import { processQueue } from '../src/services/autoFile';
import { DetectedTransactionIsland } from '../components/home/DetectedTransactionIsland';
import { ToastProvider } from '../components/ui/ToastProvider';

jest.mock('../src/services/notifications', () => ({ notify: jest.fn(), formatRM: (n: number) => `RM ${n.toFixed(2)}` }));
jest.mock('../src/repositories/transactions.repository', () => ({
  transactionsRepository: { create: jest.fn(async () => ({ ok: true, data: { id: 'tx-1' } })) },
}));
jest.mock('../src/lib/detectPreferences', () => ({ sourceAccounts: { learn: jest.fn(), all: async () => ({}) } }));

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } };

// Two accounts at the bank / two wallets and no digits: nothing settles which
// one paid, so the detection waits for the user — i.e. it goes to the pop-up.
const accounts: any[] = [
  { id: 'cimb-a', name: 'CIMB Savings', type: 'bank', balance: 0, bank_accounts: { bank_name: 'CIMB' } },
  { id: 'cimb-b', name: 'CIMB Current', type: 'bank', balance: 0, bank_accounts: { bank_name: 'CIMB Bank' } },
  { id: 'w-setel', name: 'Setel', type: 'wallet', balance: 0, wallet_accounts: {} },
  { id: 'w-tng', name: 'TNG', type: 'wallet', balance: 0, wallet_accounts: {} },
];

/** What Settings → Auto-detect seeds the native watch list with. */
const watchList = () => NOTIFICATION_SOURCES.filter((s) => accountsForSource(s, accounts).length > 0).map((s) => s.packageId);

afterEach(() => FloweNotifications.clearDevCaptures());

describe('package ids (verified against Google Play, MY storefront)', () => {
  it('CIMB OCTO MY posts as com.cimb.cimbocto and is watched for a user with a CIMB account', () => {
    expect(sourceForPackage('com.cimb.cimbocto')).toMatchObject({ bankId: 'cimb' });
    expect(watchList()).toContain('com.cimb.cimbocto');
  });

  it('the old, non-existent id is migrated rather than silently dropped', () => {
    expect(sourceForPackage('com.cimb.octo')).toBeUndefined();
    expect(RENAMED_PACKAGES['com.cimb.octo']).toBe('com.cimb.cimbocto');
  });

  it('Setel posts as com.setel.mobile and is watched for a user with a wallet', () => {
    expect(sourceForPackage('com.setel.mobile')).toMatchObject({ wallet: true });
    expect(watchList()).toContain('com.setel.mobile');
  });

  it('Maybank is unchanged', () => {
    expect(sourceForPackage('com.maybank2u.life')).toMatchObject({ bankId: 'maybank' });
    expect(sourceForPackage('com.maybank2u.m2umobile')).toMatchObject({ bankId: 'maybank' });
  });
});

describe.each([
  ['CIMB', 'com.cimb.cimbocto', 'Alert', 'Avail Bal RM 950.00 after RM 50.00 debited at 99 SPEEDMART', 'RM 50.00', 'CIMB OCTO'],
  ['Setel', 'com.setel.mobile', 'Payment successful', 'You paid RM60.00 at PETRONAS Jalan Ampang', 'RM 60.00', 'Setel'],
])('%s capture through the real pipeline', (_bank, packageName, title, text, shown, label) => {
  it('is queued, parsed, kept for the user and shown in the pop-up', async () => {
    const capture = FloweNotifications.injectDevCapture({ packageName, title, text });
    expect(capture).not.toBeNull();
    // The native listener's first gate.
    expect(watchList()).toContain(capture!.packageName);

    const { pending, filed } = await processQueue({ userId: 'u1', accounts, defaults: {} });
    expect(filed).toHaveLength(0);
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({ id: capture!.id, sourceLabel: label, accountId: undefined });

    render(
      <SafeAreaProvider initialMetrics={metrics}>
        <ToastProvider>
          <DetectedTransactionIsland detected={pending[0]} accounts={accounts} onSave={jest.fn(async () => ({ ok: true }))} onDismiss={jest.fn()} onSnooze={jest.fn()} />
        </ToastProvider>
      </SafeAreaProvider>,
    );
    await act(async () => {});
    expect(screen.getByText(`Detected from ${label} · now`)).toBeOnTheScreen();
    expect(screen.getByText(new RegExp(shown.replace('.', '\\.')))).toBeOnTheScreen();
  });
});
