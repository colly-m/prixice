# PRIXICE - F1 Prediction Markets

A decentralized F1 prediction market platform using **LMSR AMM** pricing, built on Somnia's high-performance L1 (Solidity) with a Stacks port in Clarity. Integrates with [f1-race-replay](https://github.com/IAmTomShaw/f1-race-replay) for FastF1-powered race telemetry data.

## Project Structure

```
fomu1-ex/
├── contracts/     # Solidity (EVM/Somnia) + Clarity (Stacks) smart contracts
│   ├── src/           # Solidity contracts (LMSRMath, DeltaMarket, OracleAdapter)
│   ├── contracts/     # Clarity contracts (lmsr.clar, lmsr-math.clar, usdc-token.clar, etc.)
│   ├── tests/         # TypeScript tests via Clarinet SDK + vitest
│   ├── Clarinet.toml  # Clarity project manifest
│   └── package.json   # Clarinet/vitest dependencies
├── frontend/      # React + TypeScript frontend (Delta Grid, wallet, charts)
├── ai/           # Python FastAPI backend (FastF1-backed F1 data API)
├── .venv/        # Python virtual environment (USE THIS, not venv/)
├── scripts/      # Helper scripts (start_api.sh, api_call.sh)
├── frontend/.nvmrc  # Pinned Node.js version (v20.18.3)
├── README.md
└── Dappfeatures.md   # Full product feature specification
```

## Quick Start

### 1. Start the API Backend (Terminal 1)

The FastAPI backend runs on port 8000 and provides F1 race data via FastF1.

```bash
# Start the backend (handles caching, pid management, health checks)
./scripts/start_api.sh

# Check status
./scripts/start_api.sh --status
```

This script:
- Uses Python from `.venv/bin/python` (not the stale `venv/`)
- Writes logs to `/tmp/prixice-api.log`
- Tracks PID in `/tmp/prixice-api.pid`
- Waits up to 60s for health check to pass

Verify: `curl http://localhost:8000/health` → `{"status":"ok","ws_telemetry":true}`

### 2. Fetch Race Telemetry (Testing)

```bash
# Use the helper script with auto-start and retry
./scripts/api_call.sh "/api/data/races/monaco-2024/telemetry"

# Or with output file
./scripts/api_call.sh "/api/data/races/bahrain-2024/telemetry" -o /tmp/telemetry.json

# Or raw curl
curl http://localhost:8000/api/data/races/monaco-2024/telemetry
```

Response includes:
- `driver_lap_times` — per-driver lap times (ms) with tyre, pit stops, position
- `fastest_laps` — fastest lap per lap number across all drivers
- `results` — official race classification
- `track_statuses` — Safety Car, VSC, yellow flag events

Telemetry is cached as pickle in `/tmp/prixice_pickle/` — first call takes ~27s (FastF1 download), subsequent calls return in ~0.1s.

#### Available Race IDs (2024 season)
`bahrain-2024`, `saudi-arabia-2024`, `australia-2024`, `azerbaijan-2024`, `miami-2024`, `monaco-2024`, `spain-2024`, `austria-2024`, `canada-2024`, `great-britain-2024`, `hungary-2024`, `belgium-2024`, `netherlands-2024`, `italy-2024`, `azerbaijan-sprint-2024`, `usa-2024`, `mexico-city-2024`, `las-vegas-2024`, `qatar-2024`, `japan-2024`, `saudi-arabia-sprint-2024`, `miami-sprint-2024`, `austria-sprint-2024`, `belgium-sprint-2024`

### 3. Start the Frontend (Terminal 2)

The frontend dev server runs on port 3000.

```bash
# Fastest method — uses startup script with filesystem sync
/home/collins/f1-dapp-start.sh
```

This script:
- Uses Node.js v20 (via nvm) — system Node v26 is incompatible with react-scripts
- Syncs source to `/tmp/f1-install/` for fast ext4 filesystem access (the `/mnt/c/` Windows mount is too slow for Node.js module loading)

Or manually:
```bash
cd /mnt/c/Users/collins/Dapps/fomu1-ex/frontend
export NVM_DIR="$HOME/.nvm"; [ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh"
nvm use 20
BROWSER=none npm start
```

Verify: `http://localhost:3000` → "F1 lap trading dApp"

### 4. WebSocket Telemetry Stream (Optional, Live Races)

The backend exposes a WebSocket endpoint that bridges to the f1-race-replay TCP stream:

