import { t } from "./l10n";
import {
  MERMAID_COLOR_MODES,
  MERMAID_COPY_THEMES,
  MERMAID_LAYOUTS,
  MERMAID_LOOKS,
  PREVIEW_STYLES,
  type MermaidColorMode,
  type MermaidCopyTheme,
  type MermaidLayout,
  type MermaidLook,
  type PreviewStyle,
} from "../previewStyles";
import type { ExportFormat } from "../messages";
import { checkIcon, exportIcon, folderIcon, hamburgerIcon } from "./icons";

export interface PreviewMenuCallbacks {
  onSelectPreviewStyle: (style: PreviewStyle) => void;
  onSelectMermaidLook: (look: MermaidLook) => void;
  onSelectMermaidLayout: (layout: MermaidLayout) => void;
  onSelectMermaidColorMode: (mode: MermaidColorMode) => void;
  onSelectMermaidCopyTheme: (theme: MermaidCopyTheme) => void;
  onConfigureImageFolder: () => void;
  onExport: (format: ExportFormat) => void;
}

export interface PreviewMenu {
  element: HTMLElement;
  /** setPreviewStyle 受信時など、外部要因での状態変化をメニューの見た目に反映する。 */
  setActiveStyle: (style: PreviewStyle) => void;
  /** setPreviewStyle 受信時など、外部要因での見た目変化をメニューの見た目に反映する。 */
  setActiveMermaidLook: (look: MermaidLook) => void;
  /** setPreviewStyle 受信時など、外部要因でのレイアウト変化をメニューの見た目に反映する。 */
  setActiveMermaidLayout: (layout: MermaidLayout) => void;
  /** setPreviewStyle 受信時など、外部要因での図の配色の変化をメニューの見た目に反映する。 */
  setActiveMermaidColorMode: (mode: MermaidColorMode) => void;
  /** setPreviewStyle 受信時など、外部要因でのコピー時の配色の変化をメニューの見た目に反映する。 */
  setActiveMermaidCopyTheme: (theme: MermaidCopyTheme) => void;
}

/**
 * メニューは「セクション（見出し + 項目の並び）」の配列として定義する。
 * 項目は2種類だけ：
 *  - radio: 選択肢の中から1つを選ぶ設定。現在値の項目にチェックが付く
 *           （表示スタイルのように、状態を持ちその場で切り替えるもの向け）
 *  - action: クリックすると一度きりの処理を実行する項目
 *           （設定ダイアログを開く、等の副作用向け）
 *
 * 今後オプションが増える場合は
 *  - 既存カテゴリに項目を追加するなら、対応する section の items に push するだけ
 *  - 新しいカテゴリを追加するなら、SECTIONS 配列に新しい MenuSection を1つ足すだけ
 * でよい。セクション同士は自動的に区切り線で分けて描画される。
 */
interface MenuRadioItem {
  kind: "radio";
  id: string;
  label: string;
  onSelect: () => void;
}

interface MenuActionItem {
  kind: "action";
  id: string;
  label: string;
  /** 項目の先頭に置く任意のアイコン（SVG 文字列）。省略するとラベルのみ。 */
  icon?: string;
  onSelect: () => void;
}

type MenuItem = MenuRadioItem | MenuActionItem;

interface MenuSection {
  id: string;
  title: string;
  items: MenuItem[];
}

