import { useCallback, useEffect, useRef, useState } from 'react';

/** 保留同一查询的已有数据，并在切换查询或离开页面时忽略过期响应。 */
export function useRequest<T>(fetchData: () => Promise<T>, revision = 0) {
  const version = useRef(0);
  const [value, setValue] = useState<{ source: typeof fetchData; data: T }>();
  const [failure, setFailure] = useState<{
    source: typeof fetchData;
    error: unknown;
  }>();
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    const request = ++version.current;
    setFailure(undefined);
    setLoading(true);
    try {
      const data = await fetchData();
      if (request === version.current) setValue({ source: fetchData, data });
    } catch (error) {
      if (request === version.current) setFailure({ source: fetchData, error });
    } finally {
      if (request === version.current) setLoading(false);
    }
  }, [fetchData]);

  useEffect(() => {
    void reload();
    return () => {
      version.current += 1;
    };
  }, [reload, revision]);

  return {
    data: value?.source === fetchData ? value.data : undefined,
    error: failure?.source === fetchData ? failure.error : undefined,
    loading:
      loading || (value?.source !== fetchData && failure?.source !== fetchData),
    reload,
  };
}
