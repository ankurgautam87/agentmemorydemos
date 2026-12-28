import asyncio
import json
import os
import re
import secrets
import time
import traceback
from contextlib import asynccontextmanager
from typing import Literal, get_args
from uuid import UUID

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, ConfigDict
from psycopg.types.json import Jsonb
from customer_service import Customer, provision
from store import ROOT, Memory, browse_store, cache, connect, seed

load_dotenv(ROOT / ".env.local")
from assistant import MODEL, respond
from learner import Settings, learning_status, run_now, save_settings
import rag
import guardrails

AGENT = int(os.environ.get("AGENT_ID",1))
PUBLIC_FIELDS = """request::text, agent, question, answer, trace, model, calls, tools, created::text"""

class Turn(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    customer: Customer
    session: UUID
    request: UUID
    message: str = Field(min_length=1,max_length=1500)


@asynccontextmanager
async def lifespan(app):
    if not os.getenv("OPENAI_API_KEY"):
        raise RuntimeError("Missing OPENAI_API_KEY")
    from store import initialize
    initialize()
    yield


app = FastAPI(lifespan=lifespan,docs_url=None,redoc_url=None,openapi_url=None)
jobs = set()


@app.middleware("http")
async def local_only(request: Request, call_next):
    host = request.headers.get("host","")
    origin = request.headers.get("origin")
    if (not re.fullmatch(r"(localhost|127\.0\.0\.1)(:\d{1,5})?",host)
            or (origin and origin != "http://"+host)):
        return Response(status_code=403)
    if request.method=="POST" and request.headers.get("content-type","").split(";")[0]!="application/json":
        return Response(status_code=415)
    response=await call_next(request)
    response.headers["Cache-Control"]="no-store"
    return response


def identity(req):
    token = req.cookies.get("demo_owner","")
    return token if re.fullmatch("[0-9a-f]{48}",token) else None


@app.get("/health")
def health():
    with connect() as db:
        db.execute("SELECT 1")
    return dict(agent=AGENT,ready=cache().ping(),model=MODEL)


@app.get("/api/history")
def history(request:Request, response:Response, customer:Customer, session:UUID):
    token=identity(request)
    if not token:
        token=secrets.token_hex(24)
        response.set_cookie("demo_owner",token,httponly=True,samesite="strict",max_age=30*86400)
    owner=token+":"+customer
    with connect() as db:
        db.execute("INSERT INTO learning_settings(browser) VALUES (%s) ON CONFLICT DO NOTHING",(token,))
        provision(db,token)
        seed(db,owner)
        rows=db.execute("SELECT "+PUBLIC_FIELDS+""" FROM episodes
            WHERE owner=%s AND session=%s ORDER BY seq DESC LIMIT 50""",(owner,session)).fetchall()
        orders=db.execute("""SELECT number,item,status,late_minutes,quantity,delivery,ship_to FROM orders
            WHERE owner=%s ORDER BY number DESC LIMIT 8""",(owner,)).fetchall()
    return dict(turns=rows[::-1],orders=orders,model=MODEL)


@app.get("/api/stores/{store}")
def records(request: Request, store: Literal["session","episodic","semantic","skills","customers","orders"]):
    token = identity(request)
    if not token:
        raise HTTPException(401,"Refresh the page to start a session.")
    return {"store": store, "records": browse_store(store,token,get_args(Customer))}


@app.get("/api/learning")
def learning(request: Request, customer: Customer):
    token=identity(request)
    if not token:
        raise HTTPException(401,"Refresh the page to start a session.")
    return learning_status(token+":"+customer)


@app.post("/api/learning/settings")
def configure_learning(request:Request, customer:Customer, settings:Settings):
    token=identity(request)
    if not token:
        raise HTTPException(401,"Refresh the page to start a session.")
    save_settings(token,settings)
    return learning_status(token+":"+customer)


@app.post("/api/learning/run",status_code=202)
def trigger_learning(request:Request, customer:Customer):
    token=identity(request)
    if not token:
        raise HTTPException(401,"Refresh the page to start a session.")
    owner=token+":"+customer
    if not run_now(owner):
        raise HTTPException(409,"A review is already in progress.")
    return learning_status(owner)


async def process(owner,t,emit):
    start=time.monotonic()
    emit(dict(type="start",agent=AGENT,request=str(t.request),model=MODEL))
    try:
        with connect() as db:
            # Same customer is serialized across all workers until the Redis write completes.
            lock=db.execute("SELECT pg_try_advisory_lock(hashtextextended(%s,0)) AS ok",(owner,)).fetchone()
            if not lock["ok"]:
                emit(dict(type="error",message="Another message is still processing. Retry in a moment."))
                return
            prior=db.execute("SELECT "+PUBLIC_FIELDS+""", session FROM episodes
                WHERE owner=%s AND request=%s""",(owner,t.request)).fetchone()
            if prior:
                if prior["session"]!=t.session or prior["question"]!=t.message:
                    emit(dict(type="error",message="Request ID conflict. Please send a new message."))
                else:
                    prior.pop("session")
                    emit(dict(type="replay",**prior))
                return
            m=Memory(db,owner,t,emit)
            def decline(check,stage,calls):
                db.rollback()
                # Rejected turns live only in this tab. No new episode, session
                # state, profile edit or pending order change is committed.
                emit(dict(type="done",blocked=stage,answer=check.reply(stage),calls=calls,
                          question="Message withheld" if stage=="input" else t.message,
                          ms=round((time.monotonic()-start)*1000)))
            async with asyncio.timeout(90):
                incoming=await guardrails.check(MODEL,"input",t.message)
                incoming.record(m,"input")
                if not incoming.allowed:
                    return decline(incoming,"input",incoming.calls)
                provision(db,owner.split(":",1)[0])
                seed(db,owner)
                m.load()
                events,m.retrieved=await rag.run(owner,rag.documents(db,owner),t.message)
                for event in events:
                    m.events.append(event)
                    emit(dict(type="event",event=event))
                answer,calls=await respond(m)
                outgoing=await guardrails.check(MODEL,"output",answer,guardrails.proposed_values(m))
                outgoing.record(m,"output")
                calls+=incoming.calls+outgoing.calls
                if not outgoing.allowed:
                    return decline(outgoing,"output",calls)
            m.save(AGENT,answer,MODEL,calls)
            # The order and conversation have committed. A vector outage cannot undo them.
            events,_=await rag.run(owner,rag.documents(db,owner))
            m.changes.extend(events)
            db.execute("UPDATE episodes SET trace=%s WHERE owner=%s AND request=%s",
                       (Jsonb(m.events+m.changes),owner,t.request))
            db.commit()
            for event in events:
                emit(dict(type="event",event=event))
            emit(dict(type="done",answer=answer,calls=calls,ms=round((time.monotonic()-start)*1000)))
    except Exception as exc:
        # Never log model prompts, user messages, or API error bodies.
        code=getattr(exc,"status_code",None)
        msg={401:"OpenAI authentication failed. Check the server key and expiry.",
             403:"OpenAI denied access. Check the model and Responses permission.",
             429:"OpenAI is rate limited or out of quota. Check usage and retry.",
             400:"OpenAI rejected the request. Check model settings."}.get(code)
        if isinstance(exc,TimeoutError):
            msg="The agent timed out. Please retry."
        frame=traceback.extract_tb(exc.__traceback__)[-1]
        print("Turn failed:",type(exc).__name__,code,frame.name,frame.lineno,flush=True)
        emit(dict(type="error",message=msg or "The turn could not complete. Retry to check for a saved result."))
    finally:
        emit(None)


@app.post("/api/chat")
async def chat(turn:Turn, request:Request):
    token=identity(request)
    if not token:
        raise HTTPException(401,"Refresh the page to start a session.")
    queue=asyncio.Queue()
    job=asyncio.create_task(process(token+":"+turn.customer,turn,queue.put_nowait))
    jobs.add(job)
    job.add_done_callback(jobs.discard)
    async def stream():
        while (event:=await queue.get()) is not None:
            yield json.dumps(event,ensure_ascii=False)+"\n"
    return StreamingResponse(stream(),media_type="application/x-ndjson",
                             headers={"X-Accel-Buffering":"no","X-Agent":str(AGENT)})
