// MIT expo-audio 0.3.5 (SDK 52) has an inverted Android prepared guard.
// Apply reproducibly after npm ci; unknown package versions fail explicitly.
const fs = require('node:fs');
const path = require('node:path');
const packagePath = require.resolve('expo-audio/package.json');
if (JSON.parse(fs.readFileSync(packagePath, 'utf8')).version !== '0.3.5') {
  throw new Error('Review the SDK 52 recorder patch before changing expo-audio');
}
const file = path.join(path.dirname(packagePath), 'android/src/main/java/expo/modules/audio/AudioModule.kt');
const old = 'if (!ref.isPrepared) {\n          ref.record()';
const fixed = 'if (ref.isPrepared) {\n          ref.record()';
const source = fs.readFileSync(file, 'utf8');
if (source.includes(old)) fs.writeFileSync(file, source.replace(old, fixed));
else if (!source.includes(fixed)) throw new Error('Unknown Android audio recorder implementation');
