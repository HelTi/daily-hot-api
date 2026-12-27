import type {
  MonitorDispatchKind,
  MonitorEvaluationSnapshot,
  MonitorItemSnapshot,
  MonitorWebSearchResult,
} from './monitors.types';

export interface MonitorEmailEntry {
  item: MonitorItemSnapshot;
  evaluation: MonitorEvaluationSnapshot;
  webSearch: MonitorWebSearchResult;
}

export interface RenderedMonitorEmail {
  subject: string;
  text: string;
  html: string;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function safeHref(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function formatTime(iso: string, timeZone = 'Asia/Shanghai'): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      timeZone,
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 16).replace('T', ' ');
  }
}

function confidenceLabel(confidence: MonitorEvaluationSnapshot['confidence']): {
  label: string;
  bg: string;
  color: string;
  border: string;
} {
  switch (confidence) {
    case 'high':
      return {
        label: '高置信度',
        bg: '#f6ffed',
        color: '#389e0d',
        border: '#b7eb8f',
      };
    case 'medium':
      return {
        label: '中置信度',
        bg: '#fff7e6',
        color: '#d46b08',
        border: '#ffd591',
      };
    default:
      return {
        label: '低置信度',
        bg: '#f5f5f5',
        color: '#595959',
        border: '#d9d9d9',
      };
  }
}

