"""Live, billable test with a fresh identity. Waits for the actual scheduled learner."""
import json
import os
import time
from uuid import uuid4

import httpx


def pending(events):
    return next(e for e in events if e["store"]=="session" and e["op"]=="write")["data"]["pending"]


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

        for message in (
            "For the pottery workshop I run, show me the status of order #501 in a two-column table.",
            "I'm preparing my pottery workshop. Put the delay for #502 in a two-column table.",
            "For my upcoming pottery workshop, compare orders #501 and #502 in a two-column table.",
        ):
            send(start("arjun"), message)
        start("maya")
        seconds=status("maya")["clock"]["seconds"]
        assert seconds>0,"Enable the learner before testing."
        for _ in range(3):
            context=start("maya")
            draft=send(context,"Please order a coffee and a cookie together. One of each.")
            assert "cookie" in pending(draft)["item"].lower()
            confirmed=send(context,"Confirm")
            assert any(e["store"]=="orders" and e["op"]=="write" for e in confirmed)
        print("Waiting for the scheduled agent",flush=True)
        deadline=time.monotonic()+2*seconds+60
        while time.monotonic()<deadline:
            state=status("maya")
            if state["reviews"] and not state["pending"] and not status("arjun")["pending"]:
                break
            time.sleep(2)
        assert not state["pending"]
        report=state["reviews"][0]["report"]
        print(report,flush=True)
        assert report["model"]
        rows=client.get("/api/stores/semantic").raise_for_status().json()["records"]
        learned=[r for r in rows if r["evidence"]]
        maya=[r for r in learned if r["customer"]=="maya"]
        arjun=[r for r in learned if r["customer"]=="arjun"]
        print("Non-order patterns",[(r["evidence"]["kind"],r["value"]) for r in arjun],flush=True)
        assert any("cookie" in r["value"].lower() for r in maya)
        assert any("table" in r["value"].lower() or "column" in r["value"].lower() for r in arjun)
        assert all("cookie" not in r["value"].lower() for r in arjun)
        assert all(len(r["evidence"]["support"])>=3 for r in learned)
        context=start("maya")
        followup=send(context,"Please order a coffee.")
        draft=pending(followup)
        assert "cookie" in draft.get("offer","") and "cookie" not in draft["item"].lower()
        revised=send(context,"Add "+draft["offer"])
        assert "cookie" in pending(revised)["item"].lower()
        assert not any(e["store"]=="orders" and e["op"]=="write" for e in followup+revised)
        print("PASS scheduled review, customer isolation, cross-session suggestion and opt-in")


if __name__=="__main__":
    main()
