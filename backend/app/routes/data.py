from fastapi import APIRouter, HTTPException
from datetime import datetime
from fastf1.ergast import Ergast

from app.services.telemetry import F1DataService
from app.services.strategy import StrategyAnalyzer

router = APIRouter()
f1_service = F1DataService()
strategy_analyzer = StrategyAnalyzer()


@router.get("/schedule/{year}")
async def get_schedule(year: int):
    """Get the full F1 season schedule for a given year."""
    try:
        return await f1_service.get_season_schedule(year)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/races/{race_id}")
async def get_race(race_id: str):
    """Get race data including lap times and results for a specific circuit.

    race_id format: 'circuit-name-year' (e.g. 'monaco-2026')
    """
    try:
        return await f1_service.get_race_data(race_id)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/drivers")
async def get_drivers():
    """Get the current F1 driver roster."""
    try:
        return await f1_service.get_drivers()
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/standings/{season}")
async def get_standings(season: int):
    """Get driver and constructor championship standings for a season."""
    try:
        return await f1_service.get_standings(season)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/weather/{race_id}")
async def get_weather(race_id: str):
    """Get weather data for a specific race."""
    try:
        return await f1_service.get_weather(race_id)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/driver-history/{driver_id}")
async def get_driver_history(driver_id: str, limit: int = 10):
    """Get a driver's historical race results."""
    try:
        return await f1_service.get_historical_data(driver_id, limit)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/races/{race_id}/telemetry")
async def get_race_telemetry(race_id: str, refresh: bool = False):
    """Get processed race telemetry with per-driver lap times for Delta market seeding.

    Uses FastF1 session API (same as f1-race-replay project).
    Returns per-driver lap times in milliseconds, fastest lap per lap number,
    race results, track statuses, driver info (teams, colors), and race control
    events.

    Set `?refresh=true` to bypass pickle cache and re-download from FastF1.
    """
    try:
        return await f1_service.get_race_telemetry_batch(race_id, force_refresh=refresh)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/races/{race_id}/strategy")
async def get_race_strategy(race_id: str):
    """Get pre-computed strategy analysis: stints, pit stops, constructor averages.

    Uses the cached telemetry response and runs StrategyAnalyzer to produce
    enriched strategy data, reducing client-side computation.
    """
    telemetry = await f1_service.get_race_telemetry_batch(race_id)

    if "error" in telemetry:
        raise HTTPException(status_code=404, detail=telemetry["error"])

    return strategy_analyzer.analyze_race(telemetry)
