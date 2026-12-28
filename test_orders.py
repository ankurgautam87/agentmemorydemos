"""Deterministic checks. No network or API calls."""
from types import SimpleNamespace
import unittest
from assistant import lookup, resolve

class OrderTests(unittest.TestCase):
    def memory(self,msg,active=None):
        return SimpleNamespace(turn=SimpleNamespace(message=msg),session={"active":active},
            choosing=None, choices=lambda intent:[501,502],
            order=lambda n: {"number":n} if n in (501,502) else None)

    def test_no_active_order(self):
        m=self.memory("where is my coffee beans order")
        self.assertEqual(lookup(m,None,"status","")["choices"],[501,502])
        self.assertIn("choices",lookup(m,501,"status",""))

    def test_choice_and_follow_up(self):
        m=self.memory("Check the delay for order #501?")
        self.assertEqual(lookup(m,501,"delay","")["order"]["number"],501)
        self.assertEqual(lookup(self.memory("Cancel it.",501),None,"cancel","")["order"]["number"],501)

    def test_disambiguate(self):
        m=self.memory("Coffee beans")
        m.choosing={"options":[{"number":501,"item":"Coffee beans"}]}
        self.assertEqual(lookup(m,None,"status","")["order"]["number"],501)
        m.choosing["options"].append({"number":503,"item":"Coffee beans"})
        self.assertIn("choices",lookup(m,None,"status",""))

    def test_invalid_or_missing(self):
        self.assertIn("choices",lookup(self.memory("Cancel #999."),999,"cancel",""))
        self.assertIn("choices",lookup(self.memory("Is my order delayed?"),None,"delay",""))

    def test_confirm_without_draft(self):
        m=self.memory("Confirm")
        m.pending=None
        self.assertIn("No pending",resolve(m)["outcome"])

    def test_block_stale_address_or_inactive_account(self):
        m=self.memory("Confirm")
        m.skill=lambda name: ""
        account={"account_status":"Active","home_address":"Home","work_address":"Work"}
        m.customer=lambda: account
        m.pending={"kind":"place","ship_to":"Old address"}
        self.assertIn("fresh draft",resolve(m)["outcome"])
        m.pending["ship_to"]="Home"
        account["account_status"]="Inactive"
        self.assertIn("active account",resolve(m)["outcome"])

if __name__=="__main__":
    unittest.main()
