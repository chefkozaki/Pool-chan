import { lookup } from 'node:dns/promises';
import net from 'node:net';

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let num = 0;
  for (const part of parts) {
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    num = (num << 8) + n;
  }
  return num >>> 0;
}

export function isPrivateOrBlockedIp(ip: string): boolean {
  const normalized = ip.toLowerCase();

  // Handle IPv4-mapped IPv6 like ::ffff:127.0.0.1
  if (normalized.startsWith('::ffff:')) {
    return isPrivateOrBlockedIp(normalized.slice(7));
  }

  const version = net.isIP(normalized);
  if (version === 4) {
    const val = ipv4ToInt(normalized);
    if (val === null) return true;

    const first = (val >>> 24) & 0xff;
    const second = (val >>> 16) & 0xff;

    // 0.0.0.0/8, 10.0.0.0/8, 127.0.0.0/8
    if (first === 0 || first === 10 || first === 127) return true;
    // 100.64.0.0/10 (CGNAT)
    if (first === 100 && second >= 64 && second <= 127) return true;
    // 169.254.0.0/16 (link-local & cloud metadata)
    if (first === 169 && second === 254) return true;
    // 172.16.0.0/12
    if (first === 172 && second >= 16 && second <= 31) return true;
    // 192.168.0.0/16
    if (first === 192 && second === 168) return true;
    // Multicast & reserved >= 224.0.0.0
    if (first >= 224) return true;
    return false;
  }

  if (version === 6) {
    if (normalized === '::' || normalized === '::1') return true;
    // ULA fc00::/7 (fc.. or fd..)
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true;
    // Link-local fe80::/10
    if (/^fe[89ab]/.test(normalized)) return true;
    // Multicast ff00::/8
    if (normalized.startsWith('ff')) return true;
    return false;
  }

  return true;
}

export interface SafeUrlOptions {
  skipDnsLookup?: boolean;
}

export async function assertSafePublicUrl(
  rawUrl: string,
  options: SafeUrlOptions = {},
): Promise<URL> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error('URL không hợp lệ.');
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`Giao thức không được phép: ${url.protocol}`);
  }

  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) {
    throw new Error('Không được phép truy cập địa chỉ nội bộ.');
  }

  if (net.isIP(host)) {
    if (isPrivateOrBlockedIp(host)) {
      throw new Error('Không được phép truy cập IP nội bộ hoặc riêng tư.');
    }
    return url;
  }

  if (!options.skipDnsLookup) {
    const records = await lookup(host, { all: true });
    if (records.length === 0) {
      throw new Error('Không thể phân giải tên miền.');
    }
    for (const rec of records) {
      if (isPrivateOrBlockedIp(rec.address)) {
        throw new Error('Tên miền trỏ tới địa chỉ IP nội bộ.');
      }
    }
  }

  return url;
}
