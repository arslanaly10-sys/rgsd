"""python -m edge keygen|pubkey|serve"""
import sys
from pathlib import Path

from .ledger import load_or_create_key, public_key_b64

cmd = sys.argv[1] if len(sys.argv) > 1 else "serve"
if cmd in ("keygen", "pubkey"):
    print(public_key_b64(load_or_create_key(Path(sys.argv[2] if len(sys.argv) > 2 else "data/node_key.pem"))))
else:
    import uvicorn
    uvicorn.run("edge.app:app", host="0.0.0.0", port=8088)
