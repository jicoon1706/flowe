# Zakat: implementation plan (Phase 1, investigation only)

Status: **draft for approval**. No feature code, migration, or dependency has been added.
Branch at time of writing: `flowe-app-v2` (clean tree).

> **Guide location.** `docs/zakat-guide.md` does **not exist** in this repo. The plan was written from
> `C:\Users\jicoo\Downloads\panduan-zakat-tunaizakat.md` ("Zakat Guide — Malaysia (from tunaizakat.my)",
> compiled 24 Nov 2026, 370 lines), which matches the described content. Section refs below (§2, §11…)
> point to that file. See Open question 1.

---

## 1. Summary

1. A pure, BigInt-backed engine in `src/utils/zakat/` with one function per zakat type (all 12), tested against every worked example in the guide. It returns `below_nisab` as a separate state and never returns a "due" amount below nisab.
2. Rates (nisab periods, had kifayah, gold/silver per karat, uruf, fitrah, padi) live in a read-only `zakat_rates` table with effective dates. A bundled fallback file covers offline use and tests. Updates are a SQL insert, never an app release, and the app never scrapes.
3. MVP is Pendapatan, Simpanan and Emas plus a Zakat summary at `/zakat`, reached from Cashflow and Settings. It is prefilled from Flowe accounts, assets and 12 months of income, and every prefilled value can be overridden.
4. Payments go in a dedicated `zakat_payments` table, optionally linked to an `expense` transaction created through the existing `transactionsRepository.create`. That way balances only move via `adjust_account_balance`. A yearly total supports the LHDN rebate.
5. The app links out to the LZS or state portal only. It shows a permanent "bukan fatwa" disclaimer and an LZS-vs-other-states note, and figures are masked when `LockContext.locked`.

---

## 2. Scope: MVP vs later phases

| Type | Engine fn + tests | UI | Phase | Reason |
|---|---|---|---|---|
| Pendapatan | MVP | MVP | **MVP** | Most common obligation. Income transactions and had kifayah are enough to drive it. |
| Simpanan | MVP | MVP | **MVP** | Bank, wallet, tabung, ASB and FD balances already exist in Flowe, so prefill is strongest here. |
| Emas | MVP | MVP | **MVP** | Gold assets already store grams + purity (migration 20261123b). Uruf comes from the state setting. |
| Summary screen + settings + payments | — | MVP | **MVP** | Needed to show "due / paid / remaining" and the LHDN total. |
| Pelaburan (saham, unit trust) | MVP | Phase 2 | 2 | Flowe `stocks`/`unit_trust` assets hold only `current_value`: no units, no cost, no long/short intent, no holding date for haul. It needs new input UI. It also overlaps with Simpanan (§3 vs §4), so double-count rules must be designed first. |
| Kripto | MVP | Phase 2 | 2 | There is no `crypto` asset type (`AssetType` in `database.types.ts`), so nothing can be prefilled. It is pure manual entry (units × price at haul end). |
| KWSP | MVP | Phase 2 | 2 | Depends on age (≥ 55) and withdrawal events. `profiles` has no date of birth. Pre-55 balances are not zakatable, so the existing `kwsp` asset must **not** be prefilled. |
| Takaful | MVP | Phase 2 | 2 | Cash value is not in Flowe. Needs "combine with savings" UX (§9). |
| Perak | MVP | Phase 3 | 3 | Rare for users. Needs its own nisab by weight (595 g). |
| Perniagaan | MVP | Phase 3 | 3 | Needs a working-capital form (cash, inventory, receivables, debts) or net profit. Flowe's `business` asset value is not working capital. A separate company calculator exists. |
| Padi | MVP | Phase 3 | 3 | Niche (farmers). Nisab is by weight (1,306 kg), rate 5% after cost. |
| Qadha | MVP | Phase 3 | 3 | Needs historical nisab per past haul. Rates table must hold past periods first. |
| Fitrah | MVP | Phase 3 | 3 | Seasonal (Ramadan). Per-person × state rate. The rate table in the guide is 2022 (stale). |

"Engine fn + tests: MVP" means the pure function and its fixtures ship in the MVP PRs. That is cheap, and it pins every worked example now. UI for those types comes later.

---

## 3. Data model

### 3.1 Verified current state (read from code)

- `settings` (`src/types/database.types.ts`, `settingsRepository`) holds per-user preferences: budget, live mode, split targets. Rows are created lazily (`fetchOrCreate`). **No state/negeri column.**
- `profiles`: `display_name`, `financial_identity`, `avatar_url`. **No DOB, no state.**
- `assets.type` enum: `real_estate | stocks | unit_trust | fixed_deposit | asb | gold | vehicle | business | others | kwsp`. Gold has `quantity` (g, numeric(16,4)), `purity` (999 | 916), `price_per_gram` (**Public Gold buy-back**, not LZS). KWSP has 3 sub-balances. `asset_values` holds month-level history.
- `transactions.category varchar(50)`, `amount numeric(12,2) check > 0`, `type` enum incl. `expense`/`income`. Built-in income categories: `salary, freelance, gift, allowance, investment, rental, others` (`constants/categories.ts`). There is **no `zakat` expense category.**
- Balances: `adjust_account_balance(p_account_id, p_delta)` (migration 20260925), called only from `applyBalanceEffect` in `transactions.repository.ts`.
- `reset_user_data()` was last redefined in `20261126_pin_hash_server_only.sql` [verify exact body before editing]. Every new user table must be added to it, because the tables cascade from `profiles` but reset does not delete the profile.
- Global read-only precedent: `merchant_logos` ("readable by all users", no write policies).
- No account-balance history table exists. Historical balances can only be reconstructed from `transactionsRepository.fetchLegsSince` [unverified accuracy for accounts with opening balances / drift].

