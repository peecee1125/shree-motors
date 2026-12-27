// Serves bill photos from the photos folder.
import path from 'node:path';
import { parseId } from './format.js';

// Returns a handler factory: handler(thumb) sends the photo `lookup(id)` finds, or its small thumbnail
// (bills from before thumbnails fall back to the full photo).
export function photoSender({ photosDir, lookup, cacheControl }) {
  return (thumb) => (req, res) => {
    const id = parseId(req.params.id);
    const photo = id && lookup(id);
    if (!photo) return res.status(404).send('Not found');
    const useThumb = thumb && photo.thumb_path;
    const file = path.resolve(photosDir, useThumb ? photo.thumb_path : photo.file_path);
    if (!file.startsWith(photosDir + path.sep)) return res.status(404).send('Not found');
    res.set({ 'Content-Type': useThumb ? 'image/jpeg' : photo.mime_type, 'Cache-Control': cacheControl });
    res.sendFile(file, (err) => err && !res.headersSent && res.status(404).send('Not found'));
  };
}
