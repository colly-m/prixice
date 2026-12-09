;; SPDX-License-Identifier: MIT
;; oracle-adapter.clar - Ingests official F1 results and resolves markets on Stacks.
;; Ported from OracleAdapter.sol.
;;
;; WHAT CHANGED IN THE PORT, AND WHY:
;;
;;  1. FLATTENED STORAGE. Clarity cannot nest a map inside a struct that's
;;     itself stored in another map (no equivalent of Solidity's
;;     `mapping(uint256 => LapTime) lapTimes` living inside a
;;     `mapping(string => RaceResult)`). Each nested Solidity mapping
;;     becomes its own top-level `define-map` below, keyed by a composite
;;     tuple (e.g. {race-id, lap-number}) instead of living inside a
;;     per-race struct.
;;
;;  2. ONE LIST INSTEAD OF N PARALLEL ARRAYS. Clarity has no dynamic
;;     arrays -- only fixed-max-length lists -- and no native way to safely
;;     zip several same-length lists by index. Rather than accept 4
;;     parallel lists per call (what the Solidity version did, which is
;;     exactly why it needed 3 explicit length-equality `require`s),
;;     submit-race-data etc. take ONE list of tuples. The length-mismatch
;;     bug class the Solidity version had to guard against can't occur
;;     here at all, since there's only one list to get wrong.
;;
;;  3. total-laps NOW TRACKS A RUNNING MAXIMUM, not "the value of the last
;;     array element from the most recent call" (what the Solidity version
;;     did via `lapNumbers[lapNumbers.length-1]`). That approach silently
;;     breaks on any out-of-order or partial resubmission -- e.g.
;;     resubmitting a single corrected lap 15 after laps 1-20 were already
;;     recorded would overwrite total-laps from 20 down to 15. Fixed here
;;     by taking max(existing, max of incoming batch) every call.
;;
;;  4. finalized IS NO LONGER SET ON EVERY submit-race-data CALL. The
;;     Solidity version flipped it true on the very first submission (even
;;     a single lap), which let resolve-delta etc. be called against a
;;     race that was still live. finalized is now a separate, explicit
;;     finalize-race action, called deliberately once the Keeper knows the
;;     race is actually complete.
;;
;;  5. resolve-constructor ACTUALLY WORKS NOW. The Solidity version
;;     iterated over `new bytes32[](0)` -- a hardcoded empty array -- so the
;;     comparison loop never ran and the function always returned a zero
;;     hash no matter what submit-constructor-data recorded. That wasn't a
;;     working stub, it was dead code (the Solidity file's own comment
;;     admits as much). This version tracks the actual set of constructor
;;     hashes submitted per race (race-constructors below, deduplicated)
;;     so resolve-constructor can genuinely compare them.
;;
;;  6. resolve-* READS ARE NO LONGER ACCESS-GATED. Only resolveDelta had
;;     `onlyAuthorized` in the Solidity version; resolveWinner/
;;     resolveFastDriver/resolveConstructor didn't. All of them only ever
;;     read data that's already public on-chain, so gating who can CALL a
;;     pure read doesn't protect anything the submit-* functions (which
;;     ARE still authorization-gated here) don't already protect -- it just
;;     adds friction for a market contract trying to query this
;;     permissionlessly. Made consistent: none of the resolve-* reads
;;     require authorization now.
;;
;;  7. driver-to-winner IS PORTED AS-IS BUT FLAGGED: in the Solidity
;;     source it's written (every driver in the finishing order gets
;;     mapped to msg.sender) but never read anywhere in that file. It
;;     looks like dead/vestigial state rather than something load-bearing.
;;     Ported faithfully below in case something outside this file depends
;;     on it, but worth confirming whether it's actually needed.
;;
;;  8. STILL AN OPEN QUESTION, same as flagged on the Solidity version:
;;     there is still no dispute/challenge mechanism wired in. On the EVM
;;     side the plan was UMA's Optimistic Oracle V3 -- which has no Stacks
;;     deployment, so it cannot be wired into this file directly. If this
;;     Clarity stack is meant to carry real-money resolution (not just
;;     mirror the math library), it needs its own dispute design -- most
;;     realistically a bonded-challenge-plus-block-height-window pattern
;;     implemented natively in Clarity, since UMA isn't available here.
;;     Flagging this as a real open design question, not a TODO comment.
;;
;;  9. COULD NOT COMPILE-CHECK THIS. This sandbox has no network access to
;;     install Clarinet, so this hasn't been run through `clarinet check`.
;;     Clarity's static type checker will catch any wrong builtin name or
;;     type mismatch at analysis time (before any deployment), which is a
;;     real safety net the Solidity side doesn't have as strongly -- but
;;     run `clarinet check` before trusting this file, same caveat as the
;;     Solidity and lmsr-math.clar deliverables earlier in this thread.

