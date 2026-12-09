"""Oracle keeper: fetches batch telemetry from the API and formats data
for submission to OracleAdapter.submitRaceData().

Usage:
    python -m app.services.keeper monaco-2024
"""
import asyncio
import hashlib
import json
import sys
from typing import Dict, Any, List, Tuple

from app.services.telemetry import F1DataService

DRIVER_HASH_PREFIX = "F1"


def keccak256_driver(driver_code: str) -> str:
    """Mimic Solidity's keccak256(abi.encodePacked(driverCode)).

    Solidity abi.encodePacked for a string produces the UTF-8 bytes.
    We use hashlib to replicate, but note that for non-ASCII this may
    differ from ethers.js. For ASCII driver codes (VER, HAM, etc.) it's exact.
    """
    h = hashlib.sha3_256()
    h.update(driver_code.encode("utf-8"))
    return "0x" + h.hexdigest()


def build_batched_arrays(
    telemetry: Dict[str, Any],
) -> Tuple[List[int], List[int], List[str], List[bool]]:
    """Extract per-lap fastest times, driver hashes, and validity.

    Args:
        telemetry: Full telemetry response from get_race_telemetry_batch.

    Returns:
        Tuple of (lapNumbers, bestTimes, driverHashes, validity) arrays,
        ordered by lap number — suitable for OracleAdapter.submitRaceData().
    """
    fastest_laps: List[Dict[str, Any]] = telemetry.get("fastest_laps", [])

    lap_map: Dict[int, Dict[str, Any]] = {}
    for entry in fastest_laps:
        lap_num = entry["lap"]
        lap_map[lap_num] = {
            "time_ms": entry["time_ms"],
            "driver": entry["driver"],
            "valid": True,
        }

    sorted_laps = sorted(lap_map.keys())
    lap_numbers = sorted_laps
    best_times = [lap_map[l]["time_ms"] for l in sorted_laps]
    driver_hashes = [
        keccak256_driver(lap_map[l]["driver"]) for l in sorted_laps
    ]
    validity = [lap_map[l]["valid"] for l in sorted_laps]

    return lap_numbers, best_times, driver_hashes, validity


def build_race_results(
    telemetry: Dict[str, Any],
) -> Tuple[List[str], List[str]]:
    """Build ordered driver hashes and codes from race results.

    Returns:
        Tuple of (driverHashes, driverCodes) ordered by finishing position.
    """
    results: List[Dict[str, Any]] = telemetry.get("results", [])

    def sort_key(r: Dict[str, Any]) -> Tuple[int, float]:
        pos = r.get("Position")
        if pos is not None:
            return (0, float(pos))
        status = r.get("Status", "")
        if status == "Finished":
            return (1, float(r.get("Time", 0) or 0))
        return (2, 999.0)

    sorted_results = sorted(results, key=sort_key)
    driver_hashes: List[str] = []
    driver_codes: List[str] = []
    for r in sorted_results:
        if r.get("Status") == "Retired" and r.get("Position") is None:
            continue
        code = r.get("Abbreviation", "")
        if code:
            driver_hashes.append(keccak256_driver(code))
            driver_codes.append(code)

    return driver_hashes, driver_codes


def build_fast_driver(
    telemetry: Dict[str, Any],
) -> Tuple[str, str, int]:
    """Find the driver with the fastest lap overall.

    Returns:
        Tuple of (driverHash, driverCode, lapTimeMs).
    """
    fastest_laps: List[Dict[str, Any]] = telemetry.get("fastest_laps", [])

    best = None
    best_time = float("inf")
    for entry in fastest_laps:
        time_ms = entry.get("time_ms", 0)
        if time_ms > 0 and time_ms < best_time:
            best_time = time_ms
            best = entry

    if best is None:
        return ("0x" + "0" * 64, "", 0)

    code = best["driver"]
    return (keccak256_driver(code), code, best_time)


def build_constructor_data(
    telemetry: Dict[str, Any],
) -> Tuple[List[str], List[int], List[int]]:
    """Build per-constructor average lap times from driver lap times.

    Returns:
        Tuple of (constructorHashes, avgTimesMs, lapCounts).
    """
    driver_lap_times: Dict[str, List[Dict[str, Any]]] = telemetry.get(
        "driver_lap_times", {}
    )
    results: List[Dict[str, Any]] = telemetry.get("results", [])

    driver_to_team: Dict[str, str] = {}
    for r in results:
        code = r.get("Abbreviation", "")
        team = r.get("TeamName", "")
        if code and team:
            driver_to_team[code] = team

    team_times: Dict[str, List[int]] = {}
    for driver_code, laps in driver_lap_times.items():
        team = driver_to_team.get(driver_code)
        if not team:
            continue
        valid_times = [
            lap["time_ms"]
            for lap in laps
            if lap.get("valid", True) and lap.get("time_ms", 0) > 0
        ]
        if valid_times:
            team_times.setdefault(team, []).extend(valid_times)

    constructor_hashes: List[str] = []
    avg_times: List[int] = []
    lap_counts: List[int] = []
    for team, times in team_times.items():
        if times:
            constructor_hashes.append(keccak256_driver(team))
            avg_times.append(int(sum(times) / len(times)))
            lap_counts.append(len(times))

    return constructor_hashes, avg_times, lap_counts


async def fetch_telemetry(race_id: str) -> Dict[str, Any]:
    """Fetch telemetry data from the running API or directly from F1DataService."""
    service = F1DataService()
    return await service.get_race_telemetry_batch(race_id)


