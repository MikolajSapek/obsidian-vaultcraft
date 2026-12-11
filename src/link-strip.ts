// Pure text helper: the engine may link to its hidden progress file, which is deleted after a run.
const LINK = /\[\[\s*\.vault-progress(?:\.md)?(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]/g;
/** A line left holding nothing but list, quote or table punctuation. */
const EMPTY_LEFTOVER = /^[\s>*+\-|:]*$/;

export function stripHiddenLinks(text: string): string {
  if (!text.includes('.vault-progress')) return text;
  return text
    .split('\n')
    .flatMap((line) => {
      if (!LINK.test(line)) { LINK.lastIndex = 0; return [line]; }
      LINK.lastIndex = 0;
      const next = line.replace(LINK, (_m, alias: string | undefined) => alias ?? '');
      return EMPTY_LEFTOVER.test(next) ? [] : [next];
    })
    .join('\n');
}
