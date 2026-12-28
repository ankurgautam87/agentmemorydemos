"""Customer-scoped database operations. All values in the inspector come from these operations."""
import json
import os
from pathlib import Path

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
import redis

import customer_service

ROOT = Path(__file__).resolve().parent
DATA = Path(os.getenv("MEMORY_DATA", ROOT / ".data")).resolve()
TTL = 1800


def connect():
    url = os.getenv("DATABASE_URL")
    params = {} if url else dict(host=str(DATA), dbname="postgres", user="postgres")
    return psycopg.connect(url or "", **params, row_factory=dict_row, connect_timeout=4)


def cache():
    url = os.getenv("REDIS_URL")
    options = dict(decode_responses=True, socket_timeout=3, socket_connect_timeout=3)
    return redis.Redis.from_url(url, **options) if url else redis.Redis(
        unix_socket_path=str(DATA / "redis.sock"), **options)


def initialize():
    import rag
    with connect() as db:
        db.execute("SELECT pg_advisory_xact_lock(74839901)")
        db.execute((ROOT / "schema.sql").read_text())
        rag.initialize()  # Serialize first-time WAL setup across all three workers.
        restore_recent_sessions(db,cache())


def seed(db, owner):
    db.execute("""INSERT INTO orders(owner,number,item,quantity,delivery,status,late_minutes) VALUES
        (%s,501,'Coffee beans',1,'Morning','Preparing',30),
        (%s,502,'Green tea',2,'Afternoon','Shipped',0)
        ON CONFLICT DO NOTHING""", (owner, owner))


def previous(db, owner, session):
    return db.execute("""SELECT request, state,
              EXTRACT(EPOCH FROM clock_timestamp()-created)::int AS age
              FROM episodes WHERE owner=%s AND session=%s ORDER BY seq DESC LIMIT 1""",
                      (owner, session)).fetchone()


