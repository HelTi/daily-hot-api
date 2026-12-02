import { Injectable } from '@nestjs/common';
import * as cheerio from 'cheerio';
import type { WorkflowEvidenceItem } from '../workflow.types';
import { SsrfFetchError, SsrfHttpClient } from './ssrf-http-client';
import {
  isUrlAllowedByPrefixes,
  normalizeCanonicalUrl,
} from './url-normalizer';

export interface OfficialReadInput {
  candidates: WorkflowEvidenceItem[];
  sourcePolicy: string;
  allowedPrefixes: readonly string[];
  requirePublishedAt: boolean;
  maxCandidates: number;
  now: Date;
  signal?: AbortSignal;
  /** 每次外呼前调用的额度预留钩子；返回 false 表示额度已耗尽。 */
  reserveArticleRead: (callIndex: number) => Promise<{
    allowed: boolean;
    release?: () => Promise<void>;
  }>;
}

export interface OfficialReadOutput {
  items: WorkflowEvidenceItem[];
  candidateCount: number;
  truncatedCount: number;
  checkedCount: number;
  missingPublishedAtCount: number;
  conflictingPublishedAtCount: number;
  failedCount: number;
  budgetTruncated: boolean;
}

function parseIsoTimestamp(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const ms = Date.parse(trimmed);
  if (Number.isNaN(ms)) return null;
  return new Date(ms).toISOString();
}

function collectJsonLdDates(node: unknown, found: Set<string>): void {
  if (!node) return;
  if (Array.isArray(node)) {
    for (const child of node) collectJsonLdDates(child, found);
    return;
  }
  if (typeof node === 'object') {
    const rec = node as Record<string, unknown>;
    if (typeof rec.datePublished === 'string') {
      const iso = parseIsoTimestamp(rec.datePublished);
      if (iso) found.add(iso);
    }
    if (Array.isArray(rec['@graph'])) {
      collectJsonLdDates(rec['@graph'], found);
    }
  }
}

/**
 * 从官方 HTML/XML 文档抽取标题、规范 URL、正文摘录与发布时间。
 * 同一页面存在互相冲突（相差超过 12 小时）的多个发布时间时标记为 `conflict`（publishedAt = null）。
 */
export function parseOfficialDocument(
  html: string,
  finalUrl: string,
  allowedPrefixes: readonly string[],
): {
  title: string;
  canonicalUrl: string;
  excerpt: string;
  publishedAt: string | null;
  publishedAtSource: string;
  publishedAtConflict: boolean;
} {
  const $ = cheerio.load(html);

  const rawTitle =
    $('meta[property="og:title"]').attr('content')?.trim() ||
    $('h1').first().text().trim() ||
    $('title').first().text().trim() ||
    finalUrl;

  const rawCanonical = $('link[rel="canonical"]').attr('href')?.trim();
  let canonicalUrl = normalizeCanonicalUrl(finalUrl) ?? finalUrl;
  if (rawCanonical) {
    try {
      const resolved = new URL(rawCanonical, finalUrl).toString();
      const normalized = normalizeCanonicalUrl(resolved);
      if (normalized && isUrlAllowedByPrefixes(normalized, allowedPrefixes)) {
        canonicalUrl = normalized;
      }
    } catch {
      // 忽略非法 canonical
    }
  }

  // 1. 提取结构化 JSON-LD datePublished
  const jsonLdDates = new Set<string>();
  $('script[type="application/ld+json"]').each((_, el) => {
    const raw = $(el).text().trim();
    if (!raw) return;
    try {
      collectJsonLdDates(JSON.parse(raw), jsonLdDates);
    } catch {
      // 忽略无法解析的 JSON-LD
    }
  });

  // 2. 提取 meta / time 发布时间
  const metaDates = new Set<string>();
  const metaSelectors = [
    'meta[property="article:published_time"]',
    'meta[name="publish_date"]',
    'meta[name="pubdate"]',
    'meta[name="date"]',
    'meta[itemprop="datePublished"]',
  ];
  for (const sel of metaSelectors) {
    const val = parseIsoTimestamp($(sel).attr('content'));
    if (val) metaDates.add(val);
  }
  const timeDates = new Set<string>();
  $('time[datetime]').each((_, el) => {
    const val = parseIsoTimestamp($(el).attr('datetime'));
    if (val) timeDates.add(val);
  });

  // 收集全部候选发布时间，检测同页冲突（跨度 > 12 小时视为冲突待核验）
  const allDates = [...new Set([...jsonLdDates, ...metaDates, ...timeDates])];
  let publishedAt: string | null = null;
  let publishedAtSource = 'none';
  let publishedAtConflict = false;

  if (allDates.length > 0) {
    const timestamps = allDates.map((d) => Date.parse(d));
    const spreadMs = Math.max(...timestamps) - Math.min(...timestamps);
    if (allDates.length > 1 && spreadMs > 12 * 3600_000) {
      publishedAt = null;
      publishedAtSource = 'conflict';
      publishedAtConflict = true;
    } else if (jsonLdDates.size > 0) {
      publishedAt = [...jsonLdDates][0];
      publishedAtSource = 'json-ld';
    } else if (metaDates.size > 0) {
      publishedAt = [...metaDates][0];
      publishedAtSource = 'meta';
    } else {
      publishedAt = [...timeDates][0];
      publishedAtSource = 'time-tag';
    }
  }

  // 抽取去噪正文摘录（上限 1200 字）
  $('script, style, noscript, nav, footer, header').remove();
  const mainText = (
    $('article').first().text() ||
    $('main').first().text() ||
    $('body').text()
  )
    .replace(/\s+/g, ' ')
    .trim();

  const excerpt =
    mainText.length > 1200 ? `${mainText.slice(0, 1200).trim()}...` : mainText;

  return {
    title: rawTitle.slice(0, 200),
    canonicalUrl,
    excerpt,
    publishedAt,
    publishedAtSource,
    publishedAtConflict,
  };
}

