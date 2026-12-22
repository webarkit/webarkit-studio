/**
 * Vite plugin (Node side, vite.config.ts): serves the tracker's worker files under
 * WORKER_DIR in the dev server, and emits them into the build (see worker-files.ts).
 * The same for the NFT dataset generation, under GENERATOR_DIR (see generator-files.ts).
 *
 * They bypass Vite's transforms on purpose: the facade starts them by name, and
 * jsartoolkitNFT's README warns that the dev server's transforms break its bundles.
 */
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { transformWithOxc, type Plugin } from 'vite';
import { GENERATOR_BUILD, GENERATOR_DIR, GENERATOR_FILES, GENERATOR_LICENSE, GENERATOR_NOTICE, GENERATOR_WORKER, generatorNotice } from './generator-files.ts';
import { FACADE_DIR, PACKAGE_EXTRA_FILES, VIRTUAL_FETCH_FILE, WORKER_DIR, WORKER_FILES, workerFiles, workerShim, type WorkerBuild } from './worker-files.ts';

const require = createRequire(import.meta.url);
const BUILDS = Object.keys(WORKER_FILES) as WorkerBuild[];

/** A file of this folder as the browser runs it: its types stripped, and nothing bundled. */
async function stripped(file: string): Promise<string> {
  const source = fileURLToPath(new URL(file, import.meta.url));
  return (await transformWithOxc(await readFile(source, 'utf8'), source, { lang: 'ts' })).code;
}

/** A file under WORKER_DIR, or null if there is none. */
async function workerFile(path: string): Promise<string | null> {
  if (path === VIRTUAL_FETCH_FILE) return stripped('./virtual-fetch.ts');
  for (const build of BUILDS) {
    if (path === WORKER_FILES[build]) return workerShim(build);
    // The package's own files, unchanged: the facade's worker, and what it starts (the threaded build's pthreads).
    const own = [FACADE_DIR + WORKER_FILES[build], ...PACKAGE_EXTRA_FILES[build]];
    if (own.includes(path)) return readFile(require.resolve(`@webarkit/jsartoolkit-nft/dist/${path.slice(path.lastIndexOf('/') + 1)}`), 'utf8');
  }
  return null;
}

/** A file under GENERATOR_DIR, or null if there is none. The package's own files are given byte for byte. */
export async function generatorFile(path: string): Promise<string | Uint8Array | null> {
  const own = (file: string) => readFile(require.resolve(`@webarkit/nft-marker-creator-app/${file}`));
  switch (path) {
    case GENERATOR_WORKER:
      return stripped('./dataset-worker.ts');
    case GENERATOR_BUILD:
      return own(`build/${GENERATOR_BUILD}`);
    case GENERATOR_LICENSE:
      return own('LICENSE');
    case GENERATOR_NOTICE:
      return generatorNotice();
    default:
      return null;
  }
}

/** The served folders: what each holds, and how a file of it is read. */
const FOLDERS: Array<{ dir: string; paths: () => Iterable<string>; read: (path: string) => Promise<string | Uint8Array | null> }> = [
  { dir: WORKER_DIR, paths: () => new Set(BUILDS.flatMap(workerFiles)), read: workerFile },
  { dir: GENERATOR_DIR, paths: () => GENERATOR_FILES, read: generatorFile },
];

export function jsartoolkitNftWorkerFiles(): Plugin {
  return {
    name: 'webarkit-studio-jsartoolkit-nft-worker-files',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const { pathname } = new URL(req.url ?? '/', 'http://localhost');
        const folder = FOLDERS.find(({ dir }) => pathname.startsWith(`/${dir}`));
        if (!folder) return next();
        folder.read(pathname.slice(folder.dir.length + 1)).then((source) => {
          if (source === null) return next();
          res.setHeader('Content-Type', pathname.endsWith('.js') ? 'text/javascript' : 'text/plain; charset=utf-8');
          res.end(source);
        }, next);
      });
    },
    async generateBundle() {
      for (const { dir, paths, read } of FOLDERS) {
        for (const path of paths()) {
          const source = await read(path);
          if (source === null) throw new Error(`jsartoolkit-nft worker files: no source for ${dir}${path}`);
          this.emitFile({ type: 'asset', fileName: dir + path, source });
        }
      }
    },
  };
}
