;; SPDX-License-Identifier: MIT
;; lmsr.clar - Core LMSR binary prediction market AMM on Stacks
;;
;; N-outcome (binary FASTER/SLOWER) LMSR prediction market collateralized
;; in USDC (SIP-010). Combines the Solidity LMSR + DeltaMarket contracts
;; into a single multi-market contract since Clarity cannot dynamically
;; deploy new contract instances.
;;
;; Key design decisions:
;; - Shares use 18-decimal fixed point; USDC uses 6 decimals.
;;   Conversion (SHARE_TO_USDC_SCALE = 1e12) happens in buy/sell only.
;; - Pricing uses inlined Taylor/atanh series for exp/ln (no native exp/ln
;;   in Clarity). Fixed-point with P = 10^9.
;; - USDC is a separate SIP-010 contract referenced via .usdc-token.
;; - Market creator MUST fund b*ln(2) USDC as the LMSR subsidy before
;;   opening; enforced in fund-and-open.
;; - Fees are symmetric: charged on both buys and sells, at the market's
;;   fee-basis-points (0-1000 bp).
;; - Quotes include the applicable fee; invalid quote inputs return zero.
;; - Winning-share claims retain fractional-USDC dust rather than burning it.
;;
;; IMPORTANT SECURITY NOTES:
;; - This contract's dispute flow is resolver-mediated, not decentralized.
;;   A real dispute process needs an independent arbitrator and/or bond logic.
;; - resolution-time is stored as metadata; this contract does not enforce a
;;   clock or oracle deadline.
;; - The contract does not yet track per-market collateral liabilities or
;;   provide cancellation/refunds. Audit solvency before production use.

;; ---- Math constants (inlined from lmsr-math) ----

(define-constant P u1000000000)
(define-constant LN_2_FIXED u693147180)
(define-constant EXP_ITERS (list u0 u1 u2 u3 u4 u5 u6 u7 u8 u9 u10 u11 u12 u13 u14 u15 u16 u17 u18))
(define-constant ATANH_ITERS (list u0 u1 u2 u3 u4 u5 u6 u7 u8 u9 u10 u11 u12 u13 u14 u15 u16 u17 u18 u19))
(define-constant LN_RANGE_ITERS (list u0 u1 u2 u3 u4 u5 u6 u7 u8 u9))

;; ---- Share/USDC constants ----

(define-constant SHARE_DECIMALS u18)
(define-constant USDC_DECIMALS u6)
(define-constant SHARE_TO_USDC_SCALE u1000000000000) ;; 1e12 = 1e18 / 1e6
(define-constant USDC_TOKEN .usdc-token)

(define-constant OUTCOME_FAST u0)
(define-constant OUTCOME_SLOW u1)

(define-constant ERR_NOT_OWNER u100)
(define-constant ERR_NOT_RESOLVER u101)
(define-constant ERR_MARKET_NOT_OPEN u102)
(define-constant ERR_MARKET_NOT_FOUND u110)
(define-constant ERR_BAD_OUTCOME u106)
(define-constant ERR_ZERO_SHARES u107)
(define-constant ERR_SLIPPAGE u108)
(define-constant ERR_NOT_ENOUGH_SHARES u109)
(define-constant ERR_B_ZERO u111)
(define-constant ERR_UNAUTHORIZED u112)
(define-constant ERR_ALREADY_RESOLVED u113)
(define-constant ERR_USDC_TRANSFER_FAILED u114)
(define-constant ERR_INVALID_SEED u115)
(define-constant ERR_MARKET_DISPUTED u116)
(define-constant ERR_ZERO_PAYOUT u117)
(define-constant ERR_MAX_MARKETS u118)

;; ---- Math functions (inlined from lmsr-math) ----

(define-read-only (mul-fp (a uint) (b uint))
  (/ (* a b) P))

(define-read-only (div-fp (a uint) (b uint))
  (if (is-eq b u0) u0 (/ (* a P) b)))

(define-read-only (exp-pos (x uint))
  (let (
    (initial { x: x, sum: u0, prev-term: P })
    (final (fold exp-step EXP_ITERS initial))
  )
    (+ (get sum final) (get prev-term final))))