function renderEntryCardHtml(
  entry: MonitorEmailEntry,
  timeZone: string,
): string {
  const { item, evaluation, webSearch } = entry;
  const conf = confidenceLabel(evaluation.confidence);
  const urgencyBadge =
    evaluation.urgency === 'high'
      ? `<span style="display:inline-block;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600;background:#fff1f0;color:#cf1322;border:1px solid #ffa39e;margin-left:6px;">紧急</span>`
      : '';
  const sourceBadge =
    item.sourceType === 'x_post'
      ? `<span style="display:inline-block;padding:2px 8px;border-radius:999px;font-size:11px;background:#e6f4ff;color:#0958d9;border:1px solid #91caff;margin-right:6px;">X 帖子</span>`
      : `<span style="display:inline-block;padding:2px 8px;border-radius:999px;font-size:11px;background:#f9f0ff;color:#531dab;border:1px solid #d3adf7;margin-right:6px;">热榜/快讯</span>`;

  const headline = evaluation.headline || item.title || '命中动态';
  const summaryZh = evaluation.summaryZh || item.text || item.title;
  const originalUrl = safeHref(item.url);

  const webSearchSection = (() => {
    if (webSearch.status === 'disabled') return '';
    if (webSearch.status === 'degraded') {
      return (
        `<div style="margin-top:12px;padding:10px 12px;background:#fafafa;border:1px solid #f0f0f0;border-radius:6px;font-size:12px;color:#8c8c8c;">` +
        `联网背景暂不可用：${escapeHtml(webSearch.error ?? '搜索未返回结果')}` +
        `</div>`
      );
    }
    if (webSearch.status !== 'ok') return '';
    const bullets = webSearch.contextBullets
      .map(
        (bullet) =>
          `<li style="margin:4px 0;color:#333;">${escapeHtml(bullet)}</li>`,
      )
      .join('');
    const citations = webSearch.citations
      .map((cite) => {
        const href = safeHref(cite.url);
        if (!href) return '';
        return `<li style="margin:3px 0;"><a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer" style="color:#1677ff;text-decoration:none;">${escapeHtml(cite.title)}</a></li>`;
      })
      .filter(Boolean)
      .join('');

    return (
      `<div style="margin-top:12px;padding:12px;background:#f7faff;border:1px solid #d6e4ff;border-radius:6px;">` +
      `<div style="font-size:12px;font-weight:600;color:#1d39c4;margin-bottom:6px;">联网背景补充${webSearch.provider ? `（${escapeHtml(webSearch.provider)}）` : ''}</div>` +
      (bullets
        ? `<ul style="margin:0;padding-left:18px;font-size:13px;line-height:1.6;">${bullets}</ul>`
        : '') +
      (webSearch.impactNote
        ? `<div style="margin-top:8px;font-size:13px;color:#262626;line-height:1.6;"><strong>影响简评：</strong>${escapeHtml(webSearch.impactNote)}</div>`
        : '') +
      (citations
        ? `<div style="margin-top:8px;font-size:12px;color:#595959;">参考来源：<ul style="margin:4px 0 0;padding-left:18px;">${citations}</ul></div>`
        : '') +
      `</div>`
    );
  })();

  const quoteSection = item.quote?.text
    ? `<div style="margin-top:10px;padding:8px 12px;border-left:3px solid #d9d9d9;background:#fafafa;font-size:12px;color:#595959;line-height:1.5;">` +
      `<div style="font-weight:600;margin-bottom:2px;">引用 @${escapeHtml(item.quote.authorUsername)}（${escapeHtml(item.quote.authorDisplayName)}）</div>` +
      `<div>${escapeHtml(item.quote.text)}</div>` +
      `</div>`
    : '';

  const rawBody =
    item.text && item.text.trim() !== summaryZh.trim()
      ? `<div style="margin-top:10px;padding:10px 12px;background:#fafafa;border-radius:6px;font-size:12px;color:#595959;line-height:1.55;white-space:pre-wrap;word-break:break-word;">${escapeHtml(item.text.slice(0, 1200))}</div>`
      : '';

  const linkHtml = originalUrl
    ? `<div style="margin-top:12px;font-size:12px;"><a href="${escapeHtml(originalUrl)}" target="_blank" rel="noopener noreferrer" style="color:#1677ff;text-decoration:none;font-weight:500;">查看原文 →</a></div>`
    : '';

  return (
    `<div style="border:1px solid #e8eaed;border-radius:10px;padding:16px;margin-bottom:16px;background:#ffffff;">` +
    `<div style="font-size:12px;color:#8c8c8c;margin-bottom:8px;">` +
    sourceBadge +
    `<span style="font-weight:600;color:#434343;">${escapeHtml(item.sourceLabel)}</span>` +
    `<span style="margin:0 6px;">·</span>` +
    `<span>${escapeHtml(formatTime(item.publishedAt, timeZone))}</span>` +
    `<span style="display:inline-block;padding:2px 8px;border-radius:999px;font-size:11px;background:${conf.bg};color:${conf.color};border:1px solid ${conf.border};margin-left:8px;">${conf.label}</span>` +
    urgencyBadge +
    `</div>` +
    `<div style="font-size:16px;font-weight:600;color:#141414;line-height:1.45;margin-bottom:8px;">${escapeHtml(headline)}</div>` +
    `<div style="font-size:14px;color:#262626;line-height:1.65;margin-bottom:8px;">${escapeHtml(summaryZh)}</div>` +
    `<div style="font-size:12px;color:#595959;line-height:1.55;"><strong>命中理由：</strong>${escapeHtml(evaluation.reason)}</div>` +
    webSearchSection +
    rawBody +
    quoteSection +
    linkHtml +
    `</div>`
  );
}

function renderEntryPlainText(
  entry: MonitorEmailEntry,
  index: number,
  total: number,
  timeZone: string,
): string {
  const { item, evaluation, webSearch } = entry;
  const prefix = total > 1 ? `[${index + 1}/${total}] ` : '';
  const lines: string[] = [
    `${prefix}${evaluation.headline || item.title}`,
    `来源：${item.sourceLabel}（${item.sourceType === 'x_post' ? 'X 帖子' : '热榜/快讯'}） | 时间：${formatTime(item.publishedAt, timeZone)} | 置信度：${confidenceLabel(evaluation.confidence).label}${evaluation.urgency === 'high' ? ' [紧急]' : ''}`,
    `速览：${evaluation.summaryZh || item.text || item.title}`,
    `命中理由：${evaluation.reason}`,
  ];
  if (webSearch.status === 'ok' && webSearch.contextBullets.length > 0) {
    lines.push('联网背景：');
    for (const bullet of webSearch.contextBullets) {
      lines.push(`  - ${bullet}`);
    }
    if (webSearch.impactNote) {
      lines.push(`影响简评：${webSearch.impactNote}`);
    }
    if (webSearch.citations.length > 0) {
      lines.push('参考来源：');
      for (const cite of webSearch.citations) {
        if (safeHref(cite.url)) lines.push(`  - ${cite.title}: ${cite.url}`);
      }
    }
  } else if (webSearch.status === 'degraded') {
    lines.push(`联网背景暂不可用：${webSearch.error ?? '搜索未返回结果'}`);
  }
  if (item.quote?.text) {
    lines.push(`引用 @${item.quote.authorUsername}: ${item.quote.text}`);
  }
  if (safeHref(item.url)) {
    lines.push(`原文链接：${item.url}`);
  }
  return lines.join('\n');
}

