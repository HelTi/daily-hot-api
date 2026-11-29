import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  adminWebMountCandidates,
  pickExistingAdminWebDirs,
} from './admin-http';

describe('admin web asset resolution', () => {
  let workspace: string;

  beforeEach(() => {
    workspace = mkdtempSync(join(tmpdir(), 'dha-admin-web-'));
  });

  afterEach(() => {
    rmSync(workspace, { recursive: true, force: true });
  });

  const makeBuiltDir = (dir: string): string => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'index.html'),
      '<!doctype html><main id="root"></main>',
    );
    return dir;
  };

  it('keeps the packaged directory ahead of the workspace build output', () => {
    const candidates = adminWebMountCandidates();

    // 第一个候选是相对本文件定位的发布形态目录（编译后即 dist/admin-web）：
    // npm 包与镜像只带这一份，必须优先。
    expect(candidates[0]).toBe(join(__dirname, '..', 'admin-web'));
    // 第二个是仓库内 apps/admin-web/dist：pnpm dev 会清空 dist，需要它兜底。
    expect(candidates[1]).toBe(
      join(__dirname, '..', '..', 'apps', 'admin-web', 'dist'),
    );
    // 去重：同一目录不能挂两遍。
    expect(new Set(candidates).size).toBe(candidates.length);
  });

  it('falls back to the workspace build output when dist/admin-web was wiped', () => {
    const packaged = join(workspace, 'dist', 'admin-web');
    const workspaceBuild = makeBuiltDir(
      join(workspace, 'apps', 'admin-web', 'dist'),
    );

    // 模拟 pnpm dev：nest 的 deleteOutDir 清空了 dist/admin-web。
    expect(pickExistingAdminWebDirs([packaged, workspaceBuild])).toEqual([
      workspaceBuild,
    ]);
  });

  it('prefers the packaged directory when both exist and ignores dirs without index.html', () => {
    const packaged = makeBuiltDir(join(workspace, 'dist', 'admin-web'));
    const workspaceBuild = makeBuiltDir(
      join(workspace, 'apps', 'admin-web', 'dist'),
    );
    const empty = join(workspace, 'empty');

    expect(pickExistingAdminWebDirs([packaged, empty, workspaceBuild])).toEqual(
      [packaged, workspaceBuild],
    );
  });
});
