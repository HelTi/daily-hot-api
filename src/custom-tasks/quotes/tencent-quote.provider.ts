import { Injectable } from '@nestjs/common';
import * as iconv from 'iconv-lite';
import { HttpClientService } from '../../http/http.service';
import type { AShareQuote } from '../custom-tasks.types';
import type { AShareQuoteProvider } from './a-share-quote.provider';
import { toTencentCode, type NormalizedAShareSymbol } from './a-share-symbol';

const TENCENT_QUOTE_URL = 'https://qt.gtimg.cn/q=';
const TENCENT_BATCH_SIZE = 50;
const TENCENT_TIMEOUT_MS = 8_000;

function decodeGbkPayload(raw: unknown): string {
  if (typeof raw === 'string') return raw;
  if (Buffer.isBuffer(raw)) return iconv.decode(raw, 'gbk');
  if (raw instanceof ArrayBuffer) {
    return iconv.decode(Buffer.from(raw), 'gbk');
  }
  if (ArrayBuffer.isView(raw)) {
    return iconv.decode(
      Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength),
      'gbk',
    );
  }
  return '';
}

function parseOptionalNumber(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '-') return undefined;
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : undefined;
}

function formatTencentTime(raw: string | undefined): string | undefined {
  const digits = raw?.trim() ?? '';
  if (!/^\d{14}$/.test(digits)) return undefined;
  return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)} ${digits.slice(8, 10)}:${digits.slice(10, 12)}:${digits.slice(12, 14)}`;
}

@Injectable()
export class TencentQuoteProvider implements AShareQuoteProvider {
  readonly name = 'tencent' as const;

  constructor(private readonly httpService: HttpClientService) {}

  async fetchBatch(
    symbols: readonly NormalizedAShareSymbol[],
  ): Promise<Map<string, AShareQuote>> {
    const result = new Map<string, AShareQuote>();
    if (symbols.length === 0) return result;

    for (let i = 0; i < symbols.length; i += TENCENT_BATCH_SIZE) {
      const chunk = symbols.slice(i, i + TENCENT_BATCH_SIZE);
      const codeMap = new Map<string, NormalizedAShareSymbol>();
      const codes: string[] = [];
      for (const sym of chunk) {
        const tc = toTencentCode(sym);
        if (!codeMap.has(tc)) {
          codeMap.set(tc, sym);
          codes.push(tc);
        }
      }

      const response = await this.httpService.get<unknown>({
        url: `${TENCENT_QUOTE_URL}${codes.join(',')}`,
        noCache: true,
        ttl: 1,
        timeout: TENCENT_TIMEOUT_MS,
        retries: 1,
        responseType: 'arraybuffer',
        headers: {
          Referer: 'https://gu.qq.com/',
        },
      });

      const body = decodeGbkPayload(response.data);
      const lineRegex = /v_(sh|sz|bj)(\d{6})="([^"]*)";/g;
      let match: RegExpExecArray | null;
      while ((match = lineRegex.exec(body)) !== null) {
        const key = `${match[1].toLowerCase()}${match[2]}`;
        const target = codeMap.get(key);
        if (!target) continue;

        const fields = match[3].split('~');
        if (fields.length < 35) continue;

        const name = fields[1]?.trim() || target.symbol;
        const rawPrice = parseOptionalNumber(fields[3]);
        const prevClose = parseOptionalNumber(fields[4]);
        const resolvedPrice =
          rawPrice !== undefined && rawPrice > 0
            ? rawPrice
            : prevClose !== undefined && prevClose > 0
              ? prevClose
              : undefined;

        if (resolvedPrice === undefined) continue;

        const isSuspendedFallback =
          !(rawPrice !== undefined && rawPrice > 0) && prevClose !== undefined;

        const open = parseOptionalNumber(fields[5]);
        const volumeHands = parseOptionalNumber(fields[6]);
        const quoteTime = formatTencentTime(fields[30]);
        const change = isSuspendedFallback
          ? 0
          : parseOptionalNumber(fields[31]);
        const changePercent = isSuspendedFallback
          ? 0
          : parseOptionalNumber(fields[32]);
        const high = parseOptionalNumber(fields[33]);
        const low = parseOptionalNumber(fields[34]);
        const amountWan = parseOptionalNumber(fields[37]);
        const turnoverPercent = parseOptionalNumber(fields[38]);

        result.set(target.symbol, {
          symbol: target.symbol,
          exchange: target.exchange,
          code: target.code,
          name,
          price: resolvedPrice,
          ...(prevClose !== undefined ? { prevClose } : {}),
          ...(open !== undefined ? { open } : {}),
          ...(high !== undefined ? { high } : {}),
          ...(low !== undefined ? { low } : {}),
          ...(change !== undefined ? { change } : {}),
          ...(changePercent !== undefined ? { changePercent } : {}),
          ...(volumeHands !== undefined ? { volumeHands } : {}),
          ...(amountWan !== undefined
            ? { amountYuan: Math.round(amountWan * 10_000) }
            : {}),
          ...(turnoverPercent !== undefined ? { turnoverPercent } : {}),
          ...(quoteTime ? { quoteTime } : {}),
          provider: 'tencent',
        });
      }
    }

    return result;
  }
}
