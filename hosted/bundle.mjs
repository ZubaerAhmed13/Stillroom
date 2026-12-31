// Prints the Worker modules as JSON. Browser code is combined and rewritten for older TV browsers.
import { readdir, readFile } from 'node:fs/promises';
import { build, transform } from 'esbuild';

const target = ['chrome68', 'safari14', 'firefox78'];
const here = path => new URL('../' + path, import.meta.url);
const types = { svg: 'image/svg+xml', png: 'image/png', woff2: 'font/woff2', webmanifest: 'application/manifest+json' };
const assets = {};
const app = await build({ entryPoints: [here('public/app.js').pathname], bundle: true, external: ['./smooth.mjs'], minify: true, format: 'esm', target, supported: { destructuring: true }, write: false, legalComments: 'inline' });
assets['/app.js'] = { type: 'text/javascript; charset=utf-8', body: app.outputFiles[0].text };
// The video converter is large and needs a recent browser, so it is a separate file that loads only when used.
const converter = await build({ entryPoints: [here('public/smooth.mjs').pathname], bundle: true, minify: true, format: 'esm', target: 'es2022', write: false, legalComments: 'inline' });
assets['/smooth.mjs'] = { type: 'text/javascript; charset=utf-8', body: converter.outputFiles[0].text };
const style = await transform(await readFile(here('public/style.css'), 'utf8'), { loader: 'css', minify: true });
assets['/style.css'] = { type: 'text/css; charset=utf-8', body: style.code };
assets['/index.html'] = { type: 'text/html; charset=utf-8', body: await readFile(here('public/index.html'), 'utf8') };
for (const name of await readdir(here('public/'))) {
  const type = types[name.split('.').pop()];
  if (type) assets['/' + name] = { type, base64: (await readFile(here('public/' + name))).toString('base64') };
}
const entrypoint = `import worker from './hosted/worker.mjs';
const files = ${JSON.stringify(assets)};
const ASSETS = {
  fetch(request) {
    const path = new URL(request.url).pathname;
    const file = Object.hasOwn(files, path) && files[path];
    if (!file) return new Response('Page not found.', { status: 404 });
    if (file.base64) { file.body = Uint8Array.from(atob(file.base64), char => char.charCodeAt(0)); delete file.base64; }
    return new Response(request.method === 'HEAD' ? null : file.body, { headers: { 'content-type': file.type } });
  }
};
export default { fetch(request, env) { return worker.fetch(request, { ...env, ASSETS }); } };
`;
const modules = ['hosted/worker.mjs', 'hosted/library.mjs', 'hosted/storage.mjs', 'media-format.mjs', 'http.mjs'];
const source = await Promise.all(modules.map(async name => [name, await readFile(here(name), 'utf8')]));
console.log(JSON.stringify({ 'index.mjs': entrypoint, ...Object.fromEntries(source) }));
