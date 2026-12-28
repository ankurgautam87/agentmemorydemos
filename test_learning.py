"""Preference inference guardrails. No OpenAI calls or local services required."""
import unittest
from learner import baskets,candidates,products,select

def event(n,item="Coffee + Cookie",kind="placed"):
    return dict(number=n,item=item,kind=kind,request=str(n))


class LearningTests(unittest.TestCase):
    def test_products(self):
        self.assertEqual(products("a coffee and a cookie"),["coffee","cookie"])
        self.assertEqual(products("Coffee beans + Cookies"),["coffee beans","cookie"])
        self.assertEqual(products("Green Tea + Biscuit"),["green tea","biscuit"])
        self.assertFalse(products("coffee + person@example.com"))

    def test_distinct_orders(self):
        self.assertFalse(candidates(baskets([event(1),event(2),event(1)])))
        self.assertFalse(candidates(baskets([event(1,kind="cancelled"),event(3),event(2),event(1)])))
        self.assertFalse(candidates(baskets([event(1,kind="draft"),event(2),event(3)])))

    def test_threshold(self):
        events=[event(1),event(2),event(3),event(4,"coffee")]
        self.assertEqual(candidates(baskets(events)),[dict(base="coffee",extra="cookie",total=4,orders=[1,2,3])])
        self.assertFalse(candidates(baskets(events+[event(5,"coffee")])))
        self.assertFalse(candidates(baskets([event(i,"tea") for i in range(30)]+events)))

    def test_model_cannot_invent_a_preference(self):
        options=candidates(baskets([event(i,"Tea + Scone") for i in range(3)]))
        self.assertEqual(select(options,[]),{})
        self.assertEqual(select(options,[-1,99]),{})
        self.assertEqual(select(options,[0,0]),{"tea":options[0]})

if __name__=="__main__":
    unittest.main()
