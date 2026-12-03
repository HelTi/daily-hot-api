import {
  ApartmentOutlined,
  AppstoreOutlined,
  ArrowLeftOutlined,
  BranchesOutlined,
  CheckCircleOutlined,
  EditOutlined,
  ExclamationCircleOutlined,
  LayoutOutlined,
  PlayCircleOutlined,
  RedoOutlined,
  RollbackOutlined,
  RocketOutlined,
  SafetyCertificateOutlined,
  SaveOutlined,
  SettingOutlined,
  SlidersOutlined,
  SyncOutlined,
  UndoOutlined,
  UnorderedListOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import {
  Button,
  Popconfirm,
  Segmented,
  Space,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { WorkflowEditorStatus } from '@contracts';

export type WorkflowEditorViewMode = 'canvas' | 'list';

export interface WorkflowCanvasToolbarProps {
  workflowName: string;
  workflowSlug?: string;
  editorStatus: WorkflowEditorStatus;
  hasPendingEditorDraft: boolean;
  isDraftDirty: boolean;
  isLayoutDirty: boolean;
  validating: boolean;
  savingDraft: boolean;
  savingLayout: boolean;
  canUndo: boolean;
  canRedo: boolean;
  viewMode: WorkflowEditorViewMode;
  isCompactViewport?: boolean;
  onBack?: () => void;
  onChangeViewMode: (mode: WorkflowEditorViewMode) => void;
  onOpenPaletteDrawer?: () => void;
  onOpenInspectorDrawer?: () => void;
  onOpenSettings?: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onAutoLayout: () => void;
  onSaveDraft: () => void;
  onValidateNow: () => void;
  onRunPreview?: () => void;
  onSaveVersion?: () => void;
  onResetPendingDraft?: () => void;
  previewRunning?: boolean;
  publishing?: boolean;
}

export function WorkflowCanvasToolbar({
  workflowName,
  workflowSlug,
  editorStatus,
  hasPendingEditorDraft,
  isDraftDirty,
  isLayoutDirty,
  validating,
  savingDraft,
  savingLayout,
  canUndo,
  canRedo,
  viewMode,
  isCompactViewport = false,
  onBack,
  onChangeViewMode,
  onOpenPaletteDrawer,
  onOpenInspectorDrawer,
  onOpenSettings,
  onUndo,
  onRedo,
  onAutoLayout,
  onSaveDraft,
  onValidateNow,
  onRunPreview,
  onSaveVersion,
  onResetPendingDraft,
  previewRunning = false,
  publishing = false,
}: WorkflowCanvasToolbarProps) {
  const isSaving = savingDraft || savingLayout;

  const statusTag = (() => {
    switch (editorStatus) {
      case 'conflict':
        return (
          <Tag icon={<WarningOutlined />} color="error">
            版本冲突
          </Tag>
        );
      case 'pending':
        return (
          <Tag icon={<ExclamationCircleOutlined />} color="warning">
            待修复草稿
          </Tag>
        );
      default:
        return (
          <Tag icon={<CheckCircleOutlined />} color="success">
            就绪
          </Tag>
        );
    }
  })();

  return (
    <header className="wf-canvas-toolbar" aria-label="工作流画布操作栏">
      <div className="wf-toolbar-left">
        {onBack ? (
          <Button
            type="text"
            size="small"
            icon={<ArrowLeftOutlined />}
            aria-label="返回工作流列表"
            onClick={onBack}
          >
            返回
          </Button>
        ) : null}
        <div className="wf-toolbar-identity">
          <Space wrap size={6} align="center">
            <BranchesOutlined style={{ color: '#2563eb' }} />
            <Typography.Text strong className="wf-toolbar-title">
              {workflowName || '未命名工作流'}
            </Typography.Text>
            {workflowSlug ? (
              <Typography.Text type="secondary" code>
                {workflowSlug}
              </Typography.Text>
            ) : null}
            {statusTag}
            {isDraftDirty ? (
              <Tag icon={<EditOutlined />} color="processing">
                业务未保存
              </Tag>
            ) : null}
            {isLayoutDirty ? (
              <Tag icon={<LayoutOutlined />} color="default">
                布局未保存
              </Tag>
            ) : null}
            {validating ? (
              <Tag icon={<SyncOutlined spin />} color="default">
                校验中
              </Tag>
            ) : null}
          </Space>
        </div>
      </div>

      <div className="wf-toolbar-actions">
        <Space wrap size={6}>
          {isCompactViewport && onOpenPaletteDrawer ? (
            <Button
              size="small"
              icon={<AppstoreOutlined />}
              onClick={onOpenPaletteDrawer}
            >
              节点库
            </Button>
          ) : null}
          {isCompactViewport && onOpenInspectorDrawer ? (
            <Button
              size="small"
              icon={<SlidersOutlined />}
              onClick={onOpenInspectorDrawer}
            >
              属性
            </Button>
          ) : null}

          <Segmented
            size="small"
            value={viewMode}
            onChange={(value) =>
              onChangeViewMode(value as WorkflowEditorViewMode)
            }
            options={[
              {
                label: '画布',
                value: 'canvas',
                icon: <ApartmentOutlined />,
              },
              {
                label: '列表辅助',
                value: 'list',
                icon: <UnorderedListOutlined />,
              },
            ]}
          />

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
          <Tooltip title="自动整理节点坐标（仅重排位置，不改变输入顺序）">
            <Button
              size="small"
              icon={<ApartmentOutlined />}
              onClick={onAutoLayout}
            >
              自动排版
            </Button>
          </Tooltip>

          <Button
            size="small"
            icon={<SafetyCertificateOutlined />}
            loading={validating}
            onClick={onValidateNow}
          >
            立即校验
          </Button>

          {onOpenSettings ? (
            <Button
              size="small"
              icon={<SettingOutlined />}
              onClick={onOpenSettings}
            >
              流程设置
            </Button>
          ) : null}

          <Button
            type="primary"
            size="small"
            icon={<SaveOutlined />}
            loading={isSaving}
            onClick={onSaveDraft}
          >
            保存草稿
          </Button>

          {onRunPreview ? (
            <Button
              size="small"
              icon={<PlayCircleOutlined />}
              loading={previewRunning}
              onClick={onRunPreview}
            >
              测试运行
            </Button>
          ) : null}

          {onSaveVersion ? (
            <Button
              size="small"
              icon={<RocketOutlined />}
              loading={publishing}
              onClick={onSaveVersion}
            >
              保存执行版本
            </Button>
          ) : null}

          {hasPendingEditorDraft && onResetPendingDraft ? (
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
          ) : null}
        </Space>
      </div>
    </header>
  );
}
