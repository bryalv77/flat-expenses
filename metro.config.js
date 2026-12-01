const { getSentryExpoConfig } = require('@sentry/react-native/metro');

const config = getSentryExpoConfig(__dirname);

// expo-sqlite on web loads wa-sqlite.wasm as an asset.
config.resolver.assetExts.push('wasm');

module.exports = config;
