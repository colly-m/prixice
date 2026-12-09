;; SPDX-License-Identifier: MIT
;; lap-grid-factory.clar
;; Factory that creates the N-1 Delta markets for an N-lap F1 race, as ONE atomic unit.
;;
;; For an N-lap race it creates a market for each lap transition:
;; lap 1->2, 2->3, ..., (N-1)->N.
;;
;; ---------------------------------------------------------------------------
;; GUARANTEES
;;
;;  1. ATOMIC CREATION. create-race-markets either creates all N-1 markets and
;;     records the race, or fails with an error and leaves NO trace: Clarity
;;     rolls back every state change in the transaction (including the .lmsr
;;     markets already created earlier in the same call) whenever a public
;;     function returns (err ...). The previous version swallowed per-market
;;     failures and still recorded the race with whatever subset succeeded.
;;
;;  2. EXPLICIT FAILURE. If .lmsr rejects market creation for any lap, the
;;     factory returns an error that encodes WHICH lap and WHY:
;;         err value = ERR_CREATION_FAILED_BASE + (lap * 1000) + lmsr-error
;;     where `lap` is the reference lap of the failing transition (lap->lap+1)
;;     and lmsr-error is .lmsr's own error code (clamped to 999). Use
;;     decode-creation-error to unpack it. (Events are discarded when a
;;     transaction aborts, so the error value is the only channel.)
;;
;;  3. VALIDATED INPUTS. Lap count must be within [MIN_LAPS, MAX_LAPS]; config
;;     values (b, fee, resolution time) must be within the rails below. They are
;;     checked in set-defaults AND again at race creation, because the initial
;;     data-var values never pass through set-defaults.
;;
;; ---------------------------------------------------------------------------
;; WHAT finalize-race MEANS
;;
;;  finalize-race is the factory's CLOSE-OUT of a race's market set. It is NOT
;;  a resolution step and moves no funds. It succeeds only when EVERY market
;;  created for the race has reached a terminal state in .lmsr:
;;      RESOLVED   (outcome settled, claims open), or
;;      CANCELLED  (e.g. red flag / <75% laps; stakers refunded).
;;  Non-terminal states (CREATED, OPEN, CLOSED, POSTPONED, RESOLVING, DISPUTE)
;;  block it. Effects: sets finalized = true, irreversible, emits an event.
;;  Calling it twice is an error.
;;
;;  NAME COLLISION WARNING: oracle-adapter.clar also has a finalize-race. That
;;  one means "all lap DATA is in; safe to resolve markets against it" and is a
;;  PREREQUISITE of resolution. This one is the opposite end of the lifecycle:
;;  it happens AFTER resolution. Consider renaming one (e.g. close-race here).
;;
;; ---------------------------------------------------------------------------
;; WHAT THIS FILE REQUIRES OF .lmsr (checked against the real lmsr.clar)
;;
;;   (create-market race-id ref-lap tgt-lap b fee-bp resolution-time resolver)
;;        -> (response uint uint)   ;; MATCHES the real contract
;;   (is-settled market-id)
;;        -> (response bool uint)   ;; MISSING from the real contract: this file
;;                                  ;; will not deploy until it is added
;;
;;  Add this to lmsr.clar (resolved is its only terminal state today; it has no
;;  cancel path, so a cancelled race could never be finalized):
;;      (define-read-only (is-settled (market-id uint))
;;        (match (map-get? markets { market-id: market-id })
;;          market (ok (get resolved market))
;;          (err ERR_MARKET_NOT_FOUND)))
;;  Only market-settled? below depends on it.

;; ---- Errors ----
(define-constant ERR_NOT_OWNER u100)
(define-constant ERR_INVALID_LAPS u101)
(define-constant ERR_RACE_EXISTS u102)
(define-constant ERR_INVALID_RACE_ID u103)
(define-constant ERR_INVALID_B u104)
(define-constant ERR_INVALID_FEE u105)
(define-constant ERR_INVALID_RESOLUTION_TIME u106)
(define-constant ERR_RACE_NOT_FOUND u110)
(define-constant ERR_ALREADY_FINALIZED u111)
(define-constant ERR_RACE_NOT_SETTLED u112)
;; u113 retired (was ERR_MARKET_CREATED, never returned)
(define-constant ERR_MARKET_COUNT_MISMATCH u115)
(define-constant ERR_CREATION_FAILED_BASE u1000000)
(define-constant LMSR_CONTRACT .lmsr)

