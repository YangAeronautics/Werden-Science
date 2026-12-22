#!/usr/bin/env python3
"""Batch PDF table previews. HTML identifies the crop; only PDF pixels are rendered."""
from collections import Counter
from difflib import SequenceMatcher
from pathlib import Path
import html
import json
import re
import sys
import unicodedata

import fitz


TOKEN = re.compile(r'\d+\.\d+|\d+|[a-z]+')


def ordered_tokens(text):
    # Common OCR substitutions in room labels (o0 / 00, o1 / 01).
    text = unicodedata.normalize('NFKC', text)
    return TOKEN.findall(re.sub(r'\bo(?=\d\b)', '0', text.lower()))


def tokens(text):
    return Counter(ordered_tokens(text))


def similarity(want, found):
    # Multisets distinguish tables with identical headers and repeated baselines.
    common = sum((want & found).values())
    return 2 * common / max(1, sum(want.values()) + sum(found.values()))


def rule_groups(page):
    groups = {}
    for drawing in page.get_cdrawings():
        x, y, right, bottom = drawing['rect']
        if right - x < 75 or bottom - y > 2:
            continue
        key = next((k for k in groups if abs(x-k[0]) < 3 and abs(right-k[1]) < 3), (x, right))
        groups.setdefault(key, set()).add(round((bottom + y) / 2, 2))
    groups = {key: ys for key, ys in groups.items() if len(ys) <= 60}
    columns = sorted(groups.items())
    # Adjacent aligned subtables may share a single caption and HTML record.
    for index, ((left, right), ys) in enumerate(columns):
        for (x, r), other in columns[index+1:]:
            if x > right + 10:
                break
            if 0 < x-right < 10 and len(ys) >= 2 and len(other) >= 2:
                if abs(min(ys)-min(other)) < 2 and abs(max(ys)-max(other)) < 2:
                    yield left, r, [min(ys | other), max(ys | other)]
    for (left, right), ys in groups.items():
        yield left, right, sorted(ys)


def regions(page):
    # Text centers avoid PyMuPDF's overlapping font ascenders on dense rows.
    words = page.get_text('words')
    # A single PDF text block can contain a complete borderless table or
    # extend beyond the first/last horizontal separator. Include these as
    # additional candidates; matching the cells decides the actual extent.
    blocks = [b for b in page.get_text('blocks') if b[6] == 0 and b[4].count('\n') >= 3]
    for left, right, rules in rule_groups(page):
        edges_from_rules = set(rules)
        edges = set(rules)
        for x, y, r, b, *_ in blocks:
            if x >= left - 4 and r <= right + 4 and any(y-4 < z < b+4 for z in rules):
                if not any(abs(y-z) < 4 for z in rules):
                    edges.add(y)
                if not any(abs(b-z) < 4 for z in rules):
                    edges.add(b)
        rules = sorted(edges)
        column = [(w, (w[1]+w[3])/2) for w in words if left < (w[0]+w[2])/2 < right]
        for i, top in enumerate(rules):
            counts = Counter()
            previous = top
            for bottom in rules[i+1:]:
                for word, y in column:
                    if previous <= y < bottom:
                        counts.update(tokens(word[4]))
                previous = bottom
                if bottom - top >= 14 and len(counts) >= 4:
                    borders = int(top not in edges_from_rules) + int(bottom not in edges_from_rules)
                    yield (page.number, left, top, right, bottom), counts.copy(), borders, column


def visual_order(column, top, bottom):
    # PDF streams are not necessarily in reading order. Group words by their
    # vertical centers, allowing minor font/baseline drift within each row.
    rows = []
    for word, y in sorted(column, key=lambda entry: entry[1]):
        if top <= y < bottom:
            if not rows or y - center > (word[3]-word[1]) * 0.4:
                rows.append([])
                center = y
            rows[-1].append(word)
    return [token for row in rows for word in sorted(row) for token in ordered_tokens(word[4])]


