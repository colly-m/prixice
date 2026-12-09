;; SPDX-License-Identifier: MIT
;; first-lap-market.clar - First Lap binary prediction markets on Stacks
;;
;; Four scenarios, all binary FASTER/SLOWER:
;; 1. Driver vs Qualifying Lap      - Lap 1 vs driver's qualifying time
;; 2. Driver vs Formation Benchmark - Lap 1 vs pre-race benchmark
;; 3. Driver vs Field Average       - Lap 1 vs field average Lap 1
;; 4. Driver vs Rival               - Lap 1 vs specified rival's Lap 1
;;
;; Uses LMSR AMM (same math as lmsr.clar) with scenario-specific resolution
;; via OracleAdapter.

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

;; Scenario types
(define-constant SCENARIO_QUALIFYING u1)     ;; Driver vs Qualifying
(define-constant SCENARIO_FORMATION u2)      ;; Driver vs Formation Benchmark
(define-constant SCENARIO_FIELD u3)          ;; Driver vs Field Average
(define-constant SCENARIO_RIVAL u4)          ;; Driver vs Rival

;; ---- Errors ----

(define-constant ERR-NOT-OWNER u100)
(define-constant ERR-NOT-RESOLVER u101)
(define-constant ERR-MARKET-NOT-OPEN u102)
(define-constant ERR-MARKET-NOT-FOUND u110)
(define-constant ERR-BAD-OUTCOME u106)
(define-constant ERR-ZERO-SHARES u107)
(define-constant ERR-SLIPPAGE u108)
(define-constant ERR-NOT-ENOUGH-SHARES u109)
(define-constant ERR-B-ZERO u111)
(define-constant ERR-UNAUTHORIZED u112)
(define-constant ERR-ALREADY-RESOLVED u113)
(define-constant ERR-USDC-TRANSFER-FAILED u114)
(define-constant ERR-INVALID-SEED u115)
(define-constant ERR-MARKET-DISPUTED u116)
(define-constant ERR-ZERO-PAYOUT u117)
(define-constant ERR-MAX-MARKETS u118)
(define-constant ERR-INVALID-SCENARIO u119)
(define-constant ERR-ORACLE-ERROR u120)

;; ---- Internal helpers (defined early for use in other functions) ----

(define-private (ceil-div (a uint) (b uint))
  (if (is-eq b u0)
    u0
    (/ (+ a (- b u1)) b)))

(define-private (usdc-transfer (amount uint) (from-principal principal) (to-principal principal))
  (if (is-eq amount u0)
    (ok true)
    (begin
      (unwrap! (contract-call? USDC_TOKEN transfer amount from-principal to-principal none)
        (err ERR-USDC-TRANSFER-FAILED))
      (ok true))))

;; ---- Oracle Adapter reference ----

(define-constant ORACLE_ADAPTER .oracle-adapter)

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

;; ---- Data vars ----

(define-data-var contract-owner principal tx-sender)
(define-data-var fee-recipient principal tx-sender)
(define-data-var default-fee-bp uint u250)
(define-data-var next-market-id uint u1)
(define-data-var oracle-adapter principal ORACLE_ADAPTER)

;; Security: cap on total markets
(define-constant MAX-MARKETS u10000)

;; ---- Data maps ----

