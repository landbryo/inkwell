const WORD = /[\p{L}\p{N}][\p{L}\p{N}\p{M}]*(?:['’.,\-‐‑][\p{L}\p{N}][\p{L}\p{N}\p{M}]*)*/gu;

/** Counts the words in Google's plain-text copy of a doc. */
export function countWords(text: string): number {
  return withoutComments(text).match(WORD)?.length ?? 0;
}

/** Comments are listed after the text as "[a]…", each with a matching marker inside the text. */
function withoutComments(text: string): string {
  const start = text.search(/^\[a\]/m);
  if (start < 1 || !text.slice(0, start).includes('[a]')) return text;
  return text.slice(0, start).replace(/\[[a-z]{1,3}\]/g, '');
}
