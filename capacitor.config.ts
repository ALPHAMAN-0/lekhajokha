import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'io.github.alphaman0.lekhajokha',
  appName: 'Lekhajokha',
  webDir: 'dist',
  android: {
    backgroundColor: '#161b47',
    // People with low vision can pinch to enlarge the page.
    zoomEnabled: true,
  },
  plugins: {
    // The page keeps clear of the system bars with env(safe-area-inset-*). Behind the bars is the
    // indigo of the cover (android:windowBackground in styles.xml), so their icons are light.
    SystemBars: {
      insetsHandling: 'css',
      initialViewportFitValueHint: 'cover',
      style: 'DARK',
    },
  },
}

export default config
