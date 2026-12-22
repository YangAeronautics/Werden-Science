import { describe, expect, it } from 'vitest'
import { getFilenameFromContentDispositionHeader } from '../src/client/clean-room/content-disposition.ts'
import { hslaToRgba } from '../src/client/clean-room/hsla-to-rgba.ts'

// Expected values below were captured from the reviewed previous implementation
// before it was removed; they specify behavior, not implementation.
const DISPOSITION_CASES: ReadonlyArray<readonly [string, string]> = [
  [
    "",
    ""
  ],
  [
    "attachment",
    ""
  ],
  [
    "attachment; filename=example.pdf",
    "example.pdf"
  ],
  [
    "attachment; filename=\"example.pdf\"",
    "example.pdf"
  ],
  [
    "attachment; filename = \"example.pdf\"",
    "example.pdf"
  ],
  [
    "attachment; FILENAME=\"Example.PDF\"",
    "Example.PDF"
  ],
  [
    "attachment; filename=\"a b.pdf\"",
    "a b.pdf"
  ],
  [
    "attachment; filename=a b.pdf",
    "a"
  ],
  [
    "attachment; filename=\"a\\\"b.pdf\"",
    "a\"b.pdf"
  ],
  [
    "attachment; filename=\"a\\\\b.pdf\"",
    "a\\b.pdf"
  ],
  [
    "attachment; filename=\"C:\\path\\file.pdf\"",
    "C:pathfile.pdf"
  ],
  [
    "attachment; filename=\"C:\\\\path\\\\file.pdf\"",
    "C:\\path\\file.pdf"
  ],
  [
    "attachment; filename=path/to/file.pdf",
    "path/to/file.pdf"
  ],
  [
    "attachment; filename=\"path/to/file.pdf\"",
    "path/to/file.pdf"
  ],
  [
    "attachment; filename=\"../evil.pdf\"",
    "../evil.pdf"
  ],
  [
    "attachment; filename=\"..\\\\evil.pdf\"",
    "..\\evil.pdf"
  ],
  [
    "attachment; filename=\"\\\\server\\\\share\\\\file.pdf\"",
    "\\server\\share\\file.pdf"
  ],
  [
    "attachment; filename*=UTF-8''..%2Fevil.pdf",
    "../evil.pdf"
  ],
  [
    "attachment; filename=\"a;b.pdf\"",
    "a;b.pdf"
  ],
  [
    "attachment; filename=\"a; filename*=UTF-8''b.pdf\"",
    "b.pdf\""
  ],
  [
    "attachment; filename*=UTF-8''%E4%B8%AD%E6%96%87.pdf",
    "中文.pdf"
  ],
  [
    "attachment; filename*=utf-8''%E4%B8%AD%E6%96%87.pdf",
    "中文.pdf"
  ],
  [
    "attachment; filename*=iso-8859-1''%E9.pdf",
    "é.pdf"
  ],
  [
    "attachment; filename*=bad-encoding''abc.pdf",
    "abc.pdf"
  ],
  [
    "attachment; filename*=UTF-8''%FF.pdf",
    "ÿ.pdf"
  ],
  [
    "attachment; filename*=UTF-8''%E4%B8.pdf",
    "ä¸.pdf"
  ],
  [
    "attachment; filename*=noquote.pdf",
    "noquote.pdf"
  ],
  [
    "attachment; filename*=UTF-8'en'%E4%B8%AD.pdf",
    "中.pdf"
  ],
  [
    "attachment; filename*=UTF-8'%E4%B8%AD.pdf",
    "中.pdf"
  ],
  [
    "attachment; filename*=inline%20name.pdf",
    "inline name.pdf"
  ],
  [
    "attachment; filename*=\"UTF-8''%E4%B8%AD.pdf\"",
    "中.pdf"
  ],
  [
    "attachment; filename*0=\"long_\"; filename*1=\"name.pdf\"",
    "long_name.pdf"
  ],
  [
    "attachment; filename*0*=UTF-8''%E4%B8%AD; filename*1*=%E6%96%87.pdf",
    "中æ.pdf"
  ],
  [
    "attachment; filename*0=\"a\"; filename*1=\"b\"; filename*2=\"c.pdf\"",
    "abc.pdf"
  ],
  [
    "attachment; filename*0=\"a\"; filename*2=\"c.pdf\"",
    "a"
  ],
  [
    "attachment; filename*0=\"a\"; filename*0=\"b.pdf\"",
    "a"
  ],
  [
    "attachment; filename*1=\"a.pdf\"; filename*0=\"b\"",
    "ba.pdf"
  ],
  [
    "attachment; filename*01=\"a.pdf\"",
    ""
  ],
  [
    "attachment; filename*00=\"a.pdf\"",
    ""
  ],
  [
    "attachment; filename*0=\"a; filename*1=b.pdf\"",
    "a; filename*1=b.pdf"
  ],
  [
    "attachment; filename*=UTF-8''%E4%B8%AD; filename=\"fallback.pdf\"",
    "中"
  ],
  [
    "attachment; filename=\"fallback.pdf\"; filename*=UTF-8''%E4%B8%AD",
    "中"
  ],
  [
    "attachment; filename=\"=?UTF-8?Q?hello_world.pdf?=\"",
    "hello world.pdf"
  ],
  [
    "attachment; filename=\"=?UTF-8?B?aGVsbG8=.pdf?=\"",
    "aGVsbG8=.pdf"
  ],
  [
    "attachment; filename=\"=?ISO-8859-1?Q?=E9.pdf?=\"",
    "é.pdf"
  ],
  [
    "attachment; filename=\"=?UTF-8?B?!!!?=\"",
    "!!!"
  ],
  [
    "attachment; filename=\"=?UTF-8?Q?bad=ZZ.pdf?=\"",
    "bad=ZZ.pdf"
  ],
  [
    "attachment; filename=\"=?UTF-8?X?abc?=\"",
    "=?UTF-8?X?abc?="
  ],
  [
    "attachment; filename=\"=?UTF-8?Q?abc.pdf\"",
    "=?UTF-8?Q?abc.pdf"
  ],
  [
    "attachment; filename*=UTF-8''=?UTF-8?Q?abc.pdf?=",
    "abc.pdf"
  ],
  [
    "attachment; filename=\"\"",
    ""
  ],
  [
    "attachment; filename=",
    ""
  ],
  [
    "attachment; filename=\"unterminated.pdf",
    "unterminated.pdf"
  ],
  [
    "attachment; filename=\"unterminated\\\\",
    "unterminated\\"
  ],
  [
    "attachment; filename=abc\"def.pdf",
    "abc\"def.pdf"
  ],
  [
    "attachment; filename=abc; filename=def.pdf",
    "abc"
  ],
  [
    "; filename=first.pdf",
    "first.pdf"
  ],
  [
    ";filename=first.pdf",
    "first.pdf"
  ],
  [
    "  ; filename=first.pdf",
    "first.pdf"
  ],
  [
    "filename=first.pdf; filename=\"second.pdf\"",
    "first.pdf"
  ],
  [
    "attachment; x=1; filename=foo.pdf; y=2",
    "foo.pdf"
  ],
  [
    "attachment; x=\"a; filename=inner.pdf\"; y=2",
    "inner.pdf\""
  ],
  [
    "attachment; x=\"a; filename*=UTF-8''inner.pdf\"; y=2",
    "inner.pdf\""
  ],
  [
    "attachment; filename=\"a\\\nb.pdf\"",
    "a\\\nb.pdf"
  ],
  [
    "attachment; filename=\"a\\nb.pdf\"",
    "anb.pdf"
  ],
  [
    "attachment; filename=\"a\\\\\"b.pdf\"",
    "a\\\"b.pdf"
  ],
  [
    "attachment; filename=\"a\\\\\\\"b.pdf\"",
    "a\\\"b.pdf"
  ],
  [
    "attachment; filename=ä.pdf",
    "ä.pdf"
  ],
  [
    "attachment; filename=\"ä.pdf\"",
    "ä.pdf"
  ],
  [
    "attachment; filename*=UTF-8''%C3%A4.pdf",
    "ä.pdf"
  ],
  [
    "attachment; filename*=iso-8859-1''%E4.pdf",
    "ä.pdf"
  ],
  [
    "attachment; filename=\"=?utf-8?q?%E4%B8%AD.pdf?=\"",
    "%E4%B8%AD.pdf"
  ],
  [
    "attachment; filename=\"=?UTF-8?B?5Lit5paHLnBkZg==?=\"",
    "中文.pdf"
  ]
]