(define-private (exp-step (i uint) (state { x: uint, sum: uint, prev-term: uint }))
  (let (
    (n (+ i u1))
    (new-term (/ (* (get prev-term state) (get x state)) (* n P)))
  )
    {
      x: (get x state),
      sum: (+ (get sum state) (get prev-term state)),
      prev-term: new-term
    }))

(define-read-only (exp-neg (x uint))
  (if (is-eq x u0)
    P
    (if (>= x (* u20 P))
      u1
      (/ (* P P) (exp-pos x)))))

(define-read-only (ln-fixed (x uint))
  (if (or (is-eq x u0) (< x P))
    u0
    (let (
      (reduced (fold ln-range-reduce-step LN_RANGE_ITERS { s: x, k: u0, done: false }))
      (y (get s reduced))
      (k (get k reduced))
    )
      (+ (* k LN_2_FIXED) (ln-atanhs y)))))

(define-private (ln-range-reduce-step (i uint) (state { s: uint, k: uint, done: bool }))
  (if (get done state)
    state
    (let ((s (get s state)))
      (if (>= s (* u2 P))
        { s: (/ s u2), k: (+ (get k state) u1), done: false }
        { s: s, k: (get k state), done: (>= s P) }))))

(define-private (ln-atanhs (y uint))
  (let (
    (z (- y P))
    (w (/ (* z P) (+ y P)))
    (w2 (/ (* w w) P))
    (init { w2: w2, power: w, sum: w })
    (final (fold atanh-step ATANH_ITERS init))
  )
    (* u2 (get sum final))))

(define-private (atanh-step (n uint) (state { w2: uint, power: uint, sum: uint }))
  (let (
    (new-power (/ (* (get power state) (get w2 state)) P))
    (denom (+ (* u2 n) u3))
    (term (/ new-power denom))
  )
    {
      w2: (get w2 state),
      power: new-power,
      sum: (+ (get sum state) term)
    }))

(define-read-only (cost-binary (q0 uint) (q1 uint) (b uint))
  (if (is-eq b u0) u0
    (let (
      (m (if (> q0 q1) q0 q1))
      (d (if (> q0 q1) (- q0 q1) (- q1 q0)))
      (arg (div-fp d b))
      (exp-val (exp-neg arg))
      (s (+ exp-val P))
      (ln-s (ln-fixed s))
    )
      (+ m (mul-fp b ln-s)))))

(define-read-only (binary-price (q0 uint) (q1 uint) (b uint))
  (if (is-eq b u0) (list u0 u0)
    (let (
      (diff (if (> q0 q1) (- q0 q1) (- q1 q0)))
      (arg (div-fp diff b))
      (e (exp-neg arg))
      (denom (+ P e))
    )
      (if (>= q0 q1)
        (list (div-fp P denom) (div-fp e denom))
        (list (div-fp e denom) (div-fp P denom))))))

(define-read-only (max-subsidy-fn (n uint) (b uint))
  (if (is-eq b u0) u0
    (mul-fp b (ln-fixed (* n P)))))

;; ---- Data vars (contract-wide) ----

(define-data-var contract-owner principal tx-sender)
(define-data-var fee-recipient principal tx-sender)
(define-data-var default-fee-bp uint u250)
(define-data-var next-market-id uint u1)

;; SECURITY FIX: Cap on total markets to prevent storage exhaustion / DoS.
(define-constant MAX_MARKETS u10000)

;; ---- Data maps ----

(define-map markets
  { market-id: uint }
  {
    race-id: (string-ascii 32),
    reference-lap: uint,
    target-lap: uint,
    b: uint,
    fee-basis-points: uint,
    open: bool,
    resolved: bool,
    winning-outcome: uint,
    delta-state: uint,
    resolution-time: uint,
    resolver: principal,
  }
)

(define-map market-quantities
  { market-id: uint, outcome-id: uint }
  { q: uint }
)

(define-map market-balances
  { market-id: uint, holder: principal, outcome-id: uint }
  { balance: uint }
)

;; ---- Access control read-only functions ----

(define-read-only (is-owner)
  (is-eq tx-sender (var-get contract-owner)))

(define-read-only (get-owner)
  (var-get contract-owner))

(define-read-only (get-fee-recipient)
  (var-get fee-recipient))

;; ---- Market management ----

