"""Real API integration check. Uses a new, isolated browser identity and six billable turns."""
import json
from uuid import uuid4
import os
import httpx

def uid():
    return str(uuid4())

def main():
    client=httpx.Client(base_url=os.getenv("DEMO_URL","http://127.0.0.1:8787"),timeout=110,trust_env=False)
    session=uid()
    workers=[]
    def history(customer="maya"):
        return client.get("/api/history",params={"session":session,"customer":customer}).raise_for_status().json()
    def send(message):
        body=dict(message=message,session=session,request=uid(),customer="maya")
        r=client.post("/api/chat",json=body).raise_for_status()
        lines=[json.loads(line) for line in r.iter_lines()]
        assert lines[0]["type"]=="start"
        workers.append(lines[0]["agent"])
        assert lines[-1]["type"]=="done", lines[-1]
        assert not lines[-1].get("blocked"), lines[-1]
        events=[l["event"] for l in lines if l["type"]=="event"]
        assert [e["data"]["stage"] for e in events if e["op"]=="check"]==["input","output"]
        tools=[l["name"] for l in lines if l["type"]=="tool"]
        assert history()["turns"][-1]["tools"]==tools
        assert all(e["tool"] in tools for e in events if "tool" in e)
        print("Worker",workers[-1],lines[-1]["calls"],"OpenAI calls",lines[-1]["answer"],
              [(e["store"],e["op"],e["label"]) for e in events],flush=True)
        assert lines[-1]["calls"]>=1
        assert all(any(e["store"]==store and e["op"]=="write" for e in events)
                   for store in ("session","episodic"))
        assert any(e["store"]=="skills" for e in events)
        return events,body
    assert len(history()["orders"])==2
    a,_=send("I prefer evening deliveries. Remember that. Is order #501 delayed?")
    assert any(e["store"]=="semantic" and e["op"]=="write" for e in a)
    assert any(e.get("tool")=="save_fact" for e in a)
    assert any(e.get("tool")=="inspect_order" for e in a)
    assert any(e["store"]=="orders" and e["data"]["late_minutes"]==30 for e in a)
    b,_=send("Cancel it.")
    assert next(e for e in b if e["store"]=="session" and e["op"]=="write")["data"]["pending"]["number"]==501
    assert history()["orders"][-1]["status"]=="Preparing"
    send("Yes, please.")
    assert history()["orders"][-1]["status"]=="Cancelled"
    session=uid()
    assert history()["turns"]==[]
    d,_=send("Please reorder the last item I cancelled for my usual delivery time to my work address.")
    assert next(e["data"] for e in d if e["store"]=="session" and e["op"]=="read")=={}
    assert any(e["store"]=="episodic" and e["op"]=="read" and e["data"] for e in d)
    draft=next(e for e in d if e["store"]=="session" and e["op"]=="write")["data"]["pending"]
    assert {e["store"] for e in d if e["op"]=="read" and isinstance(e["data"],dict)
            and e["data"].get("matches")}=={"semantic","episodic"}
    accounts=[e["data"] for e in d if e["store"]=="customers" and e["op"]=="read"]
    assert len(accounts)==1 and accounts[0]["customer_id"]=="C001"
    assert any(e.get("tool")=="draft_order" for e in d)
    assert draft["ship_to"]==accounts[0]["work_address"]
    assert "coffee" in draft["item"].lower() and "evening" in draft["delivery"].lower()
    _,confirmed=send("Confirm")
    assert history()["orders"][0]["number"]==503
    assert history()["orders"][0]["ship_to"]==draft["ship_to"]
    f,_=send("What is its current status?")
    assert any(e["store"]=="orders" and e["data"]["number"]==503 for e in f)
    assert len(set(workers[:3]))==3 and workers[:3]==workers[3:]
    retry=client.post("/api/chat",json=confirmed).raise_for_status()
    replay=json.loads(retry.text.splitlines()[-1])
    assert replay["type"]=="replay" and replay["tools"]==[]
    assert len(history()["orders"])==3 and len(history()["turns"])==3
    assert len(history("arjun")["orders"])==2 and history("arjun")["turns"]==[]
    print("PASS",workers,"session handoff, recall, current status, replay and isolation")
    client.close()

if __name__=="__main__":
    main()
