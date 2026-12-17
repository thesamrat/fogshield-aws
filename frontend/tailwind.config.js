/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      fontFamily: {
        hindi: ['"Noto Sans Devanagari"', '"Mangal"', 'system-ui', 'sans-serif'],
      },
    },
  },
  plugins: [],
}
