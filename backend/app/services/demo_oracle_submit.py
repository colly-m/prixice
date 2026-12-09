"""Demo: Submit race data to OracleAdapter via Stacks blockchain

This script demonstrates the full flow from FastF1 telemetry to
OracleAdapter contract submission on Stacks.

Usage:
    python -m app.services.demo_oracle_submit monaco-2024
    python -m app.services.demo_oracle_submit monaco-2024 --submit --private-key YOUR_KEY
"""
import json
import sys
import argparse
import asyncio

from app.services.keeper import (
    build_batched_arrays,
    build_race_results,
    build_fast_driver,
    build_constructor_data,
    keccak256_driver,
    fetch_telemetry,
    submit_to_stacks_contract,
)

ORACLE_ADAPTER_ABI = [
    "submit-race-data",
    "submit-race-results",
    "submit-fast-driver",
    "submit-constructor-data",
]


def show_field_mapping(telemetry: dict):
    """Print how API fields map to OracleAdapter Clarity contract fields."""
    print("=" * 70)
    print("FIELD MAPPING: API Response → OracleAdapter Clarity Contract")
    print("=" * 70)

    print("\n1. DELTA MARKET — submitRaceData()")
    print("   Clarity function:")
    print("     (submit-race-data raceId lapNumbers bestTimes driverHashes validity)")
    print("   API source: telemetry['fastest_laps'] + telemetry['driver_lap_times']")
    print("   Mapping:")
    print("     lapNumbers[i]   ← fastest_laps[i].lap")
    print("     bestTimes[i]    ← fastest_laps[i].time_ms")
    print("     driverHashes[i] ← keccak256(fastest_laps[i].driver)")
    print("     validity[i]     ← True (only valid laps included)")

    print("\n2. WINNER MARKET — submitRaceResults()")
    print("   Clarity function:")
    print("     (submit-race-results raceId driverHashes driverCodes)")
    print("   API source: telemetry['results']")
    print("   Mapping:")
    print("     driverHashes[i] ← keccak256(results[i].Abbreviation)")
    print("     driverCodes[i]  ← results[i].Abbreviation")
    print("     Ordered by finishing position")

    print("\n3. FASTDRIVER MARKET — submitFastDriver()")
    print("   Clarity function:")
    print("     (submit-fast-driver raceId driverHash driverCode lapTimeMs)")
    print("   API source: telemetry['fastest_laps'] (minimum time_ms)")
    print("   Mapping:")
    print("     driverHash  ← keccak256(driver_with_min_time)")
    print("     driverCode  ← that driver's code")
    print("     lapTimeMs   ← the minimum time_ms")

    print("\n4. CONSTRUCTOR MARKET — submitConstructorData()")
    print("   Clarity function:")
    print("     (submit-constructor-data raceId constructorHashes avgTimesMs lapCounts)")
    print("   API source: driver_lap_times + results (driver-to-team mapping)")
    print("   Mapping:")
    print("     constructorHashes[i] ← keccak256(team_name)")
    print("     avgTimesMs[i]        ← mean(lap_times for that team)")
    print("     lapCounts[i]         ← number of valid laps for that team")


def show_batch_data(telemetry: dict):
    """Print the actual batch data that would be submitted."""
    lap_nums, best_times, driver_hashes, validity = build_batched_arrays(telemetry)
    result_hashes, result_codes = build_race_results(telemetry)
    fhash, fcode, ftime = build_fast_driver(telemetry)
    const_hashes, const_avgs, const_counts = build_constructor_data(telemetry)

    print("\n" + "=" * 70)
    print("ACTUAL BATCH DATA (ready for OracleAdapter)")
    print("=" * 70)

    print(f"\n--- submitRaceData('{telemetry['race_id']}', ...) ---")
    print(f"  lapNumbers: {lap_nums[:5]}...{lap_nums[-3:]}  ({len(lap_nums)} entries)")
    print(f"  bestTimes:  {best_times[:5]}...{best_times[-3:]}  ({len(best_times)} entries)")
    print(f"  driverHashes: {driver_hashes[:2]}...  ({len(driver_hashes)} entries)")
    print(f"  validity:   {validity[:5]}...{validity[-3:]}  ({sum(validity)}/{len(validity)} true)")
    print(f"  Length match: {len(lap_nums) == len(best_times) == len(driver_hashes) == len(validity)}")

    print(f"\n--- submitRaceResults('{telemetry['race_id']}', ...) ---")
    print(f"  driverCodes (finish order): {result_codes[:5]}...{result_codes[-3:]}")
    print(f"  driverHashes: {result_hashes[:2]}...")

    print(f"\n--- submitFastDriver('{telemetry['race_id']}', ...) ---")
    print(f"  driverHash: {fhash}")
    print(f"  driverCode: {fcode}")
    print(f"  lapTimeMs:  {ftime}")

    print(f"\n--- submitConstructorData('{telemetry['race_id']}', ...) ---")
    for i, h in enumerate(const_hashes):
        print(f"  {const_hashes[i][:14]}... avg={const_avgs[i]}ms laps={const_counts[i]}")
    print(f"  Array match: {len(const_hashes) == len(const_avgs) == len(const_counts)}")


async def submit_to_contract(race_id: str, telemetry: dict, private_key: str, oracle_contract: str):
    """Submit to the OracleAdapter contract via the Stacks blockchain."""
    print("\n" + "=" * 70)
    print("SUBMITTING TO ORACLE ADAPTER CONTRACT (Stacks)")
    print("=" * 70)

    results = await submit_to_stacks_contract(
        race_id=race_id,
        telemetry_data=telemetry,
        oracle_contract=oracle_contract,
        signer_key=private_key,
    )

    print(json.dumps(results, indent=2, default=str))
    return results


async def main():
    parser = argparse.ArgumentParser(description="Demo OracleAdapter submission to Stacks")
    parser.add_argument("race_id", help="e.g. monaco-2024")
    parser.add_argument("--submit", action="store_true",
                        help="Actually submit to contract (requires stacks-sdk + private key)")
    parser.add_argument("--private-key", type=str, default="",
                        help="Stacks private key for signing transactions")
    parser.add_argument("--oracle-contract", type=str, default="",
                        help="Fully-qualified contract address (e.g. ST...oracle-adapter)")
    args = parser.parse_args()

    print(f"Fetching telemetry for {args.race_id}...")
    telemetry = await fetch_telemetry(args.race_id)

    if "error" in telemetry:
        print(f"ERROR: {telemetry['error']}")
        return

    show_field_mapping(telemetry)
    show_batch_data(telemetry)

    if args.submit:
        if not args.private_key:
            print("\nERROR: --private-key is required with --submit")
            sys.exit(1)
        if not args.oracle_contract:
            print("\nERROR: --oracle-contract is required with --submit")
            sys.exit(1)
        await submit_to_contract(args.race_id, telemetry, args.private_key, args.oracle_contract)
    else:
        print("\n" + "=" * 70)
        print("Run with --submit to actually send transactions to the Stacks blockchain.")
        print("Required args: --private-key <KEY> --oracle-contract ST...oracle-adapter")
        print("Install stacks-sdk: pip install stacks-sdk")
        print("=" * 70)


if __name__ == "__main__":
    asyncio.run(main())
