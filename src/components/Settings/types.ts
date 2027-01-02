/**
 * 统一设置面板的声明式 schema 类型
 */
import type { Component } from "vue";

export type SettingsControl =
  | "switch"
  | "select"
  | "slider"
  | "number"
  | "text"
  | "button"
  | "link"
  | "custom";

export interface SettingsOption {
  /** i18n key 或原始文本 */
  label: string;
  value: string | number;
  disabled?: boolean;
}

export interface SettingsItem {
  /** settingStore 字段名；有 model 或没有值的项只作唯一 id */
  key: string;
  /** i18n key 或原始文本 */
  label: string;
  /** i18n key 或原始文本。只写名字说不清的前提或代价，一行以内 */
  tip?: string;
  control: SettingsControl;
  /** 值不在 settingStore 里时，从哪里读、写到哪里 */
  model?: { get: () => unknown; set: (value: any) => void };
  options?: SettingsOption[];
  min?: number;
  max?: number;
  step?: number;
  /** number 的单位 */
  unit?: string;
  marks?: Record<number, string>;
  /** text 留空时显示的说明（i18n key 或原始文本） */
  placeholder?: string;
  /** button 文案（i18n key 或原始文本） */
  buttonText?: string;
  /** link 打开的分区；link 和 button 没有它时调用 onClick */
  to?: string;
  /** link 在箭头前显示的当前状态（i18n key 或原始文本） */
  status?: string;
  onClick?: () => void;
  /** 写入 settingStore 后触发的副作用 */
  onUpdate?: (value: unknown) => void;
  /** control:"custom" 时渲染的组件，根节点是若干 SettingsRow，或铺满卡片的一块 */
  component?: Component;
  /** 从这一项起另起一张卡片；文字是卡片上方的小标题，留空则没有标题 */
  group?: string;
  /** 在名字旁显示“开发中”标记 */
  dev?: boolean;
  /** 只用于搜索的补充文字 */
  keywords?: string;
  /** 可见性判定（默认可见） */
  show?: () => boolean;
  /** 禁用判定（默认不禁用） */
  disabled?: () => boolean;
}

export interface SettingsSection {
  key: string;
  /** i18n key 或原始文本 */
  label: string;
  /** 分区图标（@vicons 组件），用于侧栏导航 */
  icon?: Component;
  /** 上一级分区：有它的分区不进导航，由上一级里的 link 打开 */
  parent?: string;
  items: SettingsItem[];
}
