import { useEffect, useRef, useState } from 'react'
import * as maplibregl from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
// Vite bundles MapLibre's worker into its own file; tell MapLibre where it ended up.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import { CORRIDOR, STATION } from '../lib/fogshieldEngine.js'
import { fmtM } from '../lib/routeAdvisor.js'

// Free vector tiles, no API key: https://openfreemap.org (data © OpenStreetMap contributors).
const STYLE_URL = 'https://tiles.openfreemap.org/styles/dark'

maplibregl.setWorkerUrl(workerUrl)

// New Delhi and Ghaziabad are ~20 km apart: push their labels to opposite sides.
const ANCHOR = { NDLS: 'bottom-right', GZB: 'bottom-left' }

const BAND_COLOR = { dense: '#F43F5E', mist: '#FBBF24', clear: '#34D399' }

/** Polygon ring approximating a circle of `km` radius, for 3D extrusions. */
function circle([lon, lat], km, steps = 48) {
  const dLat = km / 110.574
  const dLon = km / (111.32 * Math.cos((lat * Math.PI) / 180))
  const ring = Array.from({ length: steps + 1 }, (_, i) => {
    const a = (i / steps) * 2 * Math.PI
    return [lon + dLon * Math.cos(a), lat + dLat * Math.sin(a)]
  })
  return { type: 'Polygon', coordinates: [ring] }
}

/**
 * Thicker fog -> taller column (heights exaggerated so they read at country scale). Fog only
 * matters below about 1 km, so anything clearer is a short stub and thick fog towers over it.
 */
function columnHeight(vis) {
  const thick = 1 - Math.min(Math.max(vis, 0), 1000) / 1000
  return 5000 + thick ** 2 * 150000
}

function columnsGeoJSON(stations) {
  return {
    type: 'FeatureCollection',
    features: stations.map((s) => ({
      type: 'Feature',
      properties: { code: s.code, color: BAND_COLOR[s.band], height: columnHeight(s.vis), halo: columnHeight(s.vis) * 0.22 },
      geometry: circle([STATION[s.code].lon, STATION[s.code].lat], 11),
    })),
  }
}

function haloGeoJSON(stations) {
  return {
    type: 'FeatureCollection',
    features: stations.map((s) => ({
      type: 'Feature',
      properties: { color: BAND_COLOR[s.band], height: columnHeight(s.vis) * 0.22 },
      geometry: circle([STATION[s.code].lon, STATION[s.code].lat], s.band === 'clear' ? 22 : 42),
    })),
  }
}

function lineGeoJSON(codes) {
  return {
    type: 'Feature',
    properties: {},
    geometry: { type: 'LineString', coordinates: codes.map((c) => [STATION[c].lon, STATION[c].lat]) },
  }
}

function markerElement(s, { recommended, avoid, tag, align = 'center', short = false }) {
  const el = document.createElement('div')
  el.className = 'fs-map-marker'
  const color = BAND_COLOR[s.band]
  el.innerHTML = `
    <div style="display:flex;flex-direction:column;align-items:${align};gap:4px;transform:translateY(-6px)">
      ${tag ? `<span style="background:${recommended ? '#34D399' : '#F43F5E'};color:${recommended ? '#04150E' : '#FFF1F2'};font:800 11px 'JetBrains Mono',monospace;letter-spacing:.06em;padding:3px 7px;border-radius:5px;white-space:nowrap;box-shadow:0 0 18px ${recommended ? 'rgba(52,211,153,.6)' : 'rgba(244,63,94,.5)'}">${tag}</span>` : ''}
      <span style="background:rgba(6,9,15,.88);border:1px solid ${color}88;color:#F1F5F9;font:700 12px 'Space Grotesk',system-ui,sans-serif;padding:3px 8px;border-radius:7px;white-space:nowrap">
        ${short ? s.code : s.name} <span style="font:600 11px 'JetBrains Mono',monospace;color:${color}">${fmtM(s.vis)}</span>
      </span>
      <span style="position:relative;display:block;width:12px;height:12px;border-radius:9999px;background:${color};box-shadow:0 0 12px ${color}">
        ${recommended || avoid ? `<span class="animate-beacon" style="position:absolute;inset:-6px;border-radius:9999px;border:2px solid ${recommended ? '#34D399' : '#F43F5E'}"></span>` : ''}
      </span>
    </div>`
  el.setAttribute('aria-hidden', 'true')
  return el
}

/**
 * Tilted 3D map of the Varanasi -> New Delhi line. Each station is a fog column: the thicker the
 * fog, the taller it is, coloured clear / mist / thick fog.
 *
 * stations: [{ code, name, vis, band }]  (visibility for the hour being shown)
 */
