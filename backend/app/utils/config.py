import os
from pydantic import BaseModel

class Settings(BaseModel):
    api_url: str = os.getenv("API_URL", "http://localhost:8000")
    redis_url: str = os.getenv("REDIS_URL", "redis://localhost:6379")
    
    model_confidence_threshold: float = 85.0
    base_odds_multiplier: float = 1.0
    volatility_fee_cap: float = 0.20

    # Stacks blockchain configuration
    stacks_network: str = os.getenv("STACKS_NETWORK", "testnet")
    stacks_rpc_url: str = os.getenv("STACKS_RPC_URL", "https://api-testnet.hiro.so")
    stacks_api_url: str = os.getenv("STACKS_API_URL", "https://api-testnet.hiro.so")
    oracle_adapter_contract: str = os.getenv(
        "ORACLE_ADAPTER_CONTRACT",
        "ST3N7D4F8TDBNPAN7W6CJ5RGF5DAW5MGHNEGTCR6R.oracle-adapter"
    )
    lmsr_contract: str = os.getenv(
        "LMSR_CONTRACT",
        "ST3N7D4F8TDBNPAN7W6CJ5RGF5DAW5MGHNEGTCR6R.lmsr"
    )
    contract_deployer: str = os.getenv(
        "CONTRACT_DEPLOYER",
        "ST3N7D4F8TDBNPAN7W6CJ5RGF5DAW5MGHNEGTCR6R"
    )
    
    # Signer private key for oracle submission
    signer_private_key: str = os.getenv("SIGNER_PRIVATE_KEY", "")

settings = Settings()
