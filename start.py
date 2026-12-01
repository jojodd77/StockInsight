"""Local launcher. Reuses this app's servers; never stops other processes."""
import importlib.util
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import time
import urllib.request
import webbrowser

ROOT = Path(__file__).resolve().parent
PYTHON = ROOT / '.venv' / 'Scripts' / 'python.exe' if os.name == 'nt' else ROOT / '.venv' / 'bin' / 'python'


def occupied(port):
    with socket.socket() as sock:
        sock.settimeout(.5)
        return sock.connect_ex(('127.0.0.1', port)) == 0


def read_url(url):
    with urllib.request.urlopen(url, timeout=2) as response:
        return response.read().decode('utf-8')


def wait_ready(url, verify, process=None):
    for _ in range(100):
        if process and process.poll() is not None:
            raise RuntimeError('服务启动失败，请查看 frontend/run.log 或 backend/run.log。')
        try:
            if verify(read_url(url)):
                return
        except Exception:
            pass
        time.sleep(.3)
    raise RuntimeError('服务未在预期时间启动，请检查日志与端口。')


def start():
    if not PYTHON.exists():
        print('Creating local Python environment...')
        subprocess.run([sys.executable, '-m', 'venv', str(ROOT / '.venv')], check=True)
    if Path(sys.executable).resolve() != PYTHON.resolve():
        return subprocess.call([str(PYTHON), str(Path(__file__).resolve()), *sys.argv[1:]])
    if not importlib.util.find_spec('fastapi') or not importlib.util.find_spec('uvicorn'):
        subprocess.run([sys.executable, '-m', 'ensurepip', '--upgrade'], check=True)
        subprocess.run([sys.executable, '-m', 'pip', 'install', '-r', str(ROOT / 'backend' / 'requirements.txt')], check=True)
    npm = shutil.which('npm.cmd' if os.name == 'nt' else 'npm')
    if not npm:
        raise RuntimeError('未找到 Node.js / npm。请先安装 Node.js 22 LTS，再启动。')
    if not (ROOT / 'frontend' / 'node_modules' / 'vite').exists():
        subprocess.run([npm, 'ci'], cwd=ROOT / 'frontend', check=True)
    flags = subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0
    specs = [
        (8000, 'backend', [sys.executable, '-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', '8000'],
         'http://127.0.0.1:8000/api/health', lambda text: json.loads(text).get('data', {}).get('service') == 'StockInsight API'),
        (5173, 'frontend', [npm, 'run', 'dev', '--', '--host', '127.0.0.1'],
         'http://127.0.0.1:5173/', lambda text: 'StockInsight' in text),
    ]
    for port, directory, command, url, verify in specs:
        if occupied(port):
            try:
                if not verify(read_url(url)):
                    raise RuntimeError()
            except Exception:
                raise RuntimeError(f'端口 {port} 已被其他程序占用。启动器不会停止其他程序，请自行释放端口。')
            print(f'Reusing StockInsight on port {port}.')
        else:
            with open(ROOT / directory / 'run.log', 'a', encoding='utf-8') as log:
                child = subprocess.Popen(command, cwd=ROOT / directory, stdout=log, stderr=log, creationflags=flags)
            wait_ready(url, verify, child)
            print(f'Started {directory}: {child.pid}, port {port}.')
    print('Ready: http://127.0.0.1:5173')
    if '--no-browser' not in sys.argv:
        webbrowser.open('http://127.0.0.1:5173')
    return 0


if __name__ == '__main__':
    try:
        sys.exit(start())
    except Exception as error:
        print(f'启动失败：{error}')
        sys.exit(1)
