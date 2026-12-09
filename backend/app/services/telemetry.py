import datetime
import os
import pickle
import tempfile
from typing import Dict, Any, List

import pandas as pd

import fastf1
from fastf1.ergast import Ergast

from ..utils.config import settings

_cache_dir = os.path.join(tempfile.gettempdir(), 'fastf1_cache')
os.makedirs(_cache_dir, exist_ok=True)
fastf1.Cache.enable_cache(_cache_dir)

_pickledir = os.path.join(tempfile.gettempdir(), 'prixice_pickle')
os.makedirs(_pickledir, exist_ok=True)


class F1DataService:
    """F1 data service powered by fastf1 (Ergast API replacement)."""

    def __init__(self):
        self._ergast = Ergast()

    RACE_ID_MAP: Dict[str, str] = {
        'bahrain': 'Bahrain',
        'saudi-arabia': 'Saudi Arabian',
        'australia': 'Australian',
        'japan': 'Japanese',
        'china': 'Chinese',
        'miami': 'Miami',
        'monaco': 'Monaco',
        'spain': 'Spanish',
        'canada': 'Canadian',
        'austria': 'Austrian',
        'uk': 'British',
        'hungary': 'Hungarian',
        'belgium': 'Belgian',
        'netherlands': 'Dutch',
        'italy': 'Italian',
        'azerbaijan': 'Azerbaijan',
        'singapore': 'Singapore',
        'usa': 'United States',
        'mexico': 'Mexico City',
        'brazil': 'São Paulo',
        'las-vegas': 'Las Vegas',
        'qatar': 'Qatar',
        'abu-dhabi': 'Abu Dhabi',
    }

    def _parse_race_id(self, race_id: str) -> tuple[int, str]:
        parts = race_id.rsplit('-', 1)
        circuit_key = parts[0]
        year = int(parts[1]) if len(parts) > 1 else 2024
        circuit_name = self.RACE_ID_MAP.get(circuit_key, circuit_key.replace('-', ' ').title())
        return year, circuit_name

    def _find_race_round(self, schedule, circuit_name: str) -> int | None:
        if hasattr(schedule, 'to_dict'):
            records = schedule.to_dict('records')
        elif hasattr(schedule, 'content'):
            records = schedule.content
        else:
            records = list(schedule)
        for r in records:
            race_name = r.get('raceName', '') or r.get('race_name', '')
            if circuit_name.lower() in race_name.lower():
                return r.get('round')
        return None

    def _to_records(self, response) -> List[Dict[str, Any]]:
        """Convert an Ergast response (DataFrame or ErgastMultiResponse) to list of dicts."""
        if response is None:
            return []
        if hasattr(response, 'to_dict'):
            return self._sanitize(response.to_dict('records'))
        if hasattr(response, 'content'):
            records = []
            for df in response.content:
                if hasattr(df, 'to_dict'):
                    records.extend(df.to_dict('records'))
            return self._sanitize(records)
        return self._sanitize(list(response))

    def _sanitize(self, data: Any) -> Any:
        """Recursively convert NaN/inf floats and Timedelta/NaT to None/seconds for JSON."""
        import math
        from datetime import timedelta as dt_timedelta
        if isinstance(data, dict):
            return {k: self._sanitize(v) for k, v in data.items()}
        if isinstance(data, list):
            return [self._sanitize(v) for v in data]
        if data is None:
            return None
        if isinstance(data, float) and (math.isnan(data) or math.isinf(data)):
            return None
        try:
            if hasattr(data, "total_seconds"):
                val = float(data.total_seconds())
                if math.isnan(val) or math.isinf(val):
                    return None
                return round(val, 3)
        except Exception:
            pass
        if isinstance(data, dt_timedelta):
            val = data.total_seconds()
            if math.isnan(val) or math.isinf(val):
                return None
            return round(val, 3)
        return data

    async def get_season_schedule(self, year: int = 2024) -> List[Dict[str, Any]]:
        """Get the full season schedule for a given year."""
        schedule = self._ergast.get_race_schedule(season=year)
        return self._to_records(schedule)

    async def get_race_data(self, race_id: str) -> Dict[str, Any]:
        """Get race data including lap times and market-relevant data."""
        year, circuit_name = self._parse_race_id(race_id)
        schedule = self._ergast.get_race_schedule(season=year)
        round_num = self._find_race_round(schedule, circuit_name)

        if round_num is None:
            return {'error': f'Circuit "{circuit_name}" not found for {year}'}

        lap_times = self._ergast.get_lap_times(season=year, round=round_num, limit=1000)
        results = self._ergast.get_race_results(season=year, round=round_num)

        all_laps = self._to_records(lap_times)

        fastest_per_lap = []
        driver_cum_time: dict[str, float] = {}

        for lap_num in sorted(set(l["number"] for l in all_laps)):
            lap_entries = [l for l in all_laps if l["number"] == lap_num and l.get("time") is not None]
            if lap_entries:
                fastest = min(lap_entries, key=lambda x: x["time"])
                for entry in lap_entries:
                    cum = driver_cum_time.get(entry["driverId"], 0) + entry["time"]
                    driver_cum_time[entry["driverId"]] = cum
                    entry["timestamp"] = round(cum, 3)
                fastest_per_lap.append({
                    "lap": lap_num,
                    "driverId": fastest["driverId"],
                    "time": fastest["time"],
                    "timestamp": fastest["timestamp"],
                })

        return {
            'race_id': race_id,
            'circuit': circuit_name,
            'year': year,
            'round': round_num,
            'laps': all_laps,
            'fastest_laps': fastest_per_lap,
            'results': self._to_records(results),
            'max_lap': max((l["number"] for l in all_laps), default=0),
            'total_drivers': len(set(l["driverId"] for l in all_laps)),
        }

    async def get_race_telemetry_batch(self, race_id: str, force_refresh: bool = False) -> Dict[str, Any]:
        """Download processed race telemetry for Delta market seeding.

        Tries FastF1 session API first (full telemetry). Falls back to Ergast
        API (lap times only) if FastF1 data isn't available or cached.
        Uses pickle caching so subsequent calls return instantly after first download.
        """
        cache_file = os.path.join(_pickledir, f"{race_id}.pkl")
        if not force_refresh and os.path.exists(cache_file):
            with open(cache_file, "rb") as f:
                return pickle.load(f)

        year, circuit_name = self._parse_race_id(race_id)
        schedule = self._ergast.get_race_schedule(season=year)
        round_num = self._find_race_round(schedule, circuit_name)

        if round_num is None:
            return {'error': f'Circuit "{circuit_name}" not found for {year}'}

        driver_lap_times: Dict[str, List[Dict[str, Any]]] = {}
        fastest_per_lap: List[Dict[str, Any]] = []
        track_statuses: List[Dict[str, Any]] = []
        results: List[Dict[str, Any]] = []
        total_laps = 0

        # Try FastF1 session API (provides full telemetry including tyres, pit stops)
        try:
            import fastf1
            session = fastf1.get_session(year, round_num, 'R')
            session.load(telemetry=True, weather=True)

            # --- Load Qualifying session for qualifying lap times ---
            qualifying_data = {}
            try:
                quali_session = fastf1.get_session(year, round_num, 'Q')
                quali_session.load(telemetry=False, weather=False, laps=True)
                for driver_no in quali_session.drivers:
                    code = quali_session.get_driver(driver_no)["Abbreviation"]
                    driver_laps = quali_session.laps.pick_drivers(driver_no)
                    # Get the best (fastest) qualifying lap
                    valid_laps = driver_laps[driver_laps['LapTime'].notna() & ~driver_laps['Deleted']]
                    if not valid_laps.empty:
                        best_lap = valid_laps.loc[valid_laps['LapTime'].idxmin()]
                        lap_time_td = best_lap.get("LapTime")
                        time_ms = int(lap_time_td.total_seconds() * 1000) if pd.notna(lap_time_td) else 0
                        qualifying_data[code] = {
                            "time_ms": time_ms,
                            "lap_number": int(best_lap["LapNumber"]) if pd.notna(best_lap["LapNumber"]) else 0,
                            "compound": str(best_lap.get("Compound", "UNKNOWN")) if pd.notna(best_lap.get("Compound")) else "UNKNOWN",
                        }
            except Exception as e:
                print(f"Qualifying data not available: {e}")
                qualifying_data = {}

            for driver_no in session.drivers:
                code = session.get_driver(driver_no)["Abbreviation"]
                driver_laps = session.laps.pick_drivers(driver_no)
                entries: List[Dict[str, Any]] = []

                for _, lap in driver_laps.iterrows():
                    lap_num = int(lap["LapNumber"]) if pd.notna(lap["LapNumber"]) else 0
                    lap_time_td = lap.get("LapTime")
                    time_ms = int(lap_time_td.total_seconds() * 1000) if pd.notna(lap_time_td) else 0
                    pit_in = lap.get("PitInTime")
                    pit_out = lap.get("PitOutTime")
                    compound = str(lap.get("Compound", "UNKNOWN")) if pd.notna(lap.get("Compound")) else "UNKNOWN"

                    entries.append({
                        "lap": lap_num,
                        "time_ms": time_ms,
                        "driver": code,
                        "valid": bool(not lap.get("Deleted", False) and pd.notna(lap.get("LapTime"))),
                        "tyre": compound,
                        "tyre_life": int(lap["TyreLife"]) if pd.notna(lap.get("TyreLife")) else 0,
                        "pit_in": pit_in.total_seconds() if pd.notna(pit_in) else None,
                        "pit_out": pit_out.total_seconds() if pd.notna(pit_out) else None,
                        "position": int(lap["Position"]) if pd.notna(lap.get("Position")) else None,
                    })

                    if lap_num > total_laps:
                        total_laps = lap_num

                driver_lap_times[code] = entries

            for lap_num in sorted({e["lap"] for entries in driver_lap_times.values() for e in entries}):
                candidates = [
                    e for entries in driver_lap_times.values() for e in entries
                    if e["lap"] == lap_num and e["valid"] and e["time_ms"] > 0
                ]
                if candidates:
                    fastest = min(candidates, key=lambda x: x["time_ms"])
                    fastest_per_lap.append({
                        "lap": fastest["lap"],
                        "driver": fastest["driver"],
                        "time_ms": fastest["time_ms"],
                    })

            track_statuses = [self._sanitize(s) for s in session.track_status.to_dict("records")]
            results = self._to_records(session.results)

            # Build drivers_info from session results (team names, colors, numbers)
            drivers_info = self._build_drivers_info(session, results)

            # Extract race control messages if available
            race_control_events = self._extract_race_control_messages(session)

        except Exception:
            # Fallback: Ergast API (lap times only, no tyre/pit data)
            # Ergast limits to 1000 results per request; paginate through all
            all_laps = []
            offset = 0
            page_limit = 1000
            while True:
                page = self._ergast.get_lap_times(
                    season=year, round=round_num, limit=page_limit, offset=offset
                )
                page_records = self._to_records(page)
                if not page_records:
                    break
                all_laps.extend(page_records)
                if len(page_records) < page_limit:
                    break
                offset += page_limit
            results_data = self._ergast.get_race_results(season=year, round=round_num)
            results = self._to_records(results_data)

            for lap in all_laps:
                lap_num = lap.get("number", 0)
                driver_id = lap.get("driverId", "")
                time_val = lap.get("time")

                if lap_num and time_val is not None:
                    time_ms = int(time_val * 1000)
                    if lap_num > total_laps:
                        total_laps = lap_num

                    driver_lap_times.setdefault(driver_id, []).append({
                        "lap": lap_num,
                        "time_ms": time_ms,
                        "driver": driver_id,
                        "valid": True,
                        "tyre": "UNKNOWN",
                        "tyre_life": 0,
                        "pit_in": None,
                        "pit_out": None,
                        "position": lap.get("position"),
                    })

            for lap_num in sorted({e["lap"] for entries in driver_lap_times.values() for e in entries}):
                candidates = [
                    e for entries in driver_lap_times.values() for e in entries
                    if e["lap"] == lap_num and e["valid"] and e["time_ms"] > 0
                ]
                if candidates:
                    fastest = min(candidates, key=lambda x: x["time_ms"])
                    fastest_per_lap.append({
                        "lap": fastest["lap"],
                        "driver": fastest["driver"],
                        "time_ms": fastest["time_ms"],
                    })

            drivers_info = self._build_drivers_info_from_results(results)
            race_control_events = []

        result = {
            "race_id": race_id,
            "year": year,
            "round": round_num,
            "circuit": circuit_name,
            "total_laps": total_laps,
            "driver_lap_times": driver_lap_times,
            "fastest_laps": fastest_per_lap,
            "results": results,
            "track_statuses": track_statuses,
            "drivers_info": drivers_info,
            "race_control_events": race_control_events,
            "qualifying_times": qualifying_data,
        }
        with open(cache_file, "wb") as f:
            pickle.dump(result, f)
        return result

    async def get_drivers(self) -> List[Dict[str, Any]]:
        """Get current F1 driver roster."""
        current_year = datetime.datetime.now().year
        drivers = self._ergast.get_driver_info(season=current_year)
        return self._to_records(drivers)

    async def get_standings(self, season: int = 2024) -> Dict[str, Any]:
        """Get driver and constructor championship standings."""
        driver_standings = self._ergast.get_driver_standings(season=season)
        constructor_standings = self._ergast.get_constructor_standings(season=season)

        return {
            'drivers': self._to_records(driver_standings),
            'constructors': self._to_records(constructor_standings),
            'season': season,
        }

    async def get_weather(self, race_id: str) -> Dict[str, Any]:
        """Get weather data for a specific race using fastf1 session API."""
        year, circuit_name = self._parse_race_id(race_id)

        # Map internal circuit names to fastf1-recognised names
        fastf1_names = {
            'São Paulo': 'Sao Paulo',
        }
        session_name = fastf1_names.get(circuit_name, circuit_name)

        try:
            session = fastf1.get_session(year, session_name, 'Race')
            session.load(weather=True, telemetry=False)
            if hasattr(session, 'weather') and hasattr(session.weather, 'to_pandas'):
                weather_df = session.weather.to_pandas()
                return {
                    'race_id': race_id,
                    'weather': weather_df[['TrackTemp', 'AirTemp', 'Rainfall', 'WindSpeed']].to_dict('records'),
                }
            return {'race_id': race_id, 'weather': [], 'note': 'No weather data available'}
        except Exception as e:
            return {'race_id': race_id, 'error': str(e)}

    def _build_drivers_info(self, session, results: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        """Build driver info with team names, colors, and numbers from FastF1 session."""
        drivers_info: List[Dict[str, Any]] = []

        # Try to get driver info from session (has full names + driver numbers)
        session_drivers = {}
        try:
            if hasattr(session, 'drivers') and hasattr(session, 'get_driver'):
                for driver_no in session.drivers:
                    driver = session.get_driver(driver_no)
                    code = driver.get("Abbreviation", "")
                    session_drivers[code] = {
                        "name": f"{driver.get('GivenName', '')} {driver.get('FamilyName', '')}".strip(),
                        "driver_number": int(driver.get("DriverNumber", 0) or 0),
                    }
        except Exception:
            pass

        # Try to extract team colors from session.teams or results
        team_colors: Dict[str, str] = {}

        # FastF1 session.results typically has TeamName but not TeamColor
        # Use results from the race to get team names
        for r in results:
            code = r.get("Abbreviation", "")
            team_name = r.get("TeamName", "")
            if not code or not team_name:
                continue

            # Check if driver already added
            existing = next((d for d in drivers_info if d["code"] == code), None)
            if existing:
                continue

            driver_data = session_drivers.get(code, {})
            entry = {
                "code": code,
                "name": driver_data.get("name", code),
                "team": team_name,
                "team_color": team_colors.get(team_name, self._fallback_team_color(team_name)),
                "driver_number": driver_data.get("driver_number", int(r.get("DriverNumber", 0) or 0)),
                "constructor_id": r.get("Constructor", "").lower().replace(" ", "_"),
                "position": int(r.get("Position", 0) or 0),
                "status": r.get("Status", ""),
            }
            drivers_info.append(entry)

        return drivers_info

    def _build_drivers_info_from_results(self, results: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        """Build drivers_info from Ergast results (fallback when FastF1 session not available)."""
        drivers_info: List[Dict[str, Any]] = []

        for r in results:
            code = r.get("Abbreviation", "")
            team_name = r.get("TeamName", r.get("Constructor", ""))
            if not code:
                continue

            entry = {
                "code": code,
                "name": code,
                "team": team_name,
                "team_color": self._fallback_team_color(team_name),
                "driver_number": int(r.get("DriverNumber", 0) or 0),
                "constructor_id": (r.get("Constructor", "") or "").lower().replace(" ", "_"),
                "position": int(r.get("Position", 0) or 0),
                "status": r.get("Status", ""),
            }
            drivers_info.append(entry)

        return drivers_info

    def _fallback_team_color(self, team_name: str) -> str:
        """Return a fallback team color when FastF1 doesn't provide one."""
        FALLBACK_TEAM_COLORS = {
            "Red Bull Racing": "#0600EF",
            "Oracle Red Bull Racing": "#0600EF",
            "Ferrari": "#DC143C",
            "Mercedes": "#00A19C",
            "McLaren": "#FF8000",
            "Aston Martin": "#006F62",
            "ASTON MARTIN ARAMCO F1 TEAM": "#006F62",
            "Alpine": "#0090FF",
            "Williams": "#005AFF",
            "AlphaTauri": "#4B0082",
            "AlphaTauri Honda": "#4B0082",
            "Alfa Romeo": "#B10005",
            "Stake F1 Team": "#B10005",
            "Haas F1 Team": "#FFFFFF",
            "Kick Sauber": "#52C41A",
            "Spyker": "#FFD700",
            "Toro Rosso": "#4B0082",
            "Renault": "#0090FF",
            "Lotus F1 Team": "#FF1801",
            "Sauber": "#52C41A",
            "Racing Point": "#006F62",
            "Force India": "#FF8000",
            "Manor": "#666666",
            "Marussia": "#666666",
            "Caterham": "#00B55D",
        }
        return FALLBACK_TEAM_COLORS.get(team_name, "#888888")

    def _extract_race_control_messages(self, session) -> List[Dict[str, Any]]:
        """Extract race control messages from FastF1 session if available."""
        try:
            if not hasattr(session, 'race_control_messages'):
                return []

            messages = session.race_control_messages
            if messages is None or len(messages) == 0:
                return []

            events: List[Dict[str, Any]] = []
            for msg in messages.itertuples(index=False):
                time_val = getattr(msg, 'Time', None)
                time_seconds = 0
                if time_val is not None:
                    try:
                        time_seconds = self._sanitize(time_val)
                        if time_seconds is None:
                            time_seconds = 0
                    except Exception:
                        time_seconds = 0

                event = {
                    "time": time_seconds,
                    "lap": int(getattr(msg, 'Lap', 0) or 0),
                    "category": getattr(msg, 'Category', '') or '',
                    "message": getattr(msg, 'Message', '') or '',
                    "flag": str(getattr(msg, 'Flag', '') or ''),
                    "scope": getattr(msg, 'Scope', '') or '',
                    "reason": getattr(msg, 'Reason', '') or '',
                }
                events.append(event)

            return events
        except Exception:
            return []

    async def get_historical_data(self, driver: str, limit: int = 10) -> List[Dict[str, Any]]:
        """Get a driver's historical race results across recent seasons."""
        driver_info = self._ergast.get_driver_info(driver=driver)
        driver_info_records = self._to_records(driver_info)
        if not driver_info_records:
            return []

        driver_id = driver_info_records[0].get('driverId', driver)
        current_year = datetime.datetime.now().year
        all_results = []

        for year in range(current_year - 4, current_year + 1):
            if len(all_results) >= limit:
                break
            results = self._ergast.get_race_results(
                driver=driver_id,
                season=year,
                limit=limit,
            )
            for record in self._to_records(results):
                record['season'] = year
                all_results.append(record)
            all_results = all_results[:limit]

        return all_results