(define-map markets
  { market-id: uint }
  {
    race-id: (string-ascii 32),
    driver-hash: (buff 32),
    driver-code: (string-ascii 8),
    scenario: uint,           ;; 1=Qualifying, 2=Formation, 3=Field, 4=Rival
    b: uint,
    fee-basis-points: uint,
    open: bool,
    resolved: bool,
    winning-outcome: uint,
    delta-state: uint,        ;; 0=active, 1=resolved, 2=disputed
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

;; ---- Access control ----

(define-read-only (is-owner)
  (is-eq tx-sender (var-get contract-owner)))

(define-read-only (get-owner)
  (var-get contract-owner))

(define-read-only (get-fee-recipient)
  (var-get fee-recipient))

(define-read-only (get-oracle-adapter)
  (var-get oracle-adapter))

;; ---- Market management ----

(define-public (set-oracle-adapter (new-adapter principal))
  (begin
    (asserts! (is-owner) (err ERR-NOT-OWNER))
    (var-set oracle-adapter new-adapter)
    (ok true)))

(define-public (create-market
  (race-id (string-ascii 32))
  (driver-hash (buff 32))
  (driver-code (string-ascii 8))
  (scenario uint)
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
        (asserts! (<= market-id MAX-MARKETS) (err ERR-MAX-MARKETS))
        (asserts! (or (is-eq scenario SCENARIO_QUALIFYING)
                      (is-eq scenario SCENARIO_FORMATION)
                      (is-eq scenario SCENARIO_FIELD)
                      (is-eq scenario SCENARIO_RIVAL))
                  (err ERR-INVALID-SCENARIO))
        (if (is-none existing)
          (if (<= fee-bp u1000)
            (begin
              (map-set markets { market-id: market-id }
                {
                  race-id: race-id,
                  driver-hash: driver-hash,
                  driver-code: driver-code,
                  scenario: scenario,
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
            (err ERR-UNAUTHORIZED))
          (err ERR-MARKET-NOT-FOUND)))
      (err ERR-B-ZERO))
    (err ERR-NOT-OWNER)))

;; Opens a market. Caller (owner) MUST fund b*ln(2) USDC as LMSR subsidy.
(define-public (fund-and-open (market-id uint) (seed-outcome uint) (seed-shares uint))
  (begin
    (asserts!
      (or (is-eq seed-shares u0)
          (is-eq seed-outcome OUTCOME_FAST)
          (is-eq seed-outcome OUTCOME_SLOW))
      (err ERR-INVALID-SEED))
    (match (map-get? markets { market-id: market-id })
      market
        (let (
          (b (get b market))
          (subsidy-shares (max-subsidy-fn u2 b))
          (subsidy-usdc (ceil-div subsidy-shares SHARE_TO_USDC_SCALE))
        )
          (asserts! (is-owner) (err ERR-NOT-OWNER))
          (asserts! (not (get open market)) (err ERR-MARKET-NOT-OPEN))
          (try! (usdc-transfer subsidy-usdc tx-sender (as-contract tx-sender)))
          (if (> seed-shares u0)
            (try! (do-buy-impl market-id seed-outcome seed-shares u0 true))
            u0)
          (map-set markets { market-id: market-id }
            {
              race-id: (get race-id market),
              driver-hash: (get driver-hash market),
              driver-code: (get driver-code market),
              scenario: (get scenario market),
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
      (err ERR-MARKET-NOT-FOUND))))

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
              (err ERR-MARKET-NOT-OPEN))
            (err ERR-ZERO-SHARES))
          (err ERR-BAD-OUTCOME)))
      (err ERR-MARKET-NOT-FOUND))))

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
    (market (unwrap! (map-get? markets { market-id: market-id }) (err ERR-MARKET-NOT-FOUND)))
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
        (if (is-eq outcome-id u0)
          (map-set market-quantities { market-id: market-id, outcome-id: u0 } { q: q0-new })
          (map-set market-quantities { market-id: market-id, outcome-id: u1 } { q: q1-new }))
        (mint-shares market-id tx-sender outcome-id shares)
        (try! (usdc-transfer total-usdc tx-sender (as-contract tx-sender)))
        (try! (usdc-transfer fee (as-contract tx-sender) (var-get fee-recipient)))
        (ok total-usdc))
      (err ERR-SLIPPAGE))))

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
              (err ERR-MARKET-NOT-OPEN))
            (err ERR-ZERO-SHARES))
          (err ERR-BAD-OUTCOME)))
      (err ERR-MARKET-NOT-FOUND))))

