import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { isTrustedRendererUrl } from './renderer-security.js';

describe('isTrustedRendererUrl', () => {
  const rendererPath = resolve('out/renderer/index.html');

  it('accepts only the packaged renderer document', () => {
    expect(isTrustedRendererUrl(pathToFileURL(rendererPath).href, rendererPath)).toBe(true);
    expect(isTrustedRendererUrl('file:///tmp/untrusted/out/renderer/index.html', rendererPath)).toBe(false);
    expect(isTrustedRendererUrl('file:///tmp/untrusted/index.html', rendererPath)).toBe(false);
  });

  it('accepts development URLs only on the configured origin', () => {
    expect(isTrustedRendererUrl('http://localhost:5173/customers', rendererPath, 'http://localhost:5173/')).toBe(true);
    expect(isTrustedRendererUrl('http://localhost.evil.test:5173/', rendererPath, 'http://localhost:5173/')).toBe(false);
    expect(isTrustedRendererUrl('https://localhost:5173/', rendererPath, 'http://localhost:5173/')).toBe(false);
  });

  it('rejects malformed and credential-bearing renderer URLs', () => {
    expect(isTrustedRendererUrl('not a URL', rendererPath, 'http://localhost:5173/')).toBe(false);
    expect(isTrustedRendererUrl('http://user:password@localhost:5173/', rendererPath, 'http://localhost:5173/')).toBe(false);
  });
});
