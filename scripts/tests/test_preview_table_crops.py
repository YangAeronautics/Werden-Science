"""Exercise the JSON interface against real, temporary, vector PDFs."""
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

import fitz


SCRIPT = Path(__file__).resolve().parents[1] / 'preview-table-crops.py'


def spec(ident, values):
    rows = [('Method', 'Value'), ('A', values[0]), ('B', values[1])]
    cells = ''.join(f'<tr><td>{label}</td><td>{num}</td></tr>' for label, num in rows)
    return dict(id=ident, caption='Table', tableHtml=f'<table>{cells}</table>')


class CropAssignment(unittest.TestCase):
    def test_unique_figure_caption_locates_page_without_guessing(self):
        with TemporaryDirectory() as folder:
            path = Path(folder) / 'source.pdf'
            with fitz.open() as doc:
                for caption in ['Introduction', 'Fig. 1: Overview of MotionGS.']:
                    page = doc.new_page()
                    image = fitz.Pixmap(fitz.csRGB, fitz.IRect(0, 0, 535, 200), False)
                    image.clear_with(200)
                    page.insert_image(fitz.Rect(30, 10, 565, 210), pixmap=image)
                    label = caption + ' A detailed overview of the system and its components.'
                    page.insert_text((30, 234), label, fontsize=535 / fitz.get_text_length(label, fontsize=1))
                    page.insert_text((30, 310), 'Figure 2. An ambiguous repeated caption.')
                doc.save(path)
            figures = [dict(index=0, caption='Fig. 1: Overview of MotionGS.'),
                       dict(index=1, caption='Figure 2. An ambiguous repeated caption.')]
            request = dict(pdfPath=str(path), outputDir=folder, figures=figures, tables=[])
            output = subprocess.check_output([sys.executable, str(SCRIPT)], input=json.dumps(request).encode())
            self.assertEqual(json.loads(output)['figurePages'], {'0': 2})
            self.assertEqual([row['imageName'] for row in json.loads(output)['items']], ['figure_0.png'])
            self.assertEqual(fitz.Pixmap(str(Path(folder) / 'figure_0.png')).width, 2140)

    def crop(self, tables, requests):
        with TemporaryDirectory() as folder:
            path = Path(folder) / 'source.pdf'
            with fitz.open() as doc:
                for i, values in enumerate(tables):
                    if i % 2 == 0:
                        page = doc.new_page(width=350, height=300)
                    x = 15 + 170 * (i % 2)
                    for y in (25, 50, 100):
                        page.draw_line((x, y), (x+140, y))
                    # Store in column-major, right-to-left order with slight
                    # baseline jitter. Only visual order yields A=1, B=2.
                    for col, words in [(90, ['Value', *values]), (8, ['Method', 'A', 'B'])]:
                        for j, word in enumerate(words):
                            page.insert_text((x+col, 43+25*j-(col == 90)), word)
                doc.save(str(path))
            request = dict(pdfPath=str(path), outputDir=folder, tables=requests)
            raw = subprocess.check_output([sys.executable, '-B', str(SCRIPT)],
                                          input=json.dumps(request).encode())
            items = json.loads(raw)['items']
            self.assertEqual({v['imageName'] for v in items}, {f.name for f in Path(folder).glob('*.png')})
            return {v['id']: v for v in items}

    def test_same_bag_different_visual_rows(self):
        items = self.crop(['12', '21'], [spec('second', '21'), spec('first', '12')])
        self.assertLess(items['first']['bbox'][2], 500)
        self.assertGreater(items['second']['bbox'][0], 500)

    def test_identical_content_on_different_pages_is_ambiguous(self):
        self.assertEqual(self.crop(['12', '21', '12'], [spec('first', '12')]), {})

    def test_duplicate_claims_do_not_reuse_one_region(self):
        self.assertEqual(self.crop(['12'], [spec('x', '12'), spec('y', '12')]), {})

    def test_exact_order_wins_competing_claims(self):
        items = self.crop(['12'], [spec('wrong', '21'), spec('right', '12')])
        self.assertEqual(list(items), ['right'])


if __name__ == '__main__':
    unittest.main()