describe('clean-room Content-Disposition parser', () => {
  it.each(DISPOSITION_CASES)('preserves reviewed behavior for %j', (header, expected) => {
    expect(getFilenameFromContentDispositionHeader(header)).toBe(expected)
  })

  it('keeps path separator behavior for quoted, escaped and extended filenames', () => {
    expect(getFilenameFromContentDispositionHeader(String.raw`attachment; filename=path/to/file.pdf`)).toBe('path/to/file.pdf')
    expect(getFilenameFromContentDispositionHeader(String.raw`attachment; filename="C:\\path\\file.pdf"`)).toBe(String.raw`C:\path\file.pdf`)
    expect(getFilenameFromContentDispositionHeader(String.raw`attachment; filename="..\\evil.pdf"`)).toBe(String.raw`..\evil.pdf`)
    expect(getFilenameFromContentDispositionHeader("attachment; filename*=UTF-8''..%2Fevil.pdf")).toBe('../evil.pdf')
    expect(getFilenameFromContentDispositionHeader(String.raw`attachment; filename="\\\\server\\share\\file.pdf"`)).toBe(String.raw`\\server\share\file.pdf`)
  })

  it('handles invalid encodings, malformed words and empty headers without throwing', () => {
    expect(getFilenameFromContentDispositionHeader('')).toBe('')
    expect(getFilenameFromContentDispositionHeader("attachment; filename*=bad-encoding''abc.pdf")).toBe('abc.pdf')
    expect(getFilenameFromContentDispositionHeader("attachment; filename*=UTF-8''%FF.pdf")).toBe('ÿ.pdf')
    expect(getFilenameFromContentDispositionHeader('attachment; filename=""')).toBe('')
    expect(getFilenameFromContentDispositionHeader('attachment; filename=abc"def.pdf')).toBe('abc"def.pdf')
    expect(getFilenameFromContentDispositionHeader('attachment; filename="=?UTF-8?B?!!!?="')).toBe('!!!')
  })
})

