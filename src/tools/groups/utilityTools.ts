import { z } from 'zod';
import { getClearCheckpoint } from '../../memory/channelConfig.js';
import type { ToolRegistry } from '../registry.js';

const weatherSchema = z.object({
  location: z.string().min(1).max(120),
});

const youtubeSchema = z.object({
  url: z.string().url().max(500),
});

const summarizeSchema = z.object({
  limit: z.number().int().min(10).max(80).default(40),
});

const WEATHER_CODES: Record<number, string> = {
  0: 'Trời quang',
  1: 'Ít mây',
  2: 'Có mây rải rác',
  3: 'Nhiều mây',
  45: 'Sương mù',
  48: 'Sương mù dày',
  51: 'Mưa phùn nhẹ',
  53: 'Mưa phùn vừa',
  61: 'Mưa nhẹ',
  63: 'Mưa vừa',
  65: 'Mưa to',
  80: 'Mưa rào nhẹ',
  81: 'Mưa rào vừa',
  82: 'Mưa rào lớn',
  95: 'Dông bão',
};

export function registerUtilityTools(registry: ToolRegistry): void {
  registry.register({
    name: 'get_weather',
    description: 'Xem thời tiết hiện tại và dự báo ngắn hạn tại một địa điểm (Open-Meteo).',
    group: 'utility',
    schema: weatherSchema,
    parameters: {
      type: 'object',
      properties: {
        location: { type: 'string', description: 'Tên thành phố / địa điểm (vd: Hanoi, Tokyo)' },
      },
      required: ['location'],
    },
    execute: async (args) => {
      const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(args.location)}&count=1&language=vi&format=json`;
      const geoResp = await fetch(geoUrl, { signal: AbortSignal.timeout(8000) });
      if (!geoResp.ok) {
        return JSON.stringify({ error: `Geocoding HTTP ${geoResp.status}` });
      }
      const geoData = (await geoResp.json()) as {
        results?: Array<{
          name: string;
          country?: string;
          latitude: number;
          longitude: number;
          timezone?: string;
        }>;
      };
      const place = geoData.results?.[0];
      if (!place) {
        return JSON.stringify({ error: `Không tìm thấy địa điểm '${args.location}'.` });
      }

      const wxUrl = `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=2`;
      const wxResp = await fetch(wxUrl, { signal: AbortSignal.timeout(8000) });
      if (!wxResp.ok) {
        return JSON.stringify({ error: `Weather HTTP ${wxResp.status}` });
      }
      const wx = (await wxResp.json()) as {
        current?: {
          temperature_2m: number;
          relative_humidity_2m: number;
          apparent_temperature: number;
          weather_code: number;
          wind_speed_10m: number;
        };
        daily?: {
          time: string[];
          temperature_2m_max: number[];
          temperature_2m_min: number[];
          precipitation_probability_max: number[];
        };
      };

      return JSON.stringify({
        location: `${place.name}${place.country ? `, ${place.country}` : ''}`,
        current: wx.current
          ? {
              tempC: wx.current.temperature_2m,
              feelsLikeC: wx.current.apparent_temperature,
              humidityPct: wx.current.relative_humidity_2m,
              windKmh: wx.current.wind_speed_10m,
              condition: WEATHER_CODES[wx.current.weather_code] ?? `Code ${wx.current.weather_code}`,
            }
          : null,
        daily: wx.daily,
      });
    },
  });

  registry.register({
    name: 'youtube_info',
    description: 'Lấy tiêu đề, tác giả và ảnh thumbnail của video YouTube qua oEmbed.',
    group: 'utility',
    schema: youtubeSchema,
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Link video YouTube' },
      },
      required: ['url'],
    },
    execute: async (args) => {
      let parsed: URL;
      try {
        parsed = new URL(args.url);
      } catch {
        return JSON.stringify({ error: 'URL không hợp lệ.' });
      }
      const host = parsed.hostname.toLowerCase();
      if (!host.includes('youtube.com') && !host.includes('youtu.be')) {
        return JSON.stringify({ error: 'Không phải liên kết YouTube.' });
      }

      const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(parsed.toString())}&format=json`;
      const resp = await fetch(oembedUrl, { signal: AbortSignal.timeout(8000) });
      if (!resp.ok) {
        return JSON.stringify({ error: `YouTube oEmbed HTTP ${resp.status}` });
      }
      const data = (await resp.json()) as {
        title?: string;
        author_name?: string;
        author_url?: string;
        thumbnail_url?: string;
      };
      return JSON.stringify(data);
    },
  });

  registry.register({
    name: 'summarize_channel',
    description: 'Lấy các tin nhắn gần đây trong kênh để tổng hợp và tóm tắt cuộc trò chuyện.',
    group: 'utility',
    schema: summarizeSchema,
    parameters: {
      type: 'object',
      properties: {
        limit: { type: 'integer', description: 'Số tin nhắn cần lấy (10-80)' },
      },
    },
    execute: async (args, ctx) => {
      const msg = ctx.message;
      if (!msg) return JSON.stringify({ error: 'Không có ngữ cảnh kênh.' });
      const checkpoint = getClearCheckpoint(ctx.channelId);
      const fetched = await msg.channel.messages.fetch({ limit: args.limit });
      const lines = Array.from(fetched.values())
        .filter((m) => m.createdTimestamp > checkpoint.clearBeforeTs)
        .sort((a, b) => a.createdTimestamp - b.createdTimestamp)
        .map((m) => {
          const author = m.member?.displayName ?? m.author.displayName ?? m.author.username;
          const body = m.content || (m.attachments.size > 0 ? `[${m.attachments.size} file đính kèm]` : '');
          return `${author}: ${body.slice(0, 300)}`;
        })
        .filter(Boolean);
      return JSON.stringify({ count: lines.length, transcript: lines.join('\n') });
    },
  });
}
