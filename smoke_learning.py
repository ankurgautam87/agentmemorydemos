"""Live, billable test with a fresh identity. Waits for the actual scheduled learner."""
import json
import os
import time
from uuid import uuid4

import httpx


def main():
    with httpx.Client(base_url=os.getenv("DEMO_URL","http://127.0.0.1:8787"),
                      timeout=105,trust_env=False) as client:
        def start(customer):
            context=dict(customer=customer,session=str(uuid4()))
            client.get("/api/history",params=context).raise_for_status()
            return context

        def send(context,message):
            response=client.post("/api/chat",json=dict(**context,request=str(uuid4()),message=message))
            messages=[json.loads(line) for line in response.raise_for_status().iter_lines()]
            assert messages[-1]["type"]=="done",messages[-1]
            print("Agent",messages[0]["agent"],messages[-1]["answer"],flush=True)
            return [e["event"] for e in messages if e["type"]=="event"]

        def status(customer):
            return client.get("/api/learning",params=dict(customer=customer)).raise_for_status().json()

        start("maya")
        seconds=status("maya")["clock"]["seconds"]
        assert seconds>0,"Enable the learner before testing."
        for _ in range(3):
            context=start("maya")
            draft=send(context,"Please order a coffee and a cookie together. One of each.")
            assert "cookie" in draft[-1]["data"]["pending"]["item"].lower()
            confirmed=send(context,"Confirm")
            assert any(e["store"]=="orders" and e["op"]=="write" for e in confirmed)
        print("Waiting for the scheduled agent",flush=True)
        deadline=time.monotonic()+2*seconds+60
        while time.monotonic()<deadline:
            state=status("maya")
            if state["reviews"] and not state["pending"]:
                break
            time.sleep(2)
        assert not state["pending"]
        report=state["reviews"][0]["report"]
        print(report,flush=True)
        assert report["model"] and report["saved"][0]["extra"]=="cookie"
        assert sorted(report["saved"][0]["orders"])==[503,504,505]
        assert not status("arjun")["reviews"]
        rows=client.get("/api/stores/semantic").raise_for_status().json()["records"]
        assert len(rows)==1 and rows[0]["customer"]=="maya" and rows[0]["evidence"]["base"]=="coffee"
        context=start("maya")
        followup=send(context,"Please order a coffee.")
        draft=followup[-1]["data"]["pending"]
        assert draft["offer"]=="cookie" and "cookie" not in draft["item"].lower()
        revised=send(context,"Add cookie")
        assert "cookie" in revised[-1]["data"]["pending"]["item"].lower()
        assert not any(e["store"]=="orders" and e["op"]=="write" for e in followup+revised)
        print("PASS scheduled review, customer isolation, cross-session suggestion and opt-in")


if __name__=="__main__":
    main()
