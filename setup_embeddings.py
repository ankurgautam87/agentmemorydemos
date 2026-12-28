"""Download and verify only the pinned Model2Vec data files during setup."""
import hashlib
from pathlib import Path

MODEL="minishlab/potion-base-8M"
REVISION="bf8b056651a2c21b8d2565580b8569da283cab23"
FOLDER=Path(__file__).resolve().parent/".runtime"/"potion-base-8M"
FILES={
    "config.json":"2a6ac0e9aaa356a68a5688070db78fc3a464fefe85d2f06a1905ce3718687553",
    "tokenizer.json":"e67e803f624fb4d67dea1c730d06e1067e1b14d830e2c2202569e3ef0f70bb50",
    "model.safetensors":"f65d0f325faadc1e121c319e2faa41170d3fa07d8c89abd48ca5358d9a223de2",
}


def verify(download=False):
    for name,expected in FILES.items():
        path=FOLDER/name
        if path.is_file() and hashlib.sha256(path.read_bytes()).hexdigest()==expected:
            continue
        if not download:
            raise RuntimeError(f"Missing or invalid {name}. Run setup_embeddings.py before starting.")
        import httpx
        FOLDER.mkdir(exist_ok=True,parents=True)
        url=f"https://huggingface.co/{MODEL}/resolve/{REVISION}/{name}"
        data=httpx.get(url,follow_redirects=True,timeout=120).raise_for_status().content
        if hashlib.sha256(data).hexdigest()!=expected:
            raise RuntimeError(f"Checksum mismatch for {name}")
        path.write_bytes(data)


if __name__=="__main__":
    verify(download=True)
    print(f"{MODEL} verified. Embeddings run locally.")