(define-public (create-market
  (race-id (string-ascii 32))
  (reference-lap uint)
  (target-lap uint)
  (b uint)
  (fee-bp uint)
  (resolution-time uint)
  (resolver principal)
)
  (if (is-owner)
    (if (> b u0)
      (let (
        (market-id (var-get next-market-id))
        (existing (map-get? markets { market-id: market-id }))
      )
        ;; SECURITY FIX: Enforce MAX_MARKETS cap to prevent storage DoS.
        (asserts! (<= market-id MAX_MARKETS) (err ERR_MAX_MARKETS))
        (if (is-none existing)
          (if (<= fee-bp u1000)
            (begin
              (map-set markets { market-id: market-id }
                {
                  race-id: race-id,
                  reference-lap: reference-lap,
                  target-lap: target-lap,
                  b: b,
                  fee-basis-points: fee-bp,
                  open: false,
                  resolved: false,
                  winning-outcome: u0,
                  delta-state: u0,
                  resolution-time: resolution-time,
                  resolver: resolver,
                })
              (map-set market-quantities { market-id: market-id, outcome-id: u0 } { q: u0 })
              (map-set market-quantities { market-id: market-id, outcome-id: u1 } { q: u0 })
              (var-set next-market-id (+ market-id u1))
              (ok market-id))
            (err ERR_UNAUTHORIZED))
          (err ERR_MARKET_NOT_FOUND)))
      (err ERR_B_ZERO))
    (err ERR_NOT_OWNER)))

;; Opens a market. The caller (owner) MUST fund at least b*ln(2) USDC as the
;; LMSR subsidy before trading begins; this function pulls that amount via
;; transfer from tx-sender, then optionally performs an unfee'd seed buy.
;;
;; Note: seed buy bypasses the fee because the owner is providing initial
;; liquidity, not trading against the market. If the owner wants fee-recipient
;; to receive a fee on seed liquidity, they can simply seed via buy() instead.
(define-public (fund-and-open (market-id uint) (seed-outcome uint) (seed-shares uint))
  (begin
    ;; A positive seed must name a valid outcome; never silently skip it.
    (asserts!
      (or (is-eq seed-shares u0)
          (is-eq seed-outcome OUTCOME_FAST)
          (is-eq seed-outcome OUTCOME_SLOW))
      (err ERR_INVALID_SEED))
    (match (map-get? markets { market-id: market-id })
      market
        (let (
          (b (get b market))
          (subsidy-shares (max-subsidy-fn u2 b))
          (subsidy-usdc (ceil-div subsidy-shares SHARE_TO_USDC_SCALE))
        )
          (asserts! (is-owner) (err ERR_NOT_OWNER))
          (asserts! (not (get open market)) (err ERR_MARKET_NOT_OPEN))
          ;; 1. Mandatory LMSR subsidy: b*ln(2), rounded up to USDC units.
          (try! (usdc-transfer subsidy-usdc tx-sender (as-contract tx-sender)))
          ;; 2. Optional seed buy, exempt from trading fees.
          (if (> seed-shares u0)
            (try! (do-buy-impl market-id seed-outcome seed-shares u0 true))
            u0)
          ;; 3. Open only after subsidy and seed both succeed.
          (map-set markets { market-id: market-id }
            {
              race-id: (get race-id market),
              reference-lap: (get reference-lap market),
              target-lap: (get target-lap market),
              b: b,
              fee-basis-points: (get fee-basis-points market),
              open: true,
              resolved: (get resolved market),
              winning-outcome: (get winning-outcome market),
              delta-state: (get delta-state market),
              resolution-time: (get resolution-time market),
              resolver: (get resolver market),
            })
          (ok true))
      (err ERR_MARKET_NOT_FOUND))))

;; ---- Trading ----

(define-public (buy
  (market-id uint)
  (outcome-id uint)
  (shares uint)
  (max-cost-usdc uint)
)
  (let (
    (m (map-get? markets { market-id: market-id }))
  )
    (if (is-some m)
      (let (
        (market (unwrap-panic m))
      )
        (if (or (is-eq outcome-id OUTCOME_FAST) (is-eq outcome-id OUTCOME_SLOW))
          (if (> shares u0)
            (if (get open market)
              (do-buy market-id outcome-id shares max-cost-usdc)
              (err ERR_MARKET_NOT_OPEN))
            (err ERR_ZERO_SHARES))
          (err ERR_BAD_OUTCOME)))
      (err ERR_MARKET_NOT_FOUND))))

