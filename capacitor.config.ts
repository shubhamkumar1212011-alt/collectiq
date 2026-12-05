import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.collectiq.app',
  appName: 'CollectIQ',
  webDir: 'public',
  server: {
    url: 'https://collect-iq-ten.vercel.app/protected',
    cleartext: false,
    allowNavigation: ['collect-iq-ten.vercel.app', 'grxdzpejjlfrbcdmimwi.supabase.co'],
  },
  android: {
    allowMixedContent: false,
  },
};

export default config;
