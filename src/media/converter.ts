import path from 'node:path';
import { fileTypeFromBuffer } from 'file-type';
import sharp from 'sharp';
import { MAX_IMAGE_DIM, MAX_TEXT_LINES } from '../config/constants.js';

// Keep libvips memory low on constrained containers (e.g. Wispbyte 512 MB RAM)
sharp.cache(false);
sharp.concurrency(1);

export const TEXT_EXTENSIONS = new Set([
  '.txt', '.log', '.ini', '.cfg', '.conf', '.properties', '.md', '.rst',
  '.json', '.csv', '.tsv', '.xml', '.yaml', '.yml', '.toml',
  '.html', '.htm', '.css', '.scss',
  '.py', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx',
  '.java', '.kt', '.c', '.h', '.cpp', '.hpp', '.cs', '.go', '.rs', '.php',
  '.rb', '.swift', '.dart', '.lua', '.sql', '.sh', '.bash', '.ps1', '.bat',
]);

export const AUDIO_EXTENSIONS = new Set([
  '.mp3', '.wav', '.m4a', '.ogg', '.opus', '.flac', '.aac', '.webm',
]);

export const IMAGE_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp',
]);

const EXT_TO_LANG: Record<string, string> = {
  py: 'python',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  ts: 'typescript',
  tsx: 'tsx',
  jsx: 'jsx',
  json: 'json',
  yml: 'yaml',
  yaml: 'yaml',
  md: 'markdown',
  sh: 'bash',
  bash: 'bash',
  ps1: 'powershell',
  sql: 'sql',
  html: 'html',
  css: 'css',
  cpp: 'cpp',
  cs: 'csharp',
  rs: 'rust',
  go: 'go',
  java: 'java',
  txt: 'text',
};

export const SUPPORTED_MEDIA_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'video/mp4',
  'video/mpeg',
  'video/quicktime',
  'video/webm',
  'audio/aac',
  'audio/flac',
  'audio/mp3',
  'audio/mpeg',
  'audio/opus',
  'audio/ogg',
  'audio/wav',
  'audio/webm',
  'text/plain',
  'application/pdf',
]);

function isLikelyUtf8Text(buf: Buffer): boolean {
  const sample = buf.subarray(0, Math.min(buf.length, 4096));
  if (sample.length === 0) return false;
  for (const byte of sample) {
    if (byte === 0) return false;
  }
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(sample);
    return true;
  } catch {
    return false;
  }
}

export async function detectMime(
  buffer: Buffer,
  filename: string,
  headerMime?: string | null,
): Promise<string> {
  const ext = path.extname(filename).toLowerCase();
  let detected: string | undefined;

  try {
    const ft = await fileTypeFromBuffer(buffer);
    detected = ft?.mime;
  } catch {
    detected = undefined;
  }

  let mime = (detected ?? headerMime ?? '').toLowerCase().split(';')[0]?.trim() ?? '';

  // Audio container misidentified as video (e.g. .m4a / .ogg / .webm voice message)
  if (AUDIO_EXTENSIONS.has(ext) && mime.startsWith('video/')) {
    if (ext === '.ogg' || ext === '.opus') return 'audio/ogg';
    if (ext === '.webm') return 'audio/webm';
    return 'audio/mp4';
  }

  if (!mime || mime === 'application/octet-stream') {
    if (TEXT_EXTENSIONS.has(ext) || isLikelyUtf8Text(buffer)) {
      return 'text/plain';
    }
    if (ext === '.pdf') return 'application/pdf';
    if (ext === '.png') return 'image/png';
    if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
    if (ext === '.webp') return 'image/webp';
    if (ext === '.gif') return 'image/gif';
    if (ext === '.mp3') return 'audio/mpeg';
    if (ext === '.wav') return 'audio/wav';
    if (ext === '.ogg' || ext === '.opus') return 'audio/ogg';
    if (ext === '.mp4') return 'video/mp4';
  }

  return mime || 'application/octet-stream';
}

