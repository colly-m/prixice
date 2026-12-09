from typing import Dict, Any, Optional
from pydantic import BaseModel
from enum import Enum

class Rarity(Enum):
    COMMON = "Common"
    RARE = "Rare"
    EPIC = "Epic"
    LEGEND = "Legend"

class DriverItem(BaseModel):
    driver: str
    rarity: Rarity
    value: float

class Pack(BaseModel):
    type: str
    price: float
    items: list[DriverItem]

class RaceData(BaseModel):
    race_id: str
    circuit: str
    date: str
    weather: Dict[str, Any]
    drivers: list[Dict[str, Any]]

class Prediction(BaseModel):
    driver: str
    odds: float
    confidence: float
    explanation: str

class TradingSession(BaseModel):
    user: str
    action: str
    amount: float
    token: str
    timestamp: str