;; ---- Errors ----

(define-constant ERR-NOT-AUTHORIZED (err u100))
(define-constant ERR-RACE-NOT-FINALIZED (err u101))
(define-constant ERR-LAP-INVALID (err u102))
(define-constant ERR-RACE-ALREADY-FINALIZED (err u103))
(define-constant ERR-NO-RESULTS (err u104))
(define-constant ERR-NOT-OWNER (err u105))
(define-constant ERR-DRIVER-NOT-FOUND (err u106))
(define-constant ERR-BENCHMARK-NOT-SET (err u107))
(define-constant ERR-QUALIFYING-NOT-SET (err u108))

(define-constant ZERO-HASH 0x0000000000000000000000000000000000000000000000000000000000000000)
(define-constant MAX-UINT u340282366920938463463374607431768211455)

;; ---- Contract References ----

(define-constant LMSR_CONTRACT .lmsr)
(define-constant LAP_GRID_FACTORY_CONTRACT .lap-grid-factory)
(define-constant FIRST_LAP_MARKET_CONTRACT .first-lap-market)
(define-constant FIRST_LAP_FACTORY_CONTRACT .first-lap-factory)

;; ---- Access control ----

(define-data-var contract-owner principal tx-sender)
(define-map authorized-submitters principal bool)

(define-private (is-authorized (who principal))
  (or (is-eq who (var-get contract-owner))
      (default-to false (map-get? authorized-submitters who))))

(define-public (set-contract-owner (new-owner principal))
  (begin
    (asserts! (is-eq tx-sender (var-get contract-owner)) ERR-NOT-OWNER)
    (ok (var-set contract-owner new-owner))))

(define-public (authorize-submitter (submitter principal))
  (begin
    (asserts! (is-eq tx-sender (var-get contract-owner)) ERR-NOT-OWNER)
    (ok (map-set authorized-submitters submitter true))))

(define-public (revoke-submitter (submitter principal))
  (begin
    (asserts! (is-eq tx-sender (var-get contract-owner)) ERR-NOT-OWNER)
    (ok (map-delete authorized-submitters submitter))))

;; ---- Storage ----

(define-map race-meta
  { race-id: (string-ascii 32) }
  {
    date: uint,
    total-laps: uint,
    finalized: bool,
    winner-code: (string-ascii 8),
    winner-hash: (buff 32),
    fast-driver-code: (string-ascii 8),
    fast-driver-lap-time: uint,
    fast-driver-hash: (buff 32)
  })

(define-map lap-times
  { race-id: (string-ascii 32), lap-number: uint }
  { best-time: uint, timestamp: uint, driver-hash: (buff 32), valid: bool })

;; Ported as-is from the Solidity source's driverToWinner mapping -- appears
;; unused elsewhere in that file (see note 7 above).
(define-map driver-to-winner
  { race-id: (string-ascii 32), driver-hash: (buff 32) }
  { submitter: principal })

(define-map constructor-data
  { race-id: (string-ascii 32), constructor-hash: (buff 32) }
  { total-time: uint, lap-count: uint })

;; Tracks which constructor hashes have actually been submitted for a race,
;; deduplicated, so resolve-constructor can iterate a real set (fixes the
;; dead `new bytes32[](0)` loop from the Solidity version -- see note 5).
(define-map race-constructors
  { race-id: (string-ascii 32) }
  { hashes: (list 12 (buff 32)) })

;; ---- First Lap Market Storage ----