def overlaps(a, b):
    if a[0] != b[0]:
        return False
    left, right = fitz.Rect(a[1:]), fitz.Rect(b[1:])
    intersection = left & right
    smaller = min(left.width * left.height, right.width * right.height)
    return intersection.width * intersection.height > 0.5 * smaller


def match(spec, candidates):
    text = html.unescape(re.sub('<[^>]*>', ' ', spec['tableHtml']))
    # Markdown math OCR sometimes puts a space between every digit.
    text = re.sub(r'\$([^$]+)\$', lambda m: re.sub(
        r'\s+', '', re.sub(r'\\[a-z]+|[{}]', ' ', m[1])), text)
    target = tokens(text)
    decimals = Counter({k: v for k, v in target.items() if '.' in k})
    ranked = []
    for key, counts, synthetic_edges, column in candidates:
        value = similarity(target, counts)
        if len(decimals) >= 3:
            numbers = Counter({k: v for k, v in counts.items() if '.' in k})
            value = 0.5 * (value + similarity(decimals, numbers))
        if value > 0.53:
            ranked.append((value, key, synthetic_edges, column))
    if not ranked:
        return None
    # Keep geometric tie-breaks local to the same region. A stronger border
    # alone must never select between two otherwise identical tables.
    strongest = max(candidate[0] for candidate in ranked)
    expected = ordered_tokens(text)
    finalists = []
    for value, key, edges, column in ranked:
        if value == strongest:
            actual = visual_order(column, key[2], key[4])
            order = SequenceMatcher(None, expected, actual, autojunk=False).ratio()
            finalists.append(((value, order), -edges, key))
    quality, _, winner = max(finalists, key=lambda item: item[:2])
    if any(score == quality and not overlaps(winner, key) for score, _, key in finalists):
        return None
    return quality, winner


def assign(doc, specs, candidates):
    claims = []
    for spec in specs:
        if not re.fullmatch(r'[a-zA-Z0-9_-]+', spec['id']):
            continue
        result = match(spec, candidates)
        if result:
            score, key = result
            body = complete_rows(doc[key[0]], fitz.Rect(key[1:]))
            claims.append((score, spec['id'], (key[0], *body)))
    # Resolve after row expansion; never let input order decide equal claims.
    for i, (score, ident, key) in enumerate(claims):
        if not any(i != j and other >= score and overlaps(key, rect)
                   for j, (other, _, rect) in enumerate(claims)):
            yield ident, key


def bbox(rect, frame):
    box = rect & frame
    return [round(1000 * (v-origin) / size) for v, origin, size in zip(
        box, (frame.x0, frame.y0)*2, (frame.width, frame.height)*2)]


def complete_rows(page, body):
    # Markdown can cut off a dense table's last rows or split it at a rule.
    # Only extend through contiguous numeric rows in a shared PDF text block;
    # this prevents joining separate nearby tables with their own captions.
    words = page.get_text('words')
    for left, right, rules in rule_groups(page):
        if abs(left-body.x0) > 2 or abs(right-body.x1) > 2:
            continue
        earlier = [z for z in rules if body.y0-85 < z < body.y0-2]
        if len(earlier) < 2 or not any(abs(z-body.y0) < 1 for z in rules):
            continue
        before = [w[4] for w in words if left < w[0] < right and min(earlier) < (w[1]+w[3])/2 < body.y0]
        current = [w[4] for w in words if left < w[0] < right and body.y0 < (w[1]+w[3])/2 < body.y1]
        # Repeated row IDs and metric labels separated by a single shared rule.
        labels = {w for w in before if len(w) >= 4 and w in current and not re.fullmatch(r'\d+\.\d+', w)}
        preceding = ' '.join(before)
        if (len(labels) >= 3 and any('↑' in w or '↓' in w for w in before)
                and not re.search(r'\b(table|figure)\s*\d*\b', preceding, re.I)):
            body.y0 = min(earlier)
            break
    for x, y, r, b, text, *_ in page.get_text('blocks'):
        if x < body.x0 - 3 or r > body.x1 + 3 or re.search(r'\b(?:Table|Figure)\s+', text, re.I):
            continue
        if not (y < body.y1 - 4 and b > body.y1 + 5):
            continue
        tail = [w[4] for w in words if body.x0 < w[0] < body.x1
                and body.y1 < (w[1]+w[3])/2 < b]
        if sum(bool(re.search(r'\d+\.\d+', w)) for w in tail) >= len(tail) / 2 and len(tail) >= 5:
            body.y1 = b
    return body


