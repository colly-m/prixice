# PRIXICE Protocol Architecture & Development Guide

**Authoritative Source**: Follows specification from PRIXICE_Protocol_Architecture_and_Development_Flow.md

---

## 1. Core Market Types

### 1.1 Delta Market (Binary)
Predict whether **next valid lap will be FASTER or SLOWER** than preceding reference lap.

For N-lap race → **N-1 markets**
- 78-lap race = 77 Delta markets

### 1.2 FastDriver Market (Multi-outcome)
Predict which driver will record the **fastest official valid lap**

### 1.3 Winner Market (Multi-outcome)
Predict which driver will **win the race** (official classification)

### 1.4 Constructor Market (Multi-outcome)
Predict which constructor has the **best average valid lap time** (not championship winner)

---

## 2. LMSR-Based Market Mechanism

```
USDC → Market (LMSR AMM) → Continuous pricing
                ↓
           Price = e^(q/B) / (1 + e^(q/B))
```

### 2.1 Market States
```
CREATED → OPEN → CLOSED → PENDING_ORACLE → RESOLVED
                    ↓
                DISPUTED → CANCELLED → POSTPONED
```

### 2.2 Pricing
- Binary markets use cost function: C(q) = B * ln(Σ e^(q_i/B))
- Prices represent market-implied probabilities
- Liquidity pools enable continuous trading

---

## 3. Oracle Architecture (Authority)

**AI ≠ Oracle**
- AI provides estimates only
- Oracle establishes official results

### 3.1 Resolution Flow
```
F1 Official Data → Data Normalizer → OracleAdapter → Market
                        ↑
                   AI gives ANALYZE only
```

### 3.2 Oracle Responsibilities
- Delta: Compare reference vs target lap times
- FastDriver: Identify fastest official lap driver
- Winner: Official race classification
- Constructor: Calculate best avg lap time

---

## 4. Pack System (ERC-1155) - Phase 3

### 4.1 Token ID Standard
```
tokenId = raceId * 1000000 + marketType * 10000 + outcomeId
```

### 4.2 Race Pack Contents
```
Race Collectible + Delta Voucher + FastDriver Card + Winner Card + Constructor Card
```

### 4.3 Revenue Distribution (Pack Sales)
```
60% → Protocol-owned liquidity
20% → Market/incentive rewards
10% → Insurance fund
10% → Treasury
```

---

## 5. Development Phases

### Phase 0 (Week 0) - Protocol Setup
**Decide before coding:**
- Valid lap criteria (deleted, invalid, incomplete, corrected)
- Equal lap time handling (void market OR `UNCHANGED` outcome)
- TrackRegistry: raceId, trackId, totalLaps, raceDate
- RaceRegistry: authoritative N for N-1 Delta markets
- ERC-1155 token ID encoding
- Market state transitions
- Oracle dispute mechanism

### Phase 1 (Weeks 1-4) - Core Market Infrastructure
Create contracts:
```
contracts/src/
├── markets/
│   ├── Market.sol              # Base market
│   ├── DeltaMarket.sol         # Binary FASTER/SLOWER
│   ├── FastDriverMarket.sol    # Fastest driver
│   ├── WinnerMarket.sol        # Race winner
│   ├── ConstructorMarket.sol   # Best avg lap
│   ├── LapGridFactory.sol      # Batch market creation (N-1 markets)
│   ├── PositionAggregator.sol  # Cross-market position aggregation
│   └── EnhancedMarketState.sol # Market lifecycle + claims management
├── amm/
│   ├── LMSR.sol      # Main pricing engine
│   └── LMSRMath.sol  # Formulas & safety checks
├── oracle/
│   ├── OracleAdapter.sol  # Submit resolution
│   └── DisputeResolver.sol # Handle disputes
├── treasury/
│   └── RevenueRouter.sol  # Fee distribution
└── trading/
    └── TradingRouter.sol  # User trading interface
```

### Phase 2 (Weeks 4-5) - Trading & Liquidity + Position Aggregation
- TradingRouter.sol: buy() / sell() / claim()
- Position accounting across N-1 lap markets
- PositionAggregator.sol: aggregate() / batchClaim()
- Liquidity provision per market
- Slippage protection
- EnhancedMarketState.sol: RESOLVED → CLAIMABLE → PAUSED lifecycle

