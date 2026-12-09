import random
from typing import Dict, Any
from ..models.schemas import Prediction
from ..utils.config import settings

class OddsCalculator:
    def __init__(self):
        self.confidence_threshold = settings.model_confidence_threshold
    
    def calculate_driver_odds(self, driver: str, race_data: Dict[str, Any]) -> Prediction:
        historical_performance = self._get_historical_performance(driver, race_data)
        ai_confidence = self._calculate_ai_confidence(driver, race_data)
        
        adjusted_odds = historical_performance * (1 + ai_confidence / 100)
        
        explanations = [
            "Strong recent form and optimal tire strategy",
            "Based on historical performance at this circuit",
            "Favorable weather conditions",
            "Team has been consistently competitive",
            "Good qualifying performance indicates race pace"
        ]

        return Prediction(
            driver=driver,
            odds=round(adjusted_odds, 2),
            confidence=ai_confidence,
            explanation=random.choice(explanations)
        )
    
    def _get_historical_performance(self, driver: str, race_data: Dict[str, Any]) -> float:
        drivers = race_data.get("drivers", [])
        for d in drivers:
            if d.get("name", "").lower() == driver.lower():
                podiums = d.get("podiums", 0)
                total_races = d.get("total_races", 1)
                win_rate = podiums / max(total_races, 1)
                return 100 + (win_rate * 500)
        return 150.0
    
    def _calculate_ai_confidence(self, driver: str, race_data: Dict[str, Any]) -> float:
        driver_performance = race_data.get("drivers", [])
        circuit_favored = race_data.get("circuits_favored", {}).get(driver, 0)
        
        confidence = (
            60 +
            (circuit_favored * 5) +
            random.uniform(-10, 10)
        )
        
        confidence = max(50, min(95, confidence))
        
        return round(confidence, 1)
    
    def calculate_pack_value(self, pack_type: str, market_data: Dict[str, Any]) -> float:
        base_prices = {
            "Driver Pack": 100.0,
            "Team Pack": 100.0,
            "Mixed Pack": 150.0
        }
        
        base_price = base_prices.get(pack_type, 100.0)
        market_multiplier = 1.0
        
        if market_data.get("demand_score", 50) > 70:
            market_multiplier = 1.15
        elif market_data.get("supply_score", 50) < 30:
            market_multiplier = 1.10

        return round(base_price * market_multiplier, 2)