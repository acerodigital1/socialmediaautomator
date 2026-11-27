import { readFile } from "node:fs/promises";
import { join, normalize, sep } from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";

/** Reads template assets ("brand/<slug>/...") as bytes. */
export interface AssetSource {
  read(path: string): Promise<Buffer>;
}

export class AssetNotFoundError extends Error {
  constructor(readonly path: string) {
    super(`asset_not_found: ${path}`);
  }
}

function splitBrandPath(path: string): string {
  if (!path.startsWith("brand/") || path.split("/").includes("..")) {
    throw new AssetNotFoundError(path);
  }
  return path.slice("brand/".length);
}

/** Production: the private `brand` bucket, read with the service role. */
export function supabaseAssetSource(db: SupabaseClient): AssetSource {
  return {
    async read(path) {
      const { data, error } = await db.storage.from("brand").download(splitBrandPath(path));
      if (error || !data) throw new AssetNotFoundError(path);
      return Buffer.from(await data.arrayBuffer());
    },
  };
}

/** Tests and scripts: files on disk under `root`, mirroring "brand/<slug>/..." paths. */
export function fsAssetSource(root: string, overrides: Record<string, string> = {}): AssetSource {
  const base = normalize(root);
  return {
    async read(path) {
      const file = overrides[path] ?? normalize(join(base, splitBrandPath(path)));
      if (!overrides[path] && !file.startsWith(base + sep)) throw new AssetNotFoundError(path);
      try {
        return await readFile(file);
      } catch {
        throw new AssetNotFoundError(path);
      }
    },
  };
}

/**
 * In-memory cache per server instance (§9.4: "cache fonts in memory per instance").
 * Brand assets are uploaded under content-hashed names, so a path never changes content.
 */
export function cachedAssetSource(inner: AssetSource, maxBytes = 64 * 1024 * 1024): AssetSource {
  const cache = new Map<string, Buffer>();
  let total = 0;
  return {
    async read(path) {
      const hit = cache.get(path);
      if (hit) {
        cache.delete(path);
        cache.set(path, hit); // most recently used last
        return hit;
      }
      const buf = await inner.read(path);
      cache.set(path, buf);
      total += buf.byteLength;
      for (const [k, v] of cache) {
        if (total <= maxBytes) break;
        cache.delete(k);
        total -= v.byteLength;
      }
      return buf;
    },
  };
}