### Phase 3 (Weeks 5-7) - Off-Chain Infrastructure
Build services:
```
services/
├── oracle/keeper.py         # F1 data → on-chain
├── market-indexer/indexer.py # Query data
├── market-indexer/api.py    # REST API
└── ai/feature_engineering.py # For predictions
```

### Phase 4 (Weeks 6-9) - Frontend
Create interfaces:
```
frontend/src/
├── components/
│   ├── DeltaGrid.tsx     # N-1 markets visualization
│   ├── MarketCard.tsx    # Individual market
│   ├── Portfolio.tsx     # User positions
│   └── AIInsights.tsx    # Market vs AI
├── hooks/
│   ├── useMarkets.ts
│   ├── usePositions.ts
│   └── useOracle.ts
```

### Phase 5 (Weeks 7-8) - Testing & Audit
- Unit tests: LMSR math, state transitions
- Integration tests: Full lifecycle
- Fork tests: USDC/wallet flows
- Security audit: Reentrancy, access control, oracle

### Phase 6 (Week 9) - Deployment
- Multisig governance (timelock 48h)
- Genesis liquidity seeding
- Monitoring infrastructure

### Phase 7 (Post-MVP) - Expansion
- PackManager.sol deployment
- ERC-1155 collectibles
- $PRIX token governance
- Multi-chain deployment

---

## 6. Quick Start

```bash
# Environment setup
python -m venv .venv
source .venv/bin/activate
pip install -r ai/requirements.txt

# Start backend
cd ai && uvicorn main:app --reload --port 8000

# Start frontend
cd ../frontend
npm install --legacy-peer-deps
npm start

# Compile contracts
cd ../contracts
npx hardhat compile
npx hardhat test
```

---

## 7. Contract Usage Pattern

### Trading Example (Delta Market #21)
```typescript
// Deploy DeltaMarket for Lap 20→21
const deltaMarket = await DeltaMarket.deploy(
  usdc,
  "Lap 20 vs 21 - FASTER/SLOWER",
  ["FASTER", "SLOWER"],
  200,  // 2% fee
  feeRecipient
);

// User buys FASTER position
await tradingRouter.buy(
  deltaMarket.address,  // market
  0,                    // FASTER outcomeId
  1000000               // $1 USDC
);

// Oracle resolves after race
await oracleAdapter.submitResolution(
  deltaMarket.address,
  0  // FASTER won
);

// User claims winnings
await deltaMarket.claim();
```

---

## 8. Risk Controls

### Circuit Breakers
- Max position size per user
- Market exposure limits
- Emergency pause (timelocked multisig)
- Oracle timeout handling
- Dispute resolution mechanism

### Insurance Fund
- 10% of trading fees
- Covers exploits/anomalies
- DAO-governed claims (Phase 7)

---

## 9. Development Checklist

### Current Status (MVP Focus)
- [x] Protocol specification defined
- [x] Directory structure created
- [x] Python venv with dependencies
- [x] Basic FastAPI backend (data.py)
- [x] Frontend wallet connection
- [x] MarketInterface.tsx (placeholder)
- [x] LapGridFactory.sol - batch market creation
- [x] PositionAggregator.sol - cross-market positions
- [x] EnhancedMarketState.sol - claims lifecycle
- [ ] LMSR market contracts
- [ ] Oracle integration
- [ ] Full frontend flow

### Next Steps
1. ~~Create `LMSR.sol` and `LMSRMath.sol`~~ **Completed**
2. ~~Build `Market.sol` base contract~~ **Completed**
3. ~~Implement `DeltaMarket.sol` with binary outcomes~~ **Completed**
4. ~~Add `LapGridFactory.sol` for N-1 markets~~ **Completed**
5. ~~Create `PositionAggregator.sol` for cross-market positions~~ **Completed**
6. ~~Create `EnhancedMarketState.sol` for claim lifecycle~~ **Completed**
7. Create `OracleAdapter.sol` for resolution
8. Add `TradingRouter.sol` for user interface

---

## 10. Key References

- **Protocol Spec**: `PRIXICE_Protocol_Architecture_and_Development_Flow.md`
- **Feature Specs**: See below for market types
- **Somnia**: Chain ID 50312 (testnet), USDC 0x28BEc7E30E6faee657a03e19Bf1128AaD7632A00