import { HttpError } from '../http.mjs';
import { hasMediaSignature, PREVIEW_LIMIT, previewDetails } from '../media-format.mjs';
import { uploadPartBytes } from './storage.mjs';

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const pick = (data, names) => Object.fromEntries(names.filter(name => data[name] !== undefined).map(name => [name, data[name]]));
const posts = {
  '/api/progress': ['library_progress', ['id', 'position', 'done']],
  '/api/history/clear': ['library_forget', ['id']],
  '/api/later': ['library_later', ['id', 'on']],
  '/api/bulk': ['library_bulk', ['ids', 'collectionId', 'favourite', 'trash']],
  '/api/playlists': ['library_save_playlist', ['name', 'items']]
};

const partSize = 8 * 1024 * 1024;
// The owner's browser makes the lighter copy and sends it in parts, like an original.
async function saveSmooth(request, url, bucket, id, finishing, call, readData) {
  if (!bucket) throw new HttpError(503, 'Hosted media transfer is paused.');
  const key = 'previews/' + id + '/smooth';
  if (request.method === 'POST' && !finishing) {
    await call('smooth_begin', { id, size: (await readData(request)).size });
    const { uploadId } = await bucket.createMultipartUpload(key, { storageClass: 'Standard', httpMetadata: { contentType: 'video/mp4' } });
    return { upload: uploadId, chunkSize: partSize };
  }
  if (request.method === 'PUT' && !finishing) {
    const part = Number(url.searchParams.get('part'));
    const upload = url.searchParams.get('upload');
    if (!upload || upload.length > 1024 || !Number.isInteger(part) || part < 1 || part > 250) throw new HttpError(400, 'Invalid upload part.');
    await call('require_owner');
    const bytes = await uploadPartBytes(request);
    if (part === 1 && !hasMediaSignature(bytes, 'video/mp4')) throw new HttpError(415, 'The smooth version must be an MP4 video.');
    return { etag: (await bucket.resumeMultipartUpload(key, upload).uploadPart(part, bytes)).etag };
  }
  if (request.method === 'POST') {
    const { upload, etags, size } = await readData(request);
    if (typeof upload !== 'string' || !Array.isArray(etags) || !etags.length || etags.length > 250 || etags.some(etag => typeof etag !== 'string')) {
      throw new HttpError(400, 'Invalid upload.');
    }
    await call('require_owner');
    const object = await bucket.resumeMultipartUpload(key, upload).complete(etags.map((etag, index) => ({ partNumber: index + 1, etag })));
    if (object.size !== size) { await bucket.delete(key); throw new HttpError(400, 'The smooth version could not be verified.'); }
    return call('smooth_finish', { id, size });
  }
  throw new HttpError(404, 'Page not found.');
}

// Returns undefined for routes that belong to another part of the Worker.
export async function serveLibrary(request, url, bucket, call, { readData, json, headers, keepCookie }) {
  const { pathname } = url;
  const { method } = request;
  if (pathname === '/api/library' && method === 'GET') {
    const { kept, ...home } = await call('library_home');
    // Hosted media needs only the session cookie, so the page can skip asking for a link.
    return json({ ...home, direct: true }, 200, kept ? keepCookie() : {});
  }
  if (method === 'POST' && pathname === '/api/pair/approve') {
    const { code } = await readData(request);
    return json(await call('library_pair_approve', { code: typeof code === 'string' ? code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16) : '' }));
  }
  if (method === 'POST' && Object.hasOwn(posts, pathname)) {
    const [action, names] = posts[pathname];
    const data = pick(await readData(request), names);
    if (data.id !== undefined && !uuid.test(data.id)) throw new HttpError(400, 'Choose a library item.');
    return json(await call(action, data), pathname === '/api/playlists' ? 201 : 200);
  }
  const smooth = /^\/api\/media\/([^/]+)\/smooth(\/finish)?$/.exec(pathname);
  if (smooth && uuid.test(smooth[1])) return json(await saveSmooth(request, url, bucket, smooth[1], Boolean(smooth[2]), call, readData));
  const match = /^\/api\/(collections|playlists|media)\/([^/]+)(\/preview)?$/.exec(pathname);
  if (!match || !uuid.test(match[2])) return;
  const [, resource, id, preview] = match;
  if (resource === 'collections' && !preview && method === 'DELETE') return json(await call('library_delete_collection', { id }));
  if (resource === 'playlists' && !preview) {
    if (method === 'DELETE') return json(await call('library_delete_playlist', { id }));
    if (method === 'PATCH') return json(await call('library_save_playlist', { ...pick(await readData(request), ['name', 'items']), id }));
  }
  if (resource !== 'media' || !preview) return;
  if (!bucket) throw new HttpError(503, 'Hosted media transfer is paused.');
  const details = previewDetails(url.searchParams);
  const key = 'previews/' + id + '/' + details.kind;
  if (method === 'GET') {
    await call('library_preview_read', { id });
    const object = await bucket.get(key);
    if (!object) throw new HttpError(404, 'This preview is not ready yet.');
    return new Response(object.body, { headers: { ...headers, 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=2592000, immutable' } });
  }
  if (method === 'PUT') {
    await call('require_owner');
    const bytes = await uploadPartBytes(request, PREVIEW_LIMIT);
    if (!hasMediaSignature(bytes, 'image/jpeg')) throw new HttpError(415, 'Previews must be JPG images.');
    await call('library_preview_begin', { id });
    await bucket.put(key, bytes, { storageClass: 'Standard', httpMetadata: { contentType: 'image/jpeg' } });
    return json(await call('library_preview_saved', { id, ...Object.fromEntries(Object.entries(details).filter(([, value]) => value !== null)) }));
  }
}
