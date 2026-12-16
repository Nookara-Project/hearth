// Files the user attaches to a message. Each one is copied into Hearth's own folder first
// (userData/uploads/<thread>/), so the agent sees what was attached even if the original changes,
// and the window may preview it. Providers then get them in whatever form they understand.
import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const MAX_FILES = 10;
export const MAX_BYTES = 25 * 1024 * 1024;
const IMG = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
const TEXT_EXT = new Set(['.txt', '.md', '.markdown', '.json', '.jsonl', '.csv', '.tsv', '.log', '.xml', '.yml', '.yaml', '.toml', '.ini', '.cfg', '.conf', '.env.example',
  '.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.py', '.rb', '.go', '.rs', '.java', '.kt', '.c', '.h', '.cpp', '.hpp', '.cs', '.php', '.sh', '.ps1', '.bat', '.cmd',
  '.html', '.htm', '.css', '.scss', '.sql', '.gd', '.lua', '.swift', '.vue', '.svelte', '.diff', '.patch']);
const IMAGE_INLINE_MAX = 5 * 1024 * 1024;   // the API's limit per picture
const TEXT_INLINE_MAX = 200 * 1024;

export function kindOf(name) {
  const ext = path.extname(name).toLowerCase();
  if (IMG[ext]) return 'image';
  if (ext === '.pdf') return 'pdf';
  if (TEXT_EXT.has(ext)) return 'text';
  return 'file';
}
// The shown name keeps what the user had; the saved copy gets a plain one (Codex runs through cmd, so no shell characters).
const showName = (n) => String(n || 'file').replace(/[\x00-\x1f]/g, '').slice(-120) || 'file';
const diskName = (n) => { const ext = path.extname(n).toLowerCase().replace(/[^a-z0-9.]/g, ''); const base = path.basename(n, path.extname(n)).replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 60) || 'file'; return base + ext; };

// items: [{ path }] (picked, dropped) or [{ name, data: Uint8Array }] (pasted screenshots).
export async function stash(threadId, items) {
  if (!Array.isArray(items) || !items.length) return [];
  if (items.length > MAX_FILES) throw new Error(`At most ${MAX_FILES} files per message`);
  const dir = path.join(app.getPath('userData'), 'uploads', String(threadId).replace(/[^\w-]/g, ''));
  await fs.promises.mkdir(dir, { recursive: true });
  const out = [];
  for (const it of items) {
    let name, size, dest;
    if (it?.path) {
      const src = path.resolve(String(it.path));
      const st = await fs.promises.stat(src);
      if (!st.isFile()) throw new Error(path.basename(src) + ' is not a file');
      if (st.size > MAX_BYTES) throw new Error(path.basename(src) + ' is bigger than 25 MB');
      name = showName(path.basename(src)); size = st.size;
      dest = path.join(dir, crypto.randomUUID().slice(0, 8) + '-' + diskName(name));
      await fs.promises.copyFile(src, dest);
    } else if (it?.data) {
      const buf = Buffer.from(it.data);
      if (buf.length > MAX_BYTES) throw new Error('That pasted file is bigger than 25 MB');
      name = showName(it.name || 'pasted.png'); size = buf.length;
      dest = path.join(dir, crypto.randomUUID().slice(0, 8) + '-' + diskName(name));
      await fs.promises.writeFile(dest, buf);
    } else continue;
    out.push({ path: dest, name, size, kind: kindOf(dest) });
  }
  return out;
}

const read = (f) => fs.readFileSync(f.path);
const note = (files, how) => files.length ? `\n\n[Attached by the user${how ? ', ' + how : ''}:\n${files.map((f) => `- ${f.name} (${f.kind}, ${f.size} bytes): ${f.path}`).join('\n')}]` : '';
const textOf = (f) => { const b = read(f); return b.length > TEXT_INLINE_MAX ? null : b.toString('utf8'); };

// Claude Code: pictures go in as images, everything else as paths its own tools can read.
export function claudeCodeContent(text, files) {
  if (!files?.length) return text;
  const blocks = [];
  const pics = files.filter((f) => f.kind === 'image' && f.size <= IMAGE_INLINE_MAX);
  for (const f of pics) blocks.push({ type: 'image', source: { type: 'base64', media_type: IMG[path.extname(f.path).toLowerCase()], data: read(f).toString('base64') } });
  blocks.push({ type: 'text', text: (text || '(see the attached files)') + note(files, 'saved here; read them with your tools if you need to') });
  return blocks;
}

// Anthropic API: pictures, PDFs and text files inline; anything else is only named (its tools can't reach it).
export function anthropicContent(text, files) {
  if (!files?.length) return text;
  const blocks = [], named = [];
  for (const f of files) {
    if (f.kind === 'image' && f.size <= IMAGE_INLINE_MAX) blocks.push({ type: 'image', source: { type: 'base64', media_type: IMG[path.extname(f.path).toLowerCase()], data: read(f).toString('base64') } });
    else if (f.kind === 'pdf' && f.size <= 20 * 1024 * 1024) blocks.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: read(f).toString('base64') }, title: f.name });
    else if (f.kind === 'text' && textOf(f) != null) blocks.push({ type: 'text', text: `Attached file ${f.name}:\n\`\`\`\n${textOf(f)}\n\`\`\`` });
    else named.push(f);
  }
  blocks.push({ type: 'text', text: (text || '(see the attached files)') + (named.length ? `\n\n[The user also attached files that can't be shown to you here: ${named.map((f) => f.name).join(', ')}]` : '') });
  return blocks;
}

// OpenAI-style chat: pictures as data URLs, text files inline.
export function openaiContent(text, files) {
  if (!files?.length) return text;
  const parts = [], named = [];
  for (const f of files) {
    if (f.kind === 'image' && f.size <= IMAGE_INLINE_MAX) parts.push({ type: 'image_url', image_url: { url: `data:${IMG[path.extname(f.path).toLowerCase()]};base64,${read(f).toString('base64')}` } });
    else if (f.kind === 'text' && textOf(f) != null) parts.push({ type: 'text', text: `Attached file ${f.name}:\n\`\`\`\n${textOf(f)}\n\`\`\`` });
    else named.push(f);
  }
  parts.unshift({ type: 'text', text: (text || '(see the attached files)') + (named.length ? `\n\n[The user also attached files that can't be shown to you here: ${named.map((f) => f.name).join(', ')}]` : '') });
  return parts;
}

// Codex: pictures through --image, the rest as paths in the prompt.
export function codexInput(text, files) {
  const images = (files || []).filter((f) => f.kind === 'image').map((f) => f.path);
  return { text: (text || '(see the attached files)') + note(files || [], 'saved here; read them if you need to'), images };
}

// Is this path one of the files attached to this thread (inside its uploads folder)?
export function isUpload(threadId, p) {
  const dir = path.join(app.getPath('userData'), 'uploads', String(threadId).replace(/[^\w-]/g, '')) + path.sep;
  const want = path.resolve(String(p || ''));
  return want.toLowerCase().startsWith(dir.toLowerCase()) && !want.slice(dir.length).includes('..');
}
