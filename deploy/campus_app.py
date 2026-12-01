"""Campus entry: serve the production frontend and API on one origin.

Run with uvicorn deploy.campus_app:app from the project root.
"""
from pathlib import Path

from fastapi.staticfiles import StaticFiles
from app.main import api, app

frontend = Path(__file__).resolve().parents[1] / "frontend" / "dist"
if not (frontend / "index.html").is_file():
    raise RuntimeError("Missing frontend/dist/index.html; build frontend before deployment.")

# API routes are already registered. Hash routing needs no path rewrite.
api.mount("/", StaticFiles(directory=str(frontend), html=True), name="frontend")
