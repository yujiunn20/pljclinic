export function preserveEditableHtmlLines(value) {
  const html = String(value ?? "");
  if (!/[\r\n]/.test(html)) return html;
  // This is display formatting for existing HTML content, not an HTML sanitizer.
  // Keep structural rich text (paragraphs, lists, tables, etc.) exactly as saved.
  const parts = html.split(/(<!--[\s\S]*?-->|<\/?[a-z](?:[^"'<>]|"[^"]*"|'[^']*')*>)/gi);
  const inlineTags = /^(?:a|abbr|b|br|em|i|small|span|strong|sub|sup|u|s|del|mark|img|code|wbr)$/i;
  for (let i = 1; i < parts.length; i += 2) {
    const name = parts[i].match(/^<\/?([a-z][\w-]*)\b/i)?.[1];
    if (!name || !inlineTags.test(name)) return html;
  }
  // Convert newlines only in text, not in tag attributes. An existing <br>
  // followed or preceded by a source newline should not add a second break.
  return parts.map((part, i) => {
    if (i % 2) return part;
    let text = part;
    if (/^<br\b/i.test(parts[i - 1] || "")) text = text.replace(/^\r\n|^\r|^\n/, "");
    if (/^<br\b/i.test(parts[i + 1] || "")) text = text.replace(/(?:\r\n|\r|\n)$/, "");
    return text.replace(/\r\n|\r|\n/g, "<br>");
  }).join("");
}