export default function FogMap3D({ stations, route, recommended, planned, kind }) {
  const box = useRef(null)
  const map = useRef(null)
  const markers = useRef([])
  const [status, setStatus] = useState('loading')

  // Create the map once.
  useEffect(() => {
    let m
    try {
      m = new maplibregl.Map({
        container: box.current,
        style: STYLE_URL,
        bounds: [
          [76.6, 24.6],
          [83.6, 29.4],
        ],
        fitBoundsOptions: { padding: 30 },
        pitch: 52,
        bearing: -16,
        maxPitch: 70,
        cooperativeGestures: true,
        attributionControl: { compact: true },
      })
    } catch (err) {
      setStatus('error')
      return undefined
    }
    map.current = m
    m.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right')
    const failTimer = setTimeout(() => setStatus((s) => (s === 'loading' ? 'error' : s)), 15000)

    m.on('load', () => {
      clearTimeout(failTimer)
      // Match the app's night palette.
      const paint = (id, prop, value) => m.getLayer(id) && m.setPaintProperty(id, prop, value)
      paint('background', 'background-color', '#06090F')
      paint('water', 'fill-color', '#0B1A2C')
      paint('waterway', 'line-color', '#0F2238')
      for (const id of ['railway', 'railway_minor', 'railway_transit']) {
        paint(id, 'line-color', '#3B4A63')
      }
      paint('boundary_state', 'line-color', '#1E2A3D')
      paint('boundary_country_z5-', 'line-color', '#2A3A55')
      m.addLayer(
        { id: 'fs-relief', type: 'raster', source: 'ne2_shaded', paint: { 'raster-opacity': 0.22, 'raster-saturation': -0.7 } },
        'water',
      )

      m.addSource('fs-corridor', { type: 'geojson', data: lineGeoJSON(CORRIDOR.map((s) => s.code)) })
      m.addSource('fs-route', { type: 'geojson', data: lineGeoJSON(route) })
      m.addSource('fs-halo', { type: 'geojson', data: haloGeoJSON(stations) })
      m.addSource('fs-columns', { type: 'geojson', data: columnsGeoJSON(stations) })

      m.addLayer({ id: 'fs-corridor', type: 'line', source: 'fs-corridor', paint: { 'line-color': '#334155', 'line-width': 2, 'line-dasharray': [2, 2] } })
      m.addLayer({ id: 'fs-route-glow', type: 'line', source: 'fs-route', paint: { 'line-color': '#5EEAD4', 'line-width': 10, 'line-blur': 8, 'line-opacity': 0.45 } })
      m.addLayer({ id: 'fs-route', type: 'line', source: 'fs-route', paint: { 'line-color': '#99F6E4', 'line-width': 2.5 } })
      m.addLayer({
        id: 'fs-halo',
        type: 'fill-extrusion',
        source: 'fs-halo',
        paint: { 'fill-extrusion-color': ['get', 'color'], 'fill-extrusion-height': ['get', 'height'], 'fill-extrusion-opacity': 0.16 },
      })
      m.addLayer({
        id: 'fs-columns',
        type: 'fill-extrusion',
        source: 'fs-columns',
        paint: {
          'fill-extrusion-color': ['get', 'color'],
          'fill-extrusion-height': ['get', 'height'],
          'fill-extrusion-opacity': 0.82,
          'fill-extrusion-vertical-gradient': true,
        },
      })
      // Fitting the bounds resets the camera, so tilt it once the map is up.
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      const narrow = box.current.clientWidth < 640
      m.fitBounds(
        [
          [77.2, 25.25],
          [83.05, 28.7],
        ],
        {
          pitch: 50,
          bearing: -12,
          // Room above for the tall fog columns and labels, and at the sides for station names.
          padding: narrow ? { top: 90, bottom: 10, left: 40, right: 40 } : { top: 120, bottom: 10, left: 60, right: 60 },
          duration: reduce ? 0 : 1600,
        },
      )
      setStatus('ready')
    })

    return () => {
      clearTimeout(failTimer)
      markers.current.forEach((mk) => mk.remove())
      m.remove()
      map.current = null
    }
  }, [])

  // Push new data into the map whenever the forecast hour, route or recommendation changes.
  useEffect(() => {
    const m = map.current
    if (!m || status !== 'ready') return
    m.getSource('fs-columns')?.setData(columnsGeoJSON(stations))
    m.getSource('fs-halo')?.setData(haloGeoJSON(stations))
    m.getSource('fs-route')?.setData(lineGeoJSON(route))

    markers.current.forEach((mk) => mk.remove())
    markers.current = stations.map((s) => {
      const isRec = s.code === recommended
      const avoid = kind === 'switch' && s.code === planned
      const tag = isRec ? (kind === 'switch' ? 'GET OFF / CHANGE HERE' : kind === 'stay' ? 'STAY ON TRAIN' : 'CHANGE HERE') : avoid ? 'AVOID · THICK FOG' : null
      const short = box.current.clientWidth < 640
      const anchor = ANCHOR[s.code] ?? 'bottom'
      const align = anchor.endsWith('right') ? 'flex-end' : anchor.endsWith('left') ? 'flex-start' : 'center'
      const shortTag = tag && { 'GET OFF / CHANGE HERE': 'GET OFF HERE', 'AVOID · THICK FOG': 'AVOID' }[tag]
      const el = markerElement(s, { recommended: isRec, avoid, tag: short ? shortTag ?? tag : tag, align, short })
      return new maplibregl.Marker({ element: el, anchor })
        .setLngLat([STATION[s.code].lon, STATION[s.code].lat])
        .addTo(m)
    })
  }, [stations, route, recommended, planned, kind, status])

  return (
    <div className="relative h-[420px] overflow-hidden rounded-xl border border-white/[0.07] bg-obsidian md:h-[520px]">
      <div ref={box} className="h-full w-full" role="img" aria-label="3D map of fog along the Varanasi to New Delhi railway" />
      {status !== 'ready' && (
        <div className="absolute inset-0 flex items-center justify-center p-6 text-center">
          <p className="max-w-sm text-sm text-slate-400">
            {status === 'loading'
              ? 'Loading the 3D map…'
              : 'The 3D map could not load here (it needs WebGL and the OpenFreeMap tile server). The recommendation still works.'}
          </p>
        </div>
      )}
    </div>
  )
}