(define-private (do-sell
  (market-id uint)
  (outcome-id uint)
  (shares uint)
  (min-received-usdc uint)
)
  (let (
    (market (unwrap! (map-get? markets { market-id: market-id }) (err ERR-MARKET-NOT-FOUND)))
    (b (get b market))
    (q0 (get q (default-to { q: u0 } (map-get? market-quantities { market-id: market-id, outcome-id: u0 }))))
    (q1 (get q (default-to { q: u0 } (map-get? market-quantities { market-id: market-id, outcome-id: u1 }))))
    (balance-entry (map-get? market-balances { market-id: market-id, holder: tx-sender, outcome-id: outcome-id }))
    (balance (get balance (default-to { balance: u0 } balance-entry)))
    (fee-bp (get fee-basis-points market))
  )
    (if (not (>= balance shares))
      (err ERR-NOT-ENOUGH-SHARES)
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
            (map-set market-balances { market-id: market-id, holder: tx-sender, outcome-id: outcome-id }
              { balance: (- balance shares) })
            (if (is-eq outcome-id u0)
              (map-set market-quantities { market-id: market-id, outcome-id: u0 } { q: q0-new })
              (map-set market-quantities { market-id: market-id, outcome-id: u1 } { q: q1-new }))
            (try! (usdc-transfer proceeds-net (as-contract tx-sender) tx-sender))
            (try! (usdc-transfer fee (as-contract tx-sender) (var-get fee-recipient)))
            (ok proceeds-net))
          (err ERR-SLIPPAGE))))))

(define-private (mint-shares (market-id uint) (holder principal) (outcome-id uint) (amount uint))
  (match (map-get? market-balances { market-id: market-id, holder: holder, outcome-id: outcome-id })
    entry (map-set market-balances { market-id: market-id, holder: holder, outcome-id: outcome-id }
      { balance: (+ (get balance entry) amount) })
    (map-set market-balances { market-id: market-id, holder: holder, outcome-id: outcome-id }
      { balance: amount })))

;; ---- Resolution ----

(define-read-only (is-settled (market-id uint))
  (match (map-get? markets { market-id: market-id })
    market
      (ok (and (get resolved market) (is-eq (get delta-state market) u1)))
    (err ERR-MARKET-NOT-FOUND)))

(define-public (resolve (market-id uint))
  (match (map-get? markets { market-id: market-id })
    market
      (begin
        (asserts! (is-eq tx-sender (get resolver market)) (err ERR-NOT-RESOLVER))
        (asserts! (not (get resolved market)) (err ERR-ALREADY-RESOLVED))
        (asserts! (not (is-eq (get delta-state market) u2)) (err ERR-MARKET-DISPUTED))
        
        ;; Call OracleAdapter based on scenario
        (let (
          (race-id (get race-id market))
          (driver-hash (get driver-hash market))
          (scenario (get scenario market))
          (is-faster false)
        )
          (match scenario
            SCENARIO_QUALIFYING
              (match (contract-call? ORACLE_ADAPTER resolve-driver-vs-qualifying race-id driver-hash)
                result (set is-faster result)
                (err ERR-ORACLE-ERROR))
            SCENARIO_FORMATION
              (match (contract-call? ORACLE_ADAPTER resolve-driver-vs-formation race-id driver-hash)
                result (set is-faster result)
                (err ERR-ORACLE-ERROR))
            SCENARIO_FIELD
              (match (contract-call? ORACLE_ADAPTER resolve-driver-vs-field race-id driver-hash)
                result (set is-faster result)
                (err ERR-ORACLE-ERROR))
            SCENARIO_RIVAL
              (match (contract-call? ORACLE_ADAPTER resolve-driver-vs-rival race-id driver-hash)
                result (set is-faster result)
                (err ERR-ORACLE-ERROR))
            (err ERR-INVALID-SCENARIO)
          )
          (let (
            (winning-outcome (if is-faster OUTCOME_FAST OUTCOME_SLOW))
          )
            (map-set markets { market-id: market-id }
              {
                race-id: (get race-id market),
                driver-hash: (get driver-hash market),
                driver-code: (get driver-code market),
                scenario: (get scenario market),
                b: (get b market),
                fee-basis-points: (get fee-basis-points market),
                open: false,
                resolved: true,
                winning-outcome: winning-outcome,
                delta-state: u1,
                resolution-time: (get resolution-time market),
                resolver: (get resolver market),
              })
            (ok winning-outcome)))
      (err ERR-MARKET-NOT-FOUND)))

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
                  driver-hash: (get driver-hash market),
                  driver-code: (get driver-code market),
                  scenario: (get scenario market),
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
            (err ERR-ALREADY-RESOLVED))
          (err ERR-NOT-RESOLVER)))
      (err ERR-MARKET-NOT-FOUND))))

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
                    driver-hash: (get driver-hash market),
                    driver-code: (get driver-code market),
                    scenario: (get scenario market),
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
              (err ERR-BAD-OUTCOME))
            (err ERR-ALREADY-RESOLVED))
          (err ERR-NOT-RESOLVER)))
      (err ERR-MARKET-NOT-FOUND))))

