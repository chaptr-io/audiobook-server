import { type AsyncZipOptions, type AsyncZippable, type Unzipped, zip } from 'fflate';
import { type SafeUnzipOptions, safeUnzipAsync } from './zip-safety';

/**
 * Non-blocking, entry-count- and output-byte-bounded ZIP reader (`F-15`).
 * Uses native `node:zlib` `inflateRaw` with `maxOutputLength` off the main event loop.
 */
export function unzipAsync(data: Uint8Array, opts?: SafeUnzipOptions): Promise<Unzipped> {
  return safeUnzipAsync(data, opts);
}

/**
 * Non-blocking Promise wrapper around `fflate.zip` so EPUB re-packaging runs
 * off the main event loop.
 */
export function zipAsync(data: AsyncZippable, opts?: AsyncZipOptions): Promise<Uint8Array> {
  return new Promise<Uint8Array>((resolve, reject) => {
    try {
      const cb = (err: Error | null, result: Uint8Array) => {
        if (err) reject(err);
        else resolve(result);
      };
      if (opts) {
        zip(data, opts, cb);
      } else {
        zip(data, cb);
      }
    } catch (err) {
      reject(err);
    }
  });
}