export function normalizeMime(mime: string, filename: string): string | null {
  const lower = mime.toLowerCase().split(';')[0]?.trim() ?? '';
  const ext = path.extname(filename).toLowerCase();

  if (SUPPORTED_MEDIA_MIMES.has(lower)) {
    return lower;
  }
  if (lower.startsWith('image/')) {
    if (lower.includes('jpeg') || lower.includes('jpg')) return 'image/jpeg';
    if (lower.includes('png')) return 'image/png';
    if (lower.includes('gif')) return 'image/gif'; // Converted to PNG before sending to AI vision model
    if (lower.includes('webp')) return 'image/webp';
    return 'image/png';
  }
  if (lower.startsWith('video/')) {
    if (lower.includes('mp4') || lower.includes('quicktime')) return 'video/mp4';
    if (lower.includes('webm')) return 'video/webm';
    if (lower.includes('mpeg')) return 'video/mpeg';
  }
  if (lower.startsWith('audio/')) {
    if (lower.includes('mp3') || lower.includes('mpeg')) return 'audio/mpeg';
    if (lower.includes('wav')) return 'audio/wav';
    if (lower.includes('ogg')) return 'audio/ogg';
    if (lower.includes('opus')) return 'audio/opus';
    if (lower.includes('flac')) return 'audio/flac';
    if (lower.includes('aac')) return 'audio/aac';
    if (lower.includes('webm')) return 'audio/webm';
    if (lower.includes('mp4') || lower.includes('m4a')) return 'audio/aac';
  }
  if (
    lower.startsWith('text/') ||
    lower.includes('json') ||
    lower.includes('xml') ||
    lower.includes('yaml') ||
    TEXT_EXTENSIONS.has(ext)
  ) {
    return 'text/plain';
  }
  if (lower.includes('pdf') || ext === '.pdf') {
    return 'application/pdf';
  }
  return null;
}

export async function convertImageForVision(
  buffer: Buffer,
  mime: string,
): Promise<{ buffer: Buffer; mime: 'image/png' | 'image/jpeg' | 'image/webp' }> {
  const isGif = mime === 'image/gif';
  const instance = sharp(buffer, { animated: false, failOn: 'none' });
  const metadata = await instance.metadata();

  const needsResize =
    (metadata.width ?? 0) > MAX_IMAGE_DIM || (metadata.height ?? 0) > MAX_IMAGE_DIM;

  let pipeline = instance;
  if (needsResize) {
    pipeline = pipeline.resize(MAX_IMAGE_DIM, MAX_IMAGE_DIM, {
      fit: 'inside',
      withoutEnlargement: true,
    });
  }

  if (isGif || mime === 'image/png' || (!mime.includes('jpeg') && !mime.includes('webp'))) {
    const out = await pipeline.png({ compressionLevel: 8 }).toBuffer();
    return { buffer: out, mime: 'image/png' };
  }
  if (mime === 'image/webp') {
    if (!needsResize) return { buffer, mime: 'image/webp' };
    const out = await pipeline.webp({ quality: 88 }).toBuffer();
    return { buffer: out, mime: 'image/webp' };
  }

  if (!needsResize && mime === 'image/jpeg') {
    return { buffer, mime: 'image/jpeg' };
  }
  const out = await pipeline.jpeg({ quality: 88 }).toBuffer();
  return { buffer: out, mime: 'image/jpeg' };
}

export function formatTextAttachment(buffer: Buffer, filename: string): string {
  const ext = path.extname(filename).toLowerCase().replace(/^\./, '');
  const lang = EXT_TO_LANG[ext] ?? ext;
  const decoded = buffer.toString('utf8');
  const lines = decoded.split(/\r?\n/);

  let truncated = false;
  let content = decoded;
  if (lines.length > MAX_TEXT_LINES) {
    truncated = true;
    content = lines.slice(0, MAX_TEXT_LINES).join('\n');
  }

  let wrapped = `\`\`\`${lang}\n${content}\n\`\`\``;
  if (truncated) {
    wrapped += `\n[Tệp đã được rút gọn — hiển thị ${MAX_TEXT_LINES}/${lines.length} dòng đầu tiên.]`;
  }
  return wrapped;
}
