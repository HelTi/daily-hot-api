import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppstoreOutlined,
  BarsOutlined,
  BulbOutlined,
  ClockCircleOutlined,
  ExportOutlined,
  FireOutlined,
  HistoryOutlined,
  ReloadOutlined,
  SearchOutlined,
  StarFilled,
  StarOutlined,
} from '@ant-design/icons';
import {
  Alert,
  App,
  Button,
  Card,
  Empty,
  Flex,
  Input,
  Segmented,
  Select,
  Skeleton,
  Space,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type {
  AdminHotListInterpretResponse,
  AdminHotListItem,
  AdminHotListResponse,
  AdminHotListSourceInfo,
} from '@contracts';
import {
  describeAdminError,
  getAdminHotList,
  getAdminHotListSources,
  interpretAdminHotListItem,
} from '../../api/admin';
import { ErrorState } from '../../components/Feedback';
import { useRequest } from '../../hooks/useRequest';
import { navigate } from '../../router';
import { formatDateTime } from '../../utils/format';
import { formatPastRelative } from '../dashboard/dashboardHelpers';
import { HotLiveInterpretDrawer } from './HotLiveInterpretDrawer';
import {
  buildQuickSources,
  filterHotItems,
  formatHotItemTime,
  formatHotScore,
  loadFavoriteSources,
  loadHotLiveViewMode,
  sanitizeHttpUrl,
  saveFavoriteSources,
  saveHotLiveViewMode,
  type HotLiveViewMode,
} from './hotLiveHelpers';

const EMPTY_PARAMS: Record<string, string> = {};

function HotItemThumbnail({ src, alt }: { src: string; alt: string }) {
  const [hidden, setHidden] = useState(false);
  if (hidden) return null;

  return (
    <div className="hot-live-item-cover">
      <img
        src={src}
        alt={alt}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setHidden(true)}
      />
    </div>
  );
}