/** 1セクション分（見出し + 項目リスト）を描画する。 */
function renderSection(section: MenuSection, itemRows: Map<string, HTMLButtonElement>): HTMLElement {
  const wrapper = document.createElement("div");
  wrapper.className = "wysiwyg-menu-section";

  const titleId = `wysiwyg-menu-section-title-${section.id}`;
  const title = document.createElement("div");
  title.className = "wysiwyg-menu-section-title";
  title.id = titleId;
  title.textContent = section.title;
  wrapper.appendChild(title);

  const list = document.createElement("div");
  list.className = "wysiwyg-menu-section-items";
  list.setAttribute("role", "group");
  list.setAttribute("aria-labelledby", titleId);

  for (const item of section.items) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "wysiwyg-menu-item";

    if (item.kind === "radio") {
      row.setAttribute("role", "menuitemradio");
      const check = document.createElement("span");
      check.className = "wysiwyg-menu-item-leading wysiwyg-menu-item-check";
      check.innerHTML = checkIcon;
      row.appendChild(check);
    } else {
      row.setAttribute("role", "menuitem");
      if (item.icon) {
        const icon = document.createElement("span");
        icon.className = "wysiwyg-menu-item-leading wysiwyg-menu-item-icon";
        icon.innerHTML = item.icon;
        row.appendChild(icon);
      }
    }

    const label = document.createElement("span");
    label.className = "wysiwyg-menu-item-label";
    label.textContent = item.label;
    row.appendChild(label);

    row.addEventListener("click", () => item.onSelect());
    itemRows.set(item.id, row);
    list.appendChild(row);
  }

  wrapper.appendChild(list);
  return wrapper;
}

/**
 * 右上に浮かぶ小さな設定メニュー。セクション + 項目のフラットな構造にしてあり、
 * 折りたたみ操作なしで中身が常に見える（設定項目の数が少ないうちは、開閉より
 * 一覧性を優先したほうが分かりやすいため）。
 */
