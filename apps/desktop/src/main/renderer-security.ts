import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function isTrustedRendererUrl(url: string, rendererFilePath: string, developmentUrl?: string): boolean {
  try {
    const actual = new URL(url);
    if (actual.protocol === 'file:') {
      const actualPath = resolve(fileURLToPath(actual));
      const expectedPath = resolve(rendererFilePath);
      return process.platform === 'win32'
        ? actualPath.toLowerCase() === expectedPath.toLowerCase()
        : actualPath === expectedPath;
    }

    if (!developmentUrl || actual.username || actual.password) return false;
    const expected = new URL(developmentUrl);
    return ['http:', 'https:'].includes(actual.protocol)
      && actual.protocol === expected.protocol
      && actual.origin === expected.origin;
  } catch {
    return false;
  }
}
