import uvicorn
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.routes import data
from app.routes import stream

app = FastAPI(title="PRIXICE F1 Data API", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(data.router, prefix="/api/data")
app.include_router(stream.router)


@app.on_event("startup")
async def _start_telemetry_relay():
    stream.relay.start()


@app.get("/health")
async def health():
    return {"status": "ok", "ws_telemetry": True}

if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=8000)