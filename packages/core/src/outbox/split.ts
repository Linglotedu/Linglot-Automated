/** Splits text for sending: on line boundaries, never inside a line unless that line alone is longer than `max`. */
export function splitText(text: string, max = 1800): string[] {
  if (text.length <= max) return [text];
  const parts: string[] = [];
  let current = "";
  const flush = (): void => {
    if (current !== "") parts.push(current);
    current = "";
  };
  for (const line of text.split("\n")) {
    if (line.length > max) {
      flush();
      for (let i = 0; i < line.length; i += max) {
        const chunk = line.slice(i, i + max);
        if (i + max < line.length) parts.push(chunk);
        else current = chunk;
      }
      continue;
    }
    if (current === "") current = line;
    else if (current.length + 1 + line.length <= max) current += "\n" + line;
    else {
      flush();
      current = line;
    }
  }
  flush();
  return parts;
}
