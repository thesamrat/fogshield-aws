import { useEffect, useRef } from 'react'

/**
 * Background layer for <CorridorVisual />. Swap this out without touching App state.
 *
 * Option A: Blender Eevee render (.webm)
 *   Put the file in frontend/public/ and set VITE_CORRIDOR_BG_VIDEO=/corridor-night.webm
 *   (or pass `videoSrc`). The video is scrubbed with the Night Fog Time-Lapse:
 *   frame = progress * duration, so render your 10 PM -> 4 AM fog roll-in as one clip.
 *
 * Option B: Blender .glb via React Three Fiber
 *   npm i three @react-three/fiber @react-three/drei, then in App.jsx:
 *
 *     <CorridorVisual
 *       renderBackdrop={({ progress, fogSeverity, stations }) => (
 *         <Canvas camera={{ position: [0, 6, 12] }}>
 *           <fogExp2 attach="fog" args={['#94a3b8', 0.02 + fogSeverity * 0.08]} />
 *           <CorridorModel url="/corridor.glb" progress={progress} />
 *         </Canvas>
 *       )}
 *       ...
 *     />
 *
 *   `stations[].x / .y` are 0..1 positions of the SVG overlay markers, so a 3D camera
 *   can be framed to line up with the interactive station pins drawn on top.
 *
 * Default: lightweight CSS night sky + ground fog that thickens with fogSeverity.
 */
export default function CorridorBackdrop({ progress = 0, fogSeverity = 0, videoSrc }) {
  const videoRef = useRef(null)

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    const seek = () => {
      if (Number.isFinite(video.duration) && video.duration > 0) {
        video.currentTime = Math.min(video.duration - 0.05, progress * video.duration)
      }
    }
    if (video.readyState >= 1) seek()
    else video.addEventListener('loadedmetadata', seek, { once: true })
    return () => video.removeEventListener('loadedmetadata', seek)
  }, [progress, videoSrc])

  if (videoSrc) {
    return (
      <video
        ref={videoRef}
        src={videoSrc}
        className="h-full w-full object-cover"
        muted
        playsInline
        preload="auto"
        aria-hidden="true"
      />
    )
  }

  return (
    <div className="relative h-full w-full overflow-hidden" aria-hidden="true">
      <div className="absolute inset-0 bg-[radial-gradient(120%_90%_at_70%_0%,#0E1A2B_0%,#080C14_55%,#06090F_100%)]" />
      <div
        className="absolute inset-0"
        style={{
          backgroundImage:
            'radial-gradient(1px 1px at 12% 18%, #cbd5e1 50%, transparent 51%),' +
            'radial-gradient(1px 1px at 34% 9%, #94a3b8 50%, transparent 51%),' +
            'radial-gradient(1px 1px at 58% 22%, #cbd5e1 50%, transparent 51%),' +
            'radial-gradient(1px 1px at 81% 12%, #94a3b8 50%, transparent 51%),' +
            'radial-gradient(1.5px 1.5px at 45% 30%, #e2e8f0 50%, transparent 51%),' +
            'radial-gradient(1px 1px at 92% 30%, #cbd5e1 50%, transparent 51%)',
          opacity: 0.7 * (1 - fogSeverity),
          transition: 'opacity 300ms cubic-bezier(0.16, 1, 0.3, 1)',
        }}
      />
      <div
        className="absolute inset-x-0 bottom-0 h-2/3 bg-gradient-to-t from-slate-400/50 via-slate-500/10 to-transparent"
        style={{ opacity: 0.05 + fogSeverity * 0.35, transition: 'opacity 300ms cubic-bezier(0.16, 1, 0.3, 1)' }}
      />
    </div>
  )
}
