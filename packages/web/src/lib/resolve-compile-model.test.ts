import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { decrypt, encrypt } from './crypto';
import { userApiKeys, userModelPreferences } from './db/schema';

const LEGACY_VECTOR = '00112233445566778899aabbccddeeff:7b120d9127af946b7f7e72d787b12f397dd29a4fa8332d4a3e765ba36ea3128b';
const PLAINTEXT = 'sk-ant-test-0123456789';

const state = vi.hoisted(() => ({
  keyRows: [] as { id: string; provider: string; encryptedApiKey: string }[],
  updates: [] as Record<string, unknown>[],
}));

vi.mock('./db/client', () => ({
  db: {
    select: () => ({
      from: (table: unknown) => ({
        where: () => {
          const rows = table === userModelPreferences
            ? [{ preferredModel: 'claude-sonnet-4-6', preferredFastModel: null }]
            : table === userApiKeys ? state.keyRows : [];
          return Object.assign(Promise.resolve(rows), { limit: () => Promise.resolve(rows) });
        },
      }),
    }),
    update: () => ({
      set: (values: Record<string, unknown>) => ({
        where: () => {
          state.updates.push(values);
          return Promise.resolve();
        },
      }),
    }),
  },
}));

const { resolveCompileModel } = await import('./resolve-compile-model');

describe('resolveCompileModel API-key upgrade', () => {
  beforeEach(() => {
    vi.stubEnv('AUTH_SECRET', 'test-secret-for-vectors');
    vi.stubEnv('DATABASE_URL', 'postgres://unused');
    state.updates = [];
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('re-encrypts a legacy key to v2, saves it, and hands v2 to the job', async () => {
    state.keyRows = [{ id: 'k1', provider: 'anthropic', encryptedApiKey: LEGACY_VECTOR }];
    const result = await resolveCompileModel('user-1');

    expect(result.keySource).toBe('user');
    expect(result.apiKey?.startsWith('v2:')).toBe(true);
    expect(decrypt(result.apiKey!)).toBe(PLAINTEXT);
    expect(state.updates).toEqual([{ encryptedApiKey: result.apiKey }]);
  });

  it('leaves v2 keys untouched', async () => {
    const v2 = encrypt(PLAINTEXT);
    state.keyRows = [{ id: 'k1', provider: 'anthropic', encryptedApiKey: v2 }];
    const result = await resolveCompileModel('user-1');

    expect(result.apiKey).toBe(v2);
    expect(state.updates).toEqual([]);
  });

  it('passes the legacy key through if it cannot be re-encrypted', async () => {
    vi.stubEnv('AUTH_SECRET', 'wrong-secret');
    state.keyRows = [{ id: 'k1', provider: 'anthropic', encryptedApiKey: LEGACY_VECTOR }];
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const result = await resolveCompileModel('user-1');

    expect(result.apiKey).toBe(LEGACY_VECTOR);
    expect(state.updates).toEqual([]);
  });
});
