/** Reads a table's code from what someone typed or pasted, which may be the whole link. */
export function tableCode(text: string | undefined): string | null {
  const code = (/\/t\/([a-z0-9]+)(?:[?#]|$)/i.exec(text ?? '')?.[1] ?? text ?? '').replace(/[\s-]/g, '').toUpperCase();
  return /^[A-Z0-9]{6}$/.test(code) ? code : null;
}

/** Where to go after signing in: the table someone was invited to, or the front page. */
export function tablePath(text: string | undefined): string {
  const code = tableCode(text);
  return code ? `/t/${code}` : '/';
}

/** The same page, remembering which table someone was invited to. */
export function withTable(path: string, text: string | undefined): string {
  const code = tableCode(text);
  return code ? `${path}?table=${code}` : path;
}