export function renderMonitorEmail(input: {
  ruleName: string;
  kind: MonitorDispatchKind;
  entries: MonitorEmailEntry[];
  overviewSummary?: string;
  timeZone?: string;
}): RenderedMonitorEmail {
  const timeZone = input.timeZone ?? 'Asia/Shanghai';
  const count = input.entries.length;
  const firstHeadline =
    input.entries[0]?.evaluation.headline ||
    input.entries[0]?.item.title ||
    '新动态';

  const subject =
    input.kind === 'quiet_digest'
      ? `[夜间监控汇总] ${input.ruleName}（新增 ${count} 条命中）`
      : count === 1
        ? `[监控] ${input.ruleName}：${firstHeadline.slice(0, 60)}`
        : `[监控汇总] ${input.ruleName}（新增 ${count} 条命中）`;

  const bannerTitle =
    input.kind === 'quiet_digest'
      ? `夜间监控汇总 · ${input.ruleName}`
      : count === 1
        ? `智能监控提醒 · ${input.ruleName}`
        : `智能监控汇总 · ${input.ruleName}`;
  const bannerSub =
    count === 1 ? `触发 1 条符合条件的动态` : `本批共合并 ${count} 条命中动态`;

  const overviewHtml = input.overviewSummary?.trim()
    ? `<div style="margin-bottom:16px;padding:12px 16px;background:#fffbe6;border:1px solid #ffe58f;border-radius:8px;">` +
      `<div style="font-size:12px;font-weight:600;color:#ad6800;margin-bottom:4px;">本批动态总览</div>` +
      `<div style="font-size:14px;color:#262626;line-height:1.65;">${escapeHtml(input.overviewSummary.trim())}</div>` +
      `</div>`
    : '';

  const cardsHtml = input.entries
    .map((entry) => renderEntryCardHtml(entry, timeZone))
    .join('');

  const html =
    `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'PingFang SC','Microsoft YaHei',sans-serif;max-width:680px;margin:0 auto;padding:20px;color:#222;background:#f5f6f8;">` +
    `<div style="background:linear-gradient(135deg,#1677ff,#0958d9);color:#fff;border-radius:10px;padding:16px 20px;margin-bottom:16px;">` +
    `<div style="font-size:17px;font-weight:600;">${escapeHtml(bannerTitle)}</div>` +
    `<div style="font-size:13px;opacity:0.9;margin-top:4px;">${escapeHtml(bannerSub)}</div>` +
    `</div>` +
    overviewHtml +
    cardsHtml +
    `<div style="text-align:center;font-size:12px;color:#8c8c8c;padding:8px 0;">此邮件由 Daily Hot API 智能监控自动发送，可在管理后台「智能监控」调整规则或标记误报。</div>` +
    `</div>`;

  const textParts: string[] = [bannerTitle, bannerSub];
  if (input.overviewSummary?.trim()) {
    textParts.push('', '【本批动态总览】', input.overviewSummary.trim());
  }
  textParts.push(
    '',
    ...input.entries.map((entry, idx) =>
      renderEntryPlainText(entry, idx, count, timeZone),
    ),
  );

  return {
    subject: subject.replace(/[\r\n]+/g, ' ').trim(),
    text: textParts.join('\n\n'),
    html,
  };
}