### 3.2 New / changed tables (one migration, e.g. `supabase/migrations/20261127_zakat.sql`). **Stop for approval before writing/applying.**

**A. `settings`: 3 new nullable columns** (keeps desktop reads safe: nullable, no constraint on existing rows)

```sql
alter table public.settings
  add column if not exists zakat_state       text,   -- 'JHR','KDH','KTN','MLK','NSN','PHG','PRK','PLS','PNG','SBH','SWK','SGR','TRG','KUL','PJY','LBN'
  add column if not exists zakat_haul_basis  text,   -- 'hijri' | 'gregorian'
  add column if not exists zakat_haul_start  date;   -- Gregorian date; Hijri shown alongside
-- checks: zakat_state in (...) or null; zakat_haul_basis in ('hijri','gregorian') or null
```
Null means "not set up yet", and the summary opens the setup sheet.

**B. `zakat_rates`: global, versioned, read-only to clients**

```sql
create table if not exists public.zakat_rates (
  id             uuid primary key default gen_random_uuid(),
  kind           text not null check (kind in
                   ('nisab','had_kifayah','gold_price','silver_price','uruf_g',
                    'fitrah','padi_price','padi_nisab_kg','silver_nisab_g','gold_nisab_g','portal_url')),
  key            text not null default '',     -- e.g. 'self','dep_ipt' | '24K' | '' for nisab
  state          text,                          -- null = all / LZS default; else state code
  value_num      numeric(14,4),                 -- RM, grams, or kg
  value_text     text,                          -- portal URL, notes
  effective_from date not null,
  effective_to   date,                          -- null = open-ended
  source         text not null,                 -- 'LZS', 'tunaizakat.my', ...
  source_url     text,
  verified_at    date not null,                 -- when a human last checked it
  created_at     timestamptz not null default now(),
  unique (kind, key, coalesce(state,''), effective_from)
);
alter table public.zakat_rates enable row level security;
create policy "zakat rates readable by signed-in users" on public.zakat_rates for select to authenticated using (true);
revoke all on public.zakat_rates from anon;
grant select on public.zakat_rates to authenticated;   -- no insert/update/delete grants: curated via SQL editor / migration
```
Seeded from the guide (nisab 2025 H1 → 2026 H2, had kifayah, gold 6 karats, silver 2026, uruf 14 states + KL/PJY, fitrah 2022 marked stale, padi). LZS portal URL only (`https://www.zakatselangor.com.my/`). Other states' `portal_url` rows are left empty until verified by hand.

**C. `zakat_assessments`: a user's saved calculation per type per haul**

```sql
create table if not exists public.zakat_assessments (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references public.profiles(id) on delete cascade,
  zakat_type      text not null check (zakat_type in ('pendapatan','simpanan','pelaburan','perniagaan','emas','perak','kwsp','takaful','padi','kripto','qadha','fitrah')),
  haul_basis      text not null check (haul_basis in ('hijri','gregorian')),
  haul_start      date not null,
  haul_end        date not null,
  haul_label      text not null,               -- '2026' or '1447H'
  inputs          jsonb not null,               -- user values + per-field {source:'prefill'|'manual', prefill_value}
  rates_snapshot  jsonb not null,               -- nisab, rate, prices, had kifayah used (+ zakat_rates ids)
  zakatable       numeric(14,2) not null check (zakatable >= 0),
  nisab           numeric(14,2) not null,
  rate            numeric(7,5) not null,        -- 0.02500 | 0.02577 | 0.05000
  status          text not null check (status in ('due','below_nisab','not_applicable')),
  zakat_due       numeric(12,2) not null default 0 check (zakat_due >= 0),   -- 0 unless status='due'
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (user_id, zakat_type, haul_end),
  check (status = 'due' or zakat_due = 0)       -- DB-level guard: below nisab can never store a due amount
);
-- RLS: four policies auth.uid() = user_id (same pattern as category_groups, 20261123c)
```

**D. `zakat_payments`**

```sql
create table if not exists public.zakat_payments (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references public.profiles(id) on delete cascade,
  assessment_id   uuid references public.zakat_assessments(id) on delete set null,
  zakat_type      text not null check (zakat_type in (...same list...)),
  amount          numeric(12,2) not null check (amount > 0),
  paid_on         date not null,                -- drives the LHDN year
  state           text,                         -- authority paid to
  method          text not null check (method in ('portal','salary_deduction','counter','other')),
  receipt_no      text,
  transaction_id  uuid references public.transactions(id) on delete set null,
  note            text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index on public.zakat_payments (user_id, paid_on);
-- RLS: four policies auth.uid() = user_id
```
Optional view `zakat_payments_yearly` (`security_invoker = true`): `user_id, year, total` grouped by `extract(year from paid_on)`.

