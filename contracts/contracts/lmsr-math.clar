;; SPDX-License-Identifier: MIT
;; lmsr-math.clar - Fixed-point math library for LMSR prediction markets on Stacks
;;
;; Implements exp/ln via Taylor series and atanh series since Clarity has
;; no native transcendental functions. Uses log-sum-exp trick for numerical
;; stability, mirroring the Solidity PRBMath SD59x18 approach.
;;
;; Fixed-point: uint where value = raw / P, P = 10^9
;; (9 decimal places; sufficient for pricing, avoids uint128 overflow)
;; Clarity integers are 128-bit; P^2 = 10^18 leaves ample headroom.

(define-constant P u1000000000)
;; ln(2) * 10^9 = 693147180
(define-constant LN_2_FIXED u693147180)
;; ln(10) * 10^9 = 2302585093
(define-constant LN_10_FIXED u2302585093)

;; Iteration lists for fold
(define-constant EXP_ITERS (list u0 u1 u2 u3 u4 u5 u6 u7 u8 u9 u10 u11 u12 u13 u14 u15 u16 u17 u18))
(define-constant ATANH_ITERS (list u0 u1 u2 u3 u4 u5 u6 u7 u8 u9 u10 u11 u12 u13 u14 u15 u16 u17 u18 u19))
(define-constant LN_RANGE_ITERS (list u0 u1 u2 u3 u4 u5 u6 u7 u8 u9))

;; ---- Fixed-point helpers ----

;; (a * b) / P
(define-read-only (mul-fp (a uint) (b uint))
  (/ (* a b) P))

;; (a * P) / b - caller must ensure b > 0
(define-read-only (div-fp (a uint) (b uint))
  (if (is-eq b u0) u0 (/ (* a P) b)))

;; ---- exp(x) for x >= 0 (Taylor: 1 + x + x^2/2! + ...) ----

(define-read-only (exp-pos (x uint))
  (let (
    (initial { x: x, sum: u0, prev-term: P })
    (final (fold exp-step EXP_ITERS initial))
  )
    ;; add the final term that fold didn't add yet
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

;; ---- exp(-x) = P / exp(x) for x >= 0 ----

(define-read-only (exp-neg (x uint))
  (if (is-eq x u0)
    P
    (if (>= x (* u20 P))
      u1
      (/ (* P P) (exp-pos x)))))

;; ---- ln(x) for x >= P (range-reduced to [P, 2*P) then atanh series) ----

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

;; ln(y) for y in [P, 2*P) via atanh series:
;; ln(y) = 2 * [ w + w^3/3 + w^5/5 + ... ]
;; where w = (y - P) / (y + P) * P  (fixed-point, in [0, P/3))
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

;; ---- LMSR binary market functions ----

;; cost(q0, q1, b) = b * ln(exp(q0/b) + exp(q1/b))
;; Log-sum-exp: m = max(q0, q1), cost = m + b * ln(exp(-d/b) + 1)
;; where d = |q0 - q1|
(define-read-only (cost-binary (q0 uint) (q1 uint) (b uint))
  (if (is-eq b u0) u0
    (let (
      (m (if (> q0 q1) q0 q1))
      (d (if (> q0 q1) (- q0 q1) (- q1 q0)))
      (arg (div-fp d b))
      (exp-val (exp-neg arg))
      (s (+ exp-val P))
    )
      (+ m (mul-fp b (ln-fixed s))))))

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

(define-read-only (cost-of-trade (q0 uint) (q1 uint) (b uint) (idx uint) (dx uint) (is-buy bool))
  (if (is-eq b u0) u0
    (let (
      (cq0 (if (and (is-eq idx u0) is-buy) (+ q0 dx) (if (and (is-eq idx u0) (not is-buy)) (if (>= q0 dx) (- q0 dx) q0) q0)))
      (cq1 (if (and (is-eq idx u1) is-buy) (+ q1 dx) (if (and (is-eq idx u1) (not is-buy)) (if (>= q1 dx) (- q1 dx) q1) q1)))
      (cost-before (cost-binary q0 q1 b))
      (cost-after (cost-binary cq0 cq1 b))
    )
      (if is-buy
        (- cost-after cost-before)
        (if (>= cost-before cost-after)
          (- cost-before cost-after)
          u0)))))

(define-read-only (max-subsidy (n uint) (b uint))
  (if (is-eq b u0) u0
    (mul-fp b (ln-fixed (* n P)))))