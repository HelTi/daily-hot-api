import { Injectable, Logger, Optional } from '@nestjs/common';
import { CacheData, CacheService } from '../../cache/cache.service';
import type {
  AShareQuote,
  AShareQuoteProviderName,
} from '../custom-tasks.types';
import type { AShareQuoteProvider } from './a-share-quote.provider';
import type { NormalizedAShareSymbol } from './a-share-symbol';
import { EastmoneyQuoteProvider } from './eastmoney-quote.provider';
import { TencentQuoteProvider } from './tencent-quote.provider';

const QUOTE_CACHE_TTL_SECONDS = 300;
const QUOTE_CACHE_KEY_PREFIX = 'custom-tasks:quote:v1:';

export interface FetchAShareQuotesResult {
  quotes: Map<string, AShareQuote>;
  providersUsed: AShareQuoteProviderName[];
  missingSymbols: string[];
}

@Injectable()
export class AShareQuoteService {
  private readonly logger = new Logger(AShareQuoteService.name);
  private readonly providers: readonly AShareQuoteProvider[];

  constructor(
    eastmoneyProvider: EastmoneyQuoteProvider,
    tencentProvider: TencentQuoteProvider,
    @Optional() private readonly cacheService?: CacheService,
  ) {
    this.providers = [eastmoneyProvider, tencentProvider];
  }

  async fetchQuotes(
    symbols: readonly NormalizedAShareSymbol[],
    options: { noCache?: boolean } = {},
  ): Promise<FetchAShareQuotesResult> {
    const quotes = new Map<string, AShareQuote>();
    const providersUsedSet = new Set<AShareQuoteProviderName>();
    if (symbols.length === 0) {
      return { quotes, providersUsed: [], missingSymbols: [] };
    }

    const deduped = dedupeNormalizedSymbols(symbols);
    const pending: NormalizedAShareSymbol[] = [];

    for (const sym of deduped) {
      if (!options.noCache && this.cacheService) {
        try {
          const cached = await this.cacheService.get<CacheData<AShareQuote>>(
            `${QUOTE_CACHE_KEY_PREFIX}${sym.symbol}`,
          );
          if (
            cached?.data &&
            typeof cached.data.price === 'number' &&
            cached.data.price > 0
          ) {
            quotes.set(sym.symbol, cached.data);
            providersUsedSet.add(cached.data.provider);
            continue;
          }
        } catch (error) {
          this.logger.warn(
            `读取行情缓存失败（${sym.symbol}）：${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        }
      }
      pending.push(sym);
    }

    let remaining = pending;
    for (const provider of this.providers) {
      if (remaining.length === 0) break;

      try {
        const fetched = await provider.fetchBatch(remaining);
        if (fetched.size > 0) {
          providersUsedSet.add(provider.name);
        }
        for (const [symbol, quote] of fetched.entries()) {
          quotes.set(symbol, quote);
          if (this.cacheService) {
            try {
              await this.cacheService.set(
                `${QUOTE_CACHE_KEY_PREFIX}${symbol}`,
                { data: quote, updateTime: new Date().toISOString() },
                QUOTE_CACHE_TTL_SECONDS,
              );
            } catch (cacheError) {
              this.logger.warn(
                `写入行情缓存失败（${symbol}）：${
                  cacheError instanceof Error
                    ? cacheError.message
                    : String(cacheError)
                }`,
              );
            }
          }
        }
        remaining = remaining.filter((sym) => !quotes.has(sym.symbol));
      } catch (error) {
        this.logger.warn(
          `行情源 ${provider.name} 查询失败，准备降级切换：${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    const missingSymbols = deduped
      .filter((sym) => !quotes.has(sym.symbol))
      .map((sym) => sym.symbol);

    return {
      quotes,
      providersUsed: [...providersUsedSet],
      missingSymbols,
    };
  }
}

function dedupeNormalizedSymbols(
  symbols: readonly NormalizedAShareSymbol[],
): NormalizedAShareSymbol[] {
  const seen = new Set<string>();
  const result: NormalizedAShareSymbol[] = [];
  for (const sym of symbols) {
    if (seen.has(sym.symbol)) continue;
    seen.add(sym.symbol);
    result.push(sym);
  }
  return result;
}
