"""Customer-scoped retrieval. PostgreSQL holds the source rows. sqlite-vec holds only vectors and opaque IDs."""
import asyncio
from contextlib import contextmanager
from functools import cache
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3

from model2vec_rs import StaticModel
import sqlite_vec

from store import DATA
from setup_embeddings import MODEL, FOLDER, REVISION, verify

DIM = 256
TOP_K = 3
PATH = Path(os.getenv("VECTOR_DIR",DATA)) / "potion-vectors.sqlite3"
INFO = dict(vector=True,engine="sqlite-vec",model=MODEL,local=True,dimensions=DIM,metric="Manhattan (L1)")


@cache
def encoder():
    verify()
    model=StaticModel.from_pretrained(str(FOLDER.resolve(strict=True)))
    if model.dim!=DIM:
        raise RuntimeError("Local embedding model dimension mismatch")
    return model


@contextmanager
def database():
    PATH.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
    db=sqlite3.connect(PATH,timeout=5)
    try:
        db.enable_load_extension(True)
        sqlite_vec.load(db)
        db.enable_load_extension(False)
        with db:
            yield db
    finally:
        db.close()


def initialize():
    encoder()
    with database() as db:
        db.execute("PRAGMA journal_mode=WAL")
        db.execute(f"""CREATE VIRTUAL TABLE IF NOT EXISTS memories USING vec0(
                    id TEXT PRIMARY KEY, scope TEXT PARTITION KEY,
                    embedding FLOAT[{DIM}] distance_metric=L1)""")


def digest(*parts):
    return hashlib.sha256(json.dumps(parts,ensure_ascii=False).encode()).hexdigest()


def project(text):
    # Avoid embedding structured shipping/contact records, credentials and common identifiers.
    text=re.sub(r"(?i)\b(?:sk-|ghp_|github_pat_)\S+|https?://\S+|\S+@\S+|\+?\d[\d ().-]{7,}\d|"
                r"\b(?:password|passcode|secret|api key|address|phone|email)\b.*","[redacted]",str(text))
    return text.strip()[:1200] or "[empty]"


def episode(row):
    actions=[{k:a[k] for k in ("kind","item","number","quantity","delivery","field","value") if k in a}
             for a in row["actions"]]
    return dict(episode=row["seq"],message=project(row["question"]),actions=actions)


def semantic(rows):
    return {r["field"]:dict(field=r["field"],value=project(r["value"]),
            kind=(r["evidence"] or {}).get("kind","preference") if r["evidence"] else "explicit")
            for r in rows}


def documents(db,owner):
    rows=db.execute("SELECT seq,question,actions FROM episodes WHERE owner=%s ORDER BY seq",(owner,))
    episodes={str(r["seq"]):episode(r) for r in rows}
    profile=db.execute("SELECT field,value,evidence FROM profile WHERE owner=%s",(owner,))
    return {"episodic":episodes,"semantic":semantic(profile)}


def content(doc):
    if "message" in doc:
        return project(doc["message"]+" "+" ".join(" ".join(map(str,a.values())) for a in doc["actions"]))
    return project(doc["field"].removeprefix("inferred:").replace("_"," ")+" "+doc["value"])


async def embed(texts):
    # This path has no HTTP client, credential or remote embedding fallback.
    matrix=await asyncio.to_thread(encoder().encode,texts)
    if matrix.shape!=(len(texts),DIM):
        raise ValueError("Incomplete local embedding batch")
    return [row.astype("<f4",copy=False).tobytes() for row in matrix]


def known(db,scope):
    return {row[0] for row in db.execute("SELECT id FROM memories WHERE scope=?",(scope,))}


def entries(owner,kind,records):
    scope=digest(owner,kind)
    return scope,{digest(scope,REVISION,ref,content(doc)):doc for ref,doc in records.items()}


def indexed(owner,kind,records):
    scope,items=entries(owner,kind,records)
    with database() as db:
        ids=known(db,scope)
    return {str(doc.get("episode",doc.get("field"))) for key,doc in items.items() if key in ids}


async def sync(owner,sources,query=None):
    """Reconcile complete partitions, then run filtered KNN. Caller serializes this customer."""
    partitions={kind:entries(owner,kind,rows) for kind,rows in sources.items()}
    missing=[]
    stale={}
    with database() as db:
        for kind,(scope,items) in partitions.items():
            ids=known(db,scope)
            stale[kind]=ids-items.keys()
            missing.extend((kind,scope,key,doc) for key,doc in items.items() if key not in ids)
    texts=[content(doc) for _,_,_,doc in missing]
    if query is not None:
        texts.append(project(query))
    # Compute all local vectors before acquiring a SQLite write lock.
    vectors=await embed(texts) if texts else []
    events=[]
    hits={}
    with database() as db:
        for ids in stale.values():
            db.executemany("DELETE FROM memories WHERE id=?",[(key,) for key in ids])
        db.executemany("INSERT INTO memories(id,scope,embedding) VALUES(?,?,?)",
                       [(key,scope,vectors[i]) for i,(_,scope,key,_) in enumerate(missing)])
        for kind,(scope,items) in partitions.items():
            refs=[doc.get("episode",doc.get("field")) for k,_,_,doc in missing if k==kind]
            if refs or stale[kind]:
                label=f"sqlite-vec · {len(refs)} indexed · {len(stale[kind])} removed"
                events.append(dict(store=kind,op="write",label=label,
                                   data=dict(INFO,indexed=refs,removed=len(stale[kind]))))
            if query is None:
                continue
            rows=db.execute("""SELECT id,distance FROM memories
                WHERE scope=? AND embedding MATCH ? AND k=? ORDER BY distance""",(scope,vectors[-1],TOP_K))
            # Only hydrate hits from the authoritative rows for the same owner.
            hits[kind]=[dict(items[key],distance=round(distance,4)) for key,distance in rows if key in items]
            events.append(dict(store=kind,op="read",label=f"RAG · {len(hits[kind])} matches",
                               data=dict(INFO,matches=hits[kind])))
    return events,hits


async def run(owner,sources,query=None):
    try:
        return await sync(owner,sources,query)
    except Exception as exc:
        # Preserve committed orders if local indexing fails. Retry on next chat.
        print("Vector retrieval",type(exc).__name__,getattr(exc,"status_code",None),flush=True)
        return [dict(store=kind,op="error",label="Vector search unavailable · SQL fallback" if query
                     else "Vector indexing deferred until next chat",data=INFO) for kind in sources],{}
