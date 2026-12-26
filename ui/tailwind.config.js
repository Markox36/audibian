export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      // Same neutrals and accent as Kibosh's default theme. Kept in sync with
      // ui/src/components/mixer/theme.js, which exports them for inline styles.
      colors: {
        win:    '#101115', // behind everything
        pane:   '#0d0e12', // content areas
        panel:  '#15161a', // things on a pane
        raised: '#212226', // hover, selection
        line:   '#25262a',
        'line-strong': '#494a4f',
        ink:    '#c4c7cd',
        muted:  '#8a8d95',
        accent: '#3b8cf5',
        'accent-hover': '#61a4f8',
        live:   '#98c379',
        warn:   '#e5c07b',
        danger: '#e06c75',
      },
      fontFamily: {
        mono: ['JetBrains Mono', 'Fira Code', 'Courier New', 'monospace'],
      },
    },
  },
  plugins: [],
}
