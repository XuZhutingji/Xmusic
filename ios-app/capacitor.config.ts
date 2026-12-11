import type { CapacitorConfig } from '@capacitor/cli'
const config: CapacitorConfig = {
  appId: 'app.xmusic.player',
  appName: 'Xmusic',
  webDir: 'dist',
  backgroundColor: '#0b0e13',
  ios: { contentInset: 'never', allowsLinkPreview: false, scrollEnabled: false },
  android: { backgroundColor: '#0b0e13' },
  plugins: { CapacitorHttp: { enabled: true } },
}
export default config