```
ws://localhost:8000/ws/telemetry/{raceId}
```

When the f1-race-replay TCP stream is active on `localhost:9999`, WebSocket frames relay `session_data` with live lap information. The frontend connects automatically when "Simulated Real-Time" mode is enabled. If no TCP stream is available, the frontend falls back to batch replay using cached telemetry data.

## Running Contracts

### Solidity (Somnia/EVM)

```bash
cd contracts
npm install
npx hardhat compile
npx hardhat test
```

Test files: `contracts/forge-test/LMSRMath.t.sol`

### Clarity (Stacks)

The Clarity contracts implement the same LMSR prediction market AMM on Stacks, ported from the Solidity contracts.

```bash
cd contracts

# Install dependencies
npm install

# Type-check all contracts
npx clarinet check

# Run tests (pipe through cat on WSL to prevent hanging)
npx vitest run 2>&1 | cat

# Or with explicit single-thread flag
npx vitest run --poolOptions.threads.singleThread=true
```

**Test files:**
- `tests/lmsr-math.test.ts` — 18 tests for fixed-point math (exp, ln, cost-binary, binary-price)
- `tests/usdc-token.test.ts` — 10 tests for SIP-010 mock USDC token
- `tests/lmsr.test.ts` — 41 tests for market lifecycle, trading, resolution, claims
- `tests/lap-grid-factory.test.ts` — 33 tests for batch market creation factory
- `tests/oracle-adapter.test.ts` — 36 tests for oracle data submission and resolution

**102 tests pass total.**

**Simnet accounts:**
- Deployer: `ST3N7D4F8TDBNPAN7W6CJ5RGF5DAW5MGHNEGTCR6R`
- Wallet 1: `ST119ZRVPZ7HJZPF0R5FGKXC00AWMPPJ3Z7MFMYP3`

**Key contracts:**
| Contract | File | Description |
|----------|------|-------------|
| lmsr | `contracts/contracts/lmsr.clar` | Core LMSR binary prediction market AMM |
| lmsr-math | `contracts/contracts/lmsr-math.clar` | Fixed-point math: exp, ln, cost-binary, binary-price |
| usdc-token | `contracts/contracts/usdc-token.clar` | Mock SIP-010 USDC token (mint, transfer, balance) |
| sip010-trait | `contracts/contracts/sip010-trait.clar` | SIP-010 fungible token trait definition |
| delta-market | `contracts/contracts/delta-market.clar` | Constants and error codes for delta markets |
| lap-grid-factory | `contracts/contracts/lap-grid-factory.clar` | Factory for batch market creation (N-1 markets per race) |
| oracle-adapter | `contracts/contracts/oracle-adapter.clar` | Oracle data submission and market resolution |

**Contract configuration:**
- `Clarinet.toml` — Project manifest, defines all contracts with epoch 2.5
- `.env` — Environment variables for frontend integration
- `vitest.config.ts` — Vitest configuration with Clarinet environment
- `package.json` — Dependencies: `@stacks/clarinet-sdk`, `@stacks/transactions`, `vitest-environment-clarinet`





**Frontend integration:**
- `frontend/src/config/stacks.ts` — Wallet connection via `@stacks/connect`, network config
- `frontend/src/config/contracts.ts` — Contract addresses for Stacks
- `frontend/src/hooks/useDeltaMarket.ts` — Clarity contract interaction hooks
- `frontend/.env` — Environment variables for RPC URLs and contract addresses

## Development Notes

