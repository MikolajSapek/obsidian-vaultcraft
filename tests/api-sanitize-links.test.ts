import { describe, expect, it } from 'vitest';
import { sanitizeNote } from '../src/engine/api/tools';

const md = (t: string): string => sanitizeNote(t, 'md').text;

describe('style attributes', () => {
  it('drops style values that load a resource', () => {
    for (const style of ['background:url(http://x/a.png)', 'background:URL( "//x/a" )', 'background:image-set("http://x" 1x)', '@import "http://x"', 'b\\75rl(http://x)']) {
      const out = md(`<div style="${style}">hi</div>`);
      expect(out, style).not.toMatch(/url|image-set|@import|\\75/i);
      expect(out).toContain('hi');
    }
    expect(md(`<span style='background:url(//x)'>a</span>`)).not.toMatch(/url/i);
  });
  it('keeps a harmless style', () => {
    expect(md('<span style="color:red">a</span>')).toBe('<span style="color:red">a</span>');
  });
});

describe('dangerous link schemes', () => {
  it('rewrites markdown links', () => {
    for (const bad of ['javascript:alert(1)', ' JavaScript:alert(1)', 'data:text/html;base64,AAAA', 'vbscript:x', 'java\tscript:alert(1)', '<javascript:alert(1)>']) {
      const out = md(`[click](${bad})`);
      expect(out, bad).not.toMatch(/script:|data:|java/i);
      expect(out).toContain('click');
    }
  });
  it('rewrites reference definitions and autolinks', () => {
    expect(md('[x]: javascript:alert(1)')).not.toMatch(/javascript/i);
    expect(md('see <javascript:alert(1)>')).not.toMatch(/javascript/i);
  });
  it('rewrites HTML href and src values', () => {
    for (const bad of ['javascript:alert(1)', 'data:text/html,x', '&#106;avascript:alert(1)', '&#106avascript:alert(1)', '&#x6A;avascript:alert(1)', 'jav&#x61;script:alert(1)', 'vbscript:x']) {
      expect(md(`<a href="${bad}">t</a>`), bad).not.toMatch(/script:|data:|&#106/i);
    }
  });
  it('keeps normal links', () => {
    const t = '[a](https://example.com/x) [b](Note.md) [[Link]] [c](#h) [d](mailto:a@b.co)';
    expect(md(t)).toBe(t);
  });
});

describe('canvas', () => {
  it('removes a remote group background and sanitises edge and group labels', () => {
    const doc = { nodes: [{ id: 'g', type: 'group', label: '<script>x', background: 'https://x/a.png' }, { id: 'l', type: 'group', background: 'img/a.png' }],
      edges: [{ id: 'e', fromNode: 'g', toNode: 'l', label: '<img src=x> [t](javascript:1)' }] };
    const out = JSON.parse(sanitizeNote(JSON.stringify(doc), 'canvas').text) as typeof doc & { nodes: { background?: string; label?: string }[]; edges: { label: string }[] };
    expect(out.nodes[0]?.background).toBeUndefined();
    expect(out.nodes[0]?.label).not.toContain('<script');
    expect(out.nodes[1]?.background).toBe('img/a.png');
    expect(out.edges[0]?.label).not.toMatch(/<img|javascript/i);
  });
});
