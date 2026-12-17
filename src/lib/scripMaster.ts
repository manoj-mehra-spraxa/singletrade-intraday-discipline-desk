import fs from 'node:fs';
import path from 'node:path';
import { normalizeEquitySymbol } from './botEngine.ts';
import { getTodayIstDateString } from './tradingRules.ts';

export const SCRIP_MASTER_URL =
  'https://margincalculator.angelbroking.com/OpenAPI_File/files/OpenAPIScripMaster.json';

interface ScripMasterRow {
  token?: string;
  symbol?: string;
  exch_seg?: string;
}

export interface ScripMasterResult {
  tokens: Record<string, string>;
  missing: string[];
  updatedDate: string;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const SCRIP_CACHE_PATH = path.join(DATA_DIR, 'scripmaster.json');

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function isCacheFreshToday(todayIst: string): boolean {
  if (!fs.existsSync(SCRIP_CACHE_PATH)) return false;
  try {
    const stat = fs.statSync(SCRIP_CACHE_PATH);
    if (stat.size < 1000) return false;
    const mtimeIst = getTodayIstDateString(stat.mtime);
    return mtimeIst === todayIst;
  } catch {
    return false;
  }
}

export function getCachedScripMasterDate(): string | null {
  if (!fs.existsSync(SCRIP_CACHE_PATH)) return null;
  try {
    const stat = fs.statSync(SCRIP_CACHE_PATH);
    if (stat.size < 1000) return null;
    return getTodayIstDateString(stat.mtime);
  } catch {
    return null;
  }
}

/**
 * Resolves NSE equity symbols (e.g. RELIANCE or RELIANCE-EQ) to SmartAPI tokens
 * using Angel One's public OpenAPIScripMaster.json, cached daily in data/scripmaster.json.
 */
export async function resolveWatchlistTokens(
  symbols: string[],
  forceRefresh = false
): Promise<ScripMasterResult> {
  ensureDataDir();
  const todayIst = getTodayIstDateString();

  if (forceRefresh || !isCacheFreshToday(todayIst)) {
    const res = await fetch(SCRIP_MASTER_URL, {
      signal: AbortSignal.timeout(45000),
    });
    if (!res.ok) {
      throw new Error(`Failed to fetch Angel One Scrip Master (${res.status}).`);
    }
    const text = await res.text();
    if (!text.trim().startsWith('[')) {
      throw new Error('Angel One Scrip Master returned unexpected payload.');
    }
    fs.writeFileSync(SCRIP_CACHE_PATH, text, 'utf-8');
  }

  const raw = fs.readFileSync(SCRIP_CACHE_PATH, 'utf-8');
  const rows = JSON.parse(raw) as ScripMasterRow[];

  const normalizedTargets = Array.from(
    new Set(symbols.map(normalizeEquitySymbol).filter(Boolean))
  );
  const wantSet = new Set(normalizedTargets);
  const tokens: Record<string, string> = {};

  for (const row of rows) {
    if (row.exch_seg === 'NSE' && row.symbol && row.token && wantSet.has(row.symbol)) {
      tokens[row.symbol] = String(row.token);
    }
  }

  const missing = normalizedTargets.filter((sym) => !tokens[sym]);
  if (Object.keys(tokens).length === 0) {
    throw new Error('No valid NSE equity symbols resolved from Angel One Scrip Master.');
  }

  return {
    tokens,
    missing,
    updatedDate: todayIst,
  };
}
