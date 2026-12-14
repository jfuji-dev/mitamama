import * as vscode from 'vscode';
import { getPreviewStyleState } from './config';
import { DiffViewManager, SideBySideDiffDetector } from './diffView';
import {
  MERMAID_PREVIEW_VIEW_TYPE,
  MermaidPreviewManager,
  type MermaidCommandContext,
} from './mermaidPreviewPanel';
import { WysiwygEditorProvider } from './wysiwygEditorProvider';

export function activate(context: vscode.ExtensionContext): void {
  const mermaidPreviews = new MermaidPreviewManager(context.extensionUri, getPreviewStyleState);
  context.subscriptions.push(
    mermaidPreviews,
    vscode.window.registerWebviewPanelSerializer(MERMAID_PREVIEW_VIEW_TYPE, mermaidPreviews),
  );

  const provider = new WysiwygEditorProvider(context, mermaidPreviews);

  // 左右に並んだ差分（ソース管理ビューで変更ファイルを選んだときなど）を、
  // 差分をハイライトした 1 画面のタブに差し替える。
  const diffViews = new DiffViewManager((panel, getDocument, options) =>
    provider.attach(panel, getDocument, options),
  );
  const diffDetector = new SideBySideDiffDetector((diff) => void diffViews.open(diff));
  provider.onDidResolveEditor = (document, panel) => diffDetector.track(document, panel);
  context.subscriptions.push(
    diffViews,
    vscode.commands.registerCommand('mitamama.diff.nextChange', () => diffViews.navigate('next')),
    vscode.commands.registerCommand('mitamama.diff.previousChange', () => diffViews.navigate('previous')),
    vscode.commands.registerCommand('mitamama.diff.openFile', () => diffViews.openFile()),
  );

  context.subscriptions.push(
    vscode.window.registerCustomEditorProvider(
      WysiwygEditorProvider.viewType,
      provider,
      {
        webviewOptions: {
          // タブを隠したときに Milkdown の undo 履歴とスクロール位置を失わないため
          retainContextWhenHidden: true,
          // Cmd/Ctrl+F で VSCode の検索欄を開けるようにする
          enableFindWidget: true,
        },
        supportsMultipleEditorsPerDocument: false,
      },
    ),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('mitamama.exportHtml', () => provider.exportActiveEditor('html')),
    vscode.commands.registerCommand('mitamama.exportPdf', () => provider.exportActiveEditor('pdf')),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('mitamama.open', (uri?: vscode.Uri) => {
      const target = uri ?? vscode.window.activeTextEditor?.document.uri;
      if (!target) {
        vscode.window.showInformationMessage(vscode.l10n.t('There is no Markdown file to open.'));
        return;
      }
      return vscode.commands.executeCommand(
        'vscode.openWith',
        target,
        WysiwygEditorProvider.viewType,
      );
    }),
  );

  // 以下は webview/context メニュー（mermaid 図の右クリック）専用のコマンド。
  // 引数には右クリック位置の data-vscode-context が展開されて渡ってくる。
  context.subscriptions.push(
    vscode.commands.registerCommand('mitamama.mermaid.openInEditor', (ctx?: MermaidCommandContext) => {
      if (typeof ctx?.mermaidSource === 'string') {
        mermaidPreviews.openPreview(ctx.mermaidSource, activeCustomEditorUri());
      }
    }),
    vscode.commands.registerCommand('mitamama.mermaid.copySource', (ctx?: MermaidCommandContext) => {
      const source = mermaidPreviews.sourceFor(ctx);
      if (source !== undefined) {
        void vscode.env.clipboard.writeText(source);
      }
    }),
    vscode.commands.registerCommand('mitamama.mermaid.resetPanZoom', (ctx?: MermaidCommandContext) => {
      mermaidPreviews.resetPanZoom(ctx);
    }),
  );
}

/** 右クリックされた WYSIWYG エディタ（＝アクティブなカスタムエディタ）の文書 URI。タブのタイトルに使う。 */
function activeCustomEditorUri(): vscode.Uri | undefined {
  const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
  return input instanceof vscode.TabInputCustom ? input.uri : undefined;
}

export function deactivate(): void {
  // 後始末は context.subscriptions に任せる
}