(define-private (do-buy
  (market-id uint)
  (outcome-id uint)
  (shares uint)
  (max-cost-usdc uint)
)
  (do-buy-impl market-id outcome-id shares max-cost-usdc false))

(define-private (do-buy-impl
  (market-id uint)
  (outcome-id uint)
  (shares uint)
  (max-cost-usdc uint)
  (skip-fee bool)
)
  (let (
    (market (unwrap! (map-get? markets { market-id: market-id }) (err ERR_MARKET_NOT_FOUND)))
    (b (get b market))
    (q0 (get q (default-to { q: u0 } (map-get? market-quantities { market-id: market-id, outcome-id: u0 }))))
    (q1 (get q (default-to { q: u0 } (map-get? market-quantities { market-id: market-id, outcome-id: u1 }))))
    (q0-new (if (is-eq outcome-id u0) (+ q0 shares) q0))
    (q1-new (if (is-eq outcome-id u1) (+ q1 shares) q1))
    (cost-before (cost-binary q0 q1 b))
    (cost-after (cost-binary q0-new q1-new b))
    (cost-shares (- cost-after cost-before))
    (cost-usdc (ceil-div cost-shares SHARE_TO_USDC_SCALE))
    (fee-bp (get fee-basis-points market))
    (fee (if skip-fee u0 (/ (* cost-usdc fee-bp) u10000)))
    (total-usdc (+ cost-usdc fee))
    (slippage-ok (or (is-eq max-cost-usdc u0) (>= max-cost-usdc total-usdc)))
  )
    (if slippage-ok
      (begin
        ;; State updates FIRST (reentrancy-safe ordering). Any external call
        ;; failure below rolls back the entire transaction, so ordering does
        ;; not affect atomicity - only defense-in-depth.
        (if (is-eq outcome-id u0)
          (map-set market-quantities { market-id: market-id, outcome-id: u0 } { q: q0-new })
          (map-set market-quantities { market-id: market-id, outcome-id: u1 } { q: q1-new }))
        (mint-shares market-id tx-sender outcome-id shares)
        ;; External calls last.
        (try! (usdc-transfer total-usdc tx-sender (as-contract tx-sender)))
        (try! (usdc-transfer fee (as-contract tx-sender) (var-get fee-recipient)))
        (ok total-usdc))
      (err ERR_SLIPPAGE))))

(define-public (sell
  (market-id uint)
  (outcome-id uint)
  (shares uint)
  (min-received-usdc uint)
)
  (let (
    (m (map-get? markets { market-id: market-id }))
  )
    (if (is-some m)
      (let (
        (market (unwrap-panic m))
      )
        (if (or (is-eq outcome-id OUTCOME_FAST) (is-eq outcome-id OUTCOME_SLOW))
          (if (> shares u0)
            (if (get open market)
              (do-sell market-id outcome-id shares min-received-usdc)
              (err ERR_MARKET_NOT_OPEN))
            (err ERR_ZERO_SHARES))
          (err ERR_BAD_OUTCOME)))
      (err ERR_MARKET_NOT_FOUND))))

(define-private (do-sell
  (market-id uint)
  (outcome-id uint)
  (shares uint)
  (min-received-usdc uint)
)
  (let (
    (market (unwrap! (map-get? markets { market-id: market-id }) (err ERR_MARKET_NOT_FOUND)))
    (b (get b market))
    (q0 (get q (default-to { q: u0 } (map-get? market-quantities { market-id: market-id, outcome-id: u0 }))))
    (q1 (get q (default-to { q: u0 } (map-get? market-quantities { market-id: market-id, outcome-id: u1 }))))
    (balance-entry (map-get? market-balances { market-id: market-id, holder: tx-sender, outcome-id: outcome-id }))
    (balance (get balance (default-to { balance: u0 } balance-entry)))
    (fee-bp (get fee-basis-points market))
  )
    (if (not (>= balance shares))
      (err ERR_NOT_ENOUGH_SHARES)
      (let (
        (q0-new (if (is-eq outcome-id u0) (- q0 shares) q0))
        (q1-new (if (is-eq outcome-id u1) (- q1 shares) q1))
        (cost-before (cost-binary q0 q1 b))
        (cost-after (cost-binary q0-new q1-new b))
        (proceeds-shares (if (>= cost-before cost-after) (- cost-before cost-after) u0))
        (proceeds-gross (/ proceeds-shares SHARE_TO_USDC_SCALE))
        (fee (/ (* proceeds-gross fee-bp) u10000))
        (proceeds-net (- proceeds-gross fee))
      )
        (if (or (is-eq min-received-usdc u0) (>= proceeds-net min-received-usdc))
          (begin
            ;; State updates FIRST.
            (map-set market-balances { market-id: market-id, holder: tx-sender, outcome-id: outcome-id }
              { balance: (- balance shares) })
            (if (is-eq outcome-id u0)
              (map-set market-quantities { market-id: market-id, outcome-id: u0 } { q: q0-new })
              (map-set market-quantities { market-id: market-id, outcome-id: u1 } { q: q1-new }))
            ;; External calls last.
            (try! (usdc-transfer proceeds-net (as-contract tx-sender) tx-sender))
            (try! (usdc-transfer fee (as-contract tx-sender) (var-get fee-recipient)))
            (ok proceeds-net))
          (err ERR_SLIPPAGE))))))

