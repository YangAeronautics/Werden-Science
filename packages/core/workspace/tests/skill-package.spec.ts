import { describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { inspectSkillArchive, previewSkillPackage, previewSkillUpload } from '../src/skill-package.ts'

const content = '---\nname: evidence-check\ndescription: 核对证据\n---\n只依据公开原文。'
const digest = (text: string) => createHash('sha256').update(text).digest('hex')
const manifest = {
  schemaVersion: 'werden-skill.v1', id: 'evidence-check', name: '证据核验', version: '1.0.0',
  publisher: { id: 'lab', displayName: 'Lab' }, license: 'MIT', description: '核对证据',
  artifact: { path: 'SKILL.md', bytes: Buffer.byteLength(content), sha256: digest(content) },
  compatibility: { runtimes: ['dsh-native'] }, provenance: { source: 'local' },
}

describe('skill package v1', () => {
  it('previews and exports a deterministic portable Skill package', () => {
    const preview = previewSkillPackage(manifest, content)
    expect(preview.canConfirm).toBe(true)
    expect(preview.archiveBase64).toMatch(/^UEs/)
    expect(preview.filename).toBe('evidence-check-1.0.0.werden-skill.zip')
    expect(inspectSkillArchive(preview.archiveBase64!)).toMatchObject({ canConfirm: true, sha256: digest(content), manifest: { id: 'evidence-check' } })
  })

  it('builds a preview from an uploaded SKILL.md with author metadata', () => {
    const preview = previewSkillUpload(content, { publisherId: 'lab', publisherName: 'Lab', version: '1.0.0', license: 'MIT' })
    expect(preview).toMatchObject({ canConfirm: true, manifest: { id: 'evidence-check', description: '核对证据', version: '1.0.0' } })
    expect(() => previewSkillUpload('plain text', { publisherId: 'lab', publisherName: 'Lab', version: '1.0.0', license: 'MIT' })).toThrow('Skill 文件')
  })

  it('blocks secrets, private paths, malformed frontmatter and mismatched bytes before confirmation', () => {
    const bad = previewSkillPackage(manifest, '---\nname: evidence-check\ndescription: 核对\n---\nBearer abcdefghijklmnop C:\\Home\\alice')
    expect(bad.canConfirm).toBe(false)
    expect(bad.findings.map(row => row.code)).toEqual(expect.arrayContaining(['CONTENT_UNSAFE', 'ARTIFACT_MISMATCH']))
    const wrongName = previewSkillPackage({ ...manifest, artifact: { ...manifest.artifact, bytes: Buffer.byteLength(content) } }, '---\nname: other\ndescription: x\n---\nbody')
    expect(wrongName.canConfirm).toBe(false)
    expect(wrongName.findings.map(row => row.code)).toEqual(expect.arrayContaining(['SKILL_NAME_MISMATCH']))
  })

  it('rejects malformed manifests and tampered archives', () => {
    expect(() => previewSkillPackage({ ...manifest, id: 'Bad Name' }, content)).toThrow('Skill manifest')
    expect(() => inspectSkillArchive('not-a-zip')).toThrow('Skill ZIP')
    const preview = previewSkillPackage(manifest, content)
    const tampered = Buffer.from(preview.archiveBase64!, 'base64')
    tampered[tampered.length - 10] ^= 1
    expect(() => inspectSkillArchive(tampered.toString('base64'))).toThrow()
  })
})
