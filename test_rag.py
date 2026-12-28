"""Exercise the real file-backed vector database with deterministic, offline test vectors."""
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
import sqlite_vec

import rag


class LocalModelTests(unittest.IsolatedAsyncioTestCase):
    async def test_local_model_finds_paraphrase_in_both_stores(self):
        with TemporaryDirectory() as directory, patch.object(rag,"PATH",Path(directory)/"db"):
            rag.initialize()
            texts=["Shipment delivery is scheduled for Monday","Email my invoice","Favorite meal is breakfast"]
            docs={"episodic":{str(i):dict(episode=i,message=t,actions=[]) for i,t in enumerate(texts,1)},
                  "semantic":{field:dict(field=field,value=t)
                              for field,t in zip(("delivery","billing","food"),texts)}}
            await rag.sync("one",docs)
            events,hits=await rag.sync("one",docs,"When is my parcel arriving?")
            self.assertEqual(hits["episodic"][0]["episode"],1)
            self.assertEqual(hits["semantic"][0]["field"],"delivery")
            self.assertTrue(all(e["data"]["local"] and e["data"]["dimensions"]==256 for e in events))
            self.assertFalse(rag.indexed("someone_else","episodic",docs["episodic"]))


class VectorTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        folder=TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        path=patch.object(rag,"PATH",Path(folder.name)/"vectors.sqlite3")
        path.start()
        self.addCleanup(path.stop)
        rag.initialize()
        self.inputs=[]
        async def embed(texts):
            self.inputs.extend(texts)
            values={"alpha":(3,0),"beta":(2,2),"target":(0,0)}
            return [sqlite_vec.serialize_float32([*values.get(t,(6,6)),*([0]*(rag.DIM-2))]) for t in texts]
        model=patch.object(rag,"embed",embed)
        model.start()
        self.addCleanup(model.stop)

    async def test_search_and_isolation(self):
        docs={"episodic":{"1":dict(episode=1,message="alpha",actions=[]),
                          "2":dict(episode=2,message="beta",actions=[])},
              "semantic":{"language":dict(field="language",value="English")}}
        await rag.sync("browser:maya",docs)
        rag.initialize()
        self.inputs.clear()
        events,hits=await rag.sync("browser:maya",docs,"target")
        self.assertEqual([h["distance"] for h in hits["episodic"]],[3,4])
        self.assertEqual(hits["semantic"][0]["field"],"language")
        self.assertEqual(self.inputs,["target"])
        self.assertEqual([e["op"] for e in events],["read","read"])
        for owner in ("browser:arjun","other:maya"):
            _,other=await rag.sync(owner,{"episodic":{},"semantic":{}},"target")
            self.assertEqual(other,{"episodic":[],"semantic":[]})
            self.assertFalse(rag.indexed(owner,"episodic",docs["episodic"]))
        self.assertEqual(rag.indexed("browser:maya","episodic",docs["episodic"]),{"1","2"})

    async def test_replace_and_retire(self):
        def docs(value):
            return {"semantic":{"language":dict(field="language",value=value)}}
        await rag.sync("x",docs("English"))
        writes,_=await rag.sync("x",docs("Hindi"))
        self.assertEqual(writes[0]["data"]["removed"],1)
        self.assertFalse(rag.indexed("x","semantic",docs("English")["semantic"]))
        writes,hits=await rag.sync("x",{"semantic":{}},"query")
        self.assertEqual(hits["semantic"],[])
        self.assertEqual(writes[0]["data"]["removed"],1)

    async def test_failure_recovery(self):
        docs={"semantic":{"city":dict(field="city",value="Pune")}}
        with patch.object(rag,"embed",side_effect=TimeoutError):
            events,hits=await rag.run("x",docs,"city")
            self.assertEqual(events[0]["op"],"error")
            self.assertEqual(hits,{})
        _,hits=await rag.sync("x",docs,"city")
        self.assertEqual(hits["semantic"][0]["value"],"Pune")

    def test_projection(self):
        row=dict(seq=5,question="contact me at demo@example.com",answer="secret",
                 actions=[dict(kind="placed",item="Tea",ship_to="Home")])
        text=rag.content(rag.episode(row))
        self.assertIn("Tea",text)
        for hidden in ("secret","example.com","Home"):
            self.assertNotIn(hidden,text)


if __name__=="__main__":
    unittest.main()
