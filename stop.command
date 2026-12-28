#!/bin/sh
set -eu
cd "$(dirname "$0")"
exec .venv/bin/python - <<'PY'
import fcntl, os, signal, time
from pathlib import Path
lock=Path(".data/demo.lock")
if not lock.is_file():
    print("Demo is already stopped.")
    raise SystemExit
with lock.open("r") as f:
    try:
        fcntl.flock(f,fcntl.LOCK_EX|fcntl.LOCK_NB)
    except BlockingIOError:
        pid=int(f.read().strip())
        if pid < 2:
            raise SystemExit("Invalid supervisor PID")
        os.kill(pid,signal.SIGTERM)
        for i in range(150):
            try:
                fcntl.flock(f,fcntl.LOCK_EX|fcntl.LOCK_NB)
                break
            except BlockingIOError:
                time.sleep(.2)
        else:
            raise SystemExit("Shutdown still in progress. Check .data logs.")
        print("Demo stopped. PostgreSQL data retained.")
    else:
        print("Demo is already stopped.")
PY