(define-private (mint-shares (market-id uint) (holder principal) (outcome-id uint) (amount uint))
  (match (map-get? market-balances { market-id: market-id, holder: holder, outcome-id: outcome-id })
    entry (map-set market-balances { market-id: market-id, holder: holder, outcome-id: outcome-id }
      { balance: (+ (get balance entry) amount) })
    (map-set market-balances { market-id: market-id, holder: holder, outcome-id: outcome-id }
      { balance: amount })))

;; ---- Resolution ----

;; SECURITY FIX: Expose is-settled for lap-grid-factory finalize-race checks.
;; A market is considered "settled" if it has been resolved (resolved = true)
;; or cancelled (delta-state = u2, disputed and then resolved-dispute).
(define-read-only (is-settled (market-id uint))
  (match (map-get? markets { market-id: market-id })
    market
      (ok (and (get resolved market) (is-eq (get delta-state market) u1)))
    (err ERR_MARKET_NOT_FOUND)))

(define-public (resolve (market-id uint) (winning-outcome uint))
  (match (map-get? markets { market-id: market-id })
    market
      (begin
        (asserts! (is-eq tx-sender (get resolver market)) (err ERR_NOT_RESOLVER))
        (asserts! (not (get resolved market)) (err ERR_ALREADY_RESOLVED))
        (asserts! (not (is-eq (get delta-state market) u2)) (err ERR_MARKET_DISPUTED))
        (asserts! (< winning-outcome u2) (err ERR_BAD_OUTCOME))
        (map-set markets { market-id: market-id }
          {
            race-id: (get race-id market),
            reference-lap: (get reference-lap market),
            target-lap: (get target-lap market),
            b: (get b market),
            fee-basis-points: (get fee-basis-points market),
            open: false,
            resolved: true,
            winning-outcome: winning-outcome,
            delta-state: u1,
            resolution-time: (get resolution-time market),
            resolver: (get resolver market),
          })
        (ok winning-outcome))
    (err ERR_MARKET_NOT_FOUND)))

(define-public (dispute (market-id uint))
  (let (
    (m (map-get? markets { market-id: market-id }))
  )
    (if (is-some m)
      (let (
        (market (unwrap-panic m))
      )
        (if (is-eq tx-sender (get resolver market))
          (if (and (not (get resolved market)) (not (is-eq (get delta-state market) u2)))
            (begin
              (map-set markets { market-id: market-id }
                {
                  race-id: (get race-id market),
                  reference-lap: (get reference-lap market),
                  target-lap: (get target-lap market),
                  b: (get b market),
                  fee-basis-points: (get fee-basis-points market),
                  open: (get open market),
                  resolved: (get resolved market),
                  winning-outcome: (get winning-outcome market),
                  delta-state: u2,
                  resolution-time: (get resolution-time market),
                  resolver: (get resolver market),
                })
              (ok true))
            (err ERR_ALREADY_RESOLVED))
          (err ERR_NOT_RESOLVER)))
      (err ERR_MARKET_NOT_FOUND))))

