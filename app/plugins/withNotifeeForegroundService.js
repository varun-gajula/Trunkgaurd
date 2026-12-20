const { withAndroidManifest, createRunOncePlugin } = require('@expo/config-plugins');

/**
 * Declares Notifee's ForegroundService with Android 14+ foregroundServiceType="connectedDevice"
 * so TrunkGuard can keep BLE monitoring active in the background.
 */
const withNotifeeForegroundService = (config) => {
  return withAndroidManifest(config, (cfg) => {
    const app = cfg.modResults.manifest.application?.[0];
    if (!app) {
      return cfg;
    }

    if (!Array.isArray(app.service)) {
      app.service = [];
    }

    const serviceName = 'app.notifee.core.ForegroundService';
    const existing = app.service.find(
      (svc) => svc.$?.['android:name'] === serviceName
    );

    if (existing) {
      existing.$['android:foregroundServiceType'] = 'connectedDevice|dataSync';
      existing.$['android:exported'] = 'false';
    } else {
      app.service.push({
        $: {
          'android:name': serviceName,
          'android:foregroundServiceType': 'connectedDevice|dataSync',
          'android:exported': 'false',
        },
      });
    }

    return cfg;
  });
};

module.exports = createRunOncePlugin(
  withNotifeeForegroundService,
  'with-notifee-foreground-service',
  '1.0.0'
);