def render(doc, out, ident, key):
    index, *coords = key
    page = doc[index]
    body = fitz.Rect(coords)
    clip = (body + (-3, -3, 3, 3)) & page.rect
    zoom = fitz.Matrix(3, 3)
    pix = page.get_pixmap(matrix=zoom, clip=clip, alpha=False)
    # Map the text layer through the same pixel grid (including edge rounding).
    frame = fitz.Rect(pix.irect)
    blocks = []
    for x, y, r, b, word, *_ in page.get_text('words', sort=True):
        if not body.contains(fitz.Point((x+r)/2, (y+b)/2)):
            continue
        box = bbox(fitz.Rect(x, y, r, b) * zoom, frame)
        if box[0] < box[2] and box[1] < box[3]:
            blocks.append(dict(id=f'ocr-{len(blocks)+1}', text=word, bbox=box))
    name = ident + '.png'
    pix.save(str(out / name))
    return dict(id=ident, imageName=name, page=index+1, bbox=bbox(clip, page.rect), ocrBlocks=blocks)


def figure_pages(doc, figures):
    if not figures:
        return {}
    pages = [' '.join(ordered_tokens(page.get_text())) for page in doc]
    result = {}
    for figure in figures:
        words = ordered_tokens(figure['caption'])[:12]
        if len(words) < 5:
            continue
        prefix = ' '.join(words)
        matches = [i for i, text in enumerate(pages, 1) if f' {prefix} ' in f' {text} ']
        if len(matches) == 1:
            result[figure['index']] = matches[0]
    return result


def full_width_figure(page, caption, index, out):
    """Use a single full-width raster immediately above its matching caption."""
    if page.rotation:
        return None
    prefix = ordered_tokens(caption)[:8]
    labels = [fitz.Rect(block[:4]) for block in page.get_text('blocks')
              if ordered_tokens(block[4])[:len(prefix)] == prefix]
    if len(labels) != 1:
        return None
    label = labels[0]
    boxes = [fitz.Rect(image['bbox']) for image in page.get_image_info()]
    matches = [box for box in boxes if box.width > page.rect.width * 0.7
               and box.height > 60 and 0 <= label.y0 - box.y1 <= 18
               and abs(box.x0 - label.x0) < 12 and abs(box.x1 - label.x1) < 12]
    if len(matches) != 1 or not page.rect.contains(matches[0]):
        return None
    clip = matches[0]
    name = f'figure_{index}.png'
    page.get_pixmap(matrix=fitz.Matrix(4, 4), clip=clip, alpha=False).save(str(out / name))
    return dict(id=f'figure_{index}', imageName=name, page=page.number+1, bbox=bbox(clip, page.rect), ocrBlocks=[])


def main():
    # MuPDF diagnostics from malformed source PDFs must not corrupt stdout JSON.
    fitz.TOOLS.mupdf_display_errors(False)
    fitz.TOOLS.mupdf_display_warnings(False)
    request = json.loads(sys.stdin.buffer.read())
    out = Path(request['outputDir'])
    out.mkdir(parents=True, exist_ok=True)
    items = []
    with fitz.open(request['pdfPath']) as doc:
        pages = figure_pages(doc, request.get('figures', []))
        for figure in request.get('figures', []):
            index = figure['index']
            if index in pages:
                crop = full_width_figure(doc[pages[index]-1], figure['caption'], index, out)
                if crop:
                    items.append(crop)
        candidates = [region for page in doc if not page.rotation for region in regions(page)] if request['tables'] else []
        for ident, key in assign(doc, request['tables'], candidates):
            items.append(render(doc, out, ident, key))
    print(json.dumps(dict(items=items, figurePages=pages), separators=(',', ':')))


if __name__ == '__main__':
    main()
