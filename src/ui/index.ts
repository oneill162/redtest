/** RedLab UI kit. Import everything from '@/ui'. Live reference: #/_ui in the running app. */

// Layout
export { Page, Section, APP_NAME, type PageProps, type SectionProps } from './layout/Page';
export { Workspace, type WorkspaceProps } from './layout/Workspace';
export { Card, type CardProps } from './layout/Card';
export { Grid, type GridProps } from './layout/Grid';
export { Stack, Row, Spacer, type StackProps, type RowProps } from './layout/Stack';
export { Divider, type DividerProps } from './layout/Divider';
export { Toolbar, ToolbarGroup, ToolbarSeparator, type ToolbarProps, type ToolbarGroupProps } from './layout/Toolbar';

// Actions
export { Button, type ButtonProps, type ButtonVariant } from './actions/Button';
export { IconButton, type IconButtonProps } from './actions/IconButton';

// Inputs
export { Field, useFieldControl, type FieldProps, type FieldControl } from './inputs/Field';
export { TextInput, type TextInputProps } from './inputs/TextInput';
export { NumberInput, type NumberInputProps } from './inputs/NumberInput';
export { TextArea, type TextAreaProps } from './inputs/TextArea';
export { Select, type SelectProps, type SelectOption } from './inputs/Select';
export { Checkbox, type CheckboxProps } from './inputs/Checkbox';
export { Switch, type SwitchProps } from './inputs/Switch';
export { RadioGroup, type RadioGroupProps, type RadioOption } from './inputs/RadioGroup';
export { SegmentedControl, type SegmentedControlProps, type SegmentOption } from './inputs/SegmentedControl';
export { Slider, type SliderProps } from './inputs/Slider';
export { SearchInput, type SearchInputProps } from './inputs/SearchInput';

// Navigation
export { Tabs, TabPanel, tabId, panelId, type TabsProps, type TabItem, type TabPanelProps } from './navigation/Tabs';
export { Breadcrumbs, type BreadcrumbsProps, type BreadcrumbItem } from './navigation/Breadcrumbs';
export { StepList, Stepper, type StepListProps, type StepperProps, type Step, type StepState } from './navigation/StepList';

// Feedback
export { Badge, Tag, type BadgeProps, type TagProps } from './feedback/Badge';
export { StatusDot, STATUS_LABEL, type StatusDotProps, type Status } from './feedback/StatusDot';
export { ProgressBar, ProgressRing, Meter, meterLevel, type ProgressBarProps, type ProgressRingProps, type MeterProps } from './feedback/Progress';
export { Callout, type CalloutProps, type CalloutTone } from './feedback/Callout';
export { EmptyState, type EmptyStateProps } from './feedback/EmptyState';
export { Spinner, type SpinnerProps } from './feedback/Spinner';
export { Skeleton, type SkeletonProps } from './feedback/Skeleton';
export { ToastHost } from './feedback/ToastHost';
export { toast, toastStore, createToastStore, type ToastOptions, type ToastTone } from './feedback/toastStore';
export { Stat, type StatProps, type StatDelta } from './feedback/Stat';
export { Sparkline, type SparklineProps } from './feedback/Sparkline';
export { DataTable, type DataTableProps, type DataTableColumn } from './feedback/DataTable';
export { KeyValue, type KeyValueProps, type KeyValueItem } from './feedback/KeyValue';

// Overlays
export { Modal, type ModalProps } from './overlays/Modal';
export { Sheet, type SheetProps } from './overlays/Sheet';
export { Popover, type PopoverProps } from './overlays/Popover';
export { Tooltip, type TooltipProps } from './overlays/Tooltip';
export { Menu, type MenuProps, type MenuItem, type MenuAction } from './overlays/Menu';
export { ConfirmHost } from './overlays/ConfirmHost';
export { confirm, type ConfirmOptions } from './overlays/confirmStore';

// Domain helpers
export { Term, type TermProps } from './domain/Term';
export { Kbd } from './domain/Kbd';
export { CodeBlock, commandsOf, type CodeBlockProps } from './domain/CodeBlock';
export { Icon, renderIcon, registerIcons, hasIcon, iconNames, type IconProps, type IconName, type IconLike } from './domain/Icon';
export { ErrorBoundary, type ErrorBoundaryProps } from './domain/ErrorBoundary';
export { ThemeToggle, ThemeSelect } from './domain/ThemeToggle';

// Hooks
export * from './hooks';
