# Delta Market Development Guide

## 1. Overview

Delta markets are the core PRIXICE product - binary prediction markets that ask:
"Will the next valid lap be FASTER or SLOWER than its preceding reference lap?"

### Key Concept
- **NOT predicting which lap number**
- **PREDICTING lap time comparison**

## 2. Market Creation (N-1 Rule)

### For N-lap races:
```
Total Delta markets = N - 1
```

### Example: 78-lap Monaco GP
```
Lap 1 → Lap 2   (Delta #1)
Lap 2 → Lap 3   (Delta #2)
Lap 3 → Lap 4   (Delta #3)
...
Lap 77 → Lap 78 (Delta #77)
```

**Result**: 77 independent binary markets

### Data Model
```typescript
interface DeltaMarket {
  id: number          // Sequential (1 to N-1)
  raceId: string      // e.g., "monaco-2024"
  referenceLap: number // Lap N being compared
  targetLap: number    // Lap N+1 being predicted
  outcome: "FASTER" | "SLOWER" | "UNCHANGED"
  open: boolean       // Trading status
  resolved: boolean   // Race occurred
  liquidity: bigint   // USDC in pool
}
```

## 3. Development Phases

### Phase 3.1: DeltaMarket.sol Core
Create binary LMSR market:

```solidity
DeltaMarket {
  uint256 referenceLap;
  uint256 targetLap;
  string[] outcomes = ["FASTER", "SLOWER"];
  int256[] quantities; // [q0, q1] for FASTER/SLOWER positions
  uint256 B;           // Liquidity parameter
  bool resolved;
}
```

### Phase 3.2: Lap Validation Rules
Before deployment, decide:
- **Valid lap** = completed, not deleted, not invalid
- **Reference lap** = must be valid before market opens
- **Equal time** = market void OR `UNCHANGED` outcome

### Phase 3.3: Oracle Resolution
```typescript
// After race
const referenceTime = getLapTime(referenceLap);
const targetTime = getLapTime(targetLap);

if (targetTime < referenceTime) {
  resolve("FASTER");
} else if (targetTime > referenceTime) {
  resolve("SLOWER");
} else {
  resolve("UNCHANGED"); // if implemented
}
```

## 4. Contract Implementation

### 4.1 Market.sol Base Structure
```solidity
constructor(
  address usdc,
  string memory question,
  string[] memory outcomes,
  uint256 B,           // Liquidity depth
  uint256 feeBP = 100  // 1% fee
)
```

### 4.2 Delta Market Extension
```solidity
DeltaMarket {
  struct LapComparison {
    uint256 referenceLap;
    uint256 targetLap;
    uint256 referenceBestTime;
    uint256 targetBestTime;
  }
  
  function submitResolution(
    uint256 referenceLapTime,
    uint256 targetLapTime,
    bool useOfficialData  // Must be official classification
  ) external onlyOwner
}
```

### 4.3 Trading Flow
```
User → buy(FASTER, $100) → Pay $100 → Receive FASTER position
User → buy(SLOWER, $50) → Pay $50 → Receive SLOWER position
Liquidity pool maintains: q_FASTER + q_SLOWER = constant
```

### 4.4 Price Calculation (LMSR)
```
Price(FASTER) = e^(q_FASTER/B) / (e^(q_FASTER/B) + e^(q_SLOWER/B))
```

## 5. Frontend Integration

### 5.1 Delta Grid Display
```typescript
const markets = [
  { ref: 20, target: 21, faster: 63, slower: 37, liq: 128400 },
  { ref: 21, target: 22, faster: 47, slower: 53, liq: 89200 },
  { ref: 22, target: 23, faster: 71, slower: 29, liq: 156700 },
];
```

### 5.2 Trade Component
```tsx
interface DeltaTradeProps {
  market: DeltaMarket;
  onTrade: (outcome: "FASTER" | "SLOWER", amount: number) => void;
}
```

### 5.3 Live Update Pattern
```tsx
// Update every 5 seconds during race
useEffect(() => {
  const interval = setInterval(fetchPrices, 5000);
  return () => clearInterval(interval);
}, []);
```

## 6. Testing Strategy

### 6.1 Unit Tests
```bash
- LMSR price calculations
- Buy/sell cost functions
- Quantity updates
- Fee distribution
- Resolution logic
```

### 6.2 Integration Tests
```bash
- Full market lifecycle
- Lap time comparison scenarios
- Equal time handling
- Oracle timeout
- Market cancellation
```

## 7. Deployment Checklist

### Pre-Launch
- [ ] Valid lap rules documented
- [ ] Equal time resolution defined
- [ ] Oracle source verified (FIA official)
- [ ] Liquidity parameter B calibrated
- [ ] Maximum position size set
- [ ] Dispute mechanism tested

### Race Day
- [ ] Markets created before formation lap
- [ ] Oracle address confirmed
- [ ] Emergency pause ready
- [ ] Fee recipient set
- [ ] Monitoring alerts active

## 8. Key Configuration

### Parameters to Tune
| Parameter | Typical Value | Notes |
|-----------|---------------|-------|
| B (Liquidity) | 100-1000 USDC | Higher = wider range |
| Fee | 1-2% | Protocol revenue |
| Resolution Time | Race finish + 10min | Oracle delay |
| Max Position | 5% of liquidity | Risk management |

### Market Count by Track
```
Markets: N-1 (where N = total scheduled laps)

Examples:
- Monaco GP (78 laps) → 77 markets
- Monza (53 laps) → 52 markets  
- Silverstone (52 laps) → 51 markets
- Spa (44 laps) → 43 markets
```

### Total Liquidity Estimate
```
Base liquidity: $500,000 - $1,000,000 pool-wide
Per-market allocation: Based on historical volume patterns
Expected volume per market: $10,000 - $100,000
```

## 9. Next Steps

1. Enhance DeltaMarket.sol with full LMSR logic
2. Create LapGridFactory.sol for batch market creation
3. Build OracleAdapter for FIA data ingestion
4. Design Delta Grid UI with live updates
5. Implement dispute resolution mechanism
