(define-fungible-token usdc u2000000000000000000000000)

(define-constant contract-owner tx-sender)

(define-public (transfer (amount uint) (sender principal) (recipient principal) (memo (optional (buff 34))))
  (ft-transfer? usdc amount sender recipient)
)

(define-read-only (get-name) (ok "USD Coin"))
(define-read-only (get-symbol) (ok "USDC"))
(define-read-only (get-decimals) (ok u6))
(define-read-only (get-total-supply) (ok (ft-get-supply usdc)))
(define-read-only (get-balance (who principal)) (ok (ft-get-balance usdc who)))
(define-read-only (get-token-uri) (ok none))

(define-public (mint (amount uint) (recipient principal))
  (begin
    (asserts! (is-eq tx-sender contract-owner) (err u401))
    (ft-mint? usdc amount recipient)
  )
)
