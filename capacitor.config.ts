import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'ug.stockpulse.fieldledger',
  appName: 'StockPulse',
  webDir: 'dist',
  android: {
    allowMixedContent: false,
  },
};

export default config;
