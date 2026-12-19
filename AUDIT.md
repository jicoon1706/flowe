# Flowe audit — 2026-11-16

Branch: `fix/audit-2026-11-16` (cut from `main` @ `54a0393`, tree was clean).

## Baseline (before any change)

| Check | Result |
|---|---|
| `npx tsc --noEmit` | **exit 2, 159 errors.** 107 in `prototype/`, 11 in `supabase/functions/` (Deno globals, expected under the app tsconfig), **41 in app code**: `src/services/storage.ts` (12), `src/components/ui/PinPad.tsx` (9), `src/repositories/auth.repository.ts` (7), `app/(main)/add-transaction.tsx` (3), `hooks/use-theme-color.ts` (3), `app/(main)/home/learn/*` (4), `components/ui/collapsible.tsx` (2), `app/(auth)/fingerprint.tsx` (1) |
| `npm run lint` | exit 0 — 0 errors, 48 warnings |
| `npm test` | exit 0 — 19 suites, 176 tests, all passing (one suite is `_to_delete/__real.test.ts`) |

This is the bar: nothing that passes now may fail, and the error/warning counts may only go down.

## After fixes

| Check | Baseline | Now |
|---|---|---|
| `npx tsc --noEmit` | 159 errors (41 in app code) | **118 errors, 0 in app code.** All 118 are in `prototype/` (107) and the Deno Edge Functions (11), which the app's tsconfig isn't set up for. Still exit 2 because of those. |
| `npm run lint` | 0 errors, 48 warnings | 0 errors, 46 warnings |
| `npm test` | 19 suites / 176 tests passing | **28 suites / 229 tests passing** (new: `updateWithBalance`, `shiftMonth`, `parserAuditCases`, `pinVerify`, `ruleFromTransaction`, `accountHistory`, `autoLock`, `assetAdjustValue`, `investmentLink`; the approve specs in `recurring.test.ts` were rewritten for #21) |

No fix regressed the baseline, so none were reverted. Each fix ran tsc and Jest before it was committed.

**Summary:** 26 findings fixed, and #10 fixed on Home only. The 20261116 migration for #18, #21 and #30 is applied to the live `flowe` project. 2 closed without a code change (#20 not reachable, #29 by design). 2 deferred (#28, and #10's Calendar part). No decisions left open.

**Critical and High status:** all fixed — #1 (Critical), #2, #3, #4, #5, #6 and #7.

**Auto-lock Timer (#12), approved 2026-11-16.**
- **Choice:** I made the timer work rather than removing it. Before this, the app never re-locked after a return from the background, whatever was chosen.
- **What happens:** leaving the app for at least the chosen time (1 / 5 / 15 min) locks it again on return. Because the lock is deferred, that only masks figures on Home and asks for the PIN when a protected screen is open.
- **Settings:** "Never" turns it off. With nothing saved, the 5 min that Settings displays applies. A change in Settings takes effect the next time the user leaves the app.
- **What counts as leaving:** only `background`. `inactive` also fires for the fingerprint sheet, which isn't leaving.
- **Deliberate exits:** `suspend()` skips the check for the next return again. The receipt camera and Learn pickers already called it; opening a PDF and Android's notification-access settings now do too.
- **History:** an earlier version re-locked on *every* return, which was dropped in `e8c2aae`. This brings back time-based re-locking only.

**Account history (#8), approved 2026-11-16.**
- **List:** bank and wallet pages now list every transaction for the account, through a new `useAccountTransactions` hook over the existing `fetchByAccount`. This is the same source tabung pages already used.
- **Tiles:** the Income / Expense tiles still show this month's totals, so the figures users already see don't change.
- **Dates on rows:** rows from this year show "16 Nov"; rows from any other year show "16 Nov 2025" (`6277b94`, approved 2026-11-16). The date is read as a local day rather than parsed as UTC.

**Recurring from Add Transaction (#4), approved 2026-11-16.**
- **What happens:** switching Recurring on now saves a rule alongside the transaction.
- **When it starts:** the rule's next date is the first occurrence *after* the transaction being saved, so the same payment isn't offered for approval again. With a start date earlier than the transaction, the occurrences in between are skipped, not back-filled.
- **What's refused:** Recurring on a transfer, and an end date before the start date, are refused before anything is saved. `recurring_rules` only supports expenses and income.
- **If the rule fails:** when the transaction saves but the rule doesn't, the user gets an alert pointing them to Settings → Recurring.
- **Edits:** turning Recurring on while editing a transaction also creates a rule.

**PIN fixes (#1, #5, #11), approved 2026-11-16.**
- **New helpers:** `src/lib/pinVerify.ts` (`verifyPin`). On the secure-store side, `flags.pinHash`, `flags.storePinHash` and `flags.setFingerprintEnabled` use the existing keys, and **the stored format is unchanged**.
- **How a PIN is checked:** a PIN is accepted if it matches either the device copy or the server copy. When only the server matches, the device copy is refreshed. That's what keeps PINs changed before this fix working, since the old Change PIN flow only updated the server.
- **Side effect:** for those same users, the *old* PIN still unlocks offline until their first online unlock with the new PIN refreshes the device copy.

**Spec coverage:** the screen-level date fixes (#7, #19, #26) have no fail-before spec. Their logic is the existing, already-tested `localYMD`, and the bug was in the call sites, which Jest doesn't render.

**Cleanup done:**
- Removed the unused `processDueRecurring` and the duplicate `toYMD` helper.
- `receipt-ocr` now gets its date from `localYMD`.
- Unified the Toggle import path.
- Home shares one profile/affirmations loader between load and refresh.

- Deleted the 17 unused files listed below (`cb624fe`, approved 2026-11-16). Before deleting, I checked relative, `@/` alias and `require` imports across app code, tests, `index.js` and the config files. `context/LearnContext.tsx` exported a `useLearn` with the same name as the hook, but every `useLearn` import goes to `src/hooks/useLearn`.

**Cleanup not done:** `LockContext.suspend` is kept because removing it would change a public API.

## SQL fixes for #18, #21 and #30 (applied 2026-11-16)

Approved 2026-11-16 with option (a) for #30. The SQL below is now in `supabase/migrations/20261116_audit_sql.sql` (`2dcf28b`), and the client changes are committed (`50ed4b5`, `47e6842`, `9f58101`). **At your request, I applied the migration to the live `flowe` project on 2026-11-16** through the Supabase connection. It's recorded there as migration `20261116055506 audit_sql_20261116`. The first attempt returned a connector error; I checked, confirmed nothing had been applied, and the retry succeeded.

Every function follows the existing `adjust_account_balance` pattern: `security invoker`, so RLS still scopes every row to `auth.uid()`; `set search_path = public`; and `grant execute ... to authenticated, anon`.

The schema facts below were confirmed against the live database on 2026-11-16 (see "Live database check"). The one difference from the docs is reflected in the #21 SQL.

### #18: investments change asset values unsafely

**Today:**
- An investment is a transfer with no destination account. The asset is identified only by its **name**, stored in `transactions.category`.
- Saving, editing or deleting one reads `assets.current_value`, adds or subtracts in JS, and writes it back. That's the read-modify-write pattern CLAUDE.md bans for balances.
- Three places do this: `add-transaction.tsx:510-521`, and `transactions.repository.ts:140-160` (`reverseInvestment`), which also doesn't update `asset_values`.

**What breaks:**
- Two overlapping writes can lose an amount.
- Renaming an asset, or having two assets with the same name, means edits and deletes stop finding it (`.maybeSingle()` errors and the error is ignored).
- Deleting an investment doesn't update this month's point on the trend chart.

**Proposal, in two parts.** Part 2 depends on part 1, but part 1 is useful on its own.

**1. Atomic adjustment.** A new function that moves the value in one statement and records it on this month's trend point:

```sql
create or replace function public.adjust_asset_value(
  p_asset_id uuid,
  p_delta    numeric,
  p_month    date            -- 1st of the month the change belongs to
)
returns numeric               -- the new current_value
language plpgsql security invoker set search_path = public
as $$
declare v_value numeric; v_user uuid; v_qty numeric;
begin
  if p_asset_id is null or p_delta is null or p_delta = 0 then
    select current_value into v_value from assets where id = p_asset_id;
    return v_value;
  end if;
  update assets
     set current_value = greatest(0, current_value + p_delta),   -- keeps the >= 0 check true
         updated_at    = now()
   where id = p_asset_id
  returning current_value, user_id, quantity into v_value, v_user, v_qty;
  if v_user is null then return null; end if;                    -- RLS hid it, or gone
  insert into asset_values (asset_id, user_id, month, value, quantity)
  values (p_asset_id, v_user, date_trunc('month', p_month)::date, v_value, v_qty)
  on conflict (asset_id, month)
  do update set value = excluded.value, quantity = excluded.quantity, updated_at = now();
  return v_value;
end $$;
```

- **Client:** a new `assetsRepository.adjustValue(id, delta, month)` returning `Result<number>`. It replaces both writes in `add-transaction.tsx` and the read-modify-write in `reverseInvestment`.
- **Behaviour change:** deleting an investment now also updates this month's trend point, which it didn't before.
- **The 0 floor:** the floor already exists in today's JS (`Math.max(0, …)`). Keeping it means subtracting more than an asset holds still stops at 0 rather than going negative. The column's `check (current_value >= 0)` would reject a negative value anyway.

**2. Link investments by id, not name.** A new nullable column, with a backfill only where the match is unambiguous:

```sql
alter table public.transactions
  add column if not exists asset_id uuid references public.assets(id) on delete set null;

update public.transactions t
   set asset_id = a.id
  from public.assets a
 where t.asset_id is null
   and t.type = 'transfer' and t.to_account_id is null
   and a.user_id = t.user_id and a.name = t.category
   and (select count(*) from public.assets a2
         where a2.user_id = t.user_id and a2.name = t.category) = 1;
```

- **Client:**
  - add `asset_id` to the `Transaction` type and `CreateTransactionRequest`;
  - have `add-transaction` write it;
  - when reopening and reversing an investment, prefer `asset_id`, and fall back to the name match only for old rows the backfill couldn't place.
- **Category column:** it keeps the asset's name, so lists and totals look exactly as they do now.

**Tests:** a spec for `adjustValue` with a mocked Supabase client (RPC arguments, error turned into a `Result`), and a spec that reversing an investment uses `asset_id` before the name.

### #21: approving a recurring payment can duplicate it

**Today:** `approveRecurring` creates the transaction, then advances the rule in a second request. If the second request fails, the same occurrence is offered again and can be approved twice. An existing spec requires that a failed create never advances the rule, so this can't be fixed safely in the client alone.

**Proposal:** one function that does all three steps, and only if the occurrence is still the one awaiting approval. That makes a repeat approval a harmless no-op:

```sql
create or replace function public.approve_recurring_occurrence(
  p_rule_id    uuid,
  p_occurrence date,     -- the next_date the user approved
  p_next_date  date      -- computed by the app's existing, tested addInterval
)
returns uuid             -- new transaction id; null if already approved or gone
language plpgsql security invoker set search_path = public
as $$
declare r recurring_rules%rowtype; v_tx uuid;
begin
  update recurring_rules
     set next_date = p_next_date, last_applied_at = now(), updated_at = now()
   where id = p_rule_id
     and coalesce(next_date, start_date) = p_occurrence           -- the idempotency guard
  returning * into r;
  if r.id is null then return null; end if;
  -- The live enum also allows transfer / tabung types on recurring_rules; only
  -- expense and income have a defined balance effect here. Raising rolls back
  -- the advance above too.
  if r.type not in ('expense', 'income') then
    raise exception 'approve_recurring_occurrence: unsupported rule type %', r.type;
  end if;

  insert into transactions (user_id, type, name, amount, category,
                            from_account_id, to_account_id, date, is_recurring, recurring_id)
  values (r.user_id, r.type, r.name, r.amount,
          coalesce(r.category, case when r.type = 'expense' then 'bills' else 'others' end),
          case when r.type = 'expense' then r.from_account_id end,
          case when r.type = 'income'  then r.to_account_id   end,
          p_occurrence, true, r.id)
  returning id into v_tx;

  perform adjust_account_balance(
    case when r.type = 'expense' then r.from_account_id else r.to_account_id end,
    case when r.type = 'expense' then -r.amount else r.amount end);

  return v_tx;
end $$;
```

- **One transaction:** the rule advance, the transaction row and the balance move commit together or not at all.
- **Next date:** it's still computed in TypeScript (`addInterval`), so the month-end anchoring logic isn't duplicated in SQL.
- **Client:** `approveRecurring` calls the function through `recurringRepository`. A `null` result is treated as "already approved", and the pending item is dropped without an error. The repository then emits `onTransactionsChanged` so the budget widget updates, and `notify` runs as before.
- **Specs:** the existing ones in `tests/recurring.test.ts` are kept or adapted. They'll now assert on the single RPC call: it's called with the occurrence and the next date, and a `null` result is still a success that creates no notification.

### #30: tabung balance after “Recalculate balances”

**Today:**
- `recalculate_account_balances` sets a tabung to `greatest(0, …)`.
- `adjust_account_balance` doesn't clamp, so a jar can go negative: for example, deleting a top-up after a withdrawal.
- After a recalculation, that jar silently jumps to 0, and the history no longer adds up.

**Options (your call):**
- **(a) Recommended: let the repair tell the truth.** Remove the `greatest(0, …)` in `recalculate_account_balances`, so the repair and the everyday path agree. A negative jar then shows up, and the user can fix the transaction behind it. Bank and wallet accounts already work this way.
- **(b) Floor both at 0.** Add `greatest(0, …)` to the tabung branch of `adjust_account_balance` too. They agree, but money silently disappears whenever a jar would go negative.

(a) is a single changed line in a `create or replace` of `recalculate_account_balances`; the rest of that function stays as it is.

### Live database check (2026-11-16, Supabase project `flowe`)

I ran read-only queries against the live project (ref `txylaohgzlvhoqdyqmhy`): catalog lookups and counts only, no row contents read and nothing changed.

**The plan's assumptions:**

| Check | Live result | Effect on the plan |
|---|---|---|
| `assets.current_value` constraint | `CHECK (current_value >= 0)` present | Confirms the 0 floor in `adjust_asset_value` is needed |
| `asset_values` constraints | `UNIQUE (asset_id, month)`, month must be the 1st, `value >= 0` | The upsert `on conflict (asset_id, month)` works as written |
| `transactions.asset_id` | Doesn't exist | Safe to add |
| `adjust_asset_value`, `approve_recurring_occurrence` | Don't exist | No name clash |
| `adjust_account_balance`, `recalculate_account_balances` | Exist, `security invoker`, matching the repo migration: the recalculation clamps tabung at 0, the adjustment doesn't | #30 is accurately described |
| `tabung_accounts.saved_amount` | `numeric default 0.00`, no check constraint | Option (a) won't hit a constraint |
| Triggers on `transactions`, `assets`, `recurring_rules`, `tabung_accounts` | None | Nothing else fires on these writes |
| RLS | `transactions`, `recurring_rules` and `assets` restrict SELECT/UPDATE/DELETE to `auth.uid() = user_id` and check INSERT the same way; `asset_values` has one ALL policy | `security invoker` functions stay scoped to the caller's own rows |
| Type of `recurring_rules.type` | The same list as transactions: `expense, income, transfer, tabung_topup, tabung_withdraw` | **Plan changed:** `approve_recurring_occurrence` now refuses any type except expense and income (guard added above). The app only ever creates expense and income rules. |

**What the data says** (counts across all users):

| Check | Count | Meaning |
|---|---|---|
| Investments (transfers with no destination account) | 5 | |
| …that the `asset_id` backfill can match to exactly one asset | **5** | None would fall back to the name; part 2 links every existing investment |
| …that it can't match | 0 | |
| Users with two assets of the same name | 0 | The name collision in #18 hasn't happened in live data yet |
| Tabungs that are negative now | 0 | |
| Tabungs the recalculation would clamp (history adds up to less than 0) | 0 | #30 changes nothing for existing data, whichever option you pick; it's about future cases |
| Active recurring rules | 4 | |
| Rules with no next date | 0 | The guard `coalesce(next_date, start_date)` matches what the app shows |

### What was done, and what you need to do

1. **Done:** `20261116_audit_sql.sql` holds everything above, with #30 as option (a). Every statement is `create or replace` / `if not exists`, and the backfill only fills empty values, so re-running it is safe.
2. **Done:** client changes as three commits (#18 part 1, #18 part 2, #21), each with specs that fail without the change. tsc and Jest ran after each.
3. **Done: applied to live `flowe`** (`20261116055506 audit_sql_20261116`).

**Checked after applying** (read-only):

| Check | Result |
|---|---|
| `adjust_asset_value(uuid,numeric,date)`, `approve_recurring_occurrence(uuid,date,date)` | Both exist, `security invoker` |
| Execute grants on both, and on `recalculate_account_balances` | `authenticated` and `anon` |
| `transactions.asset_id` | `uuid`, nullable, `FOREIGN KEY (asset_id) REFERENCES assets(id) ON DELETE SET NULL` |
| Investments linked / still unlinked | 5 / 0; every link points at an asset with the matching name |
| `recalculate_account_balances` clamps tabung at 0 | No longer (#30 option a) |
| `adjust_account_balance` | Unchanged |
| Supabase security advisor | Nothing about the new functions or column. Its warnings are all pre-existing; see below |

**Supabase security advisor warnings that were already there before this migration:**
- **`handle_new_user` (3 warnings), fixed 2026-11-16.** This is the trigger on `auth.users` that creates each new user's profile, anonymous sign-ins included. It had no fixed `search_path`, and `anon` and `authenticated` could call it directly through `/rest/v1/rpc/handle_new_user`.
  - **Change:** migration `20261116b_handle_new_user_hardening.sql` (`71cab80`), applied as `20261116055724 handle_new_user_hardening_20261116`. It pins `search_path = ''`, which is safe because the body names `public.profiles` in full. It revokes `EXECUTE` from `public`, `anon` and `authenticated`, and grants it explicitly to `supabase_auth_admin` and `service_role`.
  - **Unchanged:** the function body and the trigger.
  - **Checked afterwards:** `anon` and `authenticated` can no longer execute it, while `supabase_auth_admin` and `service_role` can. The trigger `on_auth_user_created` is still enabled. On a re-run, the advisor no longer reports any of the three warnings.
- **"Anonymous access" on every user table:** this is expected, because Flowe signs users in anonymously by design. Every policy still scopes rows to `auth.uid()`.
- **Leaked password protection is off:** not relevant today, since the app doesn't use passwords.

**The local repo vs the live migration history:**
- The live history now lists only these two migrations: `20261116055506 audit_sql_20261116` and `20261116055724 handle_new_user_hardening_20261116`. The earlier ones in `supabase/migrations/` were applied by hand.
- So if you later run `supabase db push`, the CLI may try to re-run the older files. They and these two were written to be re-runnable, but check the CLI's plan before confirming.
- These files in the repo are named `20261116_audit_sql` and `20261116b_handle_new_user_hardening`, while the live database recorded them under different versions. Use `supabase migration repair` if you want the CLI to treat them as the same migrations.

**Still to check on a device:**
- **Investments:** save, edit and delete one; the asset value and this month's trend point should follow.
- **Recurring payments:** approve one twice quickly; only one transaction should appear.
- **New user sign-up (after the `handle_new_user` change):** on a fresh install (or after clearing app data), the anonymous sign-in should still create the profile, so the name you enter in onboarding saves and shows on Home. Postgres doesn't check `EXECUTE` when it fires a trigger, so this should work, but I didn't test it by creating a user in the live database.

## Findings

Every row below was verified by reading the code path end to end; the parser rows were also reproduced by running `parseTransactionNotification` on the quoted text. Rows marked **[unverified]** depend on server state I can't see from the repo.

“Needs decision” in the Status column = falls under your stop-and-ask list (auth/PIN, user-visible behaviour change, SQL, deleting files).

### Critical

| # | Severity | File:line | What breaks for the user | Root cause | Proposed fix | Status |
|---|---|---|---|---|---|---|
| 1 | Critical | `components/home/LockOverlay.tsx:76-92` | The correct PIN is rejected whenever the phone is offline, so every screen except Home and Add Transaction is unreachable. If anonymous sign-in failed during PIN setup, the PIN is **never** accepted and the user is locked out for good (only a reinstall helps). | `success.tsx:24-34` deliberately saves the PIN hash “locally only” when there is no auth user, but the lock screen only checks the hash stored in Supabase `auth_config`, and fails immediately if `user` is null or the fetch errors. The local copy (`flowe.pin_hash` in secure-store) is written but nothing ever reads it. | Add a read-only `flags.pinHash()` getter (same key, same format). Have the lock screen check the local hash first and only fall back to `auth_config` when there's no local hash. Move the server lookup into `authConfigRepository` so the component stops calling Supabase. | Fixed (`f06ae88`) |

### High

| # | Severity | File:line | What breaks for the user | Root cause | Proposed fix | Status |
|---|---|---|---|---|---|---|
| 2 | High | `app/(main)/add-transaction.tsx:1024-1030`, `:370` | Double-tapping Submit (easy on a slow network) saves the transaction twice and moves the balance twice. | `handleSubmit` awaits create → month refetch → notify before it navigates away, and nothing guards it: the `Button` is never disabled and `txLoading` is never used. | Add a `submitting` ref that returns early while a save is in flight, and pass `disabled`/`loading` to the Button. | Fixed (`4e097ba`) |
| 3 | High | `src/repositories/transactions.repository.ts:283-332` | Editing a transaction while the network drops can leave the account balance wrong: the old amount is reversed but the row keeps its old values. | `updateWithBalance` reverses the old balance effect **before** the row UPDATE. If the UPDATE then fails, it returns an error without re-applying the reversal. | Do the UPDATE first, then reverse the old effect and apply the new one. Add a Jest spec with a mocked Supabase client. | Fixed (`d3ea1e5`) |
| 4 | High | `app/(main)/add-transaction.tsx:112-118, 833-1000` vs `handleSubmit` `:370-520` | Turning on **Recurring** (frequency, start/end date, reminder) on the Add Transaction form does nothing. No rule is created and no error is shown. | The recurring state is collected in the UI, but `handleSubmit` never reads `recurring`, `recurringFreq`, `startDate`, `endDate` or `reminder`, and never calls `recurringRepository`. | After a successful create (not on edit), create a `recurring_rules` row through `useRecurring`, using the same shape as Settings → Recurring. Otherwise hide the toggle. | Fixed (`0547f06`) |
| 5 | High | `app/(main)/settings/security.tsx:60-63` vs `LockOverlay.tsx:20,40` | Settings → Security → Fingerprint has no effect. Switching it off doesn't stop fingerprint unlock; switching it on doesn't enable it. | The toggle writes only `auth_config.fingerprint_enabled` in Supabase. The lock screen reads only the secure-store flag `flowe.fingerprint_enabled`, which is set once at PIN setup and never again. | When the toggle changes, also write the secure-store flag (new `flags.setFingerprintEnabled`, same key and format), and initialise the toggle from that flag. Move the Supabase calls into `authConfigRepository`. | Fixed (`cce0f7b`) |
| 6 | High | `app/(main)/calendar.tsx:190-194`, `app/(main)/cashflow/index.tsx:166-172` | On the 29th, 30th or 31st, the month arrows skip short months: from Jan 31, “next” jumps to **March**; from Mar 31, “previous” stays on March. February can't be reached. | `date.setMonth(m ± 1)` on a day the target month doesn't have overflows into the following month. (`analysis.tsx:47-49` does this correctly by pinning the day to 1.) | Add a pure `shiftMonth(date, delta)` helper in `src/utils/date.ts` that pins the day to 1 (or clamps it), use it on both screens, and add a spec. | Fixed (`d796d1a`) |
| 7 | High | `app/(main)/home/tabung/[id].tsx:111, 142` | A tabung top-up or withdrawal made between 00:00 and 07:59 Malaysia time is dated the **previous day**. On the 1st of a month it lands in last month's totals. | The date is built with `new Date().toISOString().split('T')[0]`, which is UTC. `src/utils/date.ts` documents this exact pitfall. | Use `localYMD(new Date())`. | Fixed (`0d14f9b`) |

### Medium

| # | Severity | File:line | What breaks for the user | Root cause | Proposed fix | Status |
|---|---|---|---|---|---|---|
| 8 | Medium | `app/(main)/home/account/[id].tsx:32,48`, `app/(main)/home/wallet/[id].tsx:33` | A bank or wallet account's page lists only **this month's** transactions, so on the 1st it says “No transactions yet”. Tabung pages show the full history. | These pages filter `useTransactions(currentYear, currentMonth)` by account. `transactionsRepository.fetchByAccount` exists, but only the tabung screen uses it. | Add a `useAccountTransactions(accountId)` hook over `fetchByAccount` and use it on both pages. | Fixed (`6de24cc`) |
| 9 | Medium | `app/(main)/index.tsx:125, 196` | Home waits on a `cashflow-summary` Edge Function call for a hard-coded **May 2026** before it renders, which adds startup latency for data Home never shows. | Left over from development: the result (`cashflow`, `cfError`) is never read, only `cfLoading` gates the screen. | Remove the `useCashflow('2026-05')` call and the `cfLoading` gate. | Fixed (`96d0476`) |
| 10 | Medium | `app/(main)/index.tsx:196`, `src/hooks/useAccounts.ts:11-18`, `app/(main)/calendar.tsx:58` | Every time you come back to Home (or Calendar), the whole screen becomes a spinner and scroll position is lost. | `useFocusEffect` refetches, the hook sets `loading=true`, and the screen returns `<LoadingView/>` whenever `loading` is true, including refetches that already have data. | Show the full-screen loader only when there's no data yet (`loading && accounts.length === 0`). Same on Calendar. | Fixed on Home (`de0b4c2`); Calendar deferred: on a month change it needs the hook to report which month is loaded, or it shows the old month while loading |
| 11 | Medium | `app/(main)/settings/change-pin.tsx:44-50` | Changing your PIN silently turns fingerprint off on the server, and shows “PIN Changed” even if the save failed. It also verifies the old PIN against the server only (offline: “PIN not set up”). | Hard-coded `fingerprintEnabled: false`; the `upsert` result is ignored; the local secure-store hash isn't updated (see #1). | Keep the current fingerprint setting, check the upsert result, update the local hash with `flags.setPin`, and verify the old PIN through the same helper as #1. | Fixed (`c30a1ea`) |
| 12 | Medium | `app/(main)/settings/security.tsx:13-18, 65-68`, `app/(main)/settings/index.tsx:136` | The **Auto-lock Timer** (1 / 5 / 15 min / Never) can be set and is saved, but nothing ever reads it. The app never re-locks after any amount of time. | `LockContext` dropped background re-locking (`suspend` is now a no-op) but the setting stayed in the UI. | Either implement it (re-lock on returning from background after N minutes) or remove the row. | Fixed (`43045fa`) |
| 13 | Medium | `src/hooks/useDetectedTransactions.ts:213-270`, `context/DetectedTransactionsContext.tsx:128-131` | On a cold start, payments captured while Flowe was closed (that the headless task couldn't file) aren't auto-filed and show with no account pre-selected, until the next notification or the next time the app comes to the foreground. | The first `refresh()` runs while `accountsRef.current` is still `[]` (accounts are fetched in parallel), so nothing resolves to an account. `refresh` doesn't run again when accounts arrive. | Run `refresh()` again once `accounts` changes from empty to loaded. Re-running is safe: filing is guarded by `inFlight` and the capture check. | Fixed (`9f23aaf`) |
| 14 | Medium | `src/utils/parseTransactionNotification.ts:54-58, 216-239` | Credit-card alerts are never auto-filed and always ask the user. Reproduced: “Your **credit** card ending 1234 was charged RM 50.00 at ZUS COFFEE” → `typeConfident: false`. | Direction hints are plain substrings: `'credit'` matches “credit card”, so the alert counts as debit + credit and the direction is treated as a guess. “debit card” has the same problem. | Remove “credit card” / “debit card” / “kad kredit” / “kad debit” before testing the hints. Add spec cases. | Fixed (`c27a9f1`) |
| 15 | Medium | `src/utils/parseTransactionNotification.ts:172-183` | Auto-detected transactions get names like **“KFC successful”** or **“TNB successful”** (reproduced). That name is saved and used for merchant-logo and category matching. | The merchant lookahead only stops at `on/for/via/using/with` or punctuation, so a trailing status word is captured. | Also stop the lookahead at `successful|berjaya|completed|approved|is|was|has`. Add spec cases. | Fixed (`de68779`) |
| 16 | Medium | `app/(main)/home/tabung/[id].tsx:101-158` | Withdrawing with an empty amount tries to save `NaN`. If either top-up or withdrawal fails, the spinner just stops and no message is shown. | No `Number.isFinite(x) && x > 0` check on withdraw (`NaN > current` is false), and there's no `else` branch on `!result.ok`. | Validate the amount like top-up does, and set `withdrawError`/an Alert on failure. | Fixed (`d798221`) |
| 17 | Medium | `src/services/storage.ts:47-51`, `app/(main)/add-transaction.tsx:493-498` | Attaching a new receipt while **editing** a transaction that already has one fails silently. The old receipt stays. | `uploadReceipt` uploads to the same `userId/txId.jpg` path without `upsert: true`, so storage rejects it, and the caller ignores `!upload.ok`. | Pass `upsert: true`. | Fixed (`9355cc9`) |
| 18 | Medium | `src/repositories/transactions.repository.ts:140-160`, `add-transaction.tsx:476-490` | Deleting or editing an investment can leave the asset's value too high if two assets share a name, or if two writes overlap. | Assets are found by **name** with `.maybeSingle()`, which returns an error (ignored) when the name isn't unique. The value is also read, changed in JS and written back (the pattern CLAUDE.md bans for balances). | Short term: match on `id` where the screen has it, and surface the error. A proper fix needs an `adjust_asset_value` RPC (SQL). | Fixed in code (`2dcf28b` migration, `50ed4b5` part 1, `47e6842` part 2); live (applied 2026-11-16) |
| 19 | Medium | `app/(main)/tabung/new/form.tsx:84, 289`, `components/onboarding/TabungForm.tsx:54-55` | A tabung's start or target date can be saved one day early. | Same UTC `toISOString()` pattern as #7, applied to picker dates. It's off by one whenever the picked `Date` has a local time before 08:00. **[unverified on device]**: depends on the time the picker returns. | Use `localYMD`. | Fixed (`07ba7ce`) |
| 20 | Medium | `src/services/storage.ts:30-37` | **[unverified]** Profile avatars may not load. | CLAUDE.md says `avatars/` is a private bucket, but `uploadAvatar` returns `getPublicUrl`, which returns 400/403 on a private bucket. I can't see the bucket policy from the repo. | If the bucket is private, return a signed URL (like receipts). | Closed: not reachable (2026-11-16). Nothing calls `uploadAvatar`/`deleteAvatar` and no screen reads `avatar_url`, so users can't hit this. The docs also disagree on the bucket: `Flowe_Backend_DB_Docs.md` creates `avatars` with `public = false`, while `Flowe_Software_Architecture.md` calls it public-URL. **When avatars are built:** confirm the bucket's setting first. If it's private, store the path and sign it when displaying, as receipts do; don't store a public or signed URL in `profiles.avatar_url`. |

### Low

| # | Severity | File:line | What breaks for the user | Root cause | Proposed fix | Status |
|---|---|---|---|---|---|---|
| 21 | Low | `src/services/recurring.ts:217` | If rolling a rule forward fails after approving it, the same occurrence is offered again and can be approved twice. | The result of `recurringRepository.advance` is ignored. | Return/log the advance error so the UI refetches and doesn't re-offer. | Fixed in code (`2dcf28b` migration, `9f58101`); live (applied 2026-11-16) |
| 22 | Low | `app/(auth)/fingerprint.tsx:59` | The fingerprint setup screen shows a missing-glyph icon. | Feather has no `fingerprint` icon (also a tsc error). | Use the lucide `Fingerprint` icon (lucide is already a dependency). | Fixed (`e246866`) |
| 23 | Low | `src/services/storage.ts` (12×), `src/repositories/auth.repository.ts` (7×) | Error `code` is `undefined` at runtime in these `Result`s (19 tsc errors). | `StorageError` has no `.code`, and `AuthError.code` is optional. | Use the existing `fromSupabaseError(error)`, which defaults the code to `'UNKNOWN'`. | Fixed (`5cad341`) |
| 24 | Low | `app/(main)/add-transaction.tsx:406-410` (+ `index.tsx`, account pages via `as any`) | None at runtime; 3 tsc errors. | The `Account` row type has no joined `bank_accounts` / `wallet_accounts` / `tabung_accounts`. | Add an `AccountWithDetails` type in `database.types.ts` and return it from `fetchAllActive`. | Fixed (`bb44996`) |
| 25 | Low | `app/(main)/home/learn/[projectId].tsx:188,198`, `…/entry.tsx:155,165` | None at runtime; 4 tsc errors. | `className` is passed to an icon component whose props don't accept it. | Remove the prop or wrap the icon in a `View`. | Fixed (`45f033c`) |
| 26 | Low | `app/(main)/calendar.tsx:75` | Transactions land on the wrong calendar day in negative-UTC-offset timezones. This doesn't happen in Malaysia. | `new Date('YYYY-MM-DD')` is parsed as UTC. | Split the string instead of parsing it into a `Date`. | Fixed (`ae3a2df`) |
| 27 | Low | `app/_layout.tsx:24, 74-83` | None. The “Could not connect / Retry” screen can never appear. | Nothing ever sets the `'error'` state. | Remove the dead branch (cleanup). | Fixed (`e4c606b`) |
| 28 | Low | `src/services/storage.ts`, `security.tsx`, `change-pin.tsx`, `settings/index.tsx`, `settings/account.tsx`, `settings/affirmations.tsx`, `settings/notifications.tsx`, `app/(main)/index.tsx`, `app/(onboarding)/accounts.tsx`, `LockOverlay.tsx`, `context/AuthContext.tsx`; screens calling repositories directly (e.g. `tabung/[id].tsx`) | None directly, but these bypass `Result` error handling (several ignore errors). | Layering violations of the CLAUDE.md rule “Screen → Hook → Repository”. | Fix only where another fix already touches the file (#1, #5, #11). A wholesale move is a refactor and out of scope for this pass. | Deferred: wholesale move is a refactor; handle alongside #1, #5 and #11 |
| 29 | Low | `app/(main)/index.tsx:198-205` | **[unverified intent]** The Home “total balance” leaves out tabung savings. | It sums only `bank_accounts` and `wallet_accounts`. | Your call: should tabung count towards the total? | Won't fix — by design (decided 2026-11-16). Top-ups never take money out of a bank account (`home/tabung/[id].tsx:108` records no source account, even for a linked tabung), so the money is still in the bank balance. Adding tabung would count it twice. |
| 30 | Low | `supabase/migrations/20260925_atomic_balance.sql:113` vs `:52` | After “Recalculate balances”, a tabung that had gone negative jumps to 0. | The repair clamps the tabung at 0 (`greatest(0, …)`); the incremental RPC doesn't. | Leave as is, or align them (SQL). | Fixed with option (a) in migration `2dcf28b`; live (applied 2026-11-16). No live tabung affected on 2026-11-16 |

## Cleanup candidates

All confirmed unused by searching static imports, `require`, directory-index imports, `index.js` (headless task registration) and expo-router file routes. Nothing here is under `app/`.

**Unused files (deleting them needs your OK):**
- Expo template leftovers that only import each other: `components/ui/collapsible.tsx`, `components/ui/icon-symbol.tsx`, `components/ui/icon-symbol.ios.tsx`, `components/themed-text.tsx`, `components/themed-view.tsx`, `components/parallax-scroll-view.tsx`, `components/hello-wave.tsx`, `components/external-link.tsx`, `components/haptic-tab.tsx`, `hooks/use-theme-color.ts`, `hooks/use-color-scheme.ts`, `hooks/use-color-scheme.web.ts`. They reference `Colors.light`/`Colors.dark`, which no longer exist, and account for 5 tsc errors.
- `src/components/ui/PinPad.tsx`: an older PIN pad. Everything imports `components/ui/PinPad.tsx`. It accounts for 9 tsc errors and would crash if rendered.
- `components/ui/Badge.tsx`, `components/ui/SectionHeader.tsx`, `components/cashflow/CashFlowStatsGrid.tsx`: never imported.
- `context/LearnContext.tsx`: a mock-data provider that's never mounted (Learn uses `useLearn` + `learnRepository`).

**Dead or duplicate code inside used files:**
- `src/services/recurring.ts`: `processDueRecurring` and its `running` flag are never called (rules now wait for approval). Its private `toYMD` duplicates `localYMD`.
- `src/services/edgeFunctions.ts:14-15`: inline today-string that duplicates `localYMD`.
- `app/(main)/index.tsx`: the affirmations and profile fetch is copy-pasted between the mount effects and `onRefresh`. The `__DEV__` smoke test hard-codes `2026-05`.
- `context/LockContext.tsx`: `suspend` is a documented no-op, still called from `add-transaction.tsx:320`.
- Two import paths for one Toggle: `components/ui/Toggle.tsx` re-exports `src/components/ui/Toggle.tsx`, and `settings/auto-detect.tsx` imports the `src/` path directly.

## Proposed fix order (once approved)

1. Open items I can do without a decision: #2, #3, #6, #7, #9, #10, #13, #14, #15, #16, #17, #19, then Low #21–#27.
2. The items marked “Needs decision”, after you answer.
3. Cleanup (file deletions only after your OK).

Each fix is one commit referencing its `#`. Pure-logic fixes (#3, #6, #14, #15, date helpers) get a failing-then-passing spec in `tests/`. After each commit I'll run tsc and the tests.

## Manual checks on a dev build (after fixes)

- **Auth flow:** fresh install → PIN → fingerprint → onboarding → Home. Kill the app, turn on airplane mode, open Settings → the PIN must unlock (#1). Toggle fingerprint off in Security → the lock screen must not offer it (#5).
- **Adding a transaction:** double-tap Submit → exactly one row and one balance change (#2). Edit an amount with the network off → balance unchanged once you reconnect (#3). Top up a tabung before 8am → dated today (#7).
- **Auto-detect (Android):** send a test credit-card alert → it files itself under the right account, with a clean merchant name (#14, #15). Kill the app, post an alert, cold-start → it auto-files or shows with the account pre-selected (#13).
- **Widget:** add, edit and delete an expense dated today → the 2×2 budget widget updates within about a second each time.
