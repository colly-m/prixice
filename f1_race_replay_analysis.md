# F1 Race Replay Integration Analysis for PRIXICE

## Overview

The [f1-race-replay](https://github.com/IAmTomShaw/f1-race-replay) repo is a Python application built on **FastF1** that downloads, processes, and replays F1 race telemetry. It provides both **cached/batch data** and a **real-time TCP telemetry stream** (localhost:9999) that can feed prediction market analytics and chart pipelines.

---

## 1. Key Features for Race Progression Analytics

### 1.1 Telemetry Frame Data (25 FPS)

`src/f1_data.py:get_race_telemetry()` produces frames at **25 FPS** (DT = 1/25 = 0.04s). Each frame contains:

```
frame = {
  "t": 84.88,                    # seconds since session start (timeline)
  "lap": 5,                      # leader's current lap number
  "drivers": {
    "VER": {
      "x": 5303.82,              # world X coordinate
      "y": 554.94,               # world Y coordinate
      "dist": 4428.08,           # cumulative race distance (metres)
      "rel_dist": 0.7588,        # distance within current lap (0-1)
      "lap": 5,                  # current lap number
      "tyre": 3,                 # 0=SOFT, 1=MEDIUM, 2=HARD, 3=INTER, 4=WET
      "tyre_life": 12,           # laps on current compound
      "speed": 282.0,            # km/h
      "gear": 7,                 # current gear
      "drs": 1,                  # DRS active (1/0)
      "throttle": 100.0,         # throttle percentage
      "brake": 0.0,              # brake percentage
      "position": 1,             # championship position (1-22)
      "in_pit": false            # currently in pits
    },
    ...
  },
  "weather": {
    "track_temp": 24.19,
    "air_temp": 18.35,
    "humidity": 80.47,
    "wind_speed": 1.15,
    "wind_direction": 201.10,
    "rain_state": "DRY"          # "DRY" or "RAINING"
  },
  "safety_car": {                # null when no SC deployed
    "x": 3456.78,
    "y": 1234.56,
    "phase": "on_track",         # "deploying" | "on_track" | "returning"
    "alpha": 1.0                 # 0.0-1.0 fade opacity
  }
}
```

### 1.2 Pre-computed Lap Times (Critical for Delta Markets)

Broadcast alongside each frame in the telemetry stream payload:

```
payload["lap_times"] = {
  "VER": [
    {"lap": 1, "time_s": 84.859, "end_time_s": 488.072, "tyre": 0, "tyre_life": 1,
     "is_pit_entry": false, "is_out_lap": false, "is_terminal_lap": false,
     "official_gap_to_leader_s": 0.0, "official_stream_position": 1,
     "replay_end_time_s": 488.072, "line_time_s": 488.072},
    ...
  ],
  ...
}
```

This is computed from `session.laps` (official FIA lap data) merged with frame-derived fallback lap times. **This gives you the fastest lap per lap for every driver — exactly what DeltaMarket needs.**

### 1.3 Track Status & Race Events

```
payload["status_laps"] = {
  "1": {"lap": 1, "time_s_start": 0.0, "time_s_end": 180.0, "track_status": "2"},
  ...
}

payload["race_control_events"] = [
  {"time": 45.0, "category": "TC", "message": "...", "flag": "Y", "scope": "...", ...}
]
```

Track status codes: `1`=Green, `2`=Yellow, `3`=Red, `4`=Safety Car, `5`=Virtual Safety Car, `6`=SE (start), `7`=VSC end.

### 1.4 Real-time Session State

```
payload["session_data"] = {
  "time": "00:01:28",
  "time_s": 88.3,        # wall-clock replay time
  "lap": 5,              # current lap
  "leader": "VER",       # race leader code
  "total_laps": 78       # planned race distance
}
```

---

## 2. How to Download Data Before Setting Up Contracts

### 2.1 Option A: Use f1-race-replay directly (recommended for cached pickle files)

```bash
# 1. Clone the repo
git clone https://github.com/IAmTomShaw/f1-race-replay
cd f1-race-replay

# 2. Create venv and install
python3 -m venv venv
source venv/bin/activate
pip install fastf1 pandas numpy arcade pyside6 questionary rich

# 3. Download race data (creates .fastf1-cache/ and computed_data/)
# Forces fresh download from F1/FastF1 API:
python main.py --viewer --year 2024 --round 4 --refresh-data

# Subsequent runs load from pickle cache (fast):
python main.py --viewer --year 2024 --round 4
```

**Cache locations:**
- `.fastf1-cache/` — FastF1's native HTTP cache (raw API responses)
- `computed_data/{event}_{race/sprint}_telemetry.pkl` — processed frames with all telemetry, lap times, track statuses, weather, pit windows, driver colors

### 2.2 Option B: Programmatic download via FastF1 API (same libraries as existing PRIXICE AI)

Your existing `ai/app/services/telemetry.py` already uses FastF1's `Ergast` API. You can extend it to use FastF1's session API for full telemetry:

```python
import fastf1
import pickle
import os

os.makedirs('.fastf1-cache', exist_ok=True)
fastf1.Cache.enable_cache('.fastf1-cache')

def download_race_data(year: int, round_num: int):
    session = fastf1.get_session(year, round_num, 'R')
    session.load(telemetry=True, weather=True, livedata=False)

    # Session-level data
    results = session.results.to_dict('records')
    schedule = session.event.to_dict()

    # Per-driver lap times (official)
    lap_data = {}
    for driver_num in session.drivers:
        driver_code = session.get_driver(driver_num)['Abbreviation']
        driver_laps = session.laps.pick_drivers(driver_num)
        lap_data[driver_code] = [
            {
                'lap': int(row['LapNumber']),
                'time_s': row['LapTime'].total_seconds() if pd.notna(row['LapTime']) else None,
                'tyre': str(row['Compound']),
                'tyre_life': int(row['TyreLife']) if pd.notna(row['TyreLife']) else 0,
                'position': int(row['Position']) if pd.notna(row['Position']) else None,
                'pit_in': row['PitInTime'].total_seconds() if pd.notna(row['PitInTime']) else None,
                'pit_out': row['PitOutTime'].total_seconds() if pd.notna(row['PitOutTime']) else None,
            }
            for _, row in driver_laps.iterrows()
        ]

    # Track statuses (Safety Car, VSC, etc.)
    track_status = session.track_status.to_dict('records')

    return {
        'raceId': f"{schedule.get('race_name', '')}-{year}",
        'results': results,
        'lap_data': lap_data,
        'track_statuses': track_status,
        'max_lap': session.laps['LapNumber'].max() if len(session.laps) > 0 else 0,
    }
```

### 2.3 Data needed before contract deployment (Phase 1)

Before deploying Delta markets on-chain, download:

1. **Total laps per race** — from `session.laps.max()` or `session.event`
2. **Official lap times per driver per lap** — from `session.laps` (Driver, LapNumber, LapTime, Position)
3. **Race results** — `session.results` (finishing position, status, gaps)
4. **Track statuses** — `session.track_status` (for Safety Car/VSC events)

This populates `OracleAdapter.sol` which stores:
```solidity
struct LapTime {
    uint256 lapNumber;
    uint256 bestTime;       // seconds * 1e3 (millisecond precision)
    uint256 timestamp;      // block.timestamp at submission
    bytes32 driverHash;     // keccak256(driverCode)
    bool valid;             // valid = not deleted/invalid
}
```

---

## 3. Real-time Graph Line Movement Integration

### 3.1 Two ingestion paths

| Path | Source | Latency | Use Case |
|------|--------|---------|----------|
| **Cached/Pickle** | `computed_data/*.pkl` or FastF1 session | Batch (download once) | Backend oracle data, AI training |
| **TCP Telemetry Stream** | `localhost:9999` (TelemetryStreamServer) | ~40ms (25 FPS) | Real-time chart line updates |

### 3.2 Real-time stream payload structure

```json
{
  "frame_index": 2122,
  "total_frames": 148011,
  "is_paused": false,
  "playback_speed": 1.0,
  "track_status": "2",
  "session_data": { "time": "00:01:24", "time_s": 84.88, "lap": 5, "leader": "VER", "total_laps": 78 },
  "frame": { ...full frame with drivers, weather, safety_car... },
  "lap_times": { ...per-driver lap time history... },
  "race_control_events": [ ...FIA messages up to current time... ],
  "track_geometry": { ...track x/y coordinates... }  // sent every ~4.8s
}
```

### 3.3 Chart data extraction from stream

For **Delta Grid live price updates** (your Dappfeatures.md Section 9):

1. **X-axis (timestamp)**: Use `session_data.time_s` (cumulative race seconds) as the chart timestamp
2. **Event time (lap number)**: Use `frame.lap` (leader's lap) as the logical X position — this aligns with `lap.number` in your DataProcessor
3. **Fastest lap per lap**: Extract from `lap_times` payload — find min `time_s` for each lap number across all drivers
4. **Simulated real-time mode**: Use `playback_speed` and `is_paused` to control chart streaming speed, similar to your `streamProgress` watermark

Example extraction per frame:
```python
# In a TCP stream consumer:
def on_frame(data):
    current_lap = data['session_data']['lap']
    current_time = data['session_data']['time_s']
    
    # Get fastest lap time for current lap from pre-computed lap_times
    lap_times = data.get('lap_times', {})
    fastest_this_lap = min(
        (entry for entries in lap_times.values() for entry in entries if entry['lap'] == current_lap),
        key=lambda e: e['time_s'] if e['time_s'] > 0 else float('inf'),
        default=None
    )
    
    if fastest_this_lap:
        # Emit to frontend chart: { lap: current_lap, time: fastest_this_lap['time_s'], timestamp: current_time }
        chart_data.append({
            'x': current_lap,           # event time (lap number)
            'y': fastest_this_lap['time_s'],  # lap time value
            'ts': current_time,         # arrival/processing time
        })
```

### 3.4 Connecting from frontend

Your existing `frontend/src/services/api.ts` calls `GET /api/data/races/{raceId}` for batch data. You can add a **WebSocket bridge** in `ai/main.py` that:

1. Connects to the f1-race-replay TCP stream (localhost:9999)
2. Republishes frames as WebSocket messages to frontend
3. Frontend uses `useSWR` subscription to update charts in real-time

```python
# ai/app/routes/stream.py - WebSocket bridge
from fastapi import WebSocket, APIRouter
import socket, threading, json

router = APIRouter()

@router.websocket("/ws/telemetry/{race_id}")
async def telemetry_websocket(websocket: WebSocket, race_id: str):
    await websocket.accept()
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    sock.connect(('localhost', 9999))
    while True:
        data = sock.recv(4096)
        if data:
            await websocket.send_text(data.decode())
```

---

## 4. Recommended Integration Steps

### Step 1: Download historical data (pre-contract)

```bash
# Use the existing AI backend's fastf1 setup (already has cache at /tmp/fastf1_cache)
# Add to ai/app/services/telemetry.py:

async def get_race_telemetry_batch(year: int, round_num: int, session_type: str = 'R'):
    import fastf1, pandas as pd
    session = fastf1.get_session(year, round_num, session_type)
    session.load(telemetry=True, weather=True, livedata=False)
    
    lap_times = {}
    for driver_no in session.drivers:
        code = session.get_driver(driver_no)['Abbreviation']
        driver_laps = session.laps.pick_drivers(driver_no)
        lap_times[code] = []
        for _, lap in driver_laps.iterrows():
            lap_times[code].append({
                'lap': int(lap['LapNumber']),
                'time_ms': int(lap['LapTime'].total_seconds() * 1000) if pd.notna(lap['LapTime']) else 0,
                'driver': code,
                'valid': lap.get('Deleted') == False and pd.notna(lap['LapTime']),
                'tyre': str(lap['Compound']) if pd.notna(lap['Compound']) else 'UNKNOWN',
            })
    
    return {
        'raceId': f"round-{round_num}-{year}",
        'totalLaps': int(session.laps['LapNumber'].max()),
        'drivers': lap_times,
        'results': session.results.to_dict('records'),
        'trackStatus': session.track_status.to_dict('records'),
    }
```

### Step 2: Extend API with telemetry endpoint

Add to `ai/app/routes/data.py`:
```python
@router.get("/races/{race_id}/telemetry")
async def get_telemetry(race_id: str):
    year, circuit = parse_race_id(race_id)  # reuse existing logic
    round_num = find_round(circuit, year)
    return await f1_service.get_race_telemetry_batch(year, round_num)
```

### Step 3: Submit to OracleAdapter pre-race

```python
# In keeper.py (oracle service)
# Called after downloading + before race starts
async def prepare_oracle(race_id: str):
    telemetry = await api.get(f"/api/data/races/{race_id}/telemetry")
    
    for driver_code, laps in telemetry['drivers'].items():
        lap_numbers = [l['lap'] for l in laps]
        best_times = [l['time_ms'] for l in laps]
        driver_hashes = [keccak(l['driver']) for l in laps]
        validity = [l['valid'] for l in laps]
        
        # Submit via OracleAdapter.submitRaceData()
        oracle.submitRaceData(race_id, lap_numbers, best_times, driver_hashes, validity)
```

### Step 4: Real-time chart streaming

- Start f1-race-replay with `--telemetry` flag
- WebSocket bridge relays TCP stream to frontend
- Frontend `DeltaGrid` updates prices based on `session_data.lap` and fastest lap per lap from `lap_times`

---

## 5. Data Gaps & Recommendations

### Gaps in current PRIXICE stack

1. **`OracleAdapter.sol` uses `driverHash` (bytes32)** — need to define hash function (e.g., `keccak256(abi.encodePacked(driverCode))`)
2. **Millisecond precision** — `LapTime` struct uses `uint256 bestTime` but no unit specified; f1-race-replay provides times in seconds (float), need millisecond conversion
3. **`resolveWinner` compares lap times** — should be based on finishing position, not best lap time (fix needed in OracleAdapter.sol:90-94)
4. **No live data source** — f1-race-replay's TCP stream can provide real-time positions, but only for replay (historical) data, not live races
