/**
 * The files of the NFT dataset generation (#221), served from a folder of their own like the tracker's workers
 * (worker-files.ts): vite.ts serves them in dev and emits them in the studio's build.
 *
 * The generator is @webarkit/nft-marker-creator-app, LGPL-3.0. Its build is served unchanged, as its own file, next to
 * its licence, so that anyone can replace it without rebuilding the studio: nothing bundled may import it. The files
 * are not in the manifest's exportFiles, so no exported app has them.
 */

// Also loaded by vite.config.ts (vite.ts), natively in Node: hence the attribute.
import pkg from '@webarkit/nft-marker-creator-app/package.json' with { type: 'json' };

/** The folder, relative to the page. It names the package version, so a cached build never meets another worker. */
export const GENERATOR_DIR = `nft-marker-creator/${pkg.version}/`;

/** Our worker (dataset-worker.ts, types stripped). */
export const GENERATOR_WORKER = 'worker.js';

/** The package's single-threaded ES module build, which embeds its WASM. The worker imports it by this name. */
export const GENERATOR_BUILD = 'NftMarkerCreator_ES6_wasm.js';

export const GENERATOR_LICENSE = 'LICENSE';
export const GENERATOR_NOTICE = 'NOTICE.txt';

/** Every file under GENERATOR_DIR. */
export const GENERATOR_FILES: readonly string[] = [GENERATOR_WORKER, GENERATOR_BUILD, GENERATOR_LICENSE, GENERATOR_NOTICE];

/** The commit of WebARKitLib the generator's 0.4.0 tag builds. Read it again when the package is bumped: `git ls-tree <tag> emscripten/WebARKitLib`. */
const WEBARKITLIB = 'ce5c280af40cb70e80add19ddef0f69e77292839';

export const generatorNotice = (): string => `${GENERATOR_BUILD} is the unchanged build of @webarkit/nft-marker-creator-app ${pkg.version}.

License: LGPL-3.0, with the exception ARToolKit gives for linking: see ${GENERATOR_LICENSE}.
Source:  https://github.com/webarkit/NFT-Marker-Creator-App/tree/${pkg.version}

It contains WebARKitLib (ARToolKit), https://github.com/webarkit/WebARKitLib/tree/${WEBARKITLIB}, and libjpeg: this software is based in part on the
work of the Independent JPEG Group.

To use another build, replace the file: ${GENERATOR_WORKER} (WebARKit Studio, LGPL-3.0-or-later)
loads it by its name.
`;
