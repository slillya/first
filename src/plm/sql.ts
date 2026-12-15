// Schema-script helpers. Pure: safe in the browser and in a Worker.

/**
 * Split a SQL script into statements. Unlike a plain split on ";", this keeps CREATE TRIGGER ... BEGIN ... END
 * bodies whole, skips "--" comments, and ignores semicolons inside quoted strings.
 */
export function splitSql(script: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quote: string | null = null;
  let depth = 0; // BEGIN ... END nesting inside a trigger
  let i = 0;
  const flushWord = () => {
    const m = /([A-Za-z_]+)$/.exec(cur);
    return m ? m[1].toUpperCase() : "";
  };
  while (i < script.length) {
    const ch = script[i];
    if (quote) {
      cur += ch;
      if (ch === quote) quote = null;
      i++;
      continue;
    }
    if (ch === "-" && script[i + 1] === "-") {
      while (i < script.length && script[i] !== "\n") i++;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      cur += ch;
      i++;
      continue;
    }
    if (!/[A-Za-z_]/.test(ch) && /[A-Za-z_]/.test(cur[cur.length - 1] ?? "")) {
      const w = flushWord();
      if (w === "BEGIN" && /\bCREATE\s+TRIGGER\b/i.test(cur)) depth++;
      else if (w === "END" && depth > 0) depth--;
    }
    if (ch === ";" && depth === 0) {
      if (cur.trim()) out.push(cur.trim());
      cur = "";
      i++;
      continue;
    }
    cur += ch;
    i++;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
