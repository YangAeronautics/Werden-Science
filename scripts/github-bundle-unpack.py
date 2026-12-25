"""Read verified archives into a private staging area. Never execute package code."""
import base64
import gzip
import hashlib
import io
import json
import re
import stat
import sys
import tarfile
import unicodedata
from pathlib import Path

MIB = 1 << 20
MAX_ARCHIVE = 128 * MIB
MAX_EXPANDED = 384 * MIB
MAX_TOTAL = 1536 * MIB
MAX_FILES = 100_000
DEVICE = re.compile(r'^(?:con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)', re.I)
REJECT = re.compile(
    r'^(?:\.git(?:/.*)?|\.npmrc|\.pnpmfile\..*|\.env(?:\..*)?|__pycache__|.*credentials.*\.json|.*\.(?:key|pem|pfx|pyc))$',
    re.I,
)


def check(ok, reason):
    if not ok:
        raise ValueError(reason)


def pathparts(name, expected_root):
    check(len(name) < 1024, 'invalid archive root')
    if name.startswith('package/'):
        parts = name.split('/')[1:]
    else:
        root, sep, rest = name.partition('/')
        check(root == expected_root and sep and rest, 'invalid archive root')
        parts = rest.split('/')
    for part in parts:
        check(
            part and len(part) <= 255 and not part.endswith((' ', '.'))
            and not re.search(r'[\x00-\x1f\x7f<>:"\\|?*]', part)
            and not DEVICE.match(part),
            'unsafe archive path',
        )
        check(part.casefold() != 'node_modules' and not REJECT.match(part), 'embedded dependency or sensitive file')
    return parts


def unpack(item, dest, budget):
    src = Path(item['file'])
    info = src.lstat()
    check(stat.S_ISREG(info.st_mode) and info.st_nlink == 1, 'unsafe input link')
    check(0 < info.st_size <= MAX_ARCHIVE, 'archive size limit')
    data = src.read_bytes()
    check(len(data) == item.get('size', info.st_size) == info.st_size, 'archive size mismatch')
    if 'sha256' in item:
        digest = hashlib.sha256(data).hexdigest()
    else:
        digest = 'sha512-' + base64.b64encode(hashlib.sha512(data).digest()).decode()
    check(digest == item.get('sha256', item.get('integrity')), 'archive digest mismatch')
    with gzip.GzipFile(fileobj=io.BytesIO(data)) as gz:
        raw = gz.read(min(MAX_EXPANDED, budget[0]) + 1)
    budget[0] -= len(raw)
    check(len(raw) <= MAX_EXPANDED and budget[0] >= 0, 'archive expansion limit')
    dest.mkdir()
    entries = set()
    spellings = {}
    with tarfile.open(fileobj=io.BytesIO(raw), mode='r:', errors='strict') as archive:
        names = archive.getnames()
        expected_root = names[0].split('/')[0] if names else ''
        check(expected_root, 'invalid archive root')
        for member in archive:
            budget[1] -= 1
            check(budget[1] >= 0, 'too many archive entries')
            check(
                member.type in (tarfile.REGTYPE, tarfile.AREGTYPE, tarfile.DIRTYPE)
                and not member.linkname and member.sparse is None,
                'archive link or special entry',
            )
            if member.isdir() and member.name in ('package', expected_root):
                continue
            parts = pathparts(member.name, expected_root)
            check(member.name not in entries, 'duplicate archive path')
            entries.add(member.name)
            for i in range(1, len(parts) + 1):
                prefix = '/'.join(parts[:i])
                folded = unicodedata.normalize('NFC', prefix).casefold()
                check(spellings.setdefault(folded, prefix) == prefix, 'ambiguous archive path')
            if member.isdir():
                continue
            check(0 <= member.size < 100 * MIB, 'file too large for Git')
            file = dest.joinpath(*parts)
            file.parent.mkdir(parents=True, exist_ok=True)
            check(file.parent.resolve().is_relative_to(dest), 'output escaped staging')
            with archive.extractfile(member) as reader, file.open('xb') as writer:
                while chunk := reader.read(MIB):
                    writer.write(chunk)
            check(file.stat().st_size == member.size, 'truncated entry')
            if member.mode & 0o111:
                file.chmod(0o755)


def main():
    root = Path(sys.argv[1]).resolve(strict=True)
    plan = json.loads((root / 'plan.json').read_text(encoding='utf-8'))
    budget = [MAX_TOTAL, MAX_FILES]
    for index, item in enumerate(plan):
        try:
            unpack(item, root / str(index), budget)
        except (ValueError, OSError, EOFError, tarfile.TarError) as exc:
            (root / 'failure.txt').write_text(f'{index}: {exc}', encoding='utf-8')
            return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
