// Pure text helpers for the progress card. No DOM, no obsidian.

const FRONTMATTER = /^---\s*\n[\s\S]*?\n---\s*(\n|$)/;
const FOOTER = /phase\s+\d+\s*\/\s*\d+/i;
const SENTENCE_END = /^(.+?[.!?])(\s|$)/;
const clamp = (text: string, max: number): string => {
  if (text.length <= max) return text;
  const cut = text.slice(0, Math.max(max - 3, 0));
  const space = cut.lastIndexOf(' ');
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}...`;
};

function plain(line: string): string {
  return line
    .replace(/!\[\[[^\]]*\]\]/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, '$2')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|\*|_|`|==|~~)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** First prose sentence of a note: skips frontmatter, headings, callout markers, embeds, code, tables. */
export function firstSentence(markdown: string, max = 160): string {
  const lines = markdown.replace(FRONTMATTER, '').split('\n');
  const parts: string[] = [];
  let fence = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (line.startsWith('```') || line.startsWith('~~~')) { fence = !fence; continue; }
    if (fence) continue;
    const body = line.replace(/^(>\s*)+/, '').replace(/^([-*+]|\d+[.)])\s+/, '').trim();
    const skip = body === '' || /^#{1,6}\s/.test(body) || /^\[!.*\]/.test(body) || body.startsWith('|') || /^(-{3,}|\*{3,}|_{3,})$/.test(body);
    if (skip) {
      if (parts.length > 0 && body === '') break;
      continue;
    }
    const text = plain(body);
    if (text !== '') parts.push(text);
    if (SENTENCE_END.test(parts.join(' '))) break;
  }
  const joined = parts.join(' ');
  if (joined === '') return '';
  return clamp(SENTENCE_END.exec(joined)?.[1] ?? joined, max);
}

/** The last `max` characters, marked with a leading ellipsis when cut. */
export function tailText(text: string, max: number): string {
  return text.length <= max ? text : `...${text.slice(text.length - max)}`;
}

/** A model message as one calm line: no phase footer rules, whitespace collapsed. */
export function saidText(text: string): string {
  return text.split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '' && !(FOOTER.test(l) && l.includes('vaultcraft')))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}