export function HotLivePage({
  initialSource,
}: {
  initialSource?: string;
} = {}) {
  const { message } = App.useApp();
  const sourcesState = useRequest(getAdminHotListSources);
  const allSources = sourcesState.data?.sources ?? [];
  const aiInterpretInfo = sourcesState.data?.aiInterpret ?? {
    available: false,
    model: '',
    searchAvailable: false,
  };

  const [favorites, setFavorites] = useState<string[]>(loadFavoriteSources);
  const [viewMode, setViewMode] =
    useState<HotLiveViewMode>(loadHotLiveViewMode);

  const [paramsState, setParamsState] = useState<{
    source?: string;
    values: Record<string, string>;
  }>({ values: EMPTY_PARAMS });
  const [keywordState, setKeywordState] = useState<{
    source?: string;
    value: string;
  }>({ value: '' });

  const [listData, setListData] = useState<AdminHotListResponse | null>(null);
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState<unknown>(null);

  const [interpretOpen, setInterpretOpen] = useState(false);
  const [interpretItem, setInterpretItem] = useState<AdminHotListItem | null>(
    null,
  );
  const [interpretLoading, setInterpretLoading] = useState(false);
  const [interpretError, setInterpretError] = useState<unknown>(null);
  const [interpretResult, setInterpretResult] =
    useState<AdminHotListInterpretResponse | null>(null);
  const interpretAbortRef = useRef<AbortController | null>(null);
  const listAbortRef = useRef<AbortController | null>(null);

  // 来源列表加载后以 URL 查询参数为单一事实来源定位平台（缺失或无效时回退推荐/首个来源）
  const resolvedSource = useMemo(() => {
    if (allSources.length === 0) return undefined;
    const validNames = new Set(allSources.map((s) => s.name));
    if (initialSource && validNames.has(initialSource)) {
      return initialSource;
    }
    const quick = buildQuickSources(allSources, favorites, undefined, 10);
    return quick[0]?.name ?? allSources[0].name;
  }, [allSources, favorites, initialSource]);

  const selectedParams =
    paramsState.source === resolvedSource ? paramsState.values : EMPTY_PARAMS;
  const keyword =
    keywordState.source === resolvedSource ? keywordState.value : '';
  const activeListData = listData?.name === resolvedSource ? listData : null;

  const activeSourceInfo: AdminHotListSourceInfo | undefined = useMemo(
    () => allSources.find((item) => item.name === resolvedSource),
    [allSources, resolvedSource],
  );

  const quickSources = useMemo(
    () => buildQuickSources(allSources, favorites, resolvedSource, 10),
    [allSources, favorites, resolvedSource],
  );

  const allSourceOptions = useMemo(
    () =>
      allSources.map((source) => ({
        value: source.name,
        label: `${source.title} (${source.name})`,
        title: source.title,
        type: source.type,
      })),
    [allSources],
  );

  const fetchHotList = useCallback(
    async (source: string, params: Record<string, string>, noCache = false) => {
      listAbortRef.current?.abort();
      const controller = new AbortController();
      listAbortRef.current = controller;

      setListLoading(true);
      setListError(null);
      try {
        const res = await getAdminHotList(
          source,
          { ...params, ...(noCache ? { noCache: true } : {}) },
          controller.signal,
        );
        if (controller.signal.aborted) return;
        setListData(res);
      } catch (err) {
        if (controller.signal.aborted) return;
        setListError(err);
      } finally {
        if (!controller.signal.aborted) {
          setListLoading(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    if (!resolvedSource) return;
    void fetchHotList(resolvedSource, selectedParams, false);
    return () => {
      listAbortRef.current?.abort();
    };
  }, [fetchHotList, resolvedSource, selectedParams]);

  useEffect(() => {
    return () => {
      interpretAbortRef.current?.abort();
    };
  }, []);

  const handleSelectSource = (sourceName: string) => {
    if (sourceName === resolvedSource) return;
    setParamsState({ source: sourceName, values: EMPTY_PARAMS });
    setKeywordState({ source: sourceName, value: '' });
    navigate(`/hot-live?source=${encodeURIComponent(sourceName)}`);
  };

  const handleParamChange = (paramKey: string, value: string) => {
    if (!resolvedSource) return;
    setParamsState((prev) => ({
      source: resolvedSource,
      values: {
        ...(prev.source === resolvedSource ? prev.values : EMPTY_PARAMS),
        [paramKey]: value,
      },
    }));
  };

  const handleRefresh = () => {
    if (!resolvedSource || listLoading) return;
    const noCache = !activeSourceInfo?.refreshBlocked;
    void fetchHotList(resolvedSource, selectedParams, noCache);
  };

  const isFavorite = resolvedSource
    ? favorites.includes(resolvedSource)
    : false;

  const toggleFavorite = () => {
    if (!resolvedSource) return;
    const next = isFavorite
      ? favorites.filter((item) => item !== resolvedSource)
      : [resolvedSource, ...favorites];
    setFavorites(next);
    saveFavoriteSources(next);
    message.success(isFavorite ? '已取消收藏' : '已收藏并置顶该平台');
  };

  const handleViewModeChange = (mode: HotLiveViewMode) => {
    setViewMode(mode);
    saveHotLiveViewMode(mode);
  };

  const runInterpret = useCallback(
    async (source: string, item: AdminHotListItem, forceRefresh = false) => {
      interpretAbortRef.current?.abort();
      const controller = new AbortController();
      interpretAbortRef.current = controller;

      setInterpretLoading(true);
      setInterpretError(null);
      try {
        const hotText = formatHotScore(item.hot);
        const res = await interpretAdminHotListItem(
          {
            source,
            title: item.title,
            ...(item.desc ? { desc: item.desc } : {}),
            ...(item.url ? { url: item.url } : {}),
            ...(item.author ? { author: item.author } : {}),
            ...(hotText ? { hot: hotText } : {}),
            ...(forceRefresh ? { forceRefresh: true } : {}),
          },
          controller.signal,
        );
        if (controller.signal.aborted) return;
        setInterpretResult(res);
      } catch (err) {
        if (controller.signal.aborted) return;
        setInterpretError(err);
      } finally {
        if (!controller.signal.aborted) {
          setInterpretLoading(false);
        }
      }
    },
    [],
  );

  const openInterpret = (item: AdminHotListItem) => {
    if (!resolvedSource) return;
    setInterpretItem(item);
    setInterpretResult(null);
    setInterpretError(null);
    setInterpretOpen(true);
    if (aiInterpretInfo.available) {
      void runInterpret(resolvedSource, item, false);
    }
  };

  const rawItems = activeListData?.data ?? [];
  const filteredItems = useMemo(() => {
    if (!resolvedSource) return [];
    return filterHotItems(rawItems, resolvedSource, keyword);
  }, [keyword, rawItems, resolvedSource]);

  if (sourcesState.loading) {
    return (
      <Flex vertical gap={16} className="hot-live-page">
        <Skeleton.Input active style={{ width: 220, height: 28 }} />
        <Card size="small">
          <Skeleton active paragraph={{ rows: 2 }} />
        </Card>
        <Card>
          <Skeleton active paragraph={{ rows: 6 }} />
        </Card>
      </Flex>
    );
  }

  if (sourcesState.error != null) {
    return (
      <ErrorState
        title="实时热点加载失败"
        message={describeAdminError(sourcesState.error)}
        onRetry={() => void sourcesState.reload()}
      />
    );
  }

  if (allSources.length === 0) {
    return (
      <Card>
        <Empty description="暂无可用的热榜平台" />
      </Card>
    );
  }

  const sourceLink = sanitizeHttpUrl(
    activeListData?.link || activeSourceInfo?.link,
  );
  const hasActiveFilter = Boolean(keyword.trim());

  return (
    <Flex vertical gap={16} className="hot-live-page">
      <Flex align="center" justify="space-between" gap={8} wrap>
        <Space size={10} align="center" wrap>
          <Typography.Title level={4} style={{ margin: 0 }}>
            实时热点
          </Typography.Title>
          <Tag>{allSources.length} 个平台</Tag>
        </Space>
        {resolvedSource && (
          <Button
            icon={<HistoryOutlined />}
            onClick={() =>
              navigate(
                `/hot-history?source=${encodeURIComponent(resolvedSource)}`,
              )
            }
          >
            查看该来源历史
          </Button>
        )}
      </Flex>

      <Card size="small">
        <Flex align="center" justify="space-between" gap={12} wrap>
          <Flex align="center" gap={8} wrap className="hot-live-quick-sources">
            {quickSources.map((source) => {
              const active = source.name === resolvedSource;
              const fav = favorites.includes(source.name);
              return (
                <Button
                  key={source.name}
                  size="small"
                  type={active ? 'primary' : 'default'}
                  icon={
                    fav ? (
                      <StarFilled
                        style={{ color: active ? undefined : '#faad14' }}
                      />
                    ) : undefined
                  }
                  onClick={() => handleSelectSource(source.name)}
                >
                  {source.title}
                </Button>
              );
            })}
          </Flex>

          <Select
            showSearch
            value={resolvedSource}
            options={allSourceOptions}
            optionFilterProp="label"
            placeholder="切换全部平台"
            aria-label="选择全部平台"
            className="hot-live-all-select"
            onChange={(value: string) => handleSelectSource(value)}
          />
        </Flex>
      </Card>

      <Card styles={{ body: { padding: 0 } }}>
        <div className="hot-live-board-header">
          <Flex align="center" justify="space-between" gap={12} wrap>
            <Flex align="center" gap={8} wrap>
              <Typography.Title level={5} style={{ margin: 0 }}>
                {activeListData?.title ||
                  activeSourceInfo?.title ||
                  resolvedSource}
              </Typography.Title>
              <Tag color="processing">
                {activeListData?.type || activeSourceInfo?.type || '热榜'}
              </Tag>
              {!listLoading && activeListData && (
                <Typography.Text type="secondary" style={{ fontSize: 13 }}>
                  {hasActiveFilter
                    ? `筛选 ${filteredItems.length} / ${activeListData.total} 条热点`
                    : `${activeListData.total} 条热点`}
                </Typography.Text>
              )}
              {sourceLink && (
                <Tooltip title="访问平台原榜单">
                  <Button
                    type="text"
                    size="small"
                    icon={<ExportOutlined />}
                    href={sourceLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="访问平台原榜单"
                  />
                </Tooltip>
              )}
              {activeListData?.params &&
                Object.entries(activeListData.params).map(
                  ([paramKey, group]) => {
                    const options = Object.entries(group.options).map(
                      ([value, label]) => ({ value, label }),
                    );
                    if (options.length === 0) return null;
                    const currentValue =
                      selectedParams[paramKey] ?? options[0]?.value;
                    return (
                      <Select
                        key={paramKey}
                        size="small"
                        aria-label={group.name}
                        value={currentValue}
                        options={options}
                        style={{ minWidth: 112 }}
                        onChange={(val: string) =>
                          handleParamChange(paramKey, val)
                        }
                      />
                    );
                  },
                )}
            </Flex>

            <Flex align="center" gap={8} wrap>
              {activeListData?.updateTime && (
                <Tooltip
                  title={`更新时间：${formatDateTime(activeListData.updateTime)}`}
                >
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    <ClockCircleOutlined style={{ marginInlineEnd: 4 }} />
                    {formatPastRelative(activeListData.updateTime)}更新
                  </Typography.Text>
                </Tooltip>
              )}
              {activeListData && (
                <Tag color={activeListData.fromCache ? 'default' : 'green'}>
                  {activeListData.fromCache ? '缓存' : '实时'}
                </Tag>
              )}
              <Tooltip
                title={
                  activeSourceInfo?.refreshBlocked
                    ? '该来源在运行时配置中禁止强制刷新缓存，将读取最新可用数据'
                    : '跳过缓存并从上游重新拉取'
                }
              >
                <Button
                  size="small"
                  icon={<ReloadOutlined />}
                  loading={listLoading}
                  onClick={handleRefresh}
                >
                  {activeSourceInfo?.refreshBlocked ? '重新加载' : '刷新'}
                </Button>
              </Tooltip>
              <Button
                size="small"
                type={isFavorite ? 'primary' : 'default'}
                ghost={isFavorite}
                icon={isFavorite ? <StarFilled /> : <StarOutlined />}
                onClick={toggleFavorite}
              >
                {isFavorite ? '已收藏' : '收藏'}
              </Button>
            </Flex>
          </Flex>
        </div>

        <div className="hot-live-toolbar">
          <Flex align="center" justify="space-between" gap={12} wrap>
            <Input
              allowClear
              prefix={<SearchOutlined />}
              placeholder="搜索当前榜单..."
              value={keyword}
              maxLength={80}
              className="hot-live-search-input"
              onChange={(event) =>
                setKeywordState({
                  source: resolvedSource,
                  value: event.target.value,
                })
              }
            />
            <Flex align="center" gap={12} wrap>
              <Segmented<HotLiveViewMode>
                size="small"
                value={viewMode}
                onChange={handleViewModeChange}
                options={[
                  {
                    value: 'detail',
                    icon: <BarsOutlined />,
                    label: '详览',
                  },
                  {
                    value: 'compact',
                    icon: <AppstoreOutlined />,
                    label: '精简',
                  },
                ]}
              />
            </Flex>
          </Flex>
        </div>

        {listError != null && (
          <div style={{ padding: 16 }}>
            <Alert
              type="error"
              showIcon
              title="榜单获取失败"
              description={describeAdminError(listError)}
              action={
                <Button size="small" onClick={handleRefresh}>
                  重试
                </Button>
              }
            />
          </div>
        )}

        {!listError && activeListData?.message && (
          <div style={{ padding: '12px 20px 0' }}>
            <Alert
              type="warning"
              showIcon
              title="上游平台返回异常或暂时无数据"
              description={activeListData.message}
            />
          </div>
        )}

        {listLoading && !activeListData ? (
          <div style={{ padding: 20 }}>
            <Skeleton active paragraph={{ rows: 8 }} />
          </div>
        ) : !listLoading && !listError && filteredItems.length === 0 ? (
          <div style={{ padding: '32px 16px' }}>
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={
                hasActiveFilter ? '没有符合筛选条件的热点' : '当前榜单暂无数据'
              }
            >
              {hasActiveFilter && (
                <Button
                  onClick={() =>
                    setKeywordState({ source: resolvedSource, value: '' })
                  }
                >
                  清除筛选
                </Button>
              )}
            </Empty>
          </div>
        ) : (
          <div className="hot-live-list">
            {filteredItems.map(({ rank, key, item }) => {
              const href = sanitizeHttpUrl(item.url || item.mobileUrl);
              const coverUrl = sanitizeHttpUrl(item.cover);
              const hotText = formatHotScore(item.hot);
              const timeText = formatHotItemTime(item.timestamp);
              const rankClass =
                rank <= 3 ? `hot-live-rank is-top-${rank}` : 'hot-live-rank';

              if (viewMode === 'compact') {
                return (
                  <div key={key} className="hot-live-row is-compact">
                    <span className={rankClass}>
                      {String(rank).padStart(2, '0')}
                    </span>
                    <div className="hot-live-row-main">
                      {href ? (
                        <Typography.Link
                          href={href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="hot-live-title-link"
                        >
                          {item.title}
                        </Typography.Link>
                      ) : (
                        <Typography.Text className="hot-live-title-link">
                          {item.title}
                        </Typography.Text>
                      )}
                    </div>
                    <Flex
                      align="center"
                      gap={12}
                      className="hot-live-compact-meta"
                    >
                      {hotText && (
                        <Typography.Text type="danger" style={{ fontSize: 12 }}>
                          <FireOutlined style={{ marginInlineEnd: 3 }} />
                          {hotText}
                        </Typography.Text>
                      )}
                      {timeText && (
                        <Typography.Text
                          type="secondary"
                          style={{ fontSize: 12 }}
                        >
                          {timeText}
                        </Typography.Text>
                      )}
                      <Button
                        size="small"
                        type="link"
                        icon={<BulbOutlined />}
                        onClick={() => openInterpret(item)}
                      >
                        AI 解读
                      </Button>
                    </Flex>
                  </div>
                );
              }

              return (
                <div key={key} className="hot-live-row">
                  <span className={rankClass}>
                    {String(rank).padStart(2, '0')}
                  </span>

                  <div className="hot-live-row-main">
                    {href ? (
                      <Typography.Link
                        href={href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="hot-live-title-link"
                      >
                        {item.title}
                      </Typography.Link>
                    ) : (
                      <Typography.Text className="hot-live-title-link">
                        {item.title}
                      </Typography.Text>
                    )}

                    {item.desc && (
                      <Typography.Paragraph
                        type="secondary"
                        className="hot-live-desc"
                      >
                        {item.desc}
                      </Typography.Paragraph>
                    )}

                    <Flex
                      align="center"
                      justify="space-between"
                      gap={12}
                      wrap
                      className="hot-live-item-footer"
                    >
                      <Space size={12} wrap>
                        {hotText && (
                          <Typography.Text
                            style={{ fontSize: 12, color: '#cf1322' }}
                          >
                            <FireOutlined style={{ marginInlineEnd: 4 }} />
                            {hotText} 热度
                          </Typography.Text>
                        )}
                        {timeText && (
                          <Typography.Text
                            type="secondary"
                            style={{ fontSize: 12 }}
                          >
                            <ClockCircleOutlined
                              style={{ marginInlineEnd: 4 }}
                            />
                            {timeText}
                          </Typography.Text>
                        )}
                        {item.author && (
                          <Typography.Text
                            type="secondary"
                            style={{ fontSize: 12 }}
                          >
                            {item.author}
                          </Typography.Text>
                        )}
                      </Space>

                      <Button
                        size="small"
                        type="link"
                        icon={<BulbOutlined />}
                        onClick={() => openInterpret(item)}
                      >
                        AI 解读
                      </Button>
                    </Flex>
                  </div>

                  {coverUrl && (
                    <HotItemThumbnail src={coverUrl} alt={item.title} />
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Card>

      <HotLiveInterpretDrawer
        open={interpretOpen}
        item={interpretItem}
        sourceTitle={
          activeListData?.title ||
          activeSourceInfo?.title ||
          resolvedSource ||
          ''
        }
        aiAvailable={aiInterpretInfo.available}
        searchAvailable={aiInterpretInfo.searchAvailable}
        loading={interpretLoading}
        error={interpretError}
        result={interpretResult}
        onClose={() => {
          interpretAbortRef.current?.abort();
          setInterpretOpen(false);
        }}
        onRetry={(forceRefresh) => {
          if (resolvedSource && interpretItem) {
            void runInterpret(resolvedSource, interpretItem, forceRefresh);
          }
        }}
      />
    </Flex>
  );
}