describe('clean-room hslaToRgba', () => {
  const cases: ReadonlyArray<readonly [{ hue: number; saturation: number; lightness: number; alpha: number }, { red: number; green: number; blue: number; alpha: number }]> = [
    [{ hue: 0, saturation: 100, lightness: 50, alpha: 1 }, { red: 255, green: 0, blue: 0, alpha: 1 }],
    [{ hue: 120, saturation: 100, lightness: 50, alpha: 0.5 }, { red: 0, green: 255, blue: 0, alpha: 0.5 }],
    [{ hue: 240, saturation: 100, lightness: 50, alpha: 1 }, { red: 0, green: 0, blue: 255, alpha: 1 }],
    [{ hue: 60, saturation: 100, lightness: 50, alpha: 1 }, { red: 255, green: 255, blue: 0, alpha: 1 }],
    [{ hue: 180, saturation: 100, lightness: 50, alpha: 1 }, { red: 0, green: 255, blue: 255, alpha: 1 }],
    [{ hue: 0, saturation: 0, lightness: 0, alpha: 1 }, { red: 0, green: 0, blue: 0, alpha: 1 }],
    [{ hue: 0, saturation: 0, lightness: 100, alpha: 1 }, { red: 255, green: 255, blue: 255, alpha: 1 }],
    [{ hue: 180, saturation: 0, lightness: 50, alpha: 1 }, { red: 128, green: 128, blue: 128, alpha: 1 }],
    [{ hue: 0, saturation: 60, lightness: 25, alpha: 1 }, { red: 102, green: 25, blue: 25, alpha: 1 }],
    [{ hue: 210, saturation: 50, lightness: 40, alpha: 0.25 }, { red: 51, green: 102, blue: 153, alpha: 0.25 }],
    [{ hue: 360, saturation: 100, lightness: 50, alpha: 1 }, { red: 255, green: 0, blue: 0, alpha: 1 }],
    [{ hue: 720, saturation: 100, lightness: 50, alpha: 1 }, { red: 0, green: 0, blue: 0, alpha: 1 }],
    [{ hue: -360, saturation: 100, lightness: 50, alpha: 1 }, { red: 255, green: 0, blue: -510, alpha: 1 }],
    [{ hue: 400, saturation: 100, lightness: 50, alpha: 1 }, { red: 255, green: 170, blue: 0, alpha: 1 }],
    [{ hue: 30, saturation: 150, lightness: 50, alpha: 1 }, { red: 319, green: 128, blue: -64, alpha: 1 }],
    [{ hue: 30, saturation: 100, lightness: 150, alpha: 1 }, { red: 255, green: 383, blue: 510, alpha: 1 }],
    [{ hue: 30, saturation: 100, lightness: -50, alpha: 1 }, { red: -255, green: -127, blue: 0, alpha: 1 }],
    [{ hue: 0, saturation: 100, lightness: 50, alpha: 0 }, { red: 255, green: 0, blue: 0, alpha: 0 }],
  ]
  it.each(cases)('maps %j to %j', (input, expected) => {
    expect(hslaToRgba(input)).toEqual(expected)
  })

  it('preserves NaN and non-finite edge behavior without clamping', () => {
    expect(hslaToRgba({ hue: NaN, saturation: 100, lightness: 50, alpha: 1 })).toEqual({ red: 0, green: 0, blue: 0, alpha: 1 })
    expect(hslaToRgba({ hue: 0, saturation: NaN, lightness: 50, alpha: 1 })).toEqual({ red: 128, green: 128, blue: 128, alpha: 1 })
    const nanLightness = hslaToRgba({ hue: 0, saturation: 100, lightness: NaN, alpha: 1 })
    expect(Number.isNaN(nanLightness.red)).toBe(true)
    expect(Number.isNaN(nanLightness.green)).toBe(true)
    expect(Number.isNaN(nanLightness.blue)).toBe(true)
    expect(nanLightness.alpha).toBe(1)
    expect(hslaToRgba({ hue: Infinity, saturation: 100, lightness: 50, alpha: 1 })).toEqual({ red: 0, green: 0, blue: 0, alpha: 1 })
  })

  it('does not mutate the input object', () => {
    const input = { hue: 210, saturation: 50, lightness: 40, alpha: 0.25 }
    const snapshot = { ...input }
    hslaToRgba(input)
    expect(input).toEqual(snapshot)
  })
})
