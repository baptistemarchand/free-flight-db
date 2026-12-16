import { getDump, type Dump } from '$lib/db';

/**
 * The published zip with its download link, or null when there is nothing to link to: no
 * zip yet, or no public R2 domain (the zip is never streamed through the Worker). A D1 error
 * also gives null: the home page and the download page must not go down for an optional link.
 */
export async function getDumpLink(env: App.Platform['env'] | undefined): Promise<(Dump & { url: string }) | null> {
  const base = env?.R2_PUBLIC_URL?.replace(/\/$/, '');
  if (!env || !base) return null;
  try {
    const dump = await getDump(env.DB);
    return dump && { ...dump, url: `${base}/${dump.key}` };
  } catch (e) {
    console.error('Cannot read the dump row', e);
    return null;
  }
}