class Memory:
    def __init__(self, db, owner, turn, emit):
        self.db, self.owner, self.turn, self.emit = db, owner, turn, emit
        self.key = f"session:{owner}:{turn.session}"
        self.events, self.changes, self.actions = [], [], []
        self.loaded = {}
        self.tools = []
        self.current_tool = None
        self._registration = None
        self.cache = cache()

    def tool_started(self, name):
        self.tools.append(name)
        self.current_tool = name
        self.emit(dict(type="tool", name=name))

    def record(self, store, op, label, data):
        event = dict(store=store, op=op, label=label, data=data)
        if self.current_tool:
            event["tool"] = self.current_tool
        if op == "write":
            self.changes.append(event)  # Release only after PostgreSQL commit.
        else:
            self.events.append(event)
            self.emit(dict(type="event", event=event))

    def load(self):
        raw = self.cache.get(self.key)
        self.session = json.loads(raw) if raw else {}
        self.record("session", "read", "Current session" if raw else "No active session", self.session.copy())
        # Compare only the durable checkpoint header on a cache hit. Never revive expired approvals.
        last = self.db.execute("""SELECT request, EXTRACT(EPOCH FROM clock_timestamp()-created)::int AS age
            FROM episodes WHERE owner=%s AND session=%s ORDER BY seq DESC LIMIT 1""",
            (self.owner, self.turn.session)).fetchone()
        header = dict(request=str(last["request"]), ageSeconds=last["age"]) if last else {}
        self.record("episodic","read","Session checkpoint" if last else "First turn",header)
        if last and last["age"] < TTL and str(last["request"]) != self.session.get("last"):
            self.session = previous(self.db,self.owner,self.turn.session)["state"]
            self.record("episodic","read","Recovered recent session", self.session.copy())
        if last and last["age"] >= TTL:
            self.session = {}
        self.pending = self.session.pop("pending", None)
        self.choosing = self.session.pop("choose", None)
        rows = self.db.execute("SELECT field,value,evidence FROM profile WHERE owner=%s ORDER BY field",
                               (self.owner,)).fetchall()
        self.profile = {r["field"]:r["value"] for r in rows if r["evidence"] is None}
        self.inferred = {r["field"]:dict(kind=r["evidence"].get("kind","preference"),
                                  value=r["value"],confidence=r["evidence"].get("confidence"))
                         for r in rows if r["evidence"]}
        observed = {**self.profile, **{k:v["value"] for k,v in self.inferred.items()}}
        self.record("semantic","read","Saved facts and preferences" if observed else "No saved preferences",observed)

    def customer(self):
        if self._registration is None:
            self._registration = customer_service.find(self.db, self.owner)
            self.record("customers", "read", "Registered customer", self._registration)
        return self._registration

    def skill(self, name):
        if name not in self.loaded:
            rule = (ROOT / "skills" / (name + ".md")).read_text().strip()
            self.loaded[name] = rule
            self.record("skills","read",name+".md",rule)
        return self.loaded[name]

    def remember(self, field, value):
        old = self.profile.get(field)
        if old == value:
            return
        self.db.execute("""INSERT INTO profile(owner, field, value, source) VALUES (%s,%s,%s,%s)
            ON CONFLICT(owner, field) DO UPDATE SET value=excluded.value, source=excluded.source,
            changed=now()""", (self.owner,field,value,self.turn.request))
        self.profile[field] = value
        self.record("semantic","write","Saved "+field,dict(before=old, after=value))
        self.actions.append(dict(kind="saved",field=field,value=value))

    def recall(self, kind):
        if kind == "conversation":
            rows = self.db.execute("""SELECT session::text,question,answer,actions FROM episodes
                WHERE owner=%s ORDER BY seq DESC LIMIT 6""", (self.owner,)).fetchall()
        else:
            rows = self.db.execute("""SELECT a AS action, session::text FROM episodes
                CROSS JOIN LATERAL jsonb_array_elements(actions) a
                WHERE owner=%s AND a->>'kind'=%s ORDER BY seq DESC LIMIT 4""",
                (self.owner,kind)).fetchall()
        self.record("episodic","read","Past "+kind,rows)
        return rows

    def choices(self, intent):
        rows = self.db.execute("""SELECT number,item,quantity,status,delivery FROM orders
            WHERE owner=%s ORDER BY CASE status WHEN 'Preparing' THEN 1 WHEN 'Shipped' THEN 2 ELSE 3 END,
            number DESC LIMIT 20""",(self.owner,)).fetchall()
        self.record("orders","read","Available orders",rows)
        if rows:
            self.session["choose"] = dict(intent=intent, options=rows)
        return rows

    def order(self, number):
        row = self.db.execute("""SELECT number,item,quantity,delivery,status,late_minutes,ship_to
            FROM orders WHERE owner=%s AND number=%s""", (self.owner,number)).fetchone()
        self.record("orders","read",f"Checked #{number}",row)
        if row:
            self.session["active"] = number
        return row

    def save(self, agent, answer, model, calls):
        t = self.turn
        self.session["last"] = str(t.request)
        messages = self.session.get("recent", []) + [dict(user=t.message, assistant=answer)]
        self.session["recent"] = messages[-3:]
        episode = dict(user=t.message, assistant=answer, agent=agent, actions=self.actions)
        self.record("episodic","write","Saved conversation turn",episode)
        self.record("session","write","Updated session · 30 min",self.session.copy())
        self.db.execute("""INSERT INTO episodes(owner,session,request,agent,question,answer,actions,
            trace,state,model,calls,tools) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
            (self.owner,t.session,t.request,agent,t.message,answer,Jsonb(self.actions),
             Jsonb(self.events+self.changes),Jsonb(self.session),model,calls,Jsonb(self.tools)))
        self.db.commit()
        for event in self.changes:
            if event["store"]=="session":
                try:
                    self.cache.set(self.key,json.dumps(self.session),ex=TTL)
                except redis.RedisError:
                    event.update(op="error",label="Session write failed",data="Recoverable from PostgreSQL")
                    self.db.execute("UPDATE episodes SET trace=%s WHERE owner=%s AND request=%s",
                                    (Jsonb(self.events+self.changes), self.owner, t.request))
                    self.db.commit()
            self.emit(dict(type="event",event=event))


def restore_recent_sessions(db, redis_client):
    """Recover still-valid Redis sessions on startup without renewing their leases."""
    rows = db.execute("""SELECT DISTINCT ON (owner,session)
        owner, session, state, floor(extract(epoch FROM created)*1000)::bigint AS saved_ms
        FROM episodes WHERE created > clock_timestamp() - make_interval(secs => %s)
        ORDER BY owner, session, seq DESC""", (TTL,))
    with redis_client.pipeline(transaction=False) as batch:
        for row in rows:
            key = f"session:{row['owner']}:{row['session']}"
            batch.set(key, json.dumps(row["state"]), nx=True, pxat=row["saved_ms"] + TTL*1000)
        batch.execute()


def session_records(owners):
    """Enumerate live keys for just the requesting browser. Never return key prefixes."""
    client = cache()
    result = []
    for owner, customer in owners.items():
        prefix = f"session:{owner}:"
        keys = sorted(set(client.scan_iter(match=prefix + "*", count=100)))
        if not keys:
            continue
        with client.pipeline() as batch:
            for key in keys:
                batch.get(key).ttl(key)
            data = batch.execute()
        for key, raw, ttl in zip(keys, data[::2], data[1::2]):
            if raw is not None and ttl >= 0:
                result.append(dict(customer=customer, session=key[len(prefix):],
                                   ttl_seconds=ttl, state=json.loads(raw)))
    return sorted(result, key=lambda row: -row["ttl_seconds"])


# Only named, read-only projections are exposed. The owner token stays on the server.
BROWSE_QUERIES = {
    "semantic": """SELECT split_part(owner, ':', 2) AS customer, field, value, changed, source, evidence
        FROM profile WHERE owner=ANY(%s) ORDER BY changed DESC, field""",
    "episodic": """SELECT split_part(owner, ':', 2) AS customer, seq, session, request, agent,
        question, answer, actions, trace, state, model, calls, tools, created
        FROM episodes WHERE owner=ANY(%s) ORDER BY seq DESC""",
    "orders": """SELECT split_part(owner, ':', 2) AS customer, number, item, quantity,
        delivery, status, late_minutes, ship_to FROM orders WHERE owner=ANY(%s) ORDER BY customer, number DESC""",
}


def browse_store(store, token, customers):
    if store == "skills":
        return [dict(file=f.name, instructions=f.read_text(encoding="utf-8").strip())
                for f in sorted((ROOT/"skills").glob("*.md")) if f.is_file() and not f.is_symlink()]
    owners = {f"{token}:{c}": c for c in customers}
    if store == "session":
        return session_records(owners)
    with connect() as db:
        db.execute("SET TRANSACTION READ ONLY")
        if store == "customers":
            return customer_service.directory(db, owners)
        rows=db.execute(BROWSE_QUERIES[store], (list(owners),)).fetchall()
        if store in ("episodic","semantic"):
            import rag
            for owner,name in owners.items():
                selected=[r for r in rows if r["customer"]==name]
                docs=rag.semantic(selected) if store=="semantic" else {str(r["seq"]):rag.episode(r) for r in selected}
                ids=rag.indexed(owner,store,docs)
                for r in selected:
                    r["vector_index"]=dict(rag.INFO,indexed=str(r.get("seq",r.get("field"))) in ids)
        return rows
