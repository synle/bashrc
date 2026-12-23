/**
 * Removes presentation markup used in repository guidance assertions.
 * This is a text normalizer, not a CommonMark parser or HTML sanitizer.
 * @param {string} markdown Markdown source.
 * @returns {string} Plain text with literal code and line breaks retained.
 */
export function stripMarkdown(markdown) {
  /** @type {string[]} Literal spans masked while normalizing prose. */
  const literals = [];
  /** Matches fenced code, inline code, HTML comments, and the mask delimiter itself. */
  const spans = /^ {0,3}(`{3,}|~{3,})[^\n]*\n([\s\S]*?)^ {0,3}\1[\t ]*$|(?<!`)(`+)(?!`)([^\n]+?)(?<!`)\3(?!`)|<!--[\s\S]*?-->|\x00/gm;
  return markdown
    .replace(/\r\n/g, "\n")
    .replace(spans, (match, fence, block, ticks, code) => {
      if (match.startsWith("<!--")) return "";
      return `\x00${literals.push(block?.replace(/\n$/, "") ?? code ?? match) - 1}\x00`;
    })
    .replace(/^ {0,3}(?:-{3,}|\*{3,}|_{3,}|\[[^\]\n]+\]:[^\n]*)[\t ]*$/gm, "")
    .replace(/^ {0,3}(?:#{1,6}[\t ]+|(?:>[\t ]*)+|(?:[-*+]|\d+[.)])[\t ]+(?:\[[ xX]\][\t ]+)?)/gm, "")
    .replace(/!?\[([^\]\n]*)\](?:\([^\n)]*\)|\[[^\]\n]*\])/g, "$1")
    .replace(/(?<!\w)(__?)(?=\S)([^\n]+?)(?<=\S)\1(?!\w)/g, "$2")
    .replace(/(?<!\*)(\*{1,3})(?=\S)([^\n]+?)(?<=\S)\1(?!\*)/g, "$2")
    .replace(/~~(?=\S)([^\n]+?)(?<=\S)~~/g, "$1")
    .replace(/\x00(\d+)\x00/g, (_, index) => literals[index])
    .trim();
}
