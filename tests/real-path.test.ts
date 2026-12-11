import { describe, expect, it } from 'vitest';
import { assertParentInsideVault } from '../src/engine/api/real-path';

const resolver = (map: Record<string, string>) => (p: string): Promise<string> => Promise.resolve(map[p] ?? p);

describe('assertParentInsideVault', () => {
  it('accepts a normal folder and the root itself', async () => {
    await expect(assertParentInsideVault(resolver({}), '/v', '/v/Out/Sub')).resolves.toBeUndefined();
    await expect(assertParentInsideVault(resolver({}), '/v', '/v')).resolves.toBeUndefined();
  });
  it('accepts a vault root that is itself a symlink', async () => {
    await expect(assertParentInsideVault(resolver({ '/v': '/real/v', '/v/Out': '/real/v/Out' }), '/v', '/v/Out')).resolves.toBeUndefined();
  });
  it('refuses a symlinked folder that leaves the vault', async () => {
    await expect(assertParentInsideVault(resolver({ '/v/Out': '/etc' }), '/v', '/v/Out')).rejects.toThrow(/outside the vault/);
    await expect(assertParentInsideVault(resolver({ '/v/Out': '/v-evil/x' }), '/v', '/v/Out')).rejects.toThrow(/outside/);
  });
});
