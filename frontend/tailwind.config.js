/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Space Grotesk"', 'system-ui', 'sans-serif'],
        display: ['"Space Grotesk"', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
        hindi: ['"Noto Sans Devanagari"', '"Mangal"', 'system-ui', 'sans-serif'],
      },
      colors: {
        obsidian: { DEFAULT: '#06090F', 900: '#0A0F18', 800: '#0E1521', 700: '#141D2C', 600: '#1D2940' },
        signal: { green: '#34D399', amber: '#FBBF24', red: '#F43F5E', cyan: '#5EEAD4' },
      },
      transitionTimingFunction: { out: 'cubic-bezier(0.16, 1, 0.3, 1)' },
      keyframes: {
        'fog-drift': {
          '0%, 100%': { transform: 'translate3d(-3%, 0, 0) scale(1)' },
          '50%': { transform: 'translate3d(3%, -2%, 0) scale(1.05)' },
        },
        'fog-drift-rev': {
          '0%, 100%': { transform: 'translate3d(3%, 1%, 0) scale(1.04)' },
          '50%': { transform: 'translate3d(-4%, 0, 0) scale(1)' },
        },
        beacon: {
          '0%': { transform: 'scale(0.6)', opacity: '0.9' },
          '100%': { transform: 'scale(2.4)', opacity: '0' },
        },
        'live-dot': {
          '0%, 100%': { opacity: '1', boxShadow: '0 0 0 0 rgba(94,234,212,0.55)' },
          '50%': { opacity: '0.6', boxShadow: '0 0 0 6px rgba(94,234,212,0)' },
        },
        stamp: {
          '0%': { transform: 'scale(1.6) rotate(-14deg)', opacity: '0' },
          '60%': { transform: 'scale(0.94) rotate(-8deg)', opacity: '1' },
          '100%': { transform: 'scale(1) rotate(-8deg)', opacity: '1' },
        },
        'sweep': { '0%': { transform: 'rotate(0deg)' }, '100%': { transform: 'rotate(360deg)' } },
        'row-in': {
          '0%': { transform: 'translateY(-6px)', opacity: '0', backgroundColor: 'rgba(94,234,212,0.18)' },
          '100%': { transform: 'translateY(0)', opacity: '1', backgroundColor: 'rgba(94,234,212,0)' },
        },
      },
      animation: {
        'fog-drift': 'fog-drift 18s ease-in-out infinite',
        'fog-drift-rev': 'fog-drift-rev 26s ease-in-out infinite',
        beacon: 'beacon 1.8s ease-out infinite',
        'live-dot': 'live-dot 1.6s ease-in-out infinite',
        stamp: 'stamp 420ms cubic-bezier(0.16, 1, 0.3, 1) both',
        sweep: 'sweep 9s linear infinite',
        'row-in': 'row-in 900ms cubic-bezier(0.16, 1, 0.3, 1) both',
      },
    },
  },
  plugins: [],
}
