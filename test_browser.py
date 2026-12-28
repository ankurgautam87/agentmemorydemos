"""Browser-scope checks on the running local server. No requests to OpenAI."""
import unittest
import os
import secrets
from pathlib import Path
from uuid import uuid4
import httpx

class StoreTests(unittest.TestCase):
    def setUp(self):
        self.client = httpx.Client(base_url=os.getenv("DEMO_URL","http://127.0.0.1:8787"),trust_env=False)
        self.addCleanup(self.client.close)

    def test_scope(self):
        self.assertEqual(self.client.get("/api/learning?customer=maya").status_code,401)
        self.assertEqual(self.client.get("/api/stores/episodic").status_code,401)
        self.assertEqual(self.client.get("/api/stores/customers").status_code,401)
        self.client.cookies.set("demo_owner",secrets.token_hex(24))
        status=self.client.get("/api/learning?customer=maya").raise_for_status().json()
        self.assertEqual(status["reviews"],[])
        self.assertFalse(status["pending"])
        self.assertEqual(self.client.get("/api/learning?customer=unknown").status_code,422)
        self.assertEqual(self.client.get("/api/stores/private").status_code,422)
        self.assertEqual(self.client.get("/api/stores/session",headers={"Origin":"http://elsewhere.invalid"}).status_code,403)
        for store in ("session","episodic","semantic","orders","customers"):
            r=self.client.get("/api/stores/"+store).raise_for_status()
            self.assertEqual(r.json()["records"],[])
            self.assertIn("no-store",r.headers["cache-control"])

    def test_customer_directory(self):
        # Opening one chat provisions the complete directory, separate from learned facts.
        self.client.get("/api/history",params={"customer":"maya","session":str(uuid4())}).raise_for_status()
        r=self.client.get("/api/stores/customers").raise_for_status()
        self.assertNotIn(self.client.cookies["demo_owner"],r.text)
        customers=r.json()["records"]
        self.assertEqual([(c["customer"],c["customer_id"],c["registered_name"]) for c in customers],
                         [("maya","C001","Maya Rao"),("arjun","C002","Arjun Mehta")])
        for row in customers:
            self.assertEqual(set(row),{"customer","customer_id","registered_name","email","phone",
                                       "home_address","work_address","membership_tier","account_status"})
            self.assertTrue(all(row.values()))
        self.assertEqual(self.client.get("/api/stores/semantic").raise_for_status().json()["records"],[])
        self.assertEqual(self.client.post("/api/stores/customers",json={}).status_code,405)

    def test_two_profiles_and_skills(self):
        for name in ("maya","arjun"):
            self.client.get("/api/history",params={"customer":name,"session":str(uuid4())}).raise_for_status()
        r=self.client.get("/api/stores/orders").raise_for_status()
        self.assertNotIn(self.client.cookies["demo_owner"],r.text)
        orders=r.json()["records"]
        self.assertEqual(sorted((o["customer"],o["number"]) for o in orders),
                         [("arjun",501),("arjun",502),("maya",501),("maya",502)])
        skills=self.client.get("/api/stores/skills").raise_for_status().json()["records"]
        self.assertEqual({s["file"]:s["instructions"] for s in skills},
                         {p.name:p.read_text().strip() for p in Path("skills").glob("*.md") if not p.is_symlink()})
        for skill in skills:
            text=skill["instructions"]
            self.assertTrue(text.startswith("# "),skill["file"])
            self.assertIn("\n## Steps\n",text)
            self.assertIn("\n1. ",text)
            self.assertIn("\n- ",text)

if __name__=="__main__":
    unittest.main()