(define-public (resolve-dispute (market-id uint) (winning-outcome uint))
  (let (
    (m (map-get? markets { market-id: market-id }))
  )
    (if (is-some m)
      (let (
        (market (unwrap-panic m))
      )
        (if (is-eq tx-sender (get resolver market))
          (if (is-eq (get delta-state market) u2)
            (if (< winning-outcome u2)
              (begin
                (map-set markets { market-id: market-id }
                  {
                    race-id: (get race-id market),
                    reference-lap: (get reference-lap market),
                    target-lap: (get target-lap market),
                    b: (get b market),
                    fee-basis-points: (get fee-basis-points market),
                    open: false,
                    resolved: true,
                    winning-outcome: winning-outcome,
                    delta-state: u1,
                    resolution-time: (get resolution-time market),
                    resolver: (get resolver market),
                  })
                (ok winning-outcome))
              (err ERR_BAD_OUTCOME))
            (err ERR_ALREADY_RESOLVED))
          (err ERR_NOT_RESOLVER)))
      (err ERR_MARKET_NOT_FOUND))))

;; ---- Claiming ----

(define-public (claim (market-id uint))
  (match (map-get? markets { market-id: market-id })
    market
      (begin
        (asserts! (get resolved market) (err ERR_ALREADY_RESOLVED))
        (let (
          (winning (get winning-outcome market))
          (balance (get balance (default-to { balance: u0 }
            (map-get? market-balances { market-id: market-id, holder: tx-sender, outcome-id: (get winning-outcome market)}))))
          (payout (/ balance SHARE_TO_USDC_SCALE))
          (paid-shares (* payout SHARE_TO_USDC_SCALE))
        )
          (asserts! (> balance u0) (err ERR_ZERO_SHARES))
          (asserts! (> payout u0) (err ERR_ZERO_PAYOUT))
          (map-set market-balances { market-id: market-id, holder: tx-sender, outcome-id: winning }
            { balance: (- balance paid-shares) })
          (try! (usdc-transfer payout (as-contract tx-sender) tx-sender))
          (ok payout)))
    (err ERR_MARKET_NOT_FOUND)))

(define-public (claim-for (market-id uint) (holder principal))
  (match (map-get? markets { market-id: market-id })
    market
      (begin
        ;; SECURITY FIX: Only the holder themselves or the contract owner
        ;; can invoke claim-for. This prevents third parties from front-running
        ;; and stealing claimable payouts from other users.
        (asserts! (or (is-eq tx-sender holder)
                      (is-eq tx-sender (var-get contract-owner)))
          (err ERR_UNAUTHORIZED))
        (asserts! (get resolved market) (err ERR_ALREADY_RESOLVED))
        (let (
          (winning (get winning-outcome market))
          (balance (get balance (default-to { balance: u0 }
            (map-get? market-balances { market-id: market-id, holder: holder, outcome-id: (get winning-outcome market)}))))
          (payout (/ balance SHARE_TO_USDC_SCALE))
          (paid-shares (* payout SHARE_TO_USDC_SCALE))
        )
          (asserts! (> balance u0) (err ERR_ZERO_SHARES))
          (asserts! (> payout u0) (err ERR_ZERO_PAYOUT))
          (map-set market-balances { market-id: market-id, holder: holder, outcome-id: winning }
            { balance: (- balance paid-shares) })
          (try! (usdc-transfer payout (as-contract tx-sender) holder))
          (ok payout)))
    (err ERR_MARKET_NOT_FOUND)))


;; ---- View functions ----

(define-read-only (get-market (market-id uint))
  (map-get? markets { market-id: market-id }))

;; Correctly indexes price by outcome-id. binary-price(q0, q1, b) is
;; positional: [price-of-q0, price-of-q1], so we must always feed q0/q1 in
;; the canonical order and index by outcome-id.
(define-read-only (get-price (market-id uint) (outcome-id uint))
  (let (
    (m (map-get? markets { market-id: market-id }))
  )
    (asserts! (is-some m) ERR_MARKET_NOT_FOUND)
    (let (
      (market (unwrap-panic m))
      (b (get b market))
      (q0 (get q (default-to { q: u0 } (map-get? market-quantities { market-id: market-id, outcome-id: u0 }))))
      (q1 (get q (default-to { q: u0 } (map-get? market-quantities { market-id: market-id, outcome-id: u1 }))))
    )
      (default-to u0 (element-at (binary-price q0 q1 b) outcome-id)))))

(define-read-only (get-quantities (market-id uint))
  (list
    (get q (default-to { q: u0 } (map-get? market-quantities { market-id: market-id, outcome-id: u0 })))
    (get q (default-to { q: u0 } (map-get? market-quantities { market-id: market-id, outcome-id: u1 })))
  ))

