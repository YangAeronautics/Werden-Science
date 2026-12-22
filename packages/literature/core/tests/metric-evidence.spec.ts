import { expect, it } from 'vitest'
import { extractMetricsFromSentence as extract } from '../src/experiment-extractor.ts'

it('does not invent a score from map counts, 3D labels, unrelated units or relative gains', () => {
  expect(extract('A map of 42 points with accuracy 3D.')).toEqual([])
  expect(extract('PSNR 0.037 and Accuracy 3 on the benchmark.')).toEqual([])
  expect(extract('PSNR 25 FPS and RMSE 36.6%.')).toMatchObject([{ metricName: 'FPS', value: 25 }])
  expect(extract('PSNR improves by 3 dB.')).toEqual([])
})

it('keeps measured values, compound names and explicit unit conversions', () => {
  expect(extract('0.42 cm ATE RMSE at 45 fps.')).toMatchObject([
    { metricName: 'ATE RMSE', value: 0.42, unit: 'cm' },
    { metricName: 'FPS', value: 45 },
  ])
  expect(extract('ATE RMSE = 0.12 m.')).toMatchObject([{ value: 12, unit: 'cm' }])
  expect(extract('mAP 82%')).toMatchObject([{ metricName: 'mAP', value: 82, unit: '%' }])
  expect(extract('PSNR 0.49 dB')).toMatchObject([{ metricName: 'PSNR', value: 0.49 }])
})
