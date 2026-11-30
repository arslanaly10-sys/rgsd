# OneSite edge node

Runs on site (site office or a Zone 2 enclosure) for restricted areas where phone cameras are not allowed.
Handhelds, fixed UHF portals and BLE gateways post reads to it over the site LAN; it signs every record
with the node's ed25519 key, hash-chains it, keeps it in SQLite (WAL, `synchronous=full`) and forwards
batches to the cloud when a link is available. The cloud re-verifies every signature and link.

```bash
pip install -r requirements.txt
```

```bash
python -m edge keygen data/node_key.pem    # prints the public key to register
```

```bash
npx tsx ../../scripts/edge-register.ts SFN SFN-EDGE-02 <public key>    # prints EDGE_NODE_ID
```

```bash
EDGE_NODE_ID=<id> EDGE_CLOUD_URL=https://<onesite host> python -m edge serve    # port 8088
```

```bash
python -m pytest -q
```

Endpoints: `POST /reads` (UHF / NFC / laser), `POST /inspections`, `POST /presence` (BLE),
`POST /muster`, `GET /ledger/verify`, `POST /sync`, `GET /health`.

The ledger format must stay identical to `src/lib/edge-core.ts`; `tests/test_ledger.py` checks this by
signing in Python and verifying with the TypeScript verifier. On production hardware the key is generated
inside the TPM and never written to disk; `data/node_key.pem` is the development stand-in.
