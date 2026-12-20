import type {
  AShareQuote,
  AShareQuoteProviderName,
} from '../custom-tasks.types';
import type { NormalizedAShareSymbol } from './a-share-symbol';

export interface AShareQuoteProvider {
  readonly name: AShareQuoteProviderName;
  fetchBatch(
    symbols: readonly NormalizedAShareSymbol[],
  ): Promise<Map<string, AShareQuote>>;
}