;; ---- Claiming ----

(define-public (claim (market-id uint))
  (match (map-get? markets { market-id: market-id })
    market
      (begin
        (asserts! (get resolved market) (err ERR-ALREADY-RESOLVED))
        (let (
          (winning (get winning-outcome market))
          (balance (get balance (default-to { balance: u0 }
            (map-get? market-balances { market-id: market-id, holder: tx-sender, outcome-id: (get winning-outcome market)}))))
          (payout (/ balance SHARE_TO_USDC_SCALE))
          (paid-shares (* payout SHARE_TO_USDC_SCALE))
        )
          (asserts! (> balance u0) (err ERR-ZERO-SHARES))
          (asserts! (> payout u0) (err ERR-ZERO-PAYOUT))
          (map-set market-balances { market-id: market-id, holder: tx-sender, outcome-id: winning }
            { balance: (- balance paid-shares) })
          (try! (usdc-transfer payout (as-contract tx-sender) tx-sender))
          (ok payout)))
    (err ERR-MARKET-NOT-FOUND)))

(define-public (claim-for (market-id uint) (holder principal))
  (match (map-get? markets { market-id: market-id })
    market
      (begin
        (asserts! (or (is-eq tx-sender holder)
                      (is-eq tx-sender (var-get contract-owner)))
          (err ERR-UNAUTHORIZED))
        (asserts! (get resolved market) (err ERR-ALREADY-RESOLVED))
        (let (
          (winning (get winning-outcome market))
          (balance (get balance (default-to { balance: u0 }
            (map-get? market-balances { market-id: market-id, holder: holder, outcome-id: (get winning-outcome market)}))))
          (payout (/ balance SHARE_TO_USDC_SCALE))
          (paid-shares (* payout SHARE_TO_USDC_SCALE))
        )
          (asserts! (> balance u0) (err ERR-ZERO-SHARES))
          (asserts! (> payout u0) (err ERR-ZERO-PAYOUT))
          (map-set market-balances { market-id: market-id, holder: holder, outcome-id: winning }
            { balance: (- balance paid-shares) })
          (try! (usdc-transfer payout (as-contract tx-sender) holder))
          (ok payout)))
    (err ERR-MARKET-NOT-FOUND)))

;; ---- View functions ----

(define-read-only (get-market (market-id uint))
  (map-get? markets { market-id: market-id }))

(define-read-only (get-price (market-id uint) (outcome-id uint))
  (let (
    (m (map-get? markets { market-id: market-id }))
  )
    (asserts! (is-some m) ERR-MARKET-NOT-FOUND)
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

(define-read-only (get-markets-by-race (race-id (string-ascii 32)))
  ;; Note: In Clarity we can't easily filter maps. This would need an index map.
  ;; For now, return empty list - frontend should query by known market IDs.
  (list))
)