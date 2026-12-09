;; SPDX-License-Identifier: MIT
;; first-lap-factory.clar
;; Factory that creates First Lap markets for an F1 race.
;;
;; For each driver in the race, creates up to 4 markets (one per scenario):
;; 1. Driver vs Qualifying Lap
;; 2. Driver vs Formation Benchmark
;; 3. Driver vs Field Average
;; 4. Driver vs Rival
;;
;; Markets are created atomically per scenario-group or per driver.

;; ---- Errors ----

(define-constant ERR-NOT-OWNER u100)
(define-constant ERR-INVALID-RACE-ID u101)
(define-constant ERR-RACE-EXISTS u102)
(define-constant ERR-INVALID-B u103)
(define-constant ERR-INVALID-FEE u104)
(define-constant ERR-INVALID-RESOLUTION-TIME u105)
(define-constant ERR-RACE-NOT-FOUND u110)
(define-constant ERR-ALREADY-FINALIZED u111)
(define-constant ERR-RACE-NOT-SETTLED u112)
(define-constant ERR-INVALID-DRIVER-COUNT u113)
(define-constant ERR-INVALID-SCENARIO u114)
(define-constant ERR-CREATION-FAILED-BASE u1000000)
(define-constant ERR-MARKET-CONTRACT-NOT-SET u115)

(define-constant FLM-CONTRACT .first-lap-market)

;; Scenario constants (must match first-lap-market.clar)
(define-constant SCENARIO-QUALIFYING u1)
(define-constant SCENARIO-FORMATION u2)
(define-constant SCENARIO-FIELD u3)
(define-constant SCENARIO-RIVAL u4)

(define-constant ALL-SCENARIOS (list SCENARIO-QUALIFYING SCENARIO-FORMATION SCENARIO-FIELD SCENARIO-RIVAL))

;; Max drivers in F1
(define-constant MAX-DRIVERS u24)

;; Config rails
(define-constant MAX-FEE-BP u1000)
(define-constant MIN-B u10000000000000000)
(define-constant MAX-B u1000000000000000000000)
(define-constant MAX-RESOLUTION-TIME u31536000)

;; ---- Data vars ----

(define-data-var contract-owner principal tx-sender)
(define-data-var default-b uint u100000000000000000000) ;; 100 shares
(define-data-var default-fee-bp uint u250)
(define-data-var default-resolution-time uint u172800)
(define-data-var resolver principal tx-sender)
(define-data-var flm-contract principal FLM-CONTRACT)

;; ---- Storage ----

(define-map first-lap-races
  { race-id: (string-ascii 32) }
  { total-drivers: uint,
    market-ids: (list 96 uint), ;; 24 drivers * 4 scenarios = 96 max
    b: uint,
    fee-bp: uint,
    resolution-time: uint,
    resolver: principal,
    finalized: bool }
)

(define-map market-registry
  { market-id: uint }
  { race-id: (string-ascii 32), driver-hash: (buff 32), scenario: uint }
)

(define-read-only (is-owner)
  (is-eq tx-sender (var-get contract-owner)))

(define-read-only (get-default-b) (var-get default-b))
(define-read-only (get-default-fee-bp) (var-get default-fee-bp))
(define-read-only (get-default-resolution-time) (var-get default-resolution-time))
(define-read-only (get-resolver) (var-get resolver))
(define-read-only (get-flm-contract) (var-get flm-contract))

;; ---- Config validation ----

(define-private (validate-config (b uint) (fee-bp uint) (resolution-time uint))
  (if (or (< b MIN-B) (> b MAX-B))
    (err ERR-INVALID-B)
    (if (> fee-bp MAX-FEE-BP)
      (err ERR-INVALID-FEE)
      (if (or (is-eq resolution-time u0) (> resolution-time MAX-RESOLUTION-TIME))
        (err ERR-INVALID-RESOLUTION-TIME)
        (ok true)
      )
    )
  )
)

(define-public (set-defaults (b uint) (fee-bp uint) (resolution-time uint))
  (begin
    (asserts! (is-owner) (err ERR-NOT-OWNER))
    (try! (validate-config b fee-bp resolution-time))
    (var-set default-b b)
    (var-set default-fee-bp fee-bp)
    (var-set default-resolution-time resolution-time)
    (ok true)
  )
)

(define-public (set-resolver (new-resolver principal))
  (begin
    (asserts! (is-owner) (err ERR-NOT-OWNER))
    (var-set resolver new-resolver)
    (ok true)
  )
)

(define-public (set-flm-contract (contract principal))
  (begin
    (asserts! (is-owner) (err ERR-NOT-OWNER))
    (var-set flm-contract contract)
    (ok true)
  )
)

;; ---- Error encoding ----

(define-private (encode-creation-error (driver-index uint) (scenario uint) (cause uint))
  (+ ERR-CREATION-FAILED-BASE (* driver-index u10000) (* scenario u1000) (if (< cause u1000) cause u999))
)

(define-read-only (decode-creation-error (code uint))
  (if (>= code ERR-CREATION-FAILED-BASE)
    (some {
      driver-index: (/ (- code ERR-CREATION-FAILED-BASE) u10000),
      scenario: (mod (/ (- code ERR-CREATION-FAILED-BASE) u1000) u10),
      flm-error: (mod (- code ERR-CREATION-FAILED-BASE) u1000)
    })
    none
  )
)