;; Qualifying lap times per driver (submitted pre-race)
(define-map qualifying-times
  { race-id: (string-ascii 32), driver-hash: (buff 32) }
  { lap-time-ms: uint, driver-code: (string-ascii 8) })

;; Formation/start benchmark per driver (pre-race defined benchmark)
(define-map formation-benchmarks
  { race-id: (string-ascii 32), driver-hash: (buff 32) }
  { benchmark-ms: uint, driver-code: (string-ascii 8) })

;; Field average first lap time (computed after race or submitted)
(define-map field-average-lap1
  { race-id: (string-ascii 32) }
  { avg-time-ms: uint, valid-count: uint })

;; Rival mappings for driver vs rival markets
(define-map rival-mappings
  { race-id: (string-ascii 32), driver-hash: (buff 32) }
  { rival-hash: (buff 32), rival-code: (string-ascii 8) })

(define-private (default-meta)
  {
    date: u0, total-laps: u0, finalized: false,
    winner-code: "", winner-hash: ZERO-HASH,
    fast-driver-code: "", fast-driver-lap-time: u0, fast-driver-hash: ZERO-HASH
  })

;; ---- Submission ----

(define-private (record-lap-step
    (item { lap-number: uint, best-time: uint, driver-hash: (buff 32), valid: bool })
    (state { race-id: (string-ascii 32), max-lap: uint }))
  (begin
    (map-set lap-times
      { race-id: (get race-id state), lap-number: (get lap-number item) }
      { best-time: (get best-time item), timestamp: block-height,
        driver-hash: (get driver-hash item), valid: (get valid item) })
    {
      race-id: (get race-id state),
      max-lap: (if (> (get lap-number item) (get max-lap state))
                  (get lap-number item)
                  (get max-lap state))
    }))

;; @notice Submit lap data. Callable multiple times per race as laps
;;         complete (e.g. incrementally, or with corrections) -- total-laps
;;         is a running max across all calls, not derived from a single
;;         call's array shape (see note 3). Does NOT finalize the race;
;;         call finalize-race separately once the Keeper knows it's safe
;;         to resolve markets against this data (see note 4).
(define-public (submit-race-data
    (race-id (string-ascii 32))
    (laps (list 100 { lap-number: uint, best-time: uint, driver-hash: (buff 32), valid: bool })))
  (begin
    (asserts! (is-authorized tx-sender) ERR-NOT-AUTHORIZED)
    (let (
      (existing (default-to (default-meta) (map-get? race-meta { race-id: race-id })))
      (fold-result (fold record-lap-step laps { race-id: race-id, max-lap: (get total-laps existing) }))
    )
      (map-set race-meta { race-id: race-id }
        (merge existing { date: block-height, total-laps: (get max-lap fold-result) }))
      (print { event: "result-submitted", race-id: race-id, submitter: tx-sender, lap-count: (len laps) })
      (ok true))))

(define-private (record-winner-step
    (item { driver-hash: (buff 32), driver-code: (string-ascii 8) })
    (state { race-id: (string-ascii 32), submitter: principal }))
  (begin
    (map-set driver-to-winner
      { race-id: (get race-id state), driver-hash: (get driver-hash item) }
      { submitter: (get submitter state) })
    state))

;; @notice Submit official finishing order for Winner market resolution.
;;         `results` is ordered 1st place first, mirroring the Solidity
;;         version's convention.
(define-public (submit-race-results
    (race-id (string-ascii 32))
    (results (list 24 { driver-hash: (buff 32), driver-code: (string-ascii 8) })))
  (begin
    (asserts! (is-authorized tx-sender) ERR-NOT-AUTHORIZED)
    (asserts! (> (len results) u0) ERR-NO-RESULTS)
    (let (
      (existing (default-to (default-meta) (map-get? race-meta { race-id: race-id })))
      (winner (unwrap-panic (element-at? results u0)))
    )
      (fold record-winner-step results { race-id: race-id, submitter: tx-sender })
      (map-set race-meta { race-id: race-id }
        (merge existing { winner-hash: (get driver-hash winner), winner-code: (get driver-code winner) }))
      (print { event: "winner-resolved", race-id: race-id, winner-hash: (get driver-hash winner) })
      (ok true))))