export function createPreviewMenu(callbacks: PreviewMenuCallbacks): PreviewMenu {
  const root = document.createElement("div");
  root.className = "wysiwyg-menu";

  const button = document.createElement("button");
  button.type = "button";
  button.className = "wysiwyg-menu-button";
  button.title = t("Preview settings");
  button.setAttribute("aria-haspopup", "true");
  button.setAttribute("aria-expanded", "false");
  button.innerHTML = hamburgerIcon;

  const panel = document.createElement("div");
  panel.className = "wysiwyg-menu-panel";
  panel.setAttribute("role", "menu");
  panel.hidden = true;

  function setOpen(open: boolean): void {
    panel.hidden = !open;
    button.setAttribute("aria-expanded", String(open));
  }

  // 「表示」（その場で切り替わるトグル設定）と「画像」（設定ダイアログを開く
  // 一度きりのアクション）の2セクション。性質が異なるため分けている。
  const sections: MenuSection[] = [
    {
      id: "preview",
      title: t("Style"),
      items: PREVIEW_STYLES.map((item) => ({
        kind: "radio",
        id: `preview-style:${item.value}`,
        label: t(item.label),
        onSelect: () => {
          callbacks.onSelectPreviewStyle(item.value);
          setOpen(false);
        },
      })),
    },
    {
      id: "mermaid-look",
      title: t("Mermaid look"),
      items: MERMAID_LOOKS.map((item) => ({
        kind: "radio",
        id: `mermaid-look:${item.value}`,
        label: t(item.label),
        onSelect: () => {
          callbacks.onSelectMermaidLook(item.value);
          setOpen(false);
        },
      })),
    },
    {
      id: "mermaid-layout",
      title: t("Mermaid layout"),
      items: MERMAID_LAYOUTS.map((item) => ({
        kind: "radio",
        id: `mermaid-layout:${item.value}`,
        label: t(item.label),
        onSelect: () => {
          callbacks.onSelectMermaidLayout(item.value);
          setOpen(false);
        },
      })),
    },
    {
      id: "mermaid-color-mode",
      title: t("Mermaid colors"),
      items: MERMAID_COLOR_MODES.map((item) => ({
        kind: "radio",
        id: `mermaid-color-mode:${item.value}`,
        label: t(item.label),
        onSelect: () => {
          callbacks.onSelectMermaidColorMode(item.value);
          setOpen(false);
        },
      })),
    },
    {
      id: "mermaid-copy-theme",
      title: t("Mermaid image copy"),
      items: MERMAID_COPY_THEMES.map((item) => ({
        kind: "radio",
        id: `mermaid-copy-theme:${item.value}`,
        label: t(item.label),
        onSelect: () => {
          callbacks.onSelectMermaidCopyTheme(item.value);
          setOpen(false);
        },
      })),
    },
    {
      id: "image",
      title: t("Images"),
      items: [
        {
          kind: "action",
          id: "configure-image-folder",
          label: t("Image folder..."),
          icon: folderIcon,
          onSelect: () => {
            callbacks.onConfigureImageFolder();
            setOpen(false);
          },
        },
      ],
    },
    {
      id: "export",
      title: t("Export"),
      items: [
        {
          kind: "action",
          id: "export-html",
          label: t("Export as HTML..."),
          icon: exportIcon,
          onSelect: () => {
            callbacks.onExport("html");
            setOpen(false);
          },
        },
        {
          kind: "action",
          id: "export-pdf",
          label: t("Export as PDF..."),
          icon: exportIcon,
          onSelect: () => {
            callbacks.onExport("pdf");
            setOpen(false);
          },
        },
      ],
    },
  ];

  const itemRows = new Map<string, HTMLButtonElement>();
  sections.forEach((section, index) => {
    if (index > 0) {
      const divider = document.createElement("div");
      divider.className = "wysiwyg-menu-divider";
      divider.setAttribute("role", "separator");
      panel.appendChild(divider);
    }
    panel.appendChild(renderSection(section, itemRows));
  });

  const styleItemRows = new Map<PreviewStyle, HTMLButtonElement>();
  for (const item of PREVIEW_STYLES) {
    const rowEl = itemRows.get(`preview-style:${item.value}`);
    if (rowEl) {
      styleItemRows.set(item.value, rowEl);
    }
  }

  const lookItemRows = new Map<MermaidLook, HTMLButtonElement>();
  for (const item of MERMAID_LOOKS) {
    const rowEl = itemRows.get(`mermaid-look:${item.value}`);
    if (rowEl) {
      lookItemRows.set(item.value, rowEl);
    }
  }

  const layoutItemRows = new Map<MermaidLayout, HTMLButtonElement>();
  for (const item of MERMAID_LAYOUTS) {
    const rowEl = itemRows.get(`mermaid-layout:${item.value}`);
    if (rowEl) {
      layoutItemRows.set(item.value, rowEl);
    }
  }

  const colorModeItemRows = new Map<MermaidColorMode, HTMLButtonElement>();
  for (const item of MERMAID_COLOR_MODES) {
    const rowEl = itemRows.get(`mermaid-color-mode:${item.value}`);
    if (rowEl) {
      colorModeItemRows.set(item.value, rowEl);
    }
  }

  const copyThemeItemRows = new Map<MermaidCopyTheme, HTMLButtonElement>();
  for (const item of MERMAID_COPY_THEMES) {
    const rowEl = itemRows.get(`mermaid-copy-theme:${item.value}`);
    if (rowEl) {
      copyThemeItemRows.set(item.value, rowEl);
    }
  }

  button.addEventListener("click", (event) => {
    event.stopPropagation();
    setOpen(button.getAttribute("aria-expanded") !== "true");
  });
  document.addEventListener("click", (event) => {
    if (!root.contains(event.target as Node)) {
      setOpen(false);
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      setOpen(false);
    }
  });

  root.appendChild(button);
  root.appendChild(panel);

  return {
    element: root,
    setActiveStyle: (style) => {
      for (const [value, el] of styleItemRows) {
        el.classList.toggle("is-active", value === style);
        el.setAttribute("aria-checked", String(value === style));
      }
    },
    setActiveMermaidLook: (look) => {
      for (const [value, el] of lookItemRows) {
        el.classList.toggle("is-active", value === look);
        el.setAttribute("aria-checked", String(value === look));
      }
    },
    setActiveMermaidLayout: (layout) => {
      for (const [value, el] of layoutItemRows) {
        el.classList.toggle("is-active", value === layout);
        el.setAttribute("aria-checked", String(value === layout));
      }
    },
    setActiveMermaidColorMode: (mode) => {
      for (const [value, el] of colorModeItemRows) {
        el.classList.toggle("is-active", value === mode);
        el.setAttribute("aria-checked", String(value === mode));
      }
    },
    setActiveMermaidCopyTheme: (theme) => {
      for (const [value, el] of copyThemeItemRows) {
        el.classList.toggle("is-active", value === theme);
        el.setAttribute("aria-checked", String(value === theme));
      }
    },
  };
}