**E. `reset_user_data()`**: re-create it from the latest body, adding `delete from zakat_payments / zakat_assessments where user_id = uid` (before `transactions`).

### 3.3 Type changes (`src/types/database.types.ts`)

- New enums: `ZakatType`, `HaulBasis`, `ZakatState` (16 codes), `ZakatAssessmentStatus`, `ZakatPaymentMethod`, `ZakatRateKind`.
- `Settings` gains `zakat_state: ZakatState | null`, `zakat_haul_basis: HaulBasis | null`, `zakat_haul_start: string | null`.
- New row interfaces `ZakatRate`, `ZakatAssessment`, `ZakatPayment`.
- `supabase.generated.ts` regenerated after the migration is applied (only with approval).

---

## 4. Rates & config strategy

**Decision: `zakat_rates` table (source of truth) + bundled fallback constants.**

| | `zakat_rates` table | `src/utils/zakat/rates.fallback.ts` |
|---|---|---|
| Role | Live values, updated without an app release | Offline / first-launch / fetch-failure fallback, and the test fixture source |
| Content | Every kind in §3.2 B, with `effective_from/to`, `source`, `verified_at` | Same shape (`ZakatRate[]`), frozen at the guide's 24 Nov 2026 values |
| Read path | `zakatRatesRepository.fetchAll()` → `useZakatRates()` | Imported by `useZakatRates` when the fetch fails or returns empty |

- **Updating without a release.** Nisab changes twice a year (Jan–Jun, Jul–Dec). The owner checks the LZS page by hand and inserts a new row with `effective_from` and `verified_at`, via the Supabase SQL editor or a seed migration (`supabase/migrations/2027xxxx_zakat_rates_2027h1.sql`). The app picks it up on next screen open. **The app never fetches or scrapes LZS or tunaizakat.my.**
- **Selection.** `selectRate(rates, kind, key, state, onDate)` returns the row whose `[effective_from, effective_to]` contains `onDate`. State-specific rows win over `state = null`. No match returns a `no_rate` result, and the UI says so ("Nisab untuk tempoh ini belum tersedia"). It never silently reuses another period.
- **Staleness.** If the latest nisab's `effective_to` has passed, or `verified_at` is more than 6 months old, a chip shows "Kadar terakhir disahkan {date}, semak LZS". Gold/silver per-karat prices also show their `verified_at`.
- **Snapshot.** Every saved assessment stores `rates_snapshot`, so later rate edits never rewrite a past calculation.
- Fitrah 2022 and uruf 2021/22 are seeded with `source` noting their year and are flagged stale in UI.

---

## 5. Calculation engine (`src/utils/zakat/`)

