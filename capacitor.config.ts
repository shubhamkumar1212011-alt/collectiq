import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.collectiq.app',
  appName: 'CollectIQ',
  webDir: 'public',
  server: {
    url: 'https://collect-i-q.vercel.app/protected',
    cleartext: false,
    errorPath: '/offline.html',
    allowNavigation: ['collect-i-q.vercel.app', 'grxdzpejjlfrbcdmimwi.supabase.co'],
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 800,
      launchAutoHide: true,
      backgroundColor: '#0f172a',
      androidScaleType: 'CENTER_CROP',
      showSpinner: false,
    },
  },
  android: {
    allowMixedContent: false,
    backgroundColor: '#0f172a',
  },
};

export default config;