;; @notice Submit fastest-lap data for FastDriver market resolution.
(define-public (submit-fast-driver
    (race-id (string-ascii 32))
    (driver-hash (buff 32))
    (driver-code (string-ascii 8))
    (lap-time-ms uint))
  (begin
    (asserts! (is-authorized tx-sender) ERR-NOT-AUTHORIZED)
    (let (
      (existing (default-to (default-meta) (map-get? race-meta { race-id: race-id })))
    )
      (map-set race-meta { race-id: race-id }
        (merge existing
          { fast-driver-hash: driver-hash, fast-driver-code: driver-code, fast-driver-lap-time: lap-time-ms }))
      (print { event: "fast-driver-resolved", race-id: race-id, driver-hash: driver-hash, lap-time-ms: lap-time-ms })
      (ok true))))

(define-private (record-constructor-step
    (item { constructor-hash: (buff 32), avg-time-ms: uint, lap-count: uint })
    (race-id (string-ascii 32)))
  (begin
    (map-set constructor-data
      { race-id: race-id, constructor-hash: (get constructor-hash item) }
      { total-time: (* (get avg-time-ms item) (get lap-count item)), lap-count: (get lap-count item) })
    race-id))

(define-private (add-constructor-hash
    (item { constructor-hash: (buff 32), avg-time-ms: uint, lap-count: uint })
    (acc (list 12 (buff 32))))
  (if (is-some (index-of? acc (get constructor-hash item)))
    acc
    (default-to acc (as-max-len? (append acc (get constructor-hash item)) u12))))

;; @notice Submit per-constructor aggregate lap data for Constructor market
;;         resolution. Safe to call multiple times for the same race --
;;         constructor-data is overwritten per hash (last write wins, same
;;         as the Solidity version), and race-constructors is deduplicated
;;         so resolve-constructor won't compare the same hash twice.
(define-public (submit-constructor-data
    (race-id (string-ascii 32))
    (data (list 12 { constructor-hash: (buff 32), avg-time-ms: uint, lap-count: uint })))
  (begin
    (asserts! (is-authorized tx-sender) ERR-NOT-AUTHORIZED)
    (fold record-constructor-step data race-id)
    (let (
      (existing-list (default-to { hashes: (list) } (map-get? race-constructors { race-id: race-id })))
      (new-hashes (fold add-constructor-hash data (get hashes existing-list)))
    )
      (map-set race-constructors { race-id: race-id } { hashes: new-hashes }))
    (ok true)))

;; ---- First Lap Market Submissions ----

