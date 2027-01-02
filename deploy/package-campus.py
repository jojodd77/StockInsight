"""Create a source + production-assets package; never include local data/secrets."""
import sys
import tarfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
output = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else ROOT / "StockInsight-campus.tar.gz"
files = []
for folder in ("backend/app", "frontend/src", "frontend/dist", "frontend/tests"):
    files.extend(p for p in (ROOT / folder).rglob("*") if p.is_file() and "__pycache__" not in p.parts)
for name in (
    "README.md", ".gitignore", ".dockerignore", "render.yaml", "start.py", "启动股察.cmd",
    "backend/requirements.txt", "backend/requirements-dev.txt", "backend/test_api.py", "backend/.env.example",
    "backend/adapter.py", "backend/cleaner.py", "backend/db.py",
    "backend/train_models.py", "backend/train_torch_model.py",
    "backend/models/gated_temporal_net.pt", "backend/models/torch_training_report.json", "backend/models/training_report.json",
    "frontend/package.json", "frontend/package-lock.json", "frontend/tsconfig.json", "frontend/index.html",
    "frontend/vite.config.ts", "frontend/vercel.json", "frontend/.env.example", "frontend/playwright.config.ts",
):
    files.append(ROOT / name)
files.extend(p for p in (ROOT / "deploy").iterdir() if p.is_file())
for p in files:
    if not p.is_file():
        raise RuntimeError(f"Missing {p}")
    if p.name.startswith(".env") and p.name != ".env.example":
        raise RuntimeError("Secret environment files may not be packaged")
    if p.suffix.lower() in (".sqlite3", ".db", ".key", ".pem", ".log", ".pyc"):
        raise RuntimeError("Runtime/private files may not be packaged")
with tarfile.open(output, "w:gz") as archive:
    for p in sorted(set(files)):
        archive.add(p, arcname=p.relative_to(ROOT).as_posix(), recursive=False)
print(f"Packaged {len(set(files))} files, {output.stat().st_size} bytes: {output}")
