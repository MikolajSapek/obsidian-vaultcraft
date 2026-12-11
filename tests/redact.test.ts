import { describe, expect, it } from 'vitest';
import { redactSecrets } from '../src/engine/redact';

describe('redactSecrets', () => {
  it('strips sk- style tokens, bearer values and key headers', () => {
    const text = 'bad key sk-ant-api03-ABCDEFGH12345678 and sk-proj_abcdefghijkl; Authorization: Bearer abc.def-123456 x-api-key: sekretvalue99 end';
    const out = redactSecrets(text, null);
    expect(out).not.toMatch(/ABCDEFGH|abcdefghijkl|abc\.def|sekretvalue/);
    expect(out).toContain('[redacted]');
  });
  it('strips the exact key too', () => {
    expect(redactSecrets('the key mykey-123456789 failed', 'mykey-123456789')).not.toContain('mykey-123456789');
  });
  it('strips NAME_API_KEY=value assignments and gsk_, AIza, xai- tokens', () => {
    const out = redactSecrets('GROQ_API_KEY=abc123 MY_TOKEN: zzz999 CLIENT_SECRET="qq11" gsk_ABCDEFGHIJ12 xai-ABCDEFGHIJ12 AIzaSyA1234567890123456789012', null);
    expect(out).not.toMatch(/abc123|zzz999|qq11|ABCDEFGHIJ12|AIzaSy/);
    expect(out).toContain('GROQ_API_KEY=[redacted]');
  });
  it('truncates long provider detail', () => {
    expect(redactSecrets('x'.repeat(2000), null, 300).length).toBeLessThanOrEqual(301);
  });
  it('leaves normal text alone', () => {
    expect(redactSecrets('Rate limit hit, wait a minute', null)).toBe('Rate limit hit, wait a minute');
  });
});
