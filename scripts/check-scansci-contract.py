"""Verify the pinned public signatures, without importing or running upstream code.

Pass --source /path/to/server.py for an offline check against a pinned checkout.
The manifest classifies arguments; passing this check is NOT end-to-end coverage.
"""
import argparse
import ast
import hashlib
import json
from pathlib import Path
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]
CONTRACT = ROOT / 'packages/literature/scansci/upstream-contract.json'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source', type=Path)
    args = parser.parse_args()
    manifest = json.loads(CONTRACT.read_text(encoding='utf-8'))
    url = f"https://raw.githubusercontent.com/Rimagination/scansci-pdf/{manifest['revision']}/{manifest['path']}"
    if args.source:
        data = args.source.read_bytes()
    else:
        with urlopen(url, timeout=25) as response:
            data = response.read(2_000_000)
    if hashlib.sha256(data).hexdigest() != manifest['sha256']:
        raise ValueError('The source bytes do not match the reviewed revision')
    tree = ast.parse(data)
    defs = {fn.name: fn for fn in tree.body if isinstance(fn, (ast.FunctionDef, ast.AsyncFunctionDef))}
    groups = {'identifier', 'library', 'excluded', 'institution', 'citation', 'policy', 'attachments', 'markdown', 'batch', 'intake', 'job', 'queue'}
    for name, mapping in manifest['entries'].items():
        fn = defs[name]
        names = [p.arg for p in [*fn.args.posonlyargs, *fn.args.args, *fn.args.kwonlyargs]]
        if names != list(mapping) or not set(mapping.values()) <= groups:
            raise ValueError(f'{name}: signature or classification changed ({names})')
    print(f"{len(manifest['entries'])} download-related signatures checked; upstream SHA256={hashlib.sha256(data).hexdigest()}")


if __name__ == '__main__':
    main()
