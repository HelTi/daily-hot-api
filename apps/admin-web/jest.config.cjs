const path = require('node:path');

/**
 * admin-web 纯前端逻辑单元测试配置（适配、图编辑纯函数、编辑器状态机）。
 * 使用根目录已安装的 ts-jest / jest，避免引入额外的浏览器测试运行时。
 */
module.exports = {
  rootDir: path.resolve(__dirname, '../..'),
  testEnvironment: 'node',
  moduleFileExtensions: ['ts', 'tsx', 'js', 'json'],
  testMatch: ['<rootDir>/apps/admin-web/test/**/*.spec.ts'],
  moduleDirectories: [
    'node_modules',
    path.resolve(__dirname, 'node_modules'),
  ],
  moduleNameMapper: {
    '^@contracts$': '<rootDir>/src/admin/contracts.ts',
    '^src/(.*)$': '<rootDir>/src/$1',
  },
  transform: {
    '^.+\\.tsx?$': [
      'ts-jest',
      {
        tsconfig: path.resolve(__dirname, 'tsconfig.jest.json'),
      },
    ],
  },
};
