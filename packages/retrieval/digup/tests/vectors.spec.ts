import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { decodeFloat16, encodeFloat16, rankHybrid, VectorIndex, type VectorRow } from '../src/vectors.ts'

function vector(x: number, y = 0): Float32Array {
  const v = new Float32Array(768)
  v.set([x,y])
  return v
}
function row(id: string, value = vector(1), modality = 'text'): VectorRow {
  return {materialId: id, anchorId: `anchor-${id}`, fingerprint: 'model@1', modality, vector: value}
}

describe('DigUp vector cache', () => {
  it('stores IEEE binary16 little endian including ties-to-even and subnormals', () => {
    const v = vector(-1, 1 + 2 ** -11)
    v[2] = 2 ** -24
    const bytes = encodeFloat16(v)
    expect(bytes.length).toBe(1536)
    expect(Array.from(bytes.slice(0,6))).toEqual([0,188,0,60,1,0])
    expect(decodeFloat16(bytes)[1]).toBe(1)
    for (const invalid of [[], vector(0), vector(Infinity), vector(NaN), vector(65536), vector(2 ** -26)]) {
      expect(() => encodeFloat16(invalid)).toThrow(RangeError)
    }
    expect(() => decodeFloat16(bytes.subarray(2))).toThrow(RangeError)
  })

  it('reopens persisted anchors and scopes reads by material IDs and compatible fingerprint', () => {
    const dir = mkdtempSync(join(tmpdir(), 'digup-vectors-'))
    const path = join(dir, 'cache.db')
    let index = new VectorIndex(path)
    try {
      index.rebuild([row('aaa'), row('bbb'), row('aaa',vector(1),'image'), {...row('aaa'),fingerprint:'model@2'}])
      index.upsert(row('aaa',vector(-1)))
      index.close()
      index = new VectorIndex(path)
      expect(index.candidates(['aaa','aaa'], 'model@1').map(r => [r.anchorId, r.modality, r.vector[0]]))
        .toEqual([['anchor-aaa','image',1],['anchor-aaa','text',-1]])
      expect(index.candidates([], 'model@1')).toEqual([])
      expect(index.candidates(['aaa'], 'model@2')).toHaveLength(1)
    } finally {
      index.close()
      index.close()
      rmSync(dir,{recursive:true,force:true})
    }
  })

  it('replaces material rows atomically so a changed anchor cannot leave stale vectors', () => {
    const index = new VectorIndex(':memory:')
    try {
      const owner = {kind: 'source', id: 'paper', version: 'parse-2'} as const
      index.replaceOwner({...owner, version: 'parse-1'}, [row('material', vector(1)), row('removed')])
      expect(index.replaceOwner(owner, [{...row('material'), anchorId: 'new-anchor', vector: vector(0, 1)}])).toBe(1)
      expect(index.candidates(['material', 'removed'], 'model@1')).toEqual([{...row('material'), owner, anchorId: 'new-anchor', vector: expect.any(Float32Array)}])
    } finally { index.close() }
  })

  it('rolls back an invalid batch or rebuild, then replaces the complete snapshot', () => {
    const index = new VectorIndex(':memory:')
    try {
      index.upsert(row('old'))
      const broken = [row('new'), row('bad',vector(NaN))]
      expect(() => index.upsertMany(broken)).toThrow()
      expect(() => index.rebuild(broken)).toThrow()
      const ids = ['old','new','bad']
      expect(index.candidates(ids,'model@1').map(r => r.materialId)).toEqual(['old'])
      index.rebuild([row('new')])
      expect(index.candidates(ids,'model@1').map(r => r.materialId)).toEqual(['new'])
    } finally { index.close() }
  })
})

describe('DigUp hybrid ranking', () => {
  const query = vector(1)
  const population = [row('peak'), ...Array.from({length:4}, (_,i) => row(`noise-${i}`,vector(0,1)))]
  it('includes the exact z=2 boundary, suppresses flat modalities, blends lexical coverage', () => {
    const rows = [...population, row('flat-a',vector(1),'image'), row('flat-b',vector(1),'image')]
    const hits = rankHybrid(query, rows, new Map([['peak',0.25],['lexical',1]]),0.5)
    expect(hits.map(h => [h.materialId,h.score])).toEqual([['peak',1.0625],['lexical',0.5]])
    expect(hits[0]).toMatchObject({anchorId:'anchor-peak',modality:'text',z:expect.closeTo(2)})
    expect(hits[1]).toMatchObject({anchorId:null,semantic:0,z:null})
    expect(rankHybrid(query, population.slice(0,-1),new Map())).toEqual([])
    expect(rankHybrid(query, rows,new Map([['lexical',1]]),0.9)[0]?.materialId).toBe('lexical')
  })

  it('uses the strongest modality-relative z even when its cosine is negative', () => {
    const imageRows = [row('peak', vector(-1,1), 'image'), ...Array.from({length:9}, (_,i) =>
      row(`image-noise-${i}`, vector(-1), 'image'))]
    const hits = rankHybrid(query, [...population,...imageRows], new Map(), 0)
    expect(hits).toHaveLength(1)
    expect(hits[0]).toMatchObject({materialId:'peak', modality:'image', semantic:expect.closeTo(3), score:expect.closeTo(3)})
  })

  it('deduplicates materials across modality hits with deterministic anchor ties', () => {
    const both = [...population,...population.map(r => ({...r,modality:'image',anchorId:r.anchorId+'-image'}))]
    const hits = rankHybrid(query,both,new Map())
    expect(hits).toHaveLength(1)
    expect(hits[0]?.modality).toBe('text')
    expect(rankHybrid(query,both.reverse(),new Map())).toEqual(hits)
  })

  it('rejects mixed embedding spaces, invalid queries and invalid coverage', () => {
    expect(() => rankHybrid(query,[row('a'),{...row('b'),fingerprint:'v2'}],new Map())).toThrow()
    expect(() => rankHybrid(vector(0),[],new Map())).toThrow()
    expect(() => rankHybrid(query,[],new Map([['a',NaN]]))).toThrow()
    expect(() => rankHybrid(query,[],new Map(),1.1)).toThrow()
  })
})
