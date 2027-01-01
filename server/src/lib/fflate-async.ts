import {
  type AsyncUnzipOptions,
  type AsyncZipOptions,
  type AsyncZippable,
  unzip,
  type Unzipped,
  zip,
} from 'fflate';

/**
 * Non-blocking Promise wrapper around `fflate.unzip` so large EPUB/CBZ/FBZ archives
 * are inflated off the main event loop instead of stalling HTTP/SSE handlers.
 */
export function unzipAsync(data: Uint8Array, opts?: AsyncUnzipOptions): Promise<Unzipped> {
  return new Promise<Unzipped>((resolve, reject) => {
    try {
      const cb = (err: Error | null, result: Unzipped) => {
        if (err) reject(err);
        else resolve(result);
      };
      if (opts) {
        unzip(data, opts, cb);
      } else {
        unzip(data, cb);
      }
    } catch (err) {
      reject(err);
    }
  });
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