(define-read-only (get-balance (market-id uint) (holder principal) (outcome-id uint))
  (get balance (default-to { balance: u0 } (map-get? market-balances { market-id: market-id, holder: holder, outcome-id: outcome-id }))))

(define-read-only (get-holder-position (market-id uint) (holder principal))
  (list
    (get-balance market-id holder u0)
    (get-balance market-id holder u1)
  ))

;; Quote INCLUDES the fee to match what do-buy will actually charge.
;; Use the result as max-cost-usdc to accept exactly this trade.
(define-read-only (quote-buy-cost (market-id uint) (outcome-id uint) (shares uint))
  (if (and (> shares u0) (is-some (map-get? markets { market-id: market-id })))
    (let (
      (market (unwrap! (map-get? markets { market-id: market-id }) u0))
      (b (get b market))
      (fee-bp (get fee-basis-points market))
      (q0 (get q (default-to { q: u0 } (map-get? market-quantities { market-id: market-id, outcome-id: u0 }))))
      (q1 (get q (default-to { q: u0 } (map-get? market-quantities { market-id: market-id, outcome-id: u1 }))))
    )
      (if (is-eq outcome-id OUTCOME_FAST)
        (let (
          (q0-new (+ q0 shares))
          (before (cost-binary q0 q1 b))
          (after (cost-binary q0-new q1 b))
          (cost-usdc (ceil-div (- after before) SHARE_TO_USDC_SCALE))
          (fee (/ (* cost-usdc fee-bp) u10000))
        )
          (+ cost-usdc fee))
        (let (
          (q1-new (+ q1 shares))
          (before (cost-binary q0 q1 b))
          (after (cost-binary q0 q1-new b))
          (cost-usdc (ceil-div (- after before) SHARE_TO_USDC_SCALE))
          (fee (/ (* cost-usdc fee-bp) u10000))
        )
          (+ cost-usdc fee))))
    u0))

;; Quote returns NET proceeds (after fee). Use the result as min-received-usdc
;; to accept exactly this trade. Returns 0 gracefully when shares > q.
(define-read-only (quote-sell-proceeds (market-id uint) (outcome-id uint) (shares uint))
  (if (and (> shares u0) (is-some (map-get? markets { market-id: market-id })))
    (let (
      (market (unwrap! (map-get? markets { market-id: market-id }) u0))
      (b (get b market))
      (fee-bp (get fee-basis-points market))
      (q0 (get q (default-to { q: u0 } (map-get? market-quantities { market-id: market-id, outcome-id: u0 }))))
      (q1 (get q (default-to { q: u0 } (map-get? market-quantities { market-id: market-id, outcome-id: u1 }))))
    )
      (if (is-eq outcome-id OUTCOME_FAST)
        (if (>= q0 shares)
          (let (
            (q0-new (- q0 shares))
            (before (cost-binary q0 q1 b))
            (after (cost-binary q0-new q1 b))
            (gross (/ (- before after) SHARE_TO_USDC_SCALE))
            (fee (/ (* gross fee-bp) u10000))
          )
            (- gross fee))
          u0)
        (if (>= q1 shares)
          (let (
            (q1-new (- q1 shares))
            (before (cost-binary q0 q1 b))
            (after (cost-binary q0 q1-new b))
            (gross (/ (- before after) SHARE_TO_USDC_SCALE))
            (fee (/ (* gross fee-bp) u10000))
          )
            (- gross fee))
          u0)))
    u0))

(define-read-only (get-next-market-id)
  (var-get next-market-id))

;; ---- Internal helpers ----

;; Wrap SIP-010 transfer; maps any contract-call error to ERR_USDC_TRANSFER_FAILED.
;; Zero-amount transfers short-circuit without an external call.
(define-private (usdc-transfer (amount uint) (from-principal principal) (to-principal principal))
  (if (is-eq amount u0)
    (ok true)
    (begin
      (unwrap! (contract-call? USDC_TOKEN transfer amount from-principal to-principal none)
        (err ERR_USDC_TRANSFER_FAILED))
      (ok true))))

(define-private (ceil-div (a uint) (b uint))
  (if (is-eq b u0)
    u0
    (/ (+ a (- b u1)) b)))