;; ---- Supported ranges ----
(define-constant ALL_INDICES
  (list u1 u2 u3 u4 u5 u6 u7 u8 u9 u10 u11 u12 u13 u14 u15 u16 u17 u18 u19 u20 u21 u22 u23 u24 u25 u26 u27 u28 u29 u30 u31 u32 u33 u34 u35 u36 u37 u38 u39 u40 u41 u42 u43 u44 u45 u46 u47 u48 u49 u50 u51 u52 u53 u54 u55 u56 u57 u58 u59 u60 u61 u62 u63 u64 u65 u66 u67 u68 u69 u70 u71 u72 u73 u74 u75 u76 u77))

(define-constant MIN_LAPS u2)
;; Derived from the index list so the bound can never drift from the list size.
;; 77 transitions -> 78 laps. To support more laps, grow ALL_INDICES and the
;; (list 77 uint) types below together.
(define-constant MAX_LAPS (+ (len ALL_INDICES) u1))

;; Config rails. PLACEHOLDERS: tune to your economics.
;; UNITS: b is in lmsr.clar's share units, 18 decimals (1 share = 1e18), the same
;; units as the quantities q. MIN_B = 0.01 share, MAX_B = 1000 shares. (An earlier
;; draft assumed the 1e9 units of lmsr-math.clar and rejected every sane b.)
;; Subsidy per market is roughly 0.69 * b, so MAX_B is also a typo guard on
;; capital committed. Resolution time is passed through to .lmsr, which currently
;; stores it but never enforces it.
(define-constant MAX_FEE_BP u1000)
(define-constant MIN_B u10000000000000000)
(define-constant MAX_B u1000000000000000000000)
(define-constant MAX_RESOLUTION_TIME u31536000)

(define-data-var contract-owner principal tx-sender)
(define-data-var default-b uint u100000000000000000000) ;; 100 shares
(define-data-var default-fee-bp uint u250)
(define-data-var default-resolution-time uint u172800)
(define-data-var resolver principal tx-sender)

;; Config is snapshotted per race so later set-defaults calls never rewrite history.
(define-map races
  { race-id: (string-ascii 32) }
  { total-laps: uint,
    market-ids: (list 77 uint),
    b: uint,
    fee-bp: uint,
    resolution-time: uint,
    resolver: principal,
    finalized: bool }
)

(define-map market-registry
  { market-id: uint }
  { race-id: (string-ascii 32), reference-lap: uint, target-lap: uint }
)

(define-read-only (is-owner)
  (is-eq tx-sender (var-get contract-owner))
)

(define-read-only (get-default-b) (var-get default-b))
(define-read-only (get-default-fee-bp) (var-get default-fee-bp))
(define-read-only (get-default-resolution-time) (var-get default-resolution-time))
(define-read-only (get-resolver) (var-get resolver))

(define-read-only (get-supported-lap-range)
  { min: MIN_LAPS, max: MAX_LAPS }
)

;; ---- Config validation ----

(define-private (validate-config (b uint) (fee-bp uint) (resolution-time uint))
  (if (or (< b MIN_B) (> b MAX_B))
    (err ERR_INVALID_B)
    (if (> fee-bp MAX_FEE_BP)
      (err ERR_INVALID_FEE)
      (if (or (is-eq resolution-time u0) (> resolution-time MAX_RESOLUTION_TIME))
        (err ERR_INVALID_RESOLUTION_TIME)
        (ok true)
      )
    )
  )
)

(define-public (set-defaults (b uint) (fee-bp uint) (resolution-time uint))
  (begin
    (asserts! (is-owner) (err ERR_NOT_OWNER))
    (try! (validate-config b fee-bp resolution-time))
    (var-set default-b b)
    (var-set default-fee-bp fee-bp)
    (var-set default-resolution-time resolution-time)
    (ok true)
  )
)

(define-public (set-resolver (new-resolver principal))
  (begin
    (asserts! (is-owner) (err ERR_NOT_OWNER))
    (var-set resolver new-resolver)
    (ok true)
  )
)

;; ---- Atomic race creation ----

(define-private (encode-creation-error (lap uint) (cause uint))
  (+ ERR_CREATION_FAILED_BASE (* lap u1000) (if (< cause u1000) cause u999))
)

;; Unpacks the error returned by create-race-markets when .lmsr rejects a market.
(define-read-only (decode-creation-error (code uint))
  (if (>= code ERR_CREATION_FAILED_BASE)
    (some {
      reference-lap: (/ (- code ERR_CREATION_FAILED_BASE) u1000),
      lmsr-error: (mod (- code ERR_CREATION_FAILED_BASE) u1000)
    })
    none
  )
)

