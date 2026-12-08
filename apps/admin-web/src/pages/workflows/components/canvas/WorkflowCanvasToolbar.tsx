import type { ReactNode } from 'react';
import {
  ApartmentOutlined,
  AppstoreOutlined,
  PlayCircleOutlined,
  RedoOutlined,
  RollbackOutlined,
  RocketOutlined,
  SaveOutlined,
  SettingOutlined,
  UndoOutlined,
} from '@ant-design/icons';
import { Badge, Button, Popconfirm, Segmented, Tooltip } from 'antd';

export type WorkflowEditorViewMode = 'canvas' | 'list' | 'form' | 'json';

export interface WorkflowCanvasToolbarProps {
  hasPendingEditorDraft: boolean;
  savingDraft: boolean;
  savingLayout: boolean;
  layoutDirty: boolean;
  canUndo: boolean;
  canRedo: boolean;
  viewMode: WorkflowEditorViewMode;
  onChangeViewMode: (mode: WorkflowEditorViewMode) => void;
  onOpenPaletteDrawer?: () => void;
  inspectorToggle?: ReactNode;
  debugControl: ReactNode;
  onOpenSettings?: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onAutoLayout?: () => void;
  onSaveDraft: () => void;
  onRunPreview?: () => void;
  onSaveVersion?: () => void;
  onResetPendingDraft?: () => void;
  previewRunning?: boolean;
  publishing?: boolean;
}

export function WorkflowCanvasToolbar({
  hasPendingEditorDraft,
  savingDraft,
  savingLayout,
  layoutDirty,
  canUndo,
  canRedo,
  viewMode,
  onChangeViewMode,
  onOpenPaletteDrawer,
  inspectorToggle,
  debugControl,
  onOpenSettings,
  onUndo,
  onRedo,
  onAutoLayout,
  onSaveDraft,
  onRunPreview,
  onSaveVersion,
  onResetPendingDraft,
  previewRunning = false,
  publishing = false,
}: WorkflowCanvasToolbarProps) {
  return (
    <header className="wf-canvas-toolbar" aria-label="工作流操作栏">
      <div className="wf-toolbar-views">
        <Segmented<WorkflowEditorViewMode>
          aria-label="工作台视图"
          size="small"
          value={viewMode}
          onChange={onChangeViewMode}
          options={[
            { label: '画布', value: 'canvas' },
            { label: '列表', value: 'list' },
            { label: '表单', value: 'form' },
            { label: 'JSON', value: 'json' },
          ]}
        />
        {onOpenPaletteDrawer && (
          <Button
            size="small"
            icon={<AppstoreOutlined />}
            onClick={onOpenPaletteDrawer}
          >
            节点库
          </Button>
        )}
        {inspectorToggle}
      </div>

      <div className="wf-toolbar-actions">
        <Tooltip title="撤销（Ctrl/Cmd + Z）">
          <Button
            size="small"
            icon={<UndoOutlined />}
            aria-label="撤销"
            disabled={!canUndo}
            onClick={onUndo}
          />
        </Tooltip>
        <Tooltip title="重做（Ctrl/Cmd + Shift + Z）">
          <Button
            size="small"
            icon={<RedoOutlined />}
            aria-label="重做"
            disabled={!canRedo}
            onClick={onRedo}
          />
        </Tooltip>
        {onAutoLayout && (
          <Tooltip title="自动整理节点坐标">
            <Button
              size="small"
              icon={<ApartmentOutlined />}
              onClick={onAutoLayout}
            >
              自动排版
            </Button>
          </Tooltip>
        )}
        {debugControl}
        {onOpenSettings && (
          <Button
            size="small"
            icon={<SettingOutlined />}
            onClick={onOpenSettings}
          >
            流程设置
          </Button>
        )}
        <Badge dot={layoutDirty} color="orange">
          <Button
            type="primary"
            size="small"
            icon={<SaveOutlined />}
            loading={savingDraft || savingLayout}
            aria-label={layoutDirty ? '保存草稿，布局有未保存改动' : undefined}
            title={layoutDirty ? '布局有未保存改动' : undefined}
            onClick={onSaveDraft}
          >
            保存草稿
          </Button>
        </Badge>
        {onRunPreview && (
          <Button
            size="small"
            icon={<PlayCircleOutlined />}
            loading={previewRunning}
            onClick={onRunPreview}
          >
            实时试跑
          </Button>
        )}
        {onSaveVersion && (
          <Button
            size="small"
            icon={<RocketOutlined />}
            loading={publishing}
            onClick={onSaveVersion}
          >
            保存执行版本
          </Button>
        )}
        {hasPendingEditorDraft && onResetPendingDraft && (
          <Popconfirm
            title="确定放弃当前待修复草稿吗？"
            description="放弃后将恢复为最近一次完整有效的定义（保留现有节点坐标）。"
            okText="确认放弃"
            cancelText="取消"
            okButtonProps={{ danger: true }}
            onConfirm={onResetPendingDraft}
          >
            <Button size="small" danger icon={<RollbackOutlined />}>
              放弃待修复草稿
            </Button>
          </Popconfirm>
        )}
      </div>
    </header>
  );
}
