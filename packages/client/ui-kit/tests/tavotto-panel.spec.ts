import { describe, expect, it } from 'vitest'
import {
  buildFigureObjectTabId,
  buildTavottoTabId,
  extractFigureObjectIdFromAddress,
  extractOpenStemFromAddress,
  FigureObjectDetailPane,
  TavottoDetailPane,
  tavottoLaunchLabel,
} from '../src/client/tavotto-panel.tsx'

describe('FigureObjectDetailPane & Tavotto right-sidebar tab helpers', () => {
  it('builds stable tab ids and extracts optional openStem from werden:tavotto/ addresses', () => {
    expect(buildTavottoTabId()).toBe('figure-studio:tavotto')
    expect(buildTavottoTabId('fig1_kinetics')).toBe('figure-studio:tavotto:fig1_kinetics')
    expect(extractOpenStemFromAddress('werden:tavotto/workspace')).toBeUndefined()
    expect(extractOpenStemFromAddress('werden:tavotto/fig1_kinetics')).toBe('fig1_kinetics')
    expect(extractOpenStemFromAddress('werden:tavotto/')).toBeUndefined()
    expect(extractOpenStemFromAddress('werden:paper/123')).toBeUndefined()
  })

  it('labels the launch button as an install on first use and a start once Tavotto is present', () => {
    expect(tavottoLaunchLabel(false, false)).toBe('安装并启动')
    expect(tavottoLaunchLabel(true, false)).toBe('正在安装并启动…')
    expect(tavottoLaunchLabel(false, true)).toBe('启动 Tavotto')
    expect(tavottoLaunchLabel(true, true)).toBe('启动中…')
  })

  it('extracts figure objectId from werden:figure/<objectId> addresses and aliases FigureObjectDetailPane', () => {
    const id = '11111111-1111-4111-8111-111111111111'
    expect(buildFigureObjectTabId(id)).toBe(`figure-studio:figure:${id}`)
    expect(extractFigureObjectIdFromAddress(`werden:figure/${id}`)).toBe(id)
    expect(extractFigureObjectIdFromAddress(`werden:figure/${encodeURIComponent(id)}`)).toBe(id)
    expect(extractFigureObjectIdFromAddress('werden:figure/')).toBeUndefined()
    expect(extractFigureObjectIdFromAddress('werden:figure/a/b')).toBeUndefined()
    expect(extractFigureObjectIdFromAddress('werden:tavotto/workspace')).toBeUndefined()
    expect(FigureObjectDetailPane).toBe(TavottoDetailPane)
  })
})