- **Python venv**: Use `.venv/` (located at project root). The `venv/` directory at project root is stale and incomplete.
- **Node.js**: Pinned to `v20.18.3` via `frontend/.nvmrc`. System Node v26 causes react-scripts to hang (~2min config load).
- **Filesystem**: `/mnt/c/` (Windows mount) is too slow for Node.js module loading. The startup script syncs to `/tmp/f1-install` (ext4) automatically.
- **fastf1 cache**: API requires `/tmp/fastf1_cache` to exist or `fastf1.enable_cache()` will fail. Created automatically by `start_api.sh`.
- **FastF1 data**: Downloaded from F1's official API via the `fastf1` library. Cached at `/tmp/fastf1_cache`.
- **f1-race-replay**: Clone from [GitHub](https://github.com/IAmTomShaw/f1-race-replay) and run with TCP output to `localhost:9999` for live streaming. See `Dappfeatures.md` for WebSocket integration details.

## Somnia Integration

- **Chain ID**: 50312 (testnet), 5031 (mainnet)
- **RPC**: https://api.infra.mainnet.somnia.network/
- **USDC**: `0x28BEc7E30E6faee657a03e19Bf1128AaD7632A00`
- **VRF**: `0x606b2B36516AB7479D1445Ec14B6B39B44901bf8`
- **DeltaGrid contract**: `LapGridFactory.sol` batches creation of N-1 Delta markets per race

## Stacks Integration

The Clarity contracts run on the Stacks blockchain, using Bitcoin as settlement layer.

**Network configuration (`frontend/.env`):**
```
REACT_APP_STACKS_NETWORK=testnet           # or "mainnet"
REACT_APP_STACKS_RPC_URL=https://api-testnet.hiro.so
REACT_APP_STACKS_API_URL=https://api-testnet.hiro.so
REACT_APP_CONTRACT_DEPLOYER=ST3N7D4F8TDBNPAN7W6CJ5RGF5DAW5MGHNEGTCR6R
REACT_APP_LMSR_CONTRACT=ST3N7D4F8TDBNPAN7W6CJ5RGF5DAW5MGHNEGTCR6R.lmsr
REACT_APP_USDC_CONTRACT=ST3N7D4F8TDBNPAN7W6CJ5RGF5DAW5MGHNEGTCR6R.usdc-token
```

**Clarinet.toml** — Defines all Clarity contracts with epoch 2.5:
```toml
[project]
name = "fomu1-stacks"
epoch = "2.5"

[contracts.lmsr]
path = "contracts/lmsr.clar"
epoch = "2.5"
```

**Wallet connection flow:**
1. User clicks "Connect Wallet" → `WalletConnect.tsx` calls `getOrPromptAddress()`
2. `@stacks/connect` `UserSession` opens Hiro Wallet / Stacks Connect popup
3. User signs in → `userSession.loadUserData()` returns the Stacks address
4. Contract calls use `signAndSendTransaction()` with `stx_callContract` method

**AI backend** — `ai/app/services/keeper.py` and `ai/app/services/demo_oracle_submit.py` now use the `stacks-sdk` Python library to submit race results to the OracleAdapter contract.

## Key Files

| Component | Path | Notes |
|-----------|------|-------|
| Telemetry API | `ai/app/routes/data.py:68` | `/api/data/races/{race_id}/telemetry` endpoint |
| Telemetry service | `ai/app/services/telemetry.py` | FastF1 + Ergast fallback, pickle caching |
| Oracle keeper | `ai/app/services/keeper.py` | Bridges telemetry → `OracleAdapter.submitRaceData()` |
| API startup | `scripts/start_api.sh` | nohup-based with health checks |
| API caller | `scripts/api_call.sh` | Auto-start + 3x retry |
| Frontend start | `/home/collins/f1-dapp-start.sh` | Syncs to ext4, Node v20 |
| LMSR pricing | `frontend/src/services/lmsr.ts` | Number-based math for TS, 5% slippage buffer |
| LMSRMath | `contracts/src/amm/LMSRMath.sol` | PRBMath SD59x18 with log-sum-exp trick |
| LMSR (Clarity) | `contracts/contracts/lmsr.clar` | Clarity LMSR AMM (2-outcome binary markets) |
| LMSR Math (Clarity) | `contracts/contracts/lmsr-math.clar` | Fixed-point exp/ln/cost-of-trade in Clarity |
| USDC (Clarity) | `contracts/contracts/usdc-token.clar` | Mock SIP-010 USDC token |
| DeltaGrid | `frontend/src/components/DeltaGrid.tsx` | Race-paced replay, WebSocket integration, zoom controls |
| LapTimeChart | `frontend/src/components/LapTimeChart.tsx` | Dynamic X-axis zoom, ReferenceArea for current lap |
| DataProcessor | `frontend/src/services/dataProcessor.ts` | `sliceByLap()`, `processIncremental()` |
| wsBridge | `ai/app/services/wsBridge.py` | WebSocket → TCP stream to localhost:9999 |
| Stacks wallet | `frontend/src/config/stacks.ts` | `@stacks/connect` UserSession, network config, env vars |
| Stacks hooks | `frontend/src/hooks/useDeltaMarket.ts` | Clarity contract call hooks (buy, sell, claim, create-market) |