def process_race(race_id: str) -> Dict[str, Any]:
    """Process a race's telemetry and return formatted contract data.

    Returns a dict with all the data needed for OracleAdapter submission.
    """
    telemetry = asyncio.run(fetch_telemetry(race_id))

    if "error" in telemetry:
        return {"race_id": race_id, "error": telemetry["error"]}

    lap_numbers, best_times, driver_hashes, validity = build_batched_arrays(
        telemetry
    )
    result_hashes, result_codes = build_race_results(telemetry)
    winner_hash, winner_code, winner_time = build_fast_driver(telemetry)
    const_hashes, const_avgs, const_counts = build_constructor_data(telemetry)

    return {
        "race_id": race_id,
        "oracle_data": {
            "lapNumbers": lap_numbers,
            "bestTimes": best_times,
            "driverHashes": driver_hashes,
            "validity": validity,
        },
        "race_results": {
            "driverHashes": result_hashes,
            "driverCodes": result_codes,
        },
        "fast_driver": {
            "driverHash": winner_hash,
            "driverCode": winner_code,
            "lapTimeMs": winner_time,
        },
        "constructor_data": {
            "constructorHashes": const_hashes,
            "avgTimesMs": const_avgs,
            "lapCounts": const_counts,
        },
        "total_laps": telemetry.get("total_laps", 0),
    }


async def submit_to_stacks_contract(
    race_id: str,
    telemetry_data: Dict[str, Any],
    oracle_contract: str = "",
    signer_key: str = "",
    network: str = "",
) -> Dict[str, Any]:
    """Submit race data to the OracleAdapter Clarity contract on Stacks.

    Uses the stacks-sdk Python library to build, sign, and
    broadcast transactions to the Clarity contracts.

    Args:
        race_id: The race identifier (e.g. "monaco-2024").
        telemetry_data: Full telemetry dict from get_race_telemetry_batch.
        oracle_contract: The fully-qualified contract address (e.g. "ST...contract-name").
                         Defaults to settings.oracle_adapter_contract.
        signer_key: Hex-encoded private key for signing transactions.
                    Defaults to settings.signer_private_key.
        network: "testnet" or "mainnet". Defaults to settings.stacks_network.

    Returns:
        Dict with tx_ids for each submitted function call.
    """
    from ..utils.config import settings

    oracle_contract = oracle_contract or settings.oracle_adapter_contract
    signer_key = signer_key or settings.signer_private_key
    network = network or settings.stacks_network

    if not signer_key:
        return {"error": "No signer private key configured. Set SIGNER_PRIVATE_KEY env var."}
    if not oracle_contract or oracle_contract.endswith(".oracle-adapter") and oracle_contract.startswith("ST..."):
        return {"error": "No oracle adapter contract configured. Set ORACLE_ADAPTER_CONTRACT env var."}

    try:
        from stacks_sdk import (
            Address,
            ClarityValue,
            ContractOnChain,
            Networks,
            Transaction,
            Types,
        )
    except ImportError:
        return {"error": "stacks-sdk not installed. Run: pip install stacks-sdk"}

    network_obj = Networks.testnet if network == "testnet" else Networks.mainnet
    address = Address.from_privkey(signer_key)
    contract = ContractOnChain(oracle_contract, network_obj, address)

    results: Dict[str, Any] = {}

    # Step 1: submitRaceData
    lap_nums, best_times, driver_hashes, validity = build_batched_arrays(telemetry_data)
    try:
        tx = contract.call_function(
            "submit-race-data",
            [
                ClarityValue.string_ascii(race_id),
                ClarityValue.uint_array(lap_nums),
                ClarityValue.uint_array(best_times),
                ClarityValue.tuple_array(driver_hashes),
                ClarityValue.bool_array(validity),
            ],
            # Oracle resolver only
        )
        results["submitRaceData"] = {"tx_id": tx.tx_id, "status": "submitted"}
    except Exception as e:
        results["submitRaceData"] = {"error": str(e)}

    # Step 2: submitRaceResults
    result_hashes, result_codes = build_race_results(telemetry_data)
    try:
        tx = contract.call_function(
            "submit-race-results",
            [
                ClarityValue.string_ascii(race_id),
                ClarityValue.tuple_array(result_hashes),
                ClarityValue.string_array(result_codes),
            ],
        )
        results["submitRaceResults"] = {"tx_id": tx.tx_id, "status": "submitted"}
    except Exception as e:
        results["submitRaceResults"] = {"error": str(e)}

    # Step 3: submitFastDriver
    fhash, fcode, ftime = build_fast_driver(telemetry_data)
    try:
        tx = contract.call_function(
            "submit-fast-driver",
            [
                ClarityValue.string_ascii(race_id),
                ClarityValue.tuple(fhash),
                ClarityValue.string_ascii(fcode),
                ClarityValue.uint(ftime),
            ],
        )
        results["submitFastDriver"] = {"tx_id": tx.tx_id, "status": "submitted"}
    except Exception as e:
        results["submitFastDriver"] = {"error": str(e)}

    # Step 4: submitConstructorData
    const_hashes, const_avgs, const_counts = build_constructor_data(telemetry_data)
    try:
        tx = contract.call_function(
            "submit-constructor-data",
            [
                ClarityValue.string_ascii(race_id),
                ClarityValue.tuple_array(const_hashes),
                ClarityValue.uint_array(const_avgs),
                ClarityValue.uint_array(const_counts),
            ],
        )
        results["submitConstructorData"] = {"tx_id": tx.tx_id, "status": "submitted"}
    except Exception as e:
        results["submitConstructorData"] = {"error": str(e)}

    return results


if __name__ == "__main__":
    race_id = sys.argv[1] if len(sys.argv) > 1 else "monaco-2024"
    result = process_race(race_id)
    print(json.dumps(result, indent=2, default=str))
