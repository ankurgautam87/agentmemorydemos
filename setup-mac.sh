#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
export PATH="/opt/homebrew/bin:$PATH"
test "$(uname -sm)" = "Darwin arm64" || { echo "Use Docker Compose on other platforms."; exit 1; }
python3 - <<'PY'
import sys,fcntl
from pathlib import Path
assert sys.version_info[:2]>=(3,12), "Use Python 3.12 or newer"
if Path(".data/demo.lock").exists():
    with open(".data/demo.lock") as f:
        try: fcntl.flock(f,fcntl.LOCK_EX|fcntl.LOCK_NB)
        except BlockingIOError: raise SystemExit("Stop the demo before reinstalling.")
PY
test -x .venv/bin/python || python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python -B setup_embeddings.py
.venv/bin/python -c 'import sqlite3,sqlite_vec; db=sqlite3.connect(":memory:"); db.enable_load_extension(True); sqlite_vec.load(db); print("sqlite-vec",db.execute("SELECT vec_version()").fetchone()[0])'
npm ci --ignore-scripts --no-audit --no-fund
npm run build
mkdir -p .runtime
cd .runtime
get_archive(){
    local url=$1 name=$2 digest=$3
    test -f "$name.tar.gz" || curl --fail --location --retry 2 "$url" -o "$name.tar.gz"
    echo "$digest  $name.tar.gz" | shasum -a 256 -c -
    tar xzf "$name.tar.gz"
}
if [ ! -x redis-7.4.8/src/redis-server ]; then
    get_archive https://download.redis.io/releases/redis-7.4.8.tar.gz redis-7.4.8 f6773cb7d63be236c59c2917a82f1f08e47b77d89b2f0c9f53becb22b8ea4172
    make -C redis-7.4.8 -j4 redis-server
fi
if [ ! -x nginx-1.30.2/objs/nginx ]; then
    get_archive https://nginx.org/download/nginx-1.30.2.tar.gz nginx-1.30.2 7df3090907fca3cc0e456d6dc00ceb230da74ea88026ceff0affc29dbbd9ac4c
    (cd nginx-1.30.2 && ./configure --prefix=/tmp/agent-memory-nginx --without-http_rewrite_module --without-http_gzip_module --without-pcre && make -j4)
fi
echo "Ready. Start with ./start.command."