;; ---- Atomic race creation ----

;; Create markets for a single driver across all 4 scenarios
(define-private (create-driver-markets
    (driver-index uint)
    (driver-hash (buff 32))
    (driver-code (string-ascii 8))
    (race-id (string-ascii 32))
    (state { ids: (list 96 uint), failure: uint }))
  (if (> (get failure state) u0)
    state
    (let (
      (scenario-result (fold (lambda (scenario acc)
        (if (> (get failure acc) u0)
          acc
          (match (contract-call? (var-get flm-contract) create-market
                    race-id driver-hash driver-code scenario
                    (var-get default-b) (var-get default-fee-bp)
                    (var-get default-resolution-time) (var-get resolver))
            market-id
              (begin
                (map-set market-registry { market-id: market-id }
                  { race-id: race-id, driver-hash: driver-hash, scenario: scenario })
                (merge acc { ids: (unwrap-panic (as-max-len? (append (get ids acc) market-id) u96)) }))
            cause
              (merge acc { failure: (encode-creation-error driver-index scenario cause) })
          ))
      ALL-SCENARIOS
      { ids: (get ids state), failure: u0 }))
      (merge state { ids: (get ids scenario-result), failure: (get failure scenario-result) })
    )
  )

;; Create all driver markets for a race
(define-public (create-race-markets
    (race-id (string-ascii 32))
    (drivers (list 24 { driver-hash: (buff 32), driver-code: (string-ascii 8) }))
)
  (begin
    (asserts! (is-owner) (err ERR-NOT-OWNER))
    (asserts! (> (len race-id) u0) (err ERR-INVALID-RACE-ID))
    (asserts! (and (>= (len drivers) u1) (<= (len drivers) MAX-DRIVERS)) (err ERR-INVALID-DRIVER-COUNT))
    (asserts! (is-none (map-get? first-lap-races { race-id: race-id })) (err ERR-RACE-EXISTS))
    (try! (validate-config (var-get default-b) (var-get default-fee-bp) (var-get default-resolution-time)))
    (asserts! (is-some (var-get flm-contract)) (err ERR-MARKET-CONTRACT-NOT-SET))
    
    (let (
      (result (fold (lambda (driver-item acc)
        (if (> (get failure acc) u0)
          acc
          (create-driver-markets
            (get driver-index acc)
            (get driver-hash driver-item)
            (get driver-code driver-item)
            race-id
            acc))
      )
      drivers
      { ids: (list), failure: u0, driver-index: u0 }))
      (asserts! (is-eq (get failure result) u0) (err (get failure result)))
      (map-set first-lap-races { race-id: race-id }
        { total-drivers: (len drivers),
          market-ids: (get ids result),
          b: (var-get default-b),
          fee-bp: (var-get default-fee-bp),
          resolution-time: (var-get default-resolution-time),
          resolver: (var-get resolver),
          finalized: false })
      (print { event: "first-lap-race-created", race-id: race-id,
               total-drivers: (len drivers), market-count: (len (get ids result)),
               b: (var-get default-b), fee-bp: (var-get default-fee-bp),
               resolver: (var-get resolver) })
      (ok (len (get ids result)))
    )
  )

;; ---- Read access ----

(define-read-only (get-race (race-id (string-ascii 32)))
  (map-get? first-lap-races { race-id: race-id }))

(define-read-only (get-market-registry (market-id uint))
  (map-get? market-registry { market-id: market-id }))

(define-read-only (get-race-market-ids (race-id (string-ascii 32)))
  (match (map-get? first-lap-races { race-id: race-id })
    race (ok (get market-ids race))
    (err ERR-RACE-NOT-FOUND)))

(define-read-only (get-race-finalized (race-id (string-ascii 32)))
  (match (map-get? first-lap-races { race-id: race-id })
    race (ok (get finalized race))
    (err ERR-RACE-NOT-FOUND)))

;; ---- Finalization ----

(define-private (market-settled? (market-id uint))
  (let ((contract (var-get flm-contract)))
    (asserts! (is-some contract) false)
    (match (contract-call? (unwrap-panic contract) is-settled market-id)
      settled settled
      cause false
    )
  )
)

(define-private (all-settled-step (market-id uint) (acc bool))
  (and acc (market-settled? market-id))
)

(define-public (finalize-race (race-id (string-ascii 32)))
  (begin
    (asserts! (is-owner) (err ERR-NOT-OWNER))
    (let ((race (unwrap! (map-get? first-lap-races { race-id: race-id }) (err ERR-RACE-NOT-FOUND))))
      (asserts! (not (get finalized race)) (err ERR-ALREADY-FINALIZED))
      (asserts! (fold all-settled-step (get market-ids race) true) (err ERR-RACE-NOT-SETTLED))
      (map-set first-lap-races { race-id: race-id } (merge race { finalized: true }))
      (print { event: "first-lap-race-finalized", race-id: race-id,
               market-count: (len (get market-ids race)) })
      (ok true)
    )
  )
)