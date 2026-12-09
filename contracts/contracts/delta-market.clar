;; SPDX-License-Identifier: MIT
;; delta-market.clar
;; Delta market trait for F1 lap-to-lap prediction markets on Stacks.
;;
;; A Delta market asks "Will lap N+1 be FASTER or SLOWER than lap N?"
;; with two outcomes: OUTCOME_FAST (0) and OUTCOME_SLOW (1).
;;
;; The lmsr.clar contract implements all delta-market functionality.
;; This trait defines the interface consumers expect.

(define-constant ERR_NOT_OWNER u100)
(define-constant ERR_NOT_RESOLVER u101)
(define-constant ERR_MARKET_NOT_FOUND u110)
(define-constant ERR_BAD_OUTCOME u106)
(define-constant ERR_ZERO_SHARES u107)
(define-constant ERR_NOT_ENOUGH_SHARES u109)
(define-constant ERR_ALREADY_RESOLVED u113)

(define-constant OUTCOME_FAST u0)
(define-constant OUTCOME_SLOW u1)
