// @ts-check
import eslint from '@eslint/js';
import eslintPluginPrettierRecommended from 'eslint-plugin-prettier/recommended';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: ['eslint.config.mjs', 'healthcheck.js', 'ecosystem.config.cjs'],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  eslintPluginPrettierRecommended,
  {
    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.jest,
      },
      ecmaVersion: 5,
      sourceType: 'module',
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-floating-promises': 'warn',
      '@typescript-eslint/no-unsafe-argument': 'off',
      '@typescript-eslint/no-unsafe-call': 'off',
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
    },
  },
  {
    files: ['src/daily-brief/**/*.ts', 'src/news-brief/**/*.ts'],
    ignores: [
      'src/daily-brief/daily-brief.config.ts',
      'src/news-brief/news-brief.config.ts',
      '**/*.spec.ts',
    ],
    rules: {
      'no-restricted-imports': 'off',
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@nestjs/config',
              importNames: ['ConfigService'],
              message:
                '禁止直接导入 ConfigService，请使用 DailyBriefConfigService 或 NewsBriefConfigService。',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/monitor-events/**/*.ts'],
    ignores: ['**/*.spec.ts'],
    rules: {
      'no-restricted-imports': 'off',
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['../*'],
              allowTypeImports: true,
              message:
                'src/monitor-events 必须保持零外部业务依赖，跨模块仅允许 import type。',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/admin/contracts.ts'],
    rules: {
      'no-restricted-imports': 'off',
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['*', './*', '../*'],
              allowTypeImports: true,
              message:
                'src/admin/contracts.ts 为前后端共用纯类型文件，禁止引入任何运行时依赖，请改为 import type。',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['apps/admin-web/src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': 'off',
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'react-router',
              message:
                'apps/admin-web 使用自写 hash 路由（apps/admin-web/src/router.tsx），禁止引入 react-router。',
            },
            {
              name: 'react-router-dom',
              message:
                'apps/admin-web 使用自写 hash 路由（apps/admin-web/src/router.tsx），禁止引入 react-router-dom。',
            },
          ],
          patterns: [
            {
              group: ['@contracts'],
              allowTypeImports: true,
              message:
                'apps/admin-web 只允许 import type 引用 @contracts，禁止带入运行时依赖。',
            },
          ],
        },
      ],
    },
  },
);