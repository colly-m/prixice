;; SPDX-License-Identifier: MIT
;; sip010-trait.clar
;; Standard SIP-010 fungible token trait interface for Stacks.
;;
;; This is the standard trait from the Stacks ecosystem used by Fungible Token
;; contracts. Every SIP-010 compatible token implements these functions.
;; Mirrors the official SIP-010 trait at:
;; https://github.com/stacksgov/sips/blob/main/sips/sip-010/sip-010-fungible-token-standard.md

(define-trait sip010-trait
  (
    (transfer (uint principal principal (optional (buff 34))) (response bool uint))
    (get-name () (response (string-ascii 32) uint))
    (get-symbol () (response (string-ascii 32) uint))
    (get-decimals () (response uint uint))
    (get-balance (principal) (response uint uint))
    (get-total-supply () (response uint uint))
    (get-token-uri () (response (optional (string-utf8 256)) uint))
  )
)
