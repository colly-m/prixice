# Using STX for DApp Testing

## Overview

STX is the native token of the Stacks blockchain. For testing the PRIXICE DApp on testnet, STX is required for transaction fees (gas), while USDC (a SIP-010 token) is used for prediction market trading.

## Getting STX Testnet

### Via Hiro Wallet (Recommended)
1. Install the [Hiro Wallet](https://www.hirowallet.io/) browser extension
2. Create a new wallet or import an existing one
3. Switch to the **Testnet** network in Hiro Wallet
4. Visit the [Stacks Testnet Faucet](https://faucet.hiro.so/)
5. Enter your testnet address (starts with `ST...`)
6. Receive 10,000 STX testnet tokens

### Via Direct Faucet
```
URL: https://faucet.hiro.so/
API: https://api-testnet.hiro.so
```

### Checking Balance
```bash
curl https://api-testnet.hiro.so/v2/accounts/{your-stx-address}?path=stx
```

## Using STX in the DApp

### Transaction Fees
Every interaction with the PRIXICE contracts requires STX to pay for:
- **Gas fees**: Paid in STX at the network's base fee rate
- **Storage**: Each transaction that modifies contract state requires a storage deposit in STX

### Estimated Costs
| Action | Estimated STX Fee |
|--------|------------------|
| Create market | ~0.01 STX |
| Fund and open market | ~0.05 STX |
| Buy shares | ~0.02 STX |
| Sell shares | ~0.02 STX |
| Claim winnings | ~0.02 STX |
| Mint USDC | ~0.02 STX |

## Testing Flow

### 1. Get STX Testnet
- Request 10,000 STX from the faucet
- Verify balance in Hiro Wallet

### 2. Get USDC Testnet
- Once connected with STX, use the **Mint USDC** function in the DApp
- Enter any amount (mock token has unlimited minting on testnet)
- Common test amounts:
  - 1,000 USDC (1,000,000,000,000 micro-USDC)
  - 10,000 USDC for multiple market tests

### 3. Create and Fund a Market
```typescript
// Using the DApp hooks
const { createMarket, isPending: creating } = useCreateMarket();
const marketId = await createMarket(
  "DELTA-2024-01",  // race-id
  1,                 // reference-lap
  2,                 // target-lap
  BigInt(1e18),      // b (liquidity parameter)
  300,               // fee-bp (3% fee)
  Date.now() / 1000 + 3600,  // resolution-time
  userAddress        // resolver
);

const { fundAndOpen, isPending: funding } = useFundAndOpen();
await fundAndOpen(marketId, 0, BigInt(1000));  // Seed 1000 FASTER shares
```

### 4. Trade Prediction Shares
```typescript
// Buy USDC worth of FASTER outcome shares
const { buy } = useBuy();
await buy(marketId, 0, BigInt(500), BigInt(1_000_000_000000));  // 1000 USDC max

// Check positions after resolution
const { claim } = useClaim();
await claim(marketId);  // Claim winnings in USDC
```

## STX-USDC Relationship

| Token | Role | Source |
|-------|------|--------|
| STX | Gas fees, storage | Faucet: https://faucet.hiro.so |
| USDC | Trading currency | Mint via `usdc-token.clar` contract |

Both tokens are needed for full DApp functionality:
- **STX** enables the transactions to be processed by the network
- **USDC** is the settlement currency for predictions
```
