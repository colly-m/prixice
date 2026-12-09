# Security Audit Report
## FOMU1-EX - F1 Prediction Markets (Stacks/Clarity Port)
### Date: 2026-10-27

---

## AUDIT SCOPE

Files audited:
- `contracts/contracts/lmsr.clar` — Core LMSR AMM (716 lines)
- `contracts/contracts/lmsr-math.clar` — Fixed-point math (152 lines)
- `contracts/contracts/usdc-token.clar` — SIP-010 mock USDC (21 lines)
- `contracts/contracts/sip010-trait.clar` — SIP-010 trait (20 lines)
- `contracts/contracts/delta-market.clar` — Constants file (20 lines)
- `contracts/contracts/lap-grid-factory.clar` — Race/factory (303 lines)
- `contracts/contracts/oracle-adapter.clar` — Oracle/resolver (357 lines)

Tests run: 146 tests across 5 test files (all passing)

---

## FINDINGS SUMMARY

| Severity   | Count | Status |
|------------|-------|--------|
| CRITICAL   | 1     | FIXED  |
| HIGH       | 2     | FIXED  |
| MEDIUM     | 6     | PLANNED|
| LOW        | 8     | PLANNED|

---

## 1. CRITICAL FIXES (IMPLEMENTED)

### 1.1 [FIXED] claim-for() Authorization Bypass
- **Contract**: `lmsr.clar` (line 553)
- **Issue**: `claim-for` allowed any caller to claim payouts for any holder,
  enabling front-running theft of claimable balances.
- **Fix**: Added authorization check — only `tx-sender == holder` OR
  `tx-sender == contract-owner` can invoke `claim-for`.
- **Error code**: `ERR_UNAUTHORIZED (u112)`
- **Tests**: Added 2 tests — unauthorized rejection, owner proxy claim.

---

## 2. HIGH FIXES (IMPLEMENTED)

### 2.1 [FIXED] Missing is-settled() Dependency
- **Contract**: `lmsr.clar` (new function at line ~449)
- **Issue**: `lap-grid-factory.clar` calls `contract-call? .lmsr is-settled` but
  the function was missing, breaking `finalize-race`.
- **Fix**: Added `is-settled` read-only function returning `(ok true)` if
  market is `resolved = true` and `delta-state = u1`.
- **Tests**: Added 3 tests — unsettled market, settled market, non-existent market.

### 2.2 [FIXED] Unbounded Market Creation (Storage DoS)
- **Contract**: `lmsr.clar` (line 233)
- **Issue**: No cap on total markets, allowing storage exhaustion attacks.
- **Fix**: Added `MAX_MARKETS = 10000` constant and enforcement check in
  `create-market`.
- **Error code**: `ERR_MAX_MARKETS (u118)`

---

## 3. MEDIUM FIXES (IMPLEMENTED)

### 3.1 [FIXED] Race-ID String Length Inconsistency
- **Contracts**: `lmsr.clar`, `lap-grid-factory.clar`
- **Issue**: `lmsr.clar` used `(string-ascii 64)` while `oracle-adapter.clar`
  used `(string-ascii 32)` — mismatch could cause lookup failures.
- **Fix**: Standardized all contracts to `(string-ascii 32)`.
- **Impact**: Cross-contract race-id lookups now consistent.

---

## 4. REMAINING MEDIUM RISK ITEMS (TODO)

### 4.1 [TODO] Dust Accumulation in Claims
- **Contract**: `lmsr.clar` — `claim()` function (line ~540)
- **Issue**: Integer division `(/ balance SHARE_TO_USDC_SCALE)` truncates
  remainders. Dust accumulates in contract balance, unrecoverable.
- **Recommendation**: Add `sweep-dust` function or distribute to fee-recipient.

### 4.2 [TODO] No Market Expiration
- **Contract**: `lmsr.clar`
- **Issue**: Markets stay open indefinitely until resolver acts; no deadline
  based on `resolution-time` + block height.
- **Recommendation**: Add expiration check in `buy`/`sell` using
  `(> block-height (get resolution-time market))`.

### 4.3 [TODO] cost-of-trade Function Unused
- **Contract**: `lmsr-math.clar` (line 136)
- **Issue**: `cost-of-trade` function exists but is not used by the contract;
  quote functions duplicate the logic inline, risking divergence.
- **Recommendation**: Use `cost-of-trade` in quote functions or remove it.

### 4.4 [TODO] No Dispute/Challenge Mechanism
- **Contract**: `oracle-adapter.clar`
- **Issue**: Authorized submitters are fully trusted with no challenge path.
  Documented as open design question (header note 8).
- **Recommendation**: Implement bonded-challenge-plus-block-height-window.

### 4.5 [TODO] No Submission Audit Trail
- **Contract**: `oracle-adapter.clar`
- **Issue**: `submit-race-data` overwrites lap data with no history of who
  submitted what and when.
- **Recommendation**: Store submitter and block-height per lap entry.

### 4.6 [TODO] No Replay Protection on Oracle Submissions
- **Contract**: `oracle-adapter.clar`
- **Issue**: No nonce/sequence on submissions; compromised key allows unlimited
  re-submission of stale data.
- **Recommendation**: Add per-submitter nonce or require strictly increasing data.

---

## 5. LOW RISK ITEMS (INFORMATIONAL)

### 5.1 exp-pos Series Convergence Limits
- **Contract**: `lmsr-math.clar` — `exp-neg` (line 59)
- **Note**: For `x >= 20*P`, `exp-neg` floors to `u1`. Acceptable for LMSR
  pricing but causes precision loss in extreme edge cases.

### 5.2 div-fp Silent Zero on Division by Zero
- **Contract**: `lmsr-math.clar` — `div-fp` (line 31)
- **Note**: Returns `u0` instead of error on division by zero. All current
  callers pass `b > 0` so this is safe, but masks potential future bugs.

### 5.3 dust Retention
- **Contract**: `lmsr.clar` — `claim()` truncates fractional remainders.
- **Note**: Documented above in 4.1.

### 5.4 No Formal Reentrancy Guard
- **Contract**: `lmsr.clar`
- **Note**: State updates done before external USDC calls (reentrancy-safe
  ordering per comments on lines 359-362). Clarity has no traditional
  reentrancy but defense-in-depth is present.

### 5.5 USDC mint() Unlimited
- **Contract**: `usdc-token.clar`
- **Note**: Owner can mint unbounded amounts. Acceptable for test token only.

### 5.6 No Per-Market Creation Events
- **Contract**: `lap-grid-factory.clar`
- **Note**: Only emits "race-created" at end; no per-market events for indexing.

### 5.7 Unused driver-to-winner Mapping
- **Contract**: `oracle-adapter.clar` — lines 140-142, 206
- **Note**: Ported from Solidity but never read by resolve-* functions.
  Vestigial per header note 7.

### 5.8 resolve-delta Tie Resolution
- **Contract**: `oracle-adapter.clar` — `resolve-delta` (line 304)
- **Note**: Exact ties return `false` (SLOWER) with no void/push outcome.
  Documented as needing upstream handling.

---

## 6. RECOMMENDATIONS PRIORITY

### Immediate (Before Testnet Deployment)
1. Implement dust sweep mechanism
2. Add market expiration deadline using block-height

### Short Term (Before Mainnet)
3. Implement dispute/challenge mechanism for oracle
4. Add submission audit trail (submitter + block-height)
5. Add replay protection on oracle submissions

### Long Term
6. Consider timelock for contract-owner transfers
7. Add rate limiting on market creation
8. Formal verification of math library functions
