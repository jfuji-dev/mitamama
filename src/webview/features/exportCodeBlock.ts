import { LanguageDescription } from "@codemirror/language";
import { oneDarkHighlightStyle } from "@codemirror/theme-one-dark";
import { highlightCode } from "@lezer/highlight";

/**
 * HTML / PDF の書き出し用に、普通のコードブロックを静的な HTML にする。
 *
 * 画面のコードブロックは CodeMirror のエディタで、画面外にあると Crepe が描画しない
 * （ソースだけの placeholder になる）。長いコードは見えている行しか DOM に無く、
 * 画面内のものもカーソル行の強調や折りたたみの印といった編集用の表示を含む。
 * そこで書き出しでは、画面内外を問わず全部のコードブロックをここで描き直して見た目を揃える。
 *
 * 色分けは画面と同じ材料を使う: 言語の判定と構文解析は Crepe の CodeMirror に渡している
 * 言語一覧（codeBlockConfig.languages、@codemirror/language-data）、配色は Crepe が
 * CodeMirror のテーマに使っている one-dark のハイライト定義。寸法と行番号は
 * styles/export-code.css で画面（CodeMirror の basicSetup）に合わせてある。
 * 紙では横にスクロールできないので、長い行は折り返す。
 */
export async function renderCodeBlockForExport(
  doc: Document,
  source: string,
  language: string,
  languages: readonly LanguageDescription[],
): Promise<HTMLElement> {
  const lines = await highlightLines(doc, source, language, languages);
  const code = doc.createElement("div");
  code.className = "export-code";
  lines.forEach((content, index) => {
    const line = doc.createElement("div");
    line.className = "export-code-line";
    const number = doc.createElement("span");
    number.className = "export-code-number";
    number.textContent = String(index + 1);
    const text = doc.createElement("span");
    text.className = "export-code-text";
    if (content.length === 0) {
      // 空行も 1 行分の高さを持たせる
      text.appendChild(doc.createElement("br"));
    } else {
      text.append(...content);
    }
    line.append(number, text);
    code.appendChild(line);
  });
  return code;
}

/** 色分け（one-dark）のクラスに対応する CSS。書き出す HTML に入れる。 */
export function exportCodeHighlightCss(): string {
  return oneDarkHighlightStyle.module?.getRules() ?? "";
}

/** ソースを行ごとに分け、各行を色分け済みのノードの並びにする。言語が分からなければ色分けしない。 */
async function highlightLines(
  doc: Document,
  source: string,
  language: string,
  languages: readonly LanguageDescription[],
): Promise<Node[][]> {
  const lines: Node[][] = [[]];
  const parser = await loadParser(language, languages);
  if (!parser) {
    return source.split("\n").map((text) => (text ? [doc.createTextNode(text)] : []));
  }
  highlightCode(
    source,
    parser.parse(source),
    oneDarkHighlightStyle,
    (text, classes) => {
      const current = lines[lines.length - 1]!;
      if (!classes) {
        current.push(doc.createTextNode(text));
        return;
      }
      const span = doc.createElement("span");
      span.className = classes;
      span.textContent = text;
      current.push(span);
    },
    () => {
      lines.push([]);
    },
  );
  return lines;
}

async function loadParser(language: string, languages: readonly LanguageDescription[]) {
  const name = language.trim();
  if (!name) {
    return undefined;
  }
  const description = LanguageDescription.matchLanguageName(languages, name, true);
  if (!description) {
    return undefined;
  }
  try {
    const support = await description.load();
    return support.language.parser;
  } catch {
    return undefined;
  }
}
