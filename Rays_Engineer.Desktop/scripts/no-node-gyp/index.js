#!/usr/bin/env node
/**
 * Stands in for node-gyp (devDependencies + overrides in package.json). Every native module here
 * ships Node-API prebuilds, so nothing has to be compiled. npm still runs `node-gyp rebuild` for
 * better-sqlite3, because it contains a binding.gyp; the real node-gyp would do nothing useful
 * there but fail on machines without Python and Visual Studio.
 * A new dependency without prebuilds would not load: `npm run smoke` catches that.
 */
console.log('node-gyp skipped: the native modules come prebuilt')