;; @notice Submit qualifying lap times for drivers (Scenario 1).
;;         Call once per driver pre-race with their official qualifying time.
(define-public (submit-qualifying-times
    (race-id (string-ascii 32))
    (times (list 24 { driver-hash: (buff 32), driver-code: (string-ascii 8), lap-time-ms: uint })))
  (begin
    (asserts! (is-authorized tx-sender) ERR-NOT-AUTHORIZED)
    (let (
      (fold-result (fold (lambda (item acc)
        (begin
          (map-set qualifying-times
            { race-id: race-id, driver-hash: (get driver-hash item) }
            { lap-time-ms: (get lap-time-ms item), driver-code: (get driver-code item) })
          acc))
      times u0))
      (print { event: "qualifying-submitted", race-id: race-id, count: (len times) })
      (ok true))))

;; @notice Submit formation/start benchmarks for drivers (Scenario 2).
;;         Pre-race defined benchmark lap time for each driver.
(define-public (submit-formation-benchmarks
    (race-id (string-ascii 32))
    (benchmarks (list 24 { driver-hash: (buff 32), driver-code: (string-ascii 8), benchmark-ms: uint })))
  (begin
    (asserts! (is-authorized tx-sender) ERR-NOT-AUTHORIZED)
    (let (
      (fold-result (fold (lambda (item acc)
        (begin
          (map-set formation-benchmarks
            { race-id: race-id, driver-hash: (get driver-hash item) }
            { benchmark-ms: (get benchmark-ms item), driver-code: (get driver-code item) })
          acc))
      benchmarks u0))
      (print { event: "formation-benchmarks-submitted", race-id: race-id, count: (len benchmarks) })
      (ok true))))

;; @notice Submit field average first lap time (Scenario 3).
;;         Can be computed after race or submitted as pre-race estimate.
(define-public (submit-field-average-lap1
    (race-id (string-ascii 32))
    (avg-time-ms uint)
    (valid-count uint))
  (begin
    (asserts! (is-authorized tx-sender) ERR-NOT-AUTHORIZED)
    (map-set field-average-lap1 { race-id: race-id }
      { avg-time-ms: avg-time-ms, valid-count: valid-count })
    (print { event: "field-avg-lap1-submitted", race-id: race-id, avg-ms: avg-time-ms, count: valid-count })
    (ok true)))

;; @notice Submit rival mappings for driver vs rival markets (Scenario 4).
;;         Maps each driver to their specified rival for comparison.
(define-public (submit-rival-mappings
    (race-id (string-ascii 32))
    (mappings (list 24 { driver-hash: (buff 32), rival-hash: (buff 32), rival-code: (string-ascii 8) })))
  (begin
    (asserts! (is-authorized tx-sender) ERR-NOT-AUTHORIZED)
    (let (
      (fold-result (fold (lambda (item acc)
        (begin
          (map-set rival-mappings
            { race-id: race-id, driver-hash: (get driver-hash item) }
            { rival-hash: (get rival-hash item), rival-code: (get rival-code item) })
          acc))
      mappings u0))
      (print { event: "rival-mappings-submitted", race-id: race-id, count: (len mappings) })
      (ok true))))

;; @notice Explicit finalization step (see note 4). Must be called before
;;         any resolve-* function will succeed.
(define-public (finalize-race (race-id (string-ascii 32)))
  (begin
    (asserts! (is-authorized tx-sender) ERR-NOT-AUTHORIZED)
    (let ((existing (unwrap! (map-get? race-meta { race-id: race-id }) ERR-NO-RESULTS)))
      (asserts! (not (get finalized existing)) ERR-RACE-ALREADY-FINALIZED)
      (map-set race-meta { race-id: race-id } (merge existing { finalized: true }))
      (print { event: "race-finalized", race-id: race-id })
      (ok true))))

;; ---- Resolution (read-only, permissionless -- see note 6) ----

;; @notice Compare two laps' best times. NOTE: a tie resolves to `false`
;;         (SLOWER), same unresolved gap as the Solidity version -- this
;;         needs a genuine push/void outcome at the Market contract level,
;;         not something fixable in this read function alone.
(define-read-only (resolve-delta (race-id (string-ascii 32)) (reference-lap uint) (target-lap uint))
  (let (
    (meta (unwrap! (map-get? race-meta { race-id: race-id }) ERR-NO-RESULTS))
    (ref-lap (unwrap! (map-get? lap-times { race-id: race-id, lap-number: reference-lap }) ERR-LAP-INVALID))
    (tgt-lap (unwrap! (map-get? lap-times { race-id: race-id, lap-number: target-lap }) ERR-LAP-INVALID))
  )
    (asserts! (get finalized meta) ERR-RACE-NOT-FINALIZED)
    (asserts! (get valid ref-lap) ERR-LAP-INVALID)
    (asserts! (get valid tgt-lap) ERR-LAP-INVALID)
    (ok (< (get best-time tgt-lap) (get best-time ref-lap)))))

(define-read-only (resolve-winner (race-id (string-ascii 32)))
  (let ((meta (unwrap! (map-get? race-meta { race-id: race-id }) ERR-NO-RESULTS)))
    (asserts! (get finalized meta) ERR-RACE-NOT-FINALIZED)
    (ok (get winner-hash meta))))

(define-read-only (resolve-fast-driver (race-id (string-ascii 32)))
  (let ((meta (unwrap! (map-get? race-meta { race-id: race-id }) ERR-NO-RESULTS)))
    (asserts! (get finalized meta) ERR-RACE-NOT-FINALIZED)
    (ok (get fast-driver-hash meta))))

(define-private (find-best-constructor
    (hash (buff 32))
    (state { race-id: (string-ascii 32), best: (buff 32), best-avg: uint }))
  (match (map-get? constructor-data { race-id: (get race-id state), constructor-hash: hash })
    data
      (if (and (> (get lap-count data) u0)
               (< (/ (get total-time data) (get lap-count data)) (get best-avg state)))
        { race-id: (get race-id state), best: hash, best-avg: (/ (get total-time data) (get lap-count data)) }
        state)
    state))

;; @notice Picks the constructor with the lowest average lap time among
;;         those actually submitted for this race (see note 5 -- the
;;         Solidity version never did this correctly).
(define-read-only (resolve-constructor (race-id (string-ascii 32)))
  (let (
    (meta (unwrap! (map-get? race-meta { race-id: race-id }) ERR-NO-RESULTS))
    (candidates (default-to { hashes: (list) } (map-get? race-constructors { race-id: race-id })))
  )
    (asserts! (get finalized meta) ERR-RACE-NOT-FINALIZED)
    (ok (get best
      (fold find-best-constructor (get hashes candidates)
        { race-id: race-id, best: ZERO-HASH, best-avg: MAX-UINT })))))

;; ---- First Lap Market Resolution (Scenarios 1-4) ----
;; All resolve to true (FASTER) or false (SLOWER).
;; A tie resolves to SLOWER (false), same as resolve-delta.

;; Scenario 1: Driver vs. their qualifying lap
;; Is the driver's first race lap faster or slower than their qualifying lap?
(define-read-only (resolve-driver-vs-qualifying (race-id (string-ascii 32)) (driver-hash (buff 32)))
  (let (
    (meta (unwrap! (map-get? race-meta { race-id: race-id }) ERR-NO-RESULTS))
    (qualifying (unwrap! (map-get? qualifying-times { race-id: race-id, driver-hash: driver-hash }) ERR-QUALIFYING-NOT-SET))
    (lap1 (unwrap! (map-get? lap-times { race-id: race-id, lap-number: u1 }) ERR-LAP-INVALID))
  )
    (asserts! (get finalized meta) ERR-RACE-NOT-FINALIZED)
    (asserts! (get valid lap1) ERR-LAP-INVALID)
    (asserts! (is-eq (get driver-hash lap1) driver-hash) ERR-DRIVER-NOT-FOUND)
    (ok (< (get best-time lap1) (get lap-time-ms qualifying)))))

;; Scenario 2: Driver vs. their formation/start benchmark
;; Is their first timed lap faster or slower than a defined benchmark?
(define-read-only (resolve-driver-vs-formation (race-id (string-ascii 32)) (driver-hash (buff 32)))
  (let (
    (meta (unwrap! (map-get? race-meta { race-id: race-id }) ERR-NO-RESULTS))
    (benchmark (unwrap! (map-get? formation-benchmarks { race-id: race-id, driver-hash: driver-hash }) ERR-BENCHMARK-NOT-SET))
    (lap1 (unwrap! (map-get? lap-times { race-id: race-id, lap-number: u1 }) ERR-LAP-INVALID))
  )
    (asserts! (get finalized meta) ERR-RACE-NOT-FINALIZED)
    (asserts! (get valid lap1) ERR-LAP-INVALID)
    (asserts! (is-eq (get driver-hash lap1) driver-hash) ERR-DRIVER-NOT-FOUND)
    (ok (< (get best-time lap1) (get benchmark-ms benchmark)))))

;; Scenario 3: Driver vs. field benchmark
;; Is the driver's first lap faster or slower than the field's average first lap?
(define-read-only (resolve-driver-vs-field (race-id (string-ascii 32)) (driver-hash (buff 32)))
  (let (
    (meta (unwrap! (map-get? race-meta { race-id: race-id }) ERR-NO-RESULTS))
    (field (unwrap! (map-get? field-average-lap1 { race-id: race-id }) ERR-BENCHMARK-NOT-SET))
    (lap1 (unwrap! (map-get? lap-times { race-id: race-id, lap-number: u1 }) ERR-LAP-INVALID))
  )
    (asserts! (get finalized meta) ERR-RACE-NOT-FINALIZED)
    (asserts! (get valid lap1) ERR-LAP-INVALID)
    (asserts! (is-eq (get driver-hash lap1) driver-hash) ERR-DRIVER-NOT-FOUND)
    (asserts! (> (get valid-count field) u0) ERR-BENCHMARK-NOT-SET)
    (ok (< (get best-time lap1) (get avg-time-ms field)))))

;; Scenario 4: Driver vs. selected rival
;; Is the driver's first lap faster or slower than a specified rival's first lap?
(define-read-only (resolve-driver-vs-rival (race-id (string-ascii 32)) (driver-hash (buff 32)))
  (let (
    (meta (unwrap! (map-get? race-meta { race-id: race-id }) ERR-NO-RESULTS))
    (rival-map (unwrap! (map-get? rival-mappings { race-id: race-id, driver-hash: driver-hash }) ERR-DRIVER-NOT-FOUND))
    (driver-lap1 (unwrap! (map-get? lap-times { race-id: race-id, lap-number: u1 }) ERR-LAP-INVALID))
    (rival-lap1 (unwrap! (map-get? lap-times { race-id: race-id, lap-number: u1 }) ERR-LAP-INVALID))
  )
    (asserts! (get finalized meta) ERR-RACE-NOT-FINALIZED)
    (asserts! (get valid driver-lap1) ERR-LAP-INVALID)
    (asserts! (is-eq (get driver-hash driver-lap1) driver-hash) ERR-DRIVER-NOT-FOUND)
    (asserts! (get valid rival-lap1) ERR-LAP-INVALID)
    (asserts! (is-eq (get driver-hash rival-lap1) (get rival-hash rival-map)) ERR-DRIVER-NOT-FOUND)
    (ok (< (get best-time driver-lap1) (get best-time rival-lap1)))))

;; ---- Getters ----

(define-read-only (get-lap-time (race-id (string-ascii 32)) (lap-number uint))
  (match (map-get? lap-times { race-id: race-id, lap-number: lap-number })
    lap (ok (get best-time lap))
    (ok u0)))

(define-read-only (get-driver-lap-time
    (race-id (string-ascii 32)) (lap-number uint) (driver-hash (buff 32)))
  (match (map-get? lap-times { race-id: race-id, lap-number: lap-number })
    lap (ok { best-time: (get best-time lap),
              matches: (and (is-eq (get driver-hash lap) driver-hash) (get valid lap)) })
    (ok { best-time: u0, matches: false })))

(define-read-only (is-race-finalized (race-id (string-ascii 32)))
  (match (map-get? race-meta { race-id: race-id })
    meta (get finalized meta)
    false))

;; ---- Contract Reference Getters ----

(define-read-only (get-lmsr-contract)
  LMSR_CONTRACT)

(define-read-only (get-lap-grid-factory-contract)
  LAP_GRID_FACTORY_CONTRACT)

(define-read-only (get-first-lap-market-contract)
  FIRST_LAP_MARKET_CONTRACT)

(define-read-only (get-first-lap-factory-contract)
  FIRST_LAP_FACTORY_CONTRACT)

;; ---- First Lap Market Helpers ----

;; Get all market IDs for a race from FirstLapFactory
(define-read-only (get-first-lap-market-ids (race-id (string-ascii 32)))
  (match (contract-call? FIRST_LAP_FACTORY_CONTRACT get-race-market-ids race-id)
    result result
    (err ERR-NO-RESULTS)))

;; Get a specific First Lap market's data
(define-read-only (get-first-lap-market (market-id uint))
  (match (contract-call? FIRST_LAP_MARKET_CONTRACT get-market market-id)
    result result
    (err ERR-NO-RESULTS)))

;; Check if a First Lap market is settled
(define-read-only (is-first-lap-market-settled (market-id uint))
  (match (contract-call? FIRST_LAP_MARKET_CONTRACT is-settled market-id)
    result result
    (err ERR-NO-RESULTS)))

;; Get all Delta market IDs for a race from LapGridFactory
(define-read-only (get-delta-market-ids (race-id (string-ascii 32)))
  (match (contract-call? LAP_GRID_FACTORY_CONTRACT get-race-market-ids race-id)
    result result
    (err ERR-NO-RESULTS)))
