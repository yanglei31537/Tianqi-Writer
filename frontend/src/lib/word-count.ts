const HTML_TAG_PATTERN = /<[^>]*>/g
const HTML_ENTITY_PATTERN = /&[#a-zA-Z0-9]+;/g
const CJK_CHARACTER_PATTERN =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu
const WORD_PATTERN = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu

/**
 * Count CJK characters and whitespace-delimited words in editor HTML.
 * Mirrors the server-side count so the live status bar matches persistence.
 */
export function countWordsInHtml(html: string): number {
  const text = html.replace(HTML_TAG_PATTERN, " ").replace(HTML_ENTITY_PATTERN, " ").trim()

  if (text.length === 0) {
    return 0
  }

  const cjkCharacters = text.match(CJK_CHARACTER_PATTERN)?.length ?? 0
  const nonCjkText = text.replace(CJK_CHARACTER_PATTERN, " ")
  const words = nonCjkText.match(WORD_PATTERN)?.length ?? 0

  return cjkCharacters + words
}
