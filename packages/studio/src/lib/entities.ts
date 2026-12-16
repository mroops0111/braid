/**
 * A heading as the reader should see it, with any HTML entity the writer left in it turned back into its character.
 * Writers sometimes escape a title twice, so `&amp;` survives the markdown pass and would show literally.
 * DOMParser builds an inert document, so nothing in the text runs.
 */
export function decodeEntities(text: string): string {
  if (!text.includes('&'))
    return text
  return new DOMParser().parseFromString(text, 'text/html').documentElement.textContent ?? text
}
