import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'io.github.alphaman0.lekhajokha',
  appName: 'Lekhajokha',
  webDir: 'dist',
  android: {
    backgroundColor: '#161b47',
  },
  plugins: {
    Keyboard: {
      resizeOnFullScreen: true,
    },
  },
}

export default config