;; Fold step. `failure` stays u0 while all is well. After the first failure every
;; remaining step is a no-op, so the fold ends with the FIRST failure recorded
;; and the caller aborts the whole transaction.
(define-private (create-one-market
    (i uint)
    (state { ids: (list 77 uint), race-id: (string-ascii 32), last: uint, failure: uint }))
  (if (or (> (get failure state) u0) (> i (get last state)))
    state
    (match (contract-call? LMSR_CONTRACT create-market
              (get race-id state) i (+ i u1)
              (var-get default-b) (var-get default-fee-bp)
              (var-get default-resolution-time) (var-get resolver))
      market-id
        (begin
          (map-set market-registry { market-id: market-id }
            { race-id: (get race-id state), reference-lap: i, target-lap: (+ i u1) })
          ;; Cannot fail: total-laps <= MAX_LAPS caps the list at 77 entries.
          (merge state { ids: (unwrap-panic (as-max-len? (append (get ids state) market-id) u77)) }))
      cause
        (merge state { failure: (encode-creation-error i cause) })
    )
  )
)

(define-public (create-race-markets (race-id (string-ascii 32)) (total-laps uint))
  (begin
    (asserts! (is-owner) (err ERR_NOT_OWNER))
    (asserts! (> (len race-id) u0) (err ERR_INVALID_RACE_ID))
    (asserts! (and (>= total-laps MIN_LAPS) (<= total-laps MAX_LAPS)) (err ERR_INVALID_LAPS))
    (asserts! (is-none (map-get? races { race-id: race-id })) (err ERR_RACE_EXISTS))
    (try! (validate-config (var-get default-b) (var-get default-fee-bp) (var-get default-resolution-time)))
    (let (
      (expected (- total-laps u1))
      (result (fold create-one-market ALL_INDICES
                { ids: (list), race-id: race-id, last: expected, failure: u0 }))
    )
      ;; Any .lmsr failure aborts the whole transaction: nothing is kept.
      (asserts! (is-eq (get failure result) u0) (err (get failure result)))
      ;; Invariant: exactly N-1 markets. Defensive; guards future edits to the fold.
      (asserts! (is-eq (len (get ids result)) expected) (err ERR_MARKET_COUNT_MISMATCH))
      (map-set races { race-id: race-id }
        { total-laps: total-laps,
          market-ids: (get ids result),
          b: (var-get default-b),
          fee-bp: (var-get default-fee-bp),
          resolution-time: (var-get default-resolution-time),
          resolver: (var-get resolver),
          finalized: false })
      (print { event: "race-created", race-id: race-id, total-laps: total-laps,
               market-count: expected, b: (var-get default-b),
               fee-bp: (var-get default-fee-bp), resolver: (var-get resolver) })
      (ok expected)
    )
  )
)

;; ---- Read access ----

(define-read-only (get-race (race-id (string-ascii 32)))
  (map-get? races { race-id: race-id })
)

(define-read-only (get-market-registry (market-id uint))
  (map-get? market-registry { market-id: market-id })
)

(define-read-only (get-race-total-laps (race-id (string-ascii 32)))
  (match (map-get? races { race-id: race-id })
    race (ok (get total-laps race))
    (err ERR_RACE_NOT_FOUND)
  )
)

(define-read-only (get-race-finalized (race-id (string-ascii 32)))
  (match (map-get? races { race-id: race-id })
    race (ok (get finalized race))
    (err ERR_RACE_NOT_FOUND)
  )
)

(define-read-only (get-race-market-ids (race-id (string-ascii 32)))
  (match (map-get? races { race-id: race-id })
    race (ok (get market-ids race))
    (err ERR_RACE_NOT_FOUND)
  )
)

;; ---- Finalization (close-out; see header) ----

;; The ONLY place that knows how .lmsr reports terminal state. Fails closed: if
;; the status cannot be read, the market is treated as not settled.
(define-private (market-settled? (market-id uint))
  (match (contract-call? LMSR_CONTRACT is-settled market-id)
    settled settled
    cause false
  )
)

(define-private (all-settled-step (market-id uint) (acc bool))
  (and acc (market-settled? market-id))
)

(define-public (finalize-race (race-id (string-ascii 32)))
  (begin
    (asserts! (is-owner) (err ERR_NOT_OWNER))
    (let ((race (unwrap! (map-get? races { race-id: race-id }) (err ERR_RACE_NOT_FOUND))))
      (asserts! (not (get finalized race)) (err ERR_ALREADY_FINALIZED))
      (asserts! (fold all-settled-step (get market-ids race) true) (err ERR_RACE_NOT_SETTLED))
      (map-set races { race-id: race-id } (merge race { finalized: true }))
      (print { event: "race-finalized", race-id: race-id,
               market-count: (len (get market-ids race)) })
      (ok true)
    )
  )
)