Rules: no imports from `react`, `react-native`, `@supabase/*`, `src/lib/supabase`, repositories or hooks (enforced by a Jest test that greps the folder's imports). (Note: existing pure modules such as `money.ts` and `goldValuation.ts` live in `src/lib/`. This plan follows the requested `src/utils/zakat/`.)

### 5.1 Files

```
src/utils/zakat/
  decimal.ts        // BigInt sen/fixed-point helpers (no dependency)
  types.ts          // ZakatResult, inputs, NisabContext
  rates.ts          // selectRate, nisabFor, rateFor, hadKifayahFrom
  rates.fallback.ts // bundled ZakatRate[] from the guide
  hijri.ts          // tabular Hijri ⇄ Gregorian, haulEnd()
  pendapatan.ts simpanan.ts emas.ts perak.ts pelaburan.ts kripto.ts
  perniagaan.ts kwsp.ts takaful.ts padi.ts qadha.ts fitrah.ts
  combine.ts        // "if below nisab, combine with other savings/income"
  prefill.ts        // pure Flowe-data → input mapping (§6)
  copy.ts           // Malay-first strings, disclaimer, LZS note
  index.ts
```

### 5.2 Core types

```ts
export type HaulBasis = 'hijri' | 'gregorian';
export interface NisabContext { nisab: number; periodFrom: string; periodTo: string; source: string }
export interface Line { label: string; amount: number; kind: 'add' | 'deduct' | 'info' }
export type Warning = 'stale_rate' | 'uruf_unknown' | 'price_stale' | 'combine_suggested' | 'deductions_exceed_income';

export type ZakatResult =
  | { status: 'due';          zakatable: number; nisab: number; rate: number; zakat: number; monthly: number | null; lines: Line[]; warnings: Warning[] }
  | { status: 'below_nisab';  zakatable: number; nisab: number; shortfall: number; sedekahSuggestion: number; lines: Line[]; warnings: Warning[] }
  | { status: 'not_applicable'; reason: 'kwsp_not_owned' | 'no_rate' | 'empty'; lines: Line[]; warnings: Warning[] };
```
`sedekahSuggestion` = zakatable × rate, rounded. The UI labels it only as **"Sedekah sukarela (pilihan)"** and never as zakat due. A `below_nisab` result has no `zakat` field at all, so the type system prevents showing one.

### 5.3 Functions

| Function | Input | Notes |
|---|---|---|
| `rateFor(type, basis)` | `ZakatType`, `HaulBasis` | 0.025, or 0.02577 for Gregorian on haul types only (simpanan, pelaburan, perniagaan, emas, perak, takaful-cash-value, kripto). Pendapatan, KWSP withdrawal and padi ignore basis. |
| `nisabFor(rates, onDate)` | rates, `YYYY-MM-DD` | Period containing `onDate` (haul end; calculation date for pendapatan). |
| `zakatPendapatan(i, ctx)` | `{ income:{salary,freelance,mustaghallat,gifts}, household:{workingAdult,nonWorkingAdult,ipt,age7to17,age6Below}, additional:{oku,childcare,chronic}, epf:{mode:'pct',pct:11}\|{mode:'amount',amount}, hadKifayah }` | `A − (B1 + B2 + C)`, floored at 0. B1 always includes self. `monthly = zakat / 12`. |
| `zakatSimpanan(i, ctx, basis)` | `{ sources: {id,label,amount,included}[] }` | Sum of included sources. |
| `zakatEmas(i, ctx, basis)` | `{ items:{grams,karat:'24K'\|'23K'\|'22K'\|'21K'\|'20K'\|'18K',use:'stored'\|'worn'}[], pricePerGram:Record<Karat,number>, urufGrams:number\|null, nisabGrams:85 }` | Stored grams ≥ 85 → full stored value. Worn: excess over uruf (null uruf = Kelantan, all worn). See inconsistency I-6. |
| `zakatPerak(i, basis)` | `{grams, pricePerGram, nisabGrams:595}` | Nisab by weight. |
| `zakatSaham(i, ctx, basis)` | `{mode:'long',units,marketPrice}` \| `{mode:'short',units,costPrice,marketPrice}` | Short = profit only, floored at 0. |
| `zakatAsnb(i, ctx, basis)` | `{investment, dividends, bonus}` | Selangor fatwa 2020: whole amount. |
| `zakatKripto(i, ctx, basis)` | `{holdings:{symbol,units,priceAtHaulEnd}[]}` | units ≤ 8 dp. Each line rounded to sen, then summed. |
| `zakatPerniagaan(i, ctx, basis)` | `{mode:'working_capital',cash,inventory,receivables,debts}` \| `{mode:'net_profit',netProfit}` | |
| `zakatKwsp(i, ctx)` | `{mode:'withdrawal',amount}` \| `{mode:'age55',balance}` \| `{mode:'below55_balance'}` | Last returns `not_applicable: kwsp_not_owned`. |
| `zakatTakaful(i, ctx, basis)` | `{mode:'cash_value',totalSavings,minimumBalance}` \| `{mode:'maturity',value}` | |
| `zakatPadi(i)` | `{harvestKg, pricePerKg, cost, nisabKg:1306, rate:0.05}` | Nisab compared on **kg**, not RM. |
| `zakatFitrah(i)` | `{persons, ratePerPerson}` | No nisab. Always "due" if persons > 0. |
| `qadha(items)` | `{haulEnd, type, zakatable, nisabThatPeriod, rate}[]` | Re-runs each past haul with its own nisab. |
| `combineBelowNisab(results, ctx, rate)` | results flagged `combine_suggested` + others | Implements "if below nisab, combine with other savings". |
| `haulEnd(start, basis)` | date, basis | Gregorian: +1 year −1 day. Hijri: same Hijri day next year −1 day (tabular). |

### 5.4 Rounding rules (2 dp, ringgit)

1. All money is carried as **integer sen (`bigint`)**. Rates are integer millionths (0.02577 → 25770n). Grams use 4 dp (matches `numeric(16,4)`). Crypto units use 8 dp. There is no float arithmetic. Proof: `0.2 × 258107 × 0.025` is `1290.535` in floats, and `Math.round(×100)` gives 1290.53, while the guide (and half-up) says **1,290.54**.
2. RM inputs are normalized to sen with **round half-up** on entry.
3. Each value line (units × price, grams × price, harvest × price) is rounded half-up to sen. Lines are summed in sen.
4. Nisab comparison is on the rounded zakatable total and is inclusive (`≥ nisab` → due).
5. `zakat = round_half_up(zakatable × rate)` to sen. `monthly = round_half_up(zakat / 12)` is display only, and the annual figure is authoritative.
6. Negative intermediate (deductions > income, short-sale loss) floors at 0 and raises a warning.

### 5.5 Hijri conversion: no new dependency

- Store all dates as Gregorian `date`. `hijri.ts` implements the tabular (civil/Kuwaiti) algorithm in about 60 lines, pure and tested.
- Malaysia's official calendar (JAKIM, rukyah + hisab) can differ from tabular by ±1 day, so the computed Hijri haul end is shown as a **suggestion the user can edit**.
- `Intl.DateTimeFormat(..., { calendar: 'islamic-umalqura' })` on Hermes is **[unverified]**, and Umm al-Qura is not JAKIM either. It will not be relied on. A PR-4 spike may use it for display only if confirmed on device.
- `date-fns` 4 (already a dependency) has no Hijri support. No package is needed.

---

## 6. Data prefill mapping

All prefilled fields carry `{source:'prefill', prefill_value}` in `inputs`. Each is shown with a "Dari Flowe" chip and can be edited, excluded, or reset. Manual rows can be added to every list.

| Flowe source | Zakat input | Confidence | Notes |
|---|---|---|---|
| `bank_accounts.current_balance` (active accounts) | Simpanan source, one per account | **High** (ending balance) | It is today's balance, which equals haul-end balance only when calculating at haul end. A lowest-balance figure is not available (no balance history); see I-1. |
| `wallet_accounts.current_balance` | Simpanan source | **Medium** | E-wallet float is cash. Default included, user can exclude. |
| `tabung_accounts.saved_amount` | Simpanan source | **Medium** | A top-up with no `from_account_id` leaves the bank balance untouched (see `applyBalanceEffect`), so a jar plus its bank can double count. The UI shows a "semak bertindih" hint for unlinked jars. A jar named "Tabung Haji" is a Flowe jar, **not** Lembaga Tabung Haji. |
| `assets` type `fixed_deposit` → `current_value` | Simpanan source | **High** | |
| `assets` type `asb` → `current_value` | Simpanan source (MVP) | **Medium** | The guide puts ASB in both §3 and §4 (I-5). The guide's own ASB + TH example uses Simpanan, so MVP follows it. Dividends are included only if the user updated the value. |
| `assets` type `gold`, priced (`price_per_gram` set) → `quantity` g + `purity` | Emas item: grams, karat 999→24K, 916→22K, `use:'stored'` | **Medium** | Grams map cleanly. **Value is recomputed from LZS per-karat price in `zakat_rates`, not the PG Buy price.** Worn vs stored is unknown, so the default is stored and the user toggles. |
| `assets` type `gold`, legacy (no price, maybe no grams) | Emas item with grams if `quantity`+`unit='g'`, else not prefilled | **Low** | |
| `transactions` income, last 12 months / haul window, category `salary` + `allowance` | Pendapatan A1 (salary) | **Low** | Flowe records **net pay credited** (after EPF, SOCSO, PCB), but A is **gross**. The screen asks for gross from the EA form / payslip and shows the Flowe total as reference. |
| …category `freelance` | Pendapatan A2 | **Medium** | |
| …category `rental` | Pendapatan A3 (al-mustaghallat) | **Medium** | |
| …category `gift` | Pendapatan A4 | **Medium** | |
| …category `investment` | *excluded* | — | Dividends belong to the investment/savings base, not income (avoid double count). Shown as an info line. |
| …category `others` + custom income categories | "Belum dikelaskan" list, default **excluded** | **Low** | User assigns to A1–A4 or ignores. |
| `settings.zakat_state` | Uruf, fitrah rate, portal URL | **High** | New column (§3.2 A). |

**Cannot be prefilled (manual only):** dependents and B1/B2 counts; gross salary; actual EPF amount; worn vs stored gold; silver; crypto (no asset type, `others` is untyped); share units, cost and holding period (`stocks`/`unit_trust` hold value only); takaful cash value; business working capital (`business` asset is a valuation, not working capital); padi harvest; KWSP age ≥ 55 / withdrawals (no DOB, and the `kwsp` asset is never prefilled because pre-55 balances are not zakatable); past-year zakat for qadha; Lembaga Tabung Haji balance; `liabilities` (personal debts are not deducted in the guide's pendapatan/simpanan methods).

Reads needed: existing `accountsRepository.fetchAllActive`, `assetsRepository.fetchAll`, plus **one new read-only** method `transactionsRepository.fetchIncomeBetween(startYmd, endYmd)` (paged with `fetchAllPages`). It changes no write or balance logic.

---

## 7. Screens & navigation

**Entry points:** a `ZakatCard` on **Cashflow** (below `IncomeSplitCard` in `app/(main)/cashflow/index.tsx`), and a "Zakat" row in **Settings**. Not on Home in MVP: Home is visible while locked, and the card would add noise there. `/zakat/*` is not in `OPEN_WHILE_LOCKED` (`src/utils/lockRoutes.ts`), so `LockedRouteGuard` already demands the PIN. Every `Money` still gets `masked={locked}` as a second guard, and the Cashflow card masks too.

| Route / component | Purpose |
|---|---|
| `app/(main)/zakat/index.tsx` | Zakat summary: haul period (Gregorian + Hijri), per-type cards (Wajib / Bawah nisab / Belum dikira), total due, paid, remaining, "Bayar di portal {negeri}" link-out, disclaimer. |
| `components/zakat/ZakatSetupSheet.tsx` | Negeri, haul basis (Hijri 2.5% / Gregorian Jan–Dec 2.577%), haul start date. Opens automatically when settings are null. Reachable from the summary top bar. |
| `app/(main)/zakat/pendapatan.tsx` | A (prefilled, editable) → B1/B2 counters → C EPF (11% or amount) → result. |
| `app/(main)/zakat/simpanan.tsx` | Prefilled sources with include toggle + override, add manual source, result. |
| `app/(main)/zakat/emas.tsx` | Gold items (grams, karat, stored/worn), state uruf shown, LZS price + `verified_at`, result. |
| `components/zakat/ZakatResultCard.tsx` | Shared result: zakatable vs nisab, status, amount or "Tiada kewajipan zakat" + optional sedekah line, breakdown lines. |
| `app/(main)/zakat/payments.tsx` | Payment history grouped by year, yearly total "untuk rebat cukai LHDN". |
| `components/zakat/RecordPaymentSheet.tsx` | Amount, date, type, method, receipt no, optional "Bayar dari akaun" (creates linked expense). |
| `components/zakat/ZakatCard.tsx` | Cashflow entry card: this haul's due / paid, masked when locked. |

**Copy (Malay-first):** zakat terms and headings in Malay ("Zakat Pendapatan", "Nisab", "Haul", "Tiada kewajipan zakat", "Sedekah sukarela (pilihan)"). Shared chrome stays in the app's existing English (Save, Retry, toasts). All strings live in `src/utils/zakat/copy.ts`.

**Permanent footer on every zakat screen** (`copy.ts`):
- "Panduan sahaja, bukan fatwa. Sahkan jumlah anda dengan pihak berkuasa zakat negeri anda sebelum membayar."
- "Kiraan mengikut ketetapan Lembaga Zakat Selangor (LZS). Negeri lain mungkin berbeza." (Shown with extra emphasis when `zakat_state` ≠ SGR.)

**Paying:** the app only opens the official portal URL from `zakat_rates` (`kind='portal_url'`, by state; LZS seeded) via `expo-web-browser`/`Linking` (both already installed). There is no in-app payment. If no URL is known for the state, the button falls back to the LZS URL with the "other states differ" note.

UI follows `components/ui/` primitives (`HeroScreen`, `Money`, `Sheet`, `SegmentedToggle`, `TextInput`, `StatTile`, `InlineError`, `useToast`, `ConfirmSheet`), uses `theme/tokens.js` only, and has no `Alert.alert`.

---

## 8. Payments & tax-rebate tracking

- **Record:** `zakat_payments` is always written. It is the zakat ledger and the LHDN source.
- **Balance movement (optional):** if the user picks "Bayar dari akaun X", the hook first calls the **existing** `transactionsRepository.create({ type:'expense', category:'zakat', from_account_id:X, … })`. That runs `applyBalanceEffect`, which runs `adjust_account_balance`, and emits `onTransactionsChanged` for the widget. Then it inserts `zakat_payments` with `transaction_id`. If the second write fails: toast with Retry (payment row only). The transaction stays, and that is visible and correct for the balance. The zakat feature never writes a balance directly.
- **Salary deduction (potongan gaji):** `method='salary_deduction'` with no account. Net pay already reflects it, so no transaction is created.
- **Delete payment:** `ConfirmSheet` asks whether to also delete the linked transaction. If yes, it goes through `transactionsRepository.delete`, which reverses the balance via the same path.
- **`zakat` expense category:** a built-in `zakat` entry must be added to `expenseCategories` in `constants/categories.ts`. Side effect: zakat expenses then count toward daily/monthly budget and the income split (as Skip) (see Open question 6). **Stop and ask before this step.**
- **Yearly total for LHDN:** `zakatPaymentsRepository.yearlyTotals()` sums by `paid_on` calendar year. The payments screen shows "Jumlah zakat dibayar {year}: RM x" with a note: "Simpan resit rasmi untuk tuntutan rebat cukai LHDN." It makes no claim about rebate limits.
- **Summary math:** remaining = Σ `zakat_due` (status `due`, current haul) − Σ payments linked to those assessments (or same type + `paid_on` within the haul). Floored at 0. Overpayment is shown as "Lebihan", not negative.

---

## 9. Test plan

New spec files in `tests/` (repo convention): `zakatDecimal`, `zakatRates`, `zakatHijri`, `zakatPendapatan`, `zakatSimpanan`, `zakatEmas`, `zakatOtherTypes`, `zakatPrefill`, `zakatPurity` (import guard), plus repository tests in the style of `klRepositories.test.ts`.

**Guide worked examples (exact):**
1. Pendapatan RM3,500 × 12, single, EPF 11%: A 42,000.00 − self 14,580.00 − EPF 4,620.00 = **22,800.00**. Nisab 38,748 (Jul–Dec 2026) gives **below_nisab**, sedekah suggestion 570.00, and no `zakat` field.
2. Simpanan ASB 6,000 + TH 3,000 = **9,000.00**, below nisab, suggestion 225.00.
3. Simpanan site example 22,000: **below_nisab** under 2026 nisab. Suggestion 550.00 (the guide's "RM550" is only valid if above nisab).
4. Kripto 0.2 BTC × 258,107 = 51,621.40 → **1,290.54** (float trap: naive float gives 1,290.53).
5. Kripto 0.3 BTC × 344,116.91 = 103,235.07 + 0.5 ETH × 19,058.33 = 9,529.17 → 112,764.24 → **2,819.11** (Gregorian basis: 2,905.93).
6. Padi (5,000 kg × 1.20 = 6,000.00) − 1,000.00 = 5,000.00 × 5% = **250.00**. 5,000 kg ≥ 1,306 kg nisab.
7. Saham long 100,000 × 2.50 = 250,000.00 → **6,250.00**.
8. Saham short (2.50 − 2.00) × 100,000 = 50,000.00 → **1,250.00**.
9. KWSP withdrawal 10,000: standalone **below_nisab** (suggestion 250.00, warning `combine_suggested`). Combined with a 30,000 simpanan → 40,000 → due 1,000.00.
10. KWSP age 55, balance 100,000 → **2,500.00**. Below-55 balance → `not_applicable: kwsp_not_owned`.
11. Takaful cash value 30,000: standalone **below_nisab** (suggestion 750.00). Combined with 20,000 savings → 50,000 → 1,250.00. Cash value = total − minimum balance.
12. Perak 600 g × RM2.45 (2014, labelled historical) → **36.75**. 600 g × 12.72 (2026) = 7,632.00 → 190.80. 590 g → below (595 g nisab by weight).

**Constructed (not in guide; labelled as such):**
13. Pendapatan RM8,000 × 12: 96,000 − 14,580 − 10,560 = 70,860.00 → **1,771.50**, monthly 147.63.
14. Pendapatan EPF in amount mode, and B1/B2 dependents (each had kifayah line). Deductions > A gives zakatable 0 and a warning.
15. Simpanan exactly at nisab 38,748.00 → due **968.70** (inclusive boundary). 38,747.99 → below.
16. Emas stored 100 g 24K @ 678.67 = 67,867.00 → **1,696.68** (half-up). 80 g stored → below 85 g. Worn 900 g in Selangor (uruf 800) → 100 g zakatable. Worn in Kelantan (no uruf) → all worn grams counted. Purity mapping 999→24K, 916→22K.
17. Nisab selection: 2026-06-30 → 42,047. 2026-07-01 → 38,748. 2024-12-31 → `no_rate`.
18. Rate: pendapatan with Gregorian basis stays 2.5%. Simpanan Gregorian uses 2.577%.
19. Hijri: tabular conversion against 5 known dates (±1 day tolerance). `haulEnd` for both bases.
20. Prefill: tabung unlinked double-count hint, `investment` income excluded, `others` unclassified, legacy gold without grams not prefilled, kwsp asset never prefilled, override keeps `prefill_value`.
21. Purity guard: no file in `src/utils/zakat/` imports react, react-native, supabase or repositories.
22. Type-level: a `below_nisab` result has no `zakat` property (a `// @ts-expect-error` test).

---

## 10. Open questions for you (with my recommendation)

1. **Guide file.** `docs/zakat-guide.md` is missing. Copy `Downloads/panduan-zakat-tunaizakat.md` into `docs/zakat-guide.md` unchanged? **Recommend: yes, as PR 0**, so fixtures cite a file in the repo.
2. **Simpanan base: lowest vs ending balance** (I-1). **Recommend: ending balance at haul end** (the guide's §3 body text, and the only figure Flowe can supply). Show "baki terendah" as a manual alternative later.
3. **EPF deduction (C): 11% of salary only, or of all of A?** (I-2). **Recommend: 11% of A1 (gross salary) only**, editable as an actual amount, never applied to freelance, rental or gifts, and switched off when the user marks age ≥ 55.
4. **Which nisab period applies?** The guide doesn't say. **Recommend: the period containing the haul end date** (for pendapatan, the calculation date), stored in the snapshot.
5. **Gold valuation price** (I-4). **Recommend: LZS per-karat price from `zakat_rates`**, not Flowe's PG Buy price. Prefill grams/purity only, with default "stored".
6. **Zakat expense and budgets.** A `zakat` expense will count against daily/monthly budget and the income split (both sum every expense; verified in `sumExpensesOn`/`sumExpensesBetween`). **Recommend: accept for MVP** (no change to budget logic), and add the `zakat` category. Revisit exclusion as a separate, approved change.
7. **Entry point.** **Recommend: Cashflow card + Settings row, own `/zakat` route group.** No Home card in MVP.
8. **Default haul basis.** **Recommend: no silent default.** The setup sheet requires a choice, with "Gregorian Jan–Dec (2.577%), sejajar dengan rebat cukai LHDN" pre-highlighted, and the haul start defaulting to 1 Jan.

### Guide inconsistencies flagged (not silently resolved)

- **I-1 Simpanan base:** §3 says "balance at the end of the haul", while §14 says "Lowest/ending balance". → Q2.
- **I-2 EPF 11%:** §2 C says "11% of gross annual salary", but A also includes freelance, rental and gifts. The only example is salary-only. → Q3.
- **I-3 Stale nisab:** the FAQ quotes RM21,432 (2022) and RM24,007 (2024). The engine uses only the dated nisab table, and those figures are not seeded as current.
- **I-4 Gold price vs nisab don't reconcile:** nisab RM38,748 ÷ 85 g = RM455.86/g, but the 24K table says RM678.67/g (85 g = RM57,686.95). The two were captured at different times. The engine takes nisab from the nisab table and gold value from the price table, and each carries its own `verified_at`. Needs a human re-check against LZS before seeding.
- **I-5 Overlap Simpanan vs Pelaburan:** ASB, shares and long-term investments appear in both §3 and §4, and "gold used as savings" appears in §3 and §6. The UI must ensure each Flowe asset is counted in one type only (assessment inputs record asset ids, and the summary warns on reuse).
- **I-6 Worn gold excess:** it's unclear whether worn-above-uruf grams join stored grams for the 85 g nisab test, or are zakatable regardless. Default: zakatable regardless (the excess is "zakatable" per §6). Needs confirmation.
- **I-7 2014 silver example:** RM2.45/g is 2014, while 2026 is RM12.72. Kept only as a labelled historical fixture. Also, silver nisab by value (595 × 12.72 = RM7,568) is far below gold nisab. §1 says "85 g gold (or 595 g silver)", but LZS uses gold for all types except perak itself.
- **I-8 Examples presented as due while below nisab:** KWSP RM10,000 → RM250, takaful RM30,000 → RM750, simpanan RM22,000 → RM550 are all below RM38,748. The engine returns `below_nisab` + `combine_suggested`.
- **I-9 Crypto line rounding:** the guide prints 0.3 × 344,116.91 = 103,235.**08**, but it is 103,235.07. The guide's total (112,764.24) and zakat (2,819.11) match correct rounding. The fixture uses .07.
- **I-10 2.577% scope:** the guide doesn't state that 2.577% only applies to haul-based types. Pendapatan has no haul, so it is treated as always 2.5%.
- **I-11 Padi rate:** "5% after costs (Selangor fatwa)" vs hadith 10%/5% by irrigation. The engine uses rate as data (default 5%, LZS).
- **I-12 Stale tables:** uruf (2021/2022) and fitrah (2022) are seeded with their year and shown as stale. State naming differs ("KL & Putrajaya" vs "Wilayah Persekutuan"). Labuan is missing from uruf.
- **I-13 Tabung Haji:** §3 says TH savings are "normally counted". Whether Lembaga Tabung Haji already pays zakat on depositors' behalf is **not stated in the guide** [domain: verify]. The UI note asks the user to confirm before including it.

---

## 11. Implementation order (small PRs)

Stop points per your instructions: **🛑 = ask before proceeding**.

| # | PR | Done when |
|---|---|---|
| 0 | Add `docs/zakat-guide.md` (copy of the Downloads file, if Q1 = yes) | File in repo, byte-identical to source. |
| 1 | `src/utils/zakat/decimal.ts`, `types.ts`, `rates.ts`, `rates.fallback.ts` + tests | Fixtures 15, 17, 18 and the rounding/float-trap test (4) pass. The purity guard (21) passes. `npm test` and `tsc` are green. |
| 2 | Engine MVP types: `pendapatan.ts`, `simpanan.ts`, `emas.ts`, `combine.ts` + tests | Fixtures 1–3, 13–16 and 22 pass. |
| 3 | Engine later types: `kripto, saham/asnb, kwsp, takaful, perak, padi, perniagaan, fitrah, qadha` + tests | Fixtures 4–12 pass. No UI. |
| 4 | `hijri.ts` + `haulEnd` + tests (optional Hermes `Intl` spike, display only) | Fixture 19 passes. No new dependency in `package.json`. |
| 5 | 🛑 Migration `supabase/migrations/2026xxxx_zakat.sql` (settings cols, `zakat_rates` + seed, `zakat_assessments`, `zakat_payments`, yearly view, `reset_user_data` update) + `database.types.ts` | SQL reviewed by you. Applied to the remote `flowe` project **only after your per-migration approval**. `get_advisors` shows no new RLS warnings. Types compile. |
| 6 | Repositories: `zakatRates`, `zakatAssessments`, `zakatPayments` (+ `yearlyTotals`), settings fields, read-only `transactionsRepository.fetchIncomeBetween` | All return `Result<T>`, are exported from `repositories/index.ts`, and pass mocked-supabase tests. No write path in `transactions.repository.ts` touched. |
| 7 | `prefill.ts` (pure) + hooks `useZakatRates` (with fallback), `useZakatSetup`, `useZakatPrefill`, `useZakatAssessments`, `useZakatPayments` | Fixture 20 passes. Hooks unwrap to `{data, loading, error}`. |
| 8 | Summary screen + `ZakatSetupSheet` + `ZakatResultCard` + Cashflow `ZakatCard` + Settings row + `copy.ts` | Opens from both entry points. PIN is required when locked, and figures are masked. Disclaimer and LZS note are visible. Portal link opens LZS. `expo lint` is clean. Screenshot proof. |
| 9 | Pendapatan screen | Fixture-1 inputs reproduce "Tiada kewajipan zakat" in UI. Prefill chips show; override + reset work. Assessment saves. |
| 10 | Simpanan screen | Accounts, tabung, FD and ASB prefill; unlinked-tabung hint; include toggles; saves. |
| 11 | Emas screen | Gold assets prefill grams/karat; uruf per state; LZS price and `verified_at` shown; saves. |
| 12 | 🛑 Payments: `zakat` expense category in `constants/categories.ts`, `RecordPaymentSheet`, payments screen, yearly LHDN total | Recording "dari akaun" creates one expense via `transactionsRepository.create`, and the balance moves by exactly the amount (`recalculate_account_balances` agrees). Salary-deduction creates no transaction. Delete offers linked-transaction removal. Yearly total is correct. |
| 13 | QA pass | `tsc`, `npm run lint`, `npm test` and `npx expo export --platform android` are green. Manual run-through on device with lock on and off. |

Later phases (separate approval each): Phase 2 UI for Pelaburan, Kripto, KWSP and Takaful (needs DOB or an "umur ≥ 55" flag, and possibly a `crypto` asset type: 🛑 migration). Phase 3 UI for Perak, Perniagaan, Padi, Qadha and Fitrah.
