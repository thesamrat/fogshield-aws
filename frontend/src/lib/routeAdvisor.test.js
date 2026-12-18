import test from 'node:test'
import assert from 'node:assert/strict'
import { hourLabel, parseOpenMeteo, recommendStop, routeBetween, sampleFoggyNight } from './routeAdvisor.js'

const times = Array.from({ length: 12 }, (_, h) => `2026-12-19T${String(h).padStart(2, '0')}:00`)
const flat = (now, worst = now) => ({ now, hourly: [now, worst, now, ...Array(9).fill(now)], times })

test('route runs in either direction', () => {
  assert.deepEqual(routeBetween('BSB', 'NDLS'), ['BSB', 'PRYJ', 'CNB', 'GZB', 'NDLS'])
  assert.deepEqual(routeBetween('NDLS', 'CNB'), ['NDLS', 'GZB', 'CNB'])
  assert.throws(() => routeBetween('BSB', 'XYZ'))
})

test('hour labels', () => {
  assert.equal(hourLabel('2026-12-19T00:00'), '12 AM')
  assert.equal(hourLabel('2026-12-19T03:00'), '3 AM')
  assert.equal(hourLabel('2026-12-19T13:00'), '1 PM')
})

test('clear night keeps the planned change', () => {
  const fc = { BSB: flat(5000), PRYJ: flat(5000), CNB: flat(4000), GZB: flat(3000), NDLS: flat(2500, 900) }
  const r = recommendStop({ from: 'BSB', to: 'NDLS', change: 'NDLS', mobility: 'elderly' }, fc)
  assert.equal(r.kind, 'ok')
  assert.equal(r.recommended, 'NDLS')
  assert.equal(r.stations.find((s) => s.code === 'NDLS').worst, 900)
})

test('dense fog at the change station moves an elderly passenger to the nearest clear stop', () => {
  const fc = { BSB: flat(3000), PRYJ: flat(2000), CNB: flat(800, 400), GZB: flat(150, 120), NDLS: flat(90, 40) }
  const r = recommendStop({ from: 'BSB', to: 'NDLS', change: 'NDLS', mobility: 'elderly' }, fc)
  assert.equal(r.kind, 'switch')
  // GZB is mist (120 m): fine for a fast walker, not for an elderly passenger, so CNB.
  assert.equal(r.recommended, 'CNB')
  assert.equal(r.peak.code, 'NDLS')
  assert.deepEqual(r.runUnsafe, ['NDLS'])
  const fast = recommendStop({ from: 'BSB', to: 'NDLS', change: 'NDLS', mobility: 'standard' }, fc)
  assert.equal(fast.recommended, 'GZB')
})

test('a stop that is only slightly less foggy is not recommended', () => {
  const fc = { BSB: flat(83), PRYJ: flat(72), CNB: flat(64), GZB: flat(58), NDLS: flat(55) }
  assert.equal(recommendStop({ from: 'BSB', to: 'NDLS', change: 'NDLS', mobility: 'elderly' }, fc).kind, 'stay')
})

test('fog everywhere means stay on the train', () => {
  const fc = { BSB: flat(60), PRYJ: flat(50), CNB: flat(40), GZB: flat(45), NDLS: flat(80) }
  const r = recommendStop({ from: 'BSB', to: 'NDLS', change: 'NDLS', mobility: 'elderly' }, fc)
  assert.equal(r.kind, 'stay')
  assert.equal(r.recommended, 'NDLS')
})

test('parses the real Open-Meteo multi-location shape', () => {
  const row = (v) => ({ current: { visibility: v, temperature_2m: 9, relative_humidity_2m: 90 }, hourly: { time: times, visibility: Array(12).fill(v) } })
  const fc = parseOpenMeteo(['BSB', 'NDLS'], [row(5820.0), row(150.4)])
  assert.equal(fc.NDLS.now, 150)
  assert.equal(fc.BSB.hourly.length, 12)
  assert.throws(() => parseOpenMeteo(['BSB', 'NDLS'], [row(1)]))
})

test('sample foggy night recommends getting off before New Delhi', () => {
  const r = recommendStop({ from: 'BSB', to: 'NDLS', change: 'NDLS', mobility: 'elderly' }, sampleFoggyNight())
  assert.equal(r.kind, 'switch')
  assert.equal(r.recommended, 'CNB')
  assert.equal(r.peak.code, 'NDLS')
})
