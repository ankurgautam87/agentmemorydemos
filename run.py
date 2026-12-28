"""Supervise local servers, including private, socket-only databases."""
import fcntl
import os
from pathlib import Path
import signal
import subprocess
import sys
import time
import urllib.request

from store import DATA, ROOT, cache, connect

os.chdir(ROOT)
PG = ROOT / "node_modules/@embedded-postgres/darwin-arm64/native/bin"
REDIS = ROOT / ".runtime/redis-7.4.8/src/redis-server"
NGINX = ROOT / ".runtime/nginx-1.30.2/objs/nginx"
PORT = int(os.getenv("PORT","8787"))
BASE = int(os.getenv("AGENT_BASE","18780"))
children = []


def launch(name, *args, **env):
    with (DATA/(name+".log")).open("a") as log:
        p=subprocess.Popen(args,stdout=log,stderr=log,env={**os.environ,**env},start_new_session=True)
    children.append((name,p))


def check():
    for name,p in children:
        if p.poll() is not None:
            raise SystemExit(f"{name} exited. Check {DATA}/{name}.log")


def wait_until(test):
    for _ in range(160):
        check()
        try:
            if test():
                return
        except Exception:
            pass
        time.sleep(.15)
    raise SystemExit("Server readiness timed out. See .data/*.log")


def ready(port):
    with urllib.request.urlopen(f"http://127.0.0.1:{port}/health",timeout=1) as r:
        return r.status==200


def stop(*_):
    raise KeyboardInterrupt


def run():
    os.umask(0o077)
    # The local stack owns these endpoints. Other apps may use these variable names.
    for key in ("DATABASE_URL", "REDIS_URL", "VECTOR_DIR"):
        os.environ.pop(key, None)
    if (ROOT / ".env.local").is_file():
        os.environ.pop("OPENAI_API_KEY", None)
    DATA.mkdir(mode=0o700,exist_ok=True)
    guard=(DATA/"demo.lock").open("a+")
    try:
        fcntl.flock(guard,fcntl.LOCK_EX|fcntl.LOCK_NB)
    except BlockingIOError:
        raise SystemExit("Already running. Open http://127.0.0.1:"+str(PORT))
    guard.seek(0)
    guard.truncate()
    guard.write(str(os.getpid()))
    guard.flush()
    if not (ROOT/".env.local").exists() and not os.getenv("OPENAI_API_KEY"):
        raise SystemExit("Set OPENAI_API_KEY in .env.local before starting.")
    for binary in (PG/"postgres",REDIS,NGINX,ROOT/"web/app.js"):
        if not binary.is_file():
            raise SystemExit("Run ./setup-mac.sh first.")
    if not (DATA/"postgres/PG_VERSION").exists():
        subprocess.run([PG/"initdb","-D",DATA/"postgres","-A","trust","-U","postgres",
                        "--no-locale","-E","UTF8"],check=True)
    (DATA/"logs").mkdir(exist_ok=True)
    conf=(ROOT/"nginx.conf.in").read_text().replace("@ROOT@",str(ROOT/"web")).replace(
          "@LISTEN@","127.0.0.1:"+str(PORT))
    for i in (1,2,3):
        conf=conf.replace(f"@AGENT{i}@",f"127.0.0.1:{BASE+i}")
    (DATA/"nginx.conf").write_text(conf)
    signal.signal(signal.SIGTERM,stop)
    try:
        launch("postgres",PG/"postgres","-D",DATA/"postgres","-h","","-k",DATA)
        launch("redis",REDIS,"--port","0","--unixsocket",DATA/"redis.sock",
               "--unixsocketperm","700","--save","","--appendonly","no")
        def db_ok():
            with connect() as db:
                db.execute("SELECT 1")
            return cache().ping()
        wait_until(db_ok)
        for i in (1,2,3):
            launch(f"agent{i}",sys.executable,"-m","uvicorn","api:app","--host","127.0.0.1",
                   "--port",str(BASE+i),"--no-access-log",AGENT_ID=str(i))
        wait_until(lambda: all(ready(BASE+i) for i in (1,2,3)))
        launch("learner",sys.executable,"-u","learner.py")
        launch("proxy",NGINX,"-p",str(DATA)+"/","-e","stderr","-c",DATA/"nginx.conf")
        wait_until(lambda: ready(PORT))
        print(f"Agentic Memory ready at http://127.0.0.1:{PORT} · Ctrl+C to stop",flush=True)
        while True:
            check()
            time.sleep(1)
    except KeyboardInterrupt:
        pass
    finally:
        for name,p in reversed(children):
            if p.poll() is None:
                p.send_signal(signal.SIGINT if name=="postgres" else signal.SIGTERM)
                try:
                    p.wait(timeout=8)
                except subprocess.TimeoutExpired:
                    p.kill()
                    p.wait()


if __name__=="__main__":
    run()
