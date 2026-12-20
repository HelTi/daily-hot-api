import { Injectable } from '@nestjs/common';
import { HttpClientService } from '../../http/http.service';
import type { AShareQuote } from '../custom-tasks.types';
import type { AShareQuoteProvider } from './a-share-quote.provider';
import {
  toEastmoneySecid,
  type NormalizedAShareSymbol,
} from './a-share-symbol';

const EASTMONEY_QUOTE_URL = 'https://push2.eastmoney.com/api/qt/ulist.np/get';
const EASTMONEY_FIELDS = 'f2,f3,f4,f5,f6,f8,f12,f13,f14,f15,f16,f17,f18';
const EASTMONEY_BATCH_SIZE = 50;
const EASTMONEY_TIMEOUT_MS = 8_000;

interface EastmoneyRawItem {
  f2?: number | string;
  f3?: number | string;
  f4?: number | string;
  f5?: number | string;
  f6?: number | string;
  f8?: number | string;
  f12?: string;
  f13?: number | string;
  f14?: string;
  f15?: number | string;
  f16?: number | string;
  f17?: number | string;
  f18?: number | string;
}

interface EastmoneyQuoteResponse {
  data?: {
    diff?: EastmoneyRawItem[];
  };
}

function parseOptionalNumber(
  value: number | string | undefined,
): number | undefined {
  if (value === undefined || value === null || value === '-') return undefined;
  const num = typeof value === 'number' ? value : Number(String(value).trim());
  return Number.isFinite(num) ? num : undefined;
}

@Injectable()
export class EastmoneyQuoteProvider implements AShareQuoteProvider {
  readonly name = 'eastmoney' as const;

  constructor(private readonly httpService: HttpClientService) {}

  async fetchBatch(
    symbols: readonly NormalizedAShareSymbol[],
  ): Promise<Map<string, AShareQuote>> {
    const result = new Map<string, AShareQuote>();
    if (symbols.length === 0) return result;

    for (let i = 0; i < symbols.length; i += EASTMONEY_BATCH_SIZE) {
      const chunk = symbols.slice(i, i + EASTMONEY_BATCH_SIZE);
      const secidMap = new Map<string, NormalizedAShareSymbol>();
      const secids: string[] = [];
      for (const sym of chunk) {
        const secid = toEastmoneySecid(sym);
        if (!secidMap.has(secid)) {
          secidMap.set(secid, sym);
          secids.push(secid);
        }
      }

      const url = new URL(EASTMONEY_QUOTE_URL);
      url.searchParams.set('fltt', '2');
      url.searchParams.set('invt', '2');
      url.searchParams.set('fields', EASTMONEY_FIELDS);
      url.searchParams.set('secids', secids.join(','));

      const response = await this.httpService.get<EastmoneyQuoteResponse>({
        url: url.toString(),
        noCache: true,
        ttl: 1,
        timeout: EASTMONEY_TIMEOUT_MS,
        retries: 1,
        headers: {
          Referer: 'https://quote.eastmoney.com/',
        },
      });

      const items = response.data?.data?.diff ?? [];
      for (const item of items) {
        const code = typeof item.f12 === 'string' ? item.f12.trim() : '';
        const marketId = parseOptionalNumber(item.f13);
        if (!code || marketId === undefined) continue;

        const target = secidMap.get(`${marketId}.${code}`);
        if (!target) continue;

        const rawPrice = parseOptionalNumber(item.f2);
        const prevClose = parseOptionalNumber(item.f18);
        const resolvedPrice =
          rawPrice !== undefined && rawPrice > 0
            ? rawPrice
            : prevClose !== undefined && prevClose > 0
              ? prevClose
              : undefined;

        if (resolvedPrice === undefined) continue;

        const isSuspendedFallback =
          !(rawPrice !== undefined && rawPrice > 0) && prevClose !== undefined;

        const change = isSuspendedFallback ? 0 : parseOptionalNumber(item.f4);
        const changePercent = isSuspendedFallback
          ? 0
          : parseOptionalNumber(item.f3);

        result.set(target.symbol, {
          symbol: target.symbol,
          exchange: target.exchange,
          code: target.code,
          name:
            typeof item.f14 === 'string' && item.f14.trim()
              ? item.f14.trim()
              : target.symbol,
          price: resolvedPrice,
          ...(prevClose !== undefined ? { prevClose } : {}),
          ...(parseOptionalNumber(item.f17) !== undefined
            ? { open: parseOptionalNumber(item.f17) }
            : {}),
          ...(parseOptionalNumber(item.f15) !== undefined
            ? { high: parseOptionalNumber(item.f15) }
            : {}),
          ...(parseOptionalNumber(item.f16) !== undefined
            ? { low: parseOptionalNumber(item.f16) }
            : {}),
          ...(change !== undefined ? { change } : {}),
          ...(changePercent !== undefined ? { changePercent } : {}),
          ...(parseOptionalNumber(item.f5) !== undefined
            ? { volumeHands: parseOptionalNumber(item.f5) }
            : {}),
          ...(parseOptionalNumber(item.f6) !== undefined
            ? { amountYuan: parseOptionalNumber(item.f6) }
            : {}),
          ...(parseOptionalNumber(item.f8) !== undefined
            ? { turnoverPercent: parseOptionalNumber(item.f8) }
            : {}),
          provider: 'eastmoney',
        });
      }
    }

    return result;
  }
}