@Injectable()
export class OfficialReadConnector {
  constructor(private readonly httpClient: SsrfHttpClient) {}

  async execute(input: OfficialReadInput): Promise<OfficialReadOutput> {
    // 1. 按策略过滤并按规范 URL 去重
    const allowedUnique: WorkflowEvidenceItem[] = [];
    const seen = new Set<string>();

    for (const item of input.candidates) {
      const normalized = normalizeCanonicalUrl(item.canonicalUrl || item.url);
      if (!normalized) continue;
      if (!isUrlAllowedByPrefixes(normalized, input.allowedPrefixes)) continue;
      if (seen.has(normalized)) continue;
      seen.add(normalized);
      allowedUnique.push({ ...item, canonicalUrl: normalized });
    }

    const candidateCount = allowedUnique.length;
    const selected = allowedUnique.slice(0, input.maxCandidates);
    const truncatedCount = Math.max(0, candidateCount - selected.length);

    const items: WorkflowEvidenceItem[] = [];
    let checkedCount = 0;
    let missingPublishedAtCount = 0;
    let conflictingPublishedAtCount = 0;
    let failedCount = 0;
    let budgetTruncated = false;

    for (let i = 0; i < selected.length; i += 1) {
      const candidate = selected[i];
      const reservation = await input.reserveArticleRead(i);
      if (!reservation.allowed) {
        budgetTruncated = true;
        break;
      }

      try {
        const res = await this.httpClient.fetchOfficialPage(
          candidate.canonicalUrl,
          {
            allowedPrefixes: input.allowedPrefixes,
            signal: input.signal,
          },
        );
        checkedCount += 1;

        const parsed = parseOfficialDocument(
          res.bodyText,
          res.finalUrl,
          input.allowedPrefixes,
        );

        if (parsed.publishedAtConflict) {
          conflictingPublishedAtCount += 1;
        }
        if (!parsed.publishedAt) {
          missingPublishedAtCount += 1;
          if (input.requirePublishedAt) {
            continue;
          }
        }

        items.push({
          ref: candidate.ref,
          source: input.sourcePolicy,
          sourceName: candidate.sourceName ?? input.sourcePolicy,
          url: res.finalUrl,
          canonicalUrl: parsed.canonicalUrl,
          title: parsed.title,
          excerpt: parsed.excerpt || candidate.excerpt,
          observedAt: input.now.toISOString(),
          publishedAt: parsed.publishedAt,
          publishedAtSource: parsed.publishedAtSource,
        });
      } catch (err) {
        // 请求发出前即被策略拦截时可释放额度，真正发出的网络/HTTP 错误不释放
        if (
          err instanceof SsrfFetchError &&
          (err.code === 'ssrf_policy_denied' ||
            err.code === 'ssrf_ip_literal') &&
          reservation.release
        ) {
          await reservation.release();
        }
        failedCount += 1;
      }
    }

    return {
      items,
      candidateCount,
      truncatedCount,
      checkedCount,
      missingPublishedAtCount,
      conflictingPublishedAtCount,
      failedCount,
      budgetTruncated,
    };
  }
}
