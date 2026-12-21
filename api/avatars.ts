import type { IncomingMessage, ServerResponse } from 'http';
import fs from 'fs';
import path from 'path';

export interface VercelRequest extends IncomingMessage {
  query: Record<string, string | string[]>;
  method?: string;
  headers: Record<string, string | undefined>;
}

export interface VercelResponse extends ServerResponse {
  status: (statusCode: number) => VercelResponse;
  json: (data: any) => void;
  setHeader: (name: string, value: string) => this;
}

const FALLBACK_KEYS = [
  'ch_1', 'ch_2', 'ch_3', 'ch_4', 'ch_5', 'ch_6', 'ch_7', 'ch_8',
  'ch_9', 'ch_10', 'ch_11', 'ch_12', 'ch_13', 'ch_14', 'ch_15', 'ch_16',
  'ch_17', 'ch_18', 'ch_19', 'ch_20', 'ch_21', 'ch_22', 'ch_23', 'ch_24',
  'ch_25', 'ch_27', 'ch_28', 'ch_29', 'ch_30', 'ch_31', 'ch_32', 'ch_33',
  'ch_34', 'ch_35', 'ch_36', 'ch_37', 'ch_38', 'ch_39', 'ch_40', 'ch_41',
  'ch_42', 'ch_43', 'ch_44', 'ch_45', 'ch_46', 'ch_47', 'ch_48',
];

function extractNum(name: string): number {
  const m = name.match(/(\d+)/);
  return m ? parseInt(m[1], 10) : 9999;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  // CORS Headers
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  // Short edge cache (5 min) so newly uploaded avatars appear quickly in app
  res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=3600');

  try {
    let characters: Array<{ key: string; name: string; url: string; preview: string }> = [];

    // 1. Dynamically scan public/avatars directory if available
    const avatarsDir = path.join(process.cwd(), 'public', 'avatars');
    if (fs.existsSync(avatarsDir)) {
      const files = fs
        .readdirSync(avatarsDir)
        .filter((f) => /\.(png|webp|jpe?g)$/i.test(f))
        .sort((a, b) => extractNum(a) - extractNum(b));

      characters = files.map((file) => {
        const key = file.replace(/\.(png|webp|jpe?g)$/i, '');
        const num = extractNum(key);
        return {
          key,
          name: `Character ${num !== 9999 ? num : key}`,
          url: `https://reelcounter.vercel.app/avatars/${file}`,
          preview: `/avatars/${file}`,
        };
      });
    }

    // 2. Fallback to public/avatars.json if directory scan wasn't available
    if (characters.length === 0) {
      const jsonPath = path.join(process.cwd(), 'public', 'avatars.json');
      if (fs.existsSync(jsonPath)) {
        const parsed = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
        if (Array.isArray(parsed?.characters)) {
          characters = parsed.characters;
        }
      }
    }

    // 3. Final hardcoded fallback
    if (characters.length === 0) {
      characters = FALLBACK_KEYS.map((key) => {
        const num = extractNum(key);
        return {
          key,
          name: `Character ${num}`,
          url: `https://reelcounter.vercel.app/avatars/${key}.png`,
          preview: `/avatars/${key}.png`,
        };
      });
    }

    return res.status(200).json({
      version: 2,
      total: characters.length,
      characters,
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: err?.message || 'Failed to fetch avatars list',
      characters: [],
    });
  }
}
