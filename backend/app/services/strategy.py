"""Strategy analyzer: pre-compute tire stints, pit stops, and constructor averages.

This service processes the telemetry response from F1DataService and produces
enriched strategy data that the frontend can consume directly, reducing
client-side computation.

Usage:
    from app.services.strategy import StrategyAnalyzer
    analyzer = StrategyAnalyzer()
    strategy_data = analyzer.analyze_race(telemetry)
"""
from typing import Dict, Any, List, Optional
from collections import defaultdict


_FALLBACK_TEAM_COLORS: Dict[str, str] = {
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
}

_COMPOUND_COLORS: Dict[str, str] = {
    "SOFT": "#FF1801",
    "MEDIUM": "#FDD900",
    "HARD": "#FFFFFF",
    "INTERMIDIATE": "#00A000",
    "INTER": "#00A000",
    "WET": "#0066CC",
    "UNKNOWN": "#666666",
}


class StrategyAnalyzer:
    """Pre-compute strategy data from F1 telemetry response.

    Takes the output of F1DataService.get_race_telemetry_batch() and produces
    enriched stints, pit stops, and constructor averages.
    """

    def analyze_race(
        self, telemetry: Dict[str, Any]
    ) -> Dict[str, Any]:
        """Analyze full race telemetry and return pre-computed strategy data.

        Args:
            telemetry: Full telemetry response from get_race_telemetry_batch().

        Returns:
            Dict with stints, pit_stops, constructor_averages, and
            driver_degradation.
        """
        if "error" in telemetry:
            return {"race_id": telemetry.get("race_id", ""), "error": telemetry["error"]}

        stints = self._compute_stints(telemetry)
        pit_stops = self._compute_pit_stops(telemetry)
        constructor_averages = self._compute_constructor_averages(telemetry, stints)
        driver_degradation = self._compute_degradation(stints)

        return {
            "race_id": telemetry.get("race_id", ""),
            "stints": stints,
            "pit_stops": pit_stops,
            "constructor_averages": constructor_averages,
            "driver_degradation": driver_degradation,
        }

    def _compute_stints(
        self, telemetry: Dict[str, Any]
    ) -> Dict[str, List[Dict[str, Any]]]:
        """Group consecutive laps into stints based on tyre compound changes.

        A new stint starts when:
        - The tyre compound changes
        - tyre_life resets (new tire set fitted)
        """
        result: Dict[str, List[Dict[str, Any]]] = {}
        driver_lap_times: Dict[str, List[Dict[str, Any]]] = telemetry.get(
            "driver_lap_times", {}
        )

        for driver, laps in driver_lap_times.items():
            valid_laps = [l for l in laps if l.get("valid", True) and l.get("time_ms", 0) > 0]
            if not valid_laps:
                result[driver] = []
                continue

            stints: List[Dict[str, Any]] = []
            current_stint: Optional[Dict[str, Any]] = None

            for lap in valid_laps:
                is_new_stint = (
                    current_stint is None
                    or lap["tyre"] != current_stint["compound"]
                    or lap["tyre_life"] <= current_stint["start_tyre_life"]
                )

                if is_new_stint:
                    if current_stint is not None:
                        stints.append(self._finalize_stint(current_stint))

                    pit_stop_lap = None
                    prev_lap = next(
                        (l for l in valid_laps if l["lap"] == lap["lap"] - 1), None
                    )
                    if prev_lap and prev_lap.get("pit_out") is not None:
                        pit_stop_lap = prev_lap["lap"]

                    current_stint = {
                        "driver": driver,
                        "compound": lap["tyre"],
                        "compound_color": _COMPOUND_COLORS.get(lap["tyre"], "#666666"),
                        "start_lap": lap["lap"],
                        "end_lap": lap["lap"],
                        "lap_count": 1,
                        "start_tyre_life": lap["tyre_life"],
                        "end_tyre_life": lap["tyre_life"],
                        "lap_times": [lap["time_ms"]],
                        "pit_stop_lap": pit_stop_lap,
                    }
                else:
                    current_stint["end_lap"] = lap["lap"]
                    current_stint["lap_count"] += 1
                    current_stint["end_tyre_life"] = lap["tyre_life"]
                    current_stint["lap_times"].append(lap["time_ms"])

            if current_stint is not None:
                stints.append(self._finalize_stint(current_stint))

            result[driver] = stints

        return result

    def _compute_pit_stops(
        self, telemetry: Dict[str, Any]
    ) -> List[Dict[str, Any]]:
        """Extract pit stops from laps where both pit_in and pit_out are non-null."""
        pit_stops: List[Dict[str, Any]] = []
        driver_lap_times: Dict[str, List[Dict[str, Any]]] = telemetry.get(
            "driver_lap_times", {}
        )

        for driver, laps in driver_lap_times.items():
            for i, lap in enumerate(laps):
                if lap.get("pit_in") is not None and lap.get("pit_out") is not None:
                    delta_seconds = lap["pit_out"] - lap["pit_in"]
                    prev_lap = laps[i - 1] if i > 0 else None
                    prev_lap_time = prev_lap.get("time_ms", 0) / 1000 if prev_lap else 0
                    time_lost = delta_seconds - prev_lap_time

                    pit_stops.append({
                        "lap": lap["lap"],
                        "driver": driver,
                        "from_compound": prev_lap.get("tyre", "UNKNOWN") if prev_lap else "UNKNOWN",
                        "to_compound": lap["tyre"],
                        "from_tyre_life": prev_lap.get("tyre_life", 0) if prev_lap else 0,
                        "to_tyre_life": lap["tyre_life"],
                        "pit_delta_seconds": round(delta_seconds, 3),
                        "time_lost_seconds": round(time_lost, 3),
                        "pit_in_lap": prev_lap.get("lap") if prev_lap else None,
                        "pit_out_lap": lap["lap"],
                    })

        pit_stops.sort(key=lambda x: (x["lap"], x["driver"]))
        return pit_stops

    def _compute_constructor_averages(
        self,
        telemetry: Dict[str, Any],
        stints: Dict[str, List[Dict[str, Any]]],
    ) -> List[Dict[str, Any]]:
        """Aggregate constructor average lap times from driver data and results."""
        results = telemetry.get("results", [])
        driver_to_team: Dict[str, str] = {}

        for r in results:
            code = r.get("Abbreviation", "")
            team = r.get("TeamName", "")
            if code and team:
                driver_to_team[code] = team

        total_laps = telemetry.get("total_laps", 0)

        team_data: Dict[str, Dict[str, Any]] = defaultdict(
            lambda: {"drivers": set(), "times": [], "stints": 0, "grid_pos": [], "finish_pos": []}
        )

        for driver, driver_stints in stints.items():
            team = driver_to_team.get(driver)
            if not team:
                continue

            team_data[team]["drivers"].add(driver)
            team_data[team]["stints"] += len(driver_stints)

            for stint in driver_stints:
                times = stint.get("lap_times", [])
                for t in times:
                    team_data[team]["times"].append(t)

        for r in results:
            code = r.get("Abbreviation", "")
            team = driver_to_team.get(code, "")
            if not team:
                continue
            grid_pos = r.get("GridPosition", r.get("gridPosition"))
            finish_pos = r.get("Position", r.get("position"))
            if finish_pos:
                team_data[team]["finish_pos"].append(int(finish_pos))
            if grid_pos:
                team_data[team]["grid_pos"].append(int(grid_pos))

        result: List[Dict[str, Any]] = []
        for team, data in team_data.items():
            times = data["times"]
            avg_ms = 0
            if times:
                avg_ms = round(sum(times) / len(times))

            pit_stop_count = max(0, data["stints"] - len(data["drivers"]))

            grid_positions = data["grid_pos"]
            finish_positions = data["finish_pos"]
            positions_gained = 0
            if grid_positions and finish_positions:
                for g, f in zip(grid_positions, finish_positions):
                    positions_gained += g - f

            result.append({
                "team_name": team,
                "team_color": self._team_color(team),
                "drivers": list(data["drivers"]),
                "avg_lap_time_ms": avg_ms,
                "total_valid_laps": len(times),
                "stint_count": data["stints"],
                "pit_stop_count": pit_stop_count,
                "positions_gained": positions_gained,
            })

        result.sort(key=lambda x: x["avg_lap_time_ms"])
        return result

    def _compute_degradation(
        self,
        stints: Dict[str, List[Dict[str, Any]]],
    ) -> Dict[str, List[Dict[str, Any]]]:
        """Compute degradation rate (slope) for each stint via linear regression."""
        result: Dict[str, List[Dict[str, Any]]] = {}

        for driver, driver_stints in stints.items():
            result[driver] = []
            for stint in driver_stints:
                times = stint.get("lap_times", [])
                if len(times) >= 2:
                    degradation = self._linear_regression_slope(times)
                else:
                    degradation = 0.0

                result[driver].append({
                    "compound": stint["compound"],
                    "start_lap": stint["start_lap"],
                    "end_lap": stint["end_lap"],
                    "lap_count": stint["lap_count"],
                    "degradation_s_per_lap": round(degradation, 4),
                    "avg_lap_time_ms": stint["avg_lap_time_ms"],
                })

        return result

    def _finalize_stint(self, stint: Dict[str, Any]) -> Dict[str, Any]:
        """Compute final derived fields for a stint."""
        times = stint["lap_times"]
        avg_time = round(sum(times) / len(times)) if times else 0
        min_time = min(times) if times else 0
        degradation = self._linear_regression_slope(times) if len(times) >= 2 else 0

        return {
            "driver": stint["driver"],
            "compound": stint["compound"],
            "compound_color": stint["compound_color"],
            "start_lap": stint["start_lap"],
            "end_lap": stint["end_lap"],
            "lap_count": stint["lap_count"],
            "start_tyre_life": stint["start_tyre_life"],
            "end_tyre_life": stint["end_tyre_life"],
            "avg_lap_time_ms": avg_time,
            "min_lap_time_ms": min_time,
            "degradation": round(degradation, 4),
            "pit_stop_lap": stint["pit_stop_lap"],
        }

    def _linear_regression_slope(self, values: List[float]) -> float:
        """Compute slope via simple linear regression (degradation per lap)."""
        n = len(values)
        if n < 2:
            return 0.0

        x = list(range(n))
        x_mean = sum(x) / n
        y_mean = sum(values) / n

        numerator = sum((xi - x_mean) * (yi - y_mean) for xi, yi in zip(x, values))
        denominator = sum((xi - x_mean) ** 2 for xi in x)

        if denominator == 0:
            return 0.0

        return numerator / denominator

    def _team_color(self, team_name: str) -> str:
        """Return team color from known mapping or fallback."""
        return _FALLBACK_TEAM_COLORS.get(team_name, "#888888")
