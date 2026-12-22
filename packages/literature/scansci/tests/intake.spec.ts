import { describe, expect, it } from 'vitest'
import { strToU8, zipSync } from 'fflate'
import { INTAKE_MAX_BYTES, parseIntake } from '../src/intake.ts'

// A complete OOXML workbook, not CSV text renamed to .xlsx. The non-default
// sheet filename and sparse cells exercise relationship and coordinate lookup.
function workbook(extra: Record<string, Uint8Array> = {}, sharedValue = '<si><r><t>共</t></r><r><t>享标题</t></r></si>') {
  const s = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
  const r = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const rels = 'http://schemas.openxmlformats.org/package/2006/relationships'
  const files: Record<string, string> = {
    '[Content_Types].xml': '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/><Override PartName="/xl/worksheets/papers.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    '_rels/.rels': `<Relationships xmlns="${rels}"><Relationship Id="w" Type="${r}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `<workbook xmlns="${s}" xmlns:r="${r}"><sheets><sheet name="清单" sheetId="1" r:id="s"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${rels}"><Relationship Id="s" Type="${r}/worksheet" Target="worksheets/papers.xml"/><Relationship Id="strings" Type="${r}/sharedStrings" Target="sharedStrings.xml"/></Relationships>`,
    'xl/sharedStrings.xml': `<sst xmlns="${s}">${sharedValue}</sst>`,
    'xl/worksheets/papers.xml': `<worksheet xmlns="${s}"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>DOI</t></is></c><c r="C1" t="inlineStr"><is><t>题名</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>10.1234/a</t></is></c><c r="C2" t="s"><v>0</v></c></row><row r="4"><c r="C4" t="inlineStr"><is><t>中文 &amp; 引号 “例”</t></is></c></row></sheetData></worksheet>`,
  }
  return zipSync({...Object.fromEntries(Object.entries(files).map(([k,v]) => [k,strToU8(v)])), ...extra})
}

describe('offline ScanSci bibliography intake', { timeout: 90_000 }, () => {
  it('parses nested multiline BibTeX and quote-delimited fields without swallowing malformed records', async () => {
    const input = '@article{k,\n title={中文 {DNA}, 例},\n doi="10.1234/ABC"\n}\n@bad{missing\n@book{b, title="Other book"}'
    expect(await parseIntake('bibtex', input)).toEqual([{row:1,title:'中文 DNA, 例',doi:'10.1234/ABC'}, {row:5,error:'INVALID_BIBTEX'}, {row:6,title:'Other book'}])
  })
  it('retains title-only APA works, DOI letter case and invalid lines', async () => {
    expect(await parseIntake('apa','张三（2024）。中文标题。科学。\nDoe, A. (2023). An English title. Science, 2. https://doi.org/10.1234/Abc.\nbad')).toEqual([{row:1,title:'中文标题'}, {row:2,title:'An English title',doi:'10.1234/Abc'}, {row:3,error:'MISSING_IDENTIFIER_OR_TITLE'}])
  })
  it('preserves empty lines and duplicates; TXT accepts titles and APA lines', async () => {
    expect(await parseIntake('doi','10.1234/x\n\nhttps://doi.org/10.1234/x\nnot-a-doi\n')).toEqual([{row:1,doi:'10.1234/x'},{row:2,error:'MISSING_IDENTIFIER_OR_TITLE'},{row:3,doi:'10.1234/x'},{row:4,error:'INVALID_DOI'}])
    expect(await parseIntake('txt','标题，第一行\narXiv:2401.01234\n某某 (2024). 论文. 期刊.')).toEqual([{row:1,title:'标题，第一行'},{row:2,title:'arXiv:2401.01234'},{row:3,title:'论文'}])
  })
  it('reads BOM, escaped quotes, commas, and quoted multiline CSV with physical row numbers', async () => {
    expect(await parseIntake('csv','\uFEFF标题,doi\r\n"中文, ""引号""\r\n第二行",10.1234/one\r\n,wrong\r\n,\r\n')).toEqual([{row:2,title:'中文, "引号" 第二行',doi:'10.1234/one'},{row:4,error:'INVALID_DOI'},{row:5,error:'MISSING_IDENTIFIER_OR_TITLE'}])
    await expect(parseIntake('csv','doi,title\n10.1234/x,"unfinished')).rejects.toThrow('INVALID_MANIFEST')
  })
  it('reads headerless TSV queues without using user-supplied channel or URL', async () => {
    expect(await parseIntake('tsv','10.1234/one\tignored\thttps://not-used.invalid/\narXiv:2401.01234\tother')).toEqual([{row:1,doi:'10.1234/one'},{row:2,title:'arXiv:2401.01234'}])
  })
  it('reads actual zipped XLSX with inline, rich shared and sparse cells', async () => {
    expect(await parseIntake('xlsx',workbook())).toEqual([{row:2,doi:'10.1234/a',title:'共享标题'},{row:3,error:'MISSING_IDENTIFIER_OR_TITLE'},{row:4,title:'中文 & 引号 “例”'}])
  })
  it('rejects invalid workbook, unsafe paths, entity declarations and expansion limits', async () => {
    await expect(parseIntake('xlsx',strToU8('not a zip'))).rejects.toThrow('INVALID_MANIFEST')
    await expect(parseIntake('xlsx',workbook({'../oops':strToU8('bad')}))).rejects.toThrow('UNSAFE_XLSX_PATH')
    await expect(parseIntake('xlsx',workbook({'xl/workbook.xml':strToU8('<!DOCTYPE x><x/>')}))).rejects.toThrow('UNSAFE_XLSX_XML')
    await expect(parseIntake('xlsx',workbook({'xl/oversized.xml':new Uint8Array(4*INTAKE_MAX_BYTES+1)}))).rejects.toThrow('UNSUPPORTED_XLSX_ARCHIVE')
  })
  it('rejects oversize batches rather than returning a truncated success, and propagates abort', async () => {
    await expect(parseIntake('txt','一\n二',{maxRows:1})).rejects.toThrow('ROW_LIMIT')
    await expect(parseIntake('txt','中'.repeat(INTAKE_MAX_BYTES / 3 + 1))).rejects.toThrow('INTAKE_LIMIT')
    await expect(parseIntake('txt','x',{signal:AbortSignal.abort()})).rejects.toMatchObject({name:'AbortError'})
  })
})
