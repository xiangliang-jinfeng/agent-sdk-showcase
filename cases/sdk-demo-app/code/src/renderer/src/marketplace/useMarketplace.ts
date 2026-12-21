import { useCallback, useEffect, useState } from 'react';
import { errText, type SkillDirView } from '../extensions/useExtensions';

export type MarketplaceItemType = 'plugin' | 'skill' | 'mcp-config';

export interface MarketplaceItemView {
  id: string;
  type: MarketplaceItemType;
  name: string;
  version: string;
  description: string;
  sdkApis: string[];
  demoNotes: string[];
  payloadDir: string;
}

export interface MarketplaceCatalogView {
  items: MarketplaceItemView[];
  errors: Array<{ id: string; message: string }>;
}

export interface MarketplaceItemStatusView {
  itemId: string;
  installed: boolean;
  detail?: string;
}

/**
 * 市场页状态：内置目录清单 + 每件商品的已装状态，
 * 安装/卸载经 preload 白名单 IPC 进入 main 进程的 MarketplaceService。
 */
export function useMarketplace(): {
  busy: boolean;
  appError: string | null;
  notice: string | null;
  setNotice: (text: string | null) => void;
  dismissError: () => void;
  catalog: MarketplaceCatalogView;
  statusOf: (itemId: string) => MarketplaceItemStatusView;
  skillDirs: SkillDirView[];
  installableSkillDirs: SkillDirView[];
  refresh: () => Promise<void>;
  install: (
    itemId: string,
    options: { scope?: 'user' | 'project' | 'local'; skillDirId?: string },
  ) => Promise<MarketplaceItemStatusView | null>;
  uninstall: (itemId: string) => Promise<MarketplaceItemStatusView | null>;
} {
  const [busy, setBusy] = useState(false);
  const [appError, setAppError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<MarketplaceCatalogView>({ items: [], errors: [] });
  const [statuses, setStatuses] = useState<Record<string, MarketplaceItemStatusView>>({});
  const [skillDirs, setSkillDirs] = useState<SkillDirView[]>([]);

  const run = useCallback(
    async <T,>(op: () => Promise<T>, errorPrefix: string): Promise<T | null> => {
      setBusy(true);
      try {
        return await op();
      } catch (error) {
        setAppError(`${errorPrefix}：${errText(error)}`);
        return null;
      } finally {
        setBusy(false);
      }
    },
    [],
  );

  const refresh = useCallback(async () => {
    await run(async () => {
      const [cat, st, dirs] = await Promise.all([
        window.sdkDemo.marketplace.catalog(),
        window.sdkDemo.marketplace.statuses(),
        window.sdkDemo.skills.listDirs(),
      ]);
      setCatalog(cat as MarketplaceCatalogView);
      setStatuses(
        Object.fromEntries(
          (st as MarketplaceItemStatusView[]).map((s) => [s.itemId, s]),
        ),
      );
      setSkillDirs(dirs as SkillDirView[]);
    }, '市场目录加载失败');
  }, [run]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const statusOf = useCallback(
    (itemId: string): MarketplaceItemStatusView =>
      statuses[itemId] ?? { itemId, installed: false },
    [statuses],
  );

  const install = useCallback(
    async (
      itemId: string,
      options: { scope?: 'user' | 'project' | 'local'; skillDirId?: string },
    ) => {
      const result = await run(
        () =>
          window.sdkDemo.marketplace.install({
            itemId,
            scope: options.scope,
            skillDirId: options.skillDirId,
          }) as Promise<MarketplaceItemStatusView>,
        `安装商品 ${itemId} 失败`,
      );
      if (result) {
        setStatuses((prev) => ({ ...prev, [result.itemId]: result }));
      }
      return result;
    },
    [run],
  );

  const uninstall = useCallback(
    async (itemId: string) => {
      const result = await run(
        () =>
          window.sdkDemo.marketplace.uninstall({ itemId }) as Promise<MarketplaceItemStatusView>,
        `卸载商品 ${itemId} 失败`,
      );
      if (result) {
        setStatuses((prev) => ({ ...prev, [result.itemId]: result }));
      }
      return result;
    },
    [run],
  );

  return {
    busy,
    appError,
    notice,
    setNotice,
    dismissError: () => setAppError(null),
    catalog,
    statusOf,
    skillDirs,
    installableSkillDirs: skillDirs.filter((d) => d.kind !== 'plugin'),
    refresh,
    install,
    uninstall,
  };
}