/**
 * Preprocessing & normalization utilities for Markdown + KaTeX mathematical and
 * scientific/chemical formulas, plus safe URL validation and clean plain-text
 * conversion for PDF export and clipboard copy.
 */

const CODE_FENCE_PLACEHOLDER_PREFIX = '\uE000LUC_FENCE_';
const CODE_INLINE_PLACEHOLDER_PREFIX = '\uE000LUC_INLINE_';
const PLACEHOLDER_SUFFIX = '\uE001';

const BARE_LATEX_COMMAND_RE =
  /\\(?:frac|dfrac|tfrac|cfrac|sqrt|nthroot|mathbf|mathit|mathrm|mathcal|mathbb|text|Delta|delta|alpha|beta|gamma|Gamma|theta|Theta|lambda|Lambda|mu|pi|Pi|sigma|Sigma|phi|Phi|omega|Omega|int|iint|iiint|oint|sum|prod|lim|infty|pm|mp|times|div|cdot|approx|neq|leq|geq|equiv|propto|rightarrow|leftarrow|leftrightarrow|Rightarrow|Leftarrow|Leftrightarrow|to|mapsto|ce|pu|vec|hat|bar|overline|underline|sin|cos|tan|log|ln|exp|partial|nabla)\b/;

const DISPLAY_ENV_NAMES =
  'equation|equation\\*|align|align\\*|aligned|gather|gather\\*|cases|pmatrix|bmatrix|vmatrix|matrix|Bmatrix|Vmatrix|split';

/**
 * Validates URLs rendered inside Markdown links so `javascript:`, `data:`,
 * `vbscript:`, etc. are neutralized cleanly.
 */
export function sanitizeMarkdownUrl(rawUrl: string): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return '#';
  if (trimmed.startsWith('#') || trimmed.startsWith('/')) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed, 'https://luc.ai');
    const protocol = parsed.protocol.toLowerCase();
    if (protocol === 'http:' || protocol === 'https:' || protocol === 'mailto:') {
      return trimmed;
    }
  } catch {
    return '#';
  }
  return '#';
}

function isLikelyCurrencyExpression(segment: string): boolean {
  return /^(?:US|R|CA|AU|NZ|HK|S)?\$\s?\d[\d.,]*$/.test(segment.trim());
}

/**
 * Escapes standalone currency occurrences like `$30` or `R$ 50` outside math
 * expressions so `remark-math` never treats two prices on a line as `$math$`.
 */
function escapeStandaloneCurrencies(line: string): string {
  return line.replace(
    /(^|[\s(>[\]«"'])((?:US|R|CA|AU|NZ|HK|S)?\$\s?\d[\d.,]*)(?=$|[\s.,;:!?)\]>»"'\-–—])/g,
    (full, prefix: string, currencyToken: string) => {
      if (!isLikelyCurrencyExpression(currencyToken)) return full;
      return `${prefix}${currencyToken.replace(/\$/g, '\\$')}`;
    }
  );
}

/**
 * Wraps bare LaTeX fragments outside existing `$...$` / `$$...$$` delimiters so
 * raw `\frac`, `\sqrt`, `\mathbf`, `\Delta`, `\ce`, etc. always render cleanly.
 */
function wrapBareLatexInNonMathLine(line: string): string {
  if (!BARE_LATEX_COMMAND_RE.test(line)) {
    return line;
  }

  const trimmed = line.trim();
  const prefixMatch = /^((?:>\s*)*(?:[-*+]|\d+[.)])\s+)?(.*)$/.exec(trimmed);
  const listPrefix = prefixMatch?.[1] ?? '';
  const body = (prefixMatch?.[2] ?? trimmed).trim();

  const wordLikeRuns = body
    .replace(/\\[a-zA-Z]+/g, ' ')
    .replace(/\b(?:sin|cos|tan|cot|sec|csc|log|ln|exp|lim|sup|inf|max|min|det|dim|ker|mod|dx|dy|dz|dt)\b/g, ' ')
    .match(/[A-Za-zÀ-ÿ]{3,}/g);
  const proseWordCount = wordLikeRuns ? wordLikeRuns.length : 0;

  if (proseWordCount === 0 && !body.includes(':') && !body.includes('$') && body.includes('\\')) {
    if (listPrefix) {
      return `${listPrefix}$${body}$`;
    }
    return `$$\n${body}\n$$`;
  }

  const latexToken =
    '(?:\\\\(?:frac|dfrac|tfrac|cfrac|sqrt|nthroot|mathbf|mathit|mathrm|mathbb|mathcal|text|ce|pu|vec|hat|bar|overline)\\s*(?:\\[[^\\]]*\\])?(?:\\{(?:[^{}]|\\{[^{}]*\\})*\\})+|\\\\(?:Delta|delta|alpha|beta|gamma|Gamma|theta|Theta|lambda|Lambda|mu|pi|Pi|sigma|Sigma|phi|Phi|omega|Omega|int|iint|sum|prod|lim|infty|pm|mp|times|div|cdot|approx|neq|leq|geq|equiv|propto|rightarrow|leftarrow|leftrightarrow|Rightarrow|Leftarrow|Leftrightarrow|partial|nabla)\\b(?:\\s*[_^]\\s*(?:\\{[^{}]*\\}|[A-Za-z0-9+-]+))?)';
  const mathAtom = `(?:[A-Za-z0-9_^{}().]*${latexToken}[A-Za-z0-9_^{}().]*|[A-Za-z0-9_^{}().]+)`;
  const bareExprRe = new RegExp(
    `(?:[A-Za-z0-9_^{}().]+\\s*[=<>≤≥≠≈+\\-*/·]\\s*)*${latexToken}(?:[A-Za-z0-9_^{}().]*)(?:\\s*[=<>≤≥≠≈+\\-*/·]\\s*${mathAtom})*`,
    'g'
  );

  return line.replace(bareExprRe, (match) => {
    const clean = match.trim();
    if (!clean) return match;
    const leadingWs = /^\s*/.exec(match)?.[0] ?? '';
    const trailingWs = /\s*$/.exec(match)?.[0] ?? '';
    return `${leadingWs}$${clean}$${trailingWs}`;
  });
}

function processNonMathText(segment: string): string {
  const lines = segment.split('\n');
  const out: string[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    let line = lines[i];

    // Normalize `#Title` -> `# Title` without touching `#anchor` or `#ffffff`
    line = line.replace(/^(#{1,6})([^\s#])/g, '$1 $2');

    // Escape currency `$30` outside math blocks
    line = escapeStandaloneCurrencies(line);

    // Wrap bare LaTeX commands outside math blocks
    line = wrapBareLatexInNonMathLine(line);

    // Ensure blank line before GFM table header when preceded directly by prose
    if (
      i > 0 &&
      /^\|.+\|\s*$/.test(line.trim()) &&
      i + 1 < lines.length &&
      /^\|[\s:|-]+\|\s*$/.test(lines[i + 1].trim()) &&
      out.length > 0 &&
      out[out.length - 1].trim() !== '' &&
      !out[out.length - 1].trim().startsWith('|')
    ) {
      out.push('');
    }

    out.push(line);
  }

  return out.join('\n');
}

/**
 * Normalizes AI Markdown & math delimiters into canonical GFM + `remark-math`
 * syntax (`$...$` inline and `$$...$$` display) while protecting code blocks
 * and preventing crashes on partial streaming formulas.
 */
export function preprocessMarkdownAndMath(
  raw: string,
  isStreaming = false
): string {
  if (!raw) return '';

  let text = raw.replace(/\r\n/g, '\n');

  // 1. Protect fenced code blocks (including unclosed trailing fence during streaming)
  const fencedBlocks: string[] = [];
  text = text.replace(/```[\s\S]*?```/g, (match) => {
    const idx = fencedBlocks.length;
    fencedBlocks.push(match);
    return `${CODE_FENCE_PLACEHOLDER_PREFIX}${idx}${PLACEHOLDER_SUFFIX}`;
  });

  if (isStreaming) {
    const unclosedFenceIdx = text.indexOf('```');
    if (unclosedFenceIdx !== -1) {
      const idx = fencedBlocks.length;
      fencedBlocks.push(text.slice(unclosedFenceIdx));
      text =
        text.slice(0, unclosedFenceIdx) +
        `${CODE_FENCE_PLACEHOLDER_PREFIX}${idx}${PLACEHOLDER_SUFFIX}`;
    }
  }

  // 2. Protect inline code spans
  const inlineCodeSpans: string[] = [];
  text = text.replace(/`[^`\n]+`/g, (match) => {
    const idx = inlineCodeSpans.length;
    inlineCodeSpans.push(match);
    return `${CODE_INLINE_PLACEHOLDER_PREFIX}${idx}${PLACEHOLDER_SUFFIX}`;
  });

  // 3. Normalize explicit LaTeX display/inline delimiters `\[...\]` and `\(...\)`
  text = text.replace(/\\\[([\s\S]*?)\\\]/g, (_m, inner: string) => {
    const trimmed = inner.trim();
    return trimmed ? `\n$$\n${trimmed}\n$$\n` : '';
  });

  text = text.replace(/\\\(([\s\S]*?)\\\)/g, (_m, inner: string) => {
    const trimmed = inner.trim();
    return trimmed ? `$${trimmed}$` : '';
  });

  // Expand standalone single-line `$$...$$` onto separate lines so remark-math creates a block katex-display
  text = text.replace(/^[ \t]*\$\$([^\n]+?)\$\$[ \t]*$/gm, (_m, inner: string) => {
    const trimmed = inner.trim();
    return trimmed ? `$$\n${trimmed}\n$$` : '';
  });

  // Escape standalone currency tokens (e.g. `$30 e $50`, `R$ 50`) outside `$$...$$` before inline `$...$` matching
  text = text
    .split(/(\$\$[\s\S]*?\$\$)/g)
    .map((segment, idx) => (idx % 2 === 1 ? segment : escapeStandaloneCurrencies(segment)))
    .join('');

  // 4. Trim accidental whitespace inside single-line `$ ... $`
  text = text.replace(/(?<!\\)\$([^$\n]+?)(?<!\\)\$/g, (full, inner: string, offset: number) => {
    if (text[offset - 1] === '$' || text[offset + full.length] === '$') {
      return full;
    }
    const trimmed = inner.trim();
    if (!trimmed) return full;
    return `$${trimmed}$`;
  });

  // 5. Wrap standalone `\begin{env}...\end{env}` blocks only outside existing `$$...$$` blocks
  const envRegex = new RegExp(
    `\\\\begin\\{(${DISPLAY_ENV_NAMES})\\}[\\s\\S]*?\\\\end\\{\\1\\}`,
    'g'
  );
  text = text
    .split(/(\$\$[\s\S]*?\$\$)/g)
    .map((segment, idx) => {
      if (idx % 2 === 1) return segment;
      return segment.replace(envRegex, (match) => `\n$$\n${match.trim()}\n$$\n`);
    })
    .join('');

  // 6. While streaming, safely balance a trailing unclosed `$$` or `\[` block
  if (isStreaming) {
    const openBlockCount = (text.match(/(?<!\\)\$\$/g) ?? []).length;
    if (openBlockCount % 2 === 1) {
      const lastOpen = text.lastIndexOf('$$');
      const trailing = text.slice(lastOpen + 2).trim();
      if (!trailing) {
        text = text.slice(0, lastOpen);
      } else {
        text = `${text}\n$$`;
      }
    }
    const unclosedBracket = text.lastIndexOf('\\[');
    if (unclosedBracket !== -1 && text.indexOf('\\]', unclosedBracket) === -1) {
      const trailing = text.slice(unclosedBracket + 2).trim();
      text = trailing
        ? `${text.slice(0, unclosedBracket)}\n$$\n${trailing}\n$$`
        : text.slice(0, unclosedBracket);
    }
  }

  // 7. Process only prose segments outside math blocks
  const mathSegmentRe = /(\$\$[\s\S]*?\$\$|(?<!\\)\$[^$\n]+?(?<!\\)\$)/g;
  const parts = text.split(mathSegmentRe);
  const processed = parts
    .map((part, idx) => {
      if (idx % 2 === 1) {
        return part;
      }
      return processNonMathText(part);
    })
    .join('');

  // 8. Restore inline code spans and fenced code blocks
  let restored = processed.replace(
    new RegExp(`${CODE_INLINE_PLACEHOLDER_PREFIX}(\\d+)${PLACEHOLDER_SUFFIX}`, 'g'),
    (_m, idxStr: string) => inlineCodeSpans[Number(idxStr)] ?? ''
  );

  restored = restored.replace(
    new RegExp(`${CODE_FENCE_PLACEHOLDER_PREFIX}(\\d+)${PLACEHOLDER_SUFFIX}`, 'g'),
    (_m, idxStr: string) => fencedBlocks[Number(idxStr)] ?? ''
  );

  // 9. Collapse excessive consecutive newlines while keeping clean paragraph spacing
  return restored.replace(/\n{3,}/g, '\n\n').trim();
}

const UNICODE_SUBSCRIPT_MAP: Record<string, string> = {
  '0': '₀',
  '1': '₁',
  '2': '₂',
  '3': '₃',
  '4': '₄',
  '5': '₅',
  '6': '₆',
  '7': '₇',
  '8': '₈',
  '9': '₉',
};

const UNICODE_SUPERSCRIPT_MAP: Record<string, string> = {
  '0': '⁰',
  '1': '¹',
  '2': '²',
  '3': '³',
  '4': '⁴',
  '5': '⁵',
  '6': '⁶',
  '7': '⁷',
  '8': '⁸',
  '9': '⁹',
  '+': '⁺',
  '-': '⁻',
};

function toUnicodeSubscript(digits: string): string {
  return digits
    .split('')
    .map((ch) => UNICODE_SUBSCRIPT_MAP[ch] ?? ch)
    .join('');
}

function toUnicodeSuperscript(chars: string): string {
  return chars
    .split('')
    .map((ch) => UNICODE_SUPERSCRIPT_MAP[ch] ?? ch)
    .join('');
}

function formatChemicalNotation(expr: string): string {
  return expr
    .replace(/<->|<=>/g, '⇌')
    .replace(/->/g, '→')
    .replace(/<-/g, '←')
    .replace(/([A-Za-z)\]])(\d+)/g, (_m, base: string, count: string) => `${base}${toUnicodeSubscript(count)}`)
    .replace(/\^([0-9+-]+)/g, (_m, charge: string) => toUnicodeSuperscript(charge))
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Converts LaTeX expressions inside text into clean, readable Unicode plain text
 * suitable for clipboard copy, Web Share, PDF generation, and speech synthesis.
 */
export function latexToReadablePlainText(input: string): string {
  if (!input) return '';
  let out = input
    .replace(/\$\$([\s\S]*?)\$\$/g, (_m, inner: string) => `\n${inner.trim()}\n`)
    .replace(/(?<!\\)\$([^$\n]+?)(?<!\\)\$/g, (_m, inner: string) => inner.trim())
    .replace(/\\\[([\s\S]*?)\\\]/g, (_m, inner: string) => `\n${inner.trim()}\n`)
    .replace(/\\\(([\s\S]*?)\\\)/g, (_m, inner: string) => inner.trim())
    .replace(/\\\$/g, '$');

  out = out.replace(/\\ce\{([^{}]+)\}/g, (_m, chem: string) => formatChemicalNotation(chem));

  for (let pass = 0; pass < 2; pass += 1) {
    out = out.replace(
      /\\(?:d|t|c)?frac\{([^{}]+)\}\{([^{}]+)\}/g,
      (_m, num: string, den: string) => {
        const cleanNum = num.trim();
        const cleanDen = den.trim();
        const simpleNum = /^[A-Za-z0-9]+$/.test(cleanNum);
        const simpleDen = /^[A-Za-z0-9]+$/.test(cleanDen);
        return `${simpleNum ? cleanNum : `(${cleanNum})`}/${simpleDen ? cleanDen : `(${cleanDen})`}`;
      }
    );
  }

  out = out
    .replace(/\\sqrt\[([^\]]+)\]\{([^{}]+)\}/g, '$1√($2)')
    .replace(/\\sqrt\{([^{}]+)\}/g, '√($1)')
    .replace(/\\(?:mathbf|mathit|mathrm|mathbb|mathcal|text|textbf|textit)\{([^{}]+)\}/g, '$1')
    .replace(/\\left\s*/g, '')
    .replace(/\\right\s*/g, '')
    .replace(/\\Delta/g, 'Δ')
    .replace(/\\delta/g, 'δ')
    .replace(/\\alpha/g, 'α')
    .replace(/\\beta/g, 'β')
    .replace(/\\gamma/g, 'γ')
    .replace(/\\theta/g, 'θ')
    .replace(/\\lambda/g, 'λ')
    .replace(/\\mu/g, 'μ')
    .replace(/\\pi/g, 'π')
    .replace(/\\sigma/g, 'σ')
    .replace(/\\Sigma/g, 'Σ')
    .replace(/\\omega/g, 'ω')
    .replace(/\\Omega/g, 'Ω')
    .replace(/\\infty/g, '∞')
    .replace(/\\pm/g, '±')
    .replace(/\\times/g, '×')
    .replace(/\\div/g, '÷')
    .replace(/\\cdot/g, '·')
    .replace(/\\approx/g, '≈')
    .replace(/\\neq/g, '≠')
    .replace(/\\leq/g, '≤')
    .replace(/\\geq/g, '≥')
    .replace(/\\equiv/g, '≡')
    .replace(/\\Rightarrow/g, '⇒')
    .replace(/\\Leftrightarrow/g, '⇔')
    .replace(/\\rightarrow|\\to/g, '→')
    .replace(/\\leftarrow/g, '←')
    .replace(/\\int/g, '∫')
    .replace(/\\sum/g, '∑')
    .replace(/\\prod/g, '∏')
    .replace(/\\partial/g, '∂')
    .replace(/\\nabla/g, '∇')
    .replace(/\^\{([0-9+-]+)\}/g, (_m, exp: string) => toUnicodeSuperscript(exp))
    .replace(/\^([0-9])/g, (_m, d: string) => toUnicodeSuperscript(d))
    .replace(/_\{([0-9]+)\}/g, (_m, sub: string) => toUnicodeSubscript(sub))
    .replace(/_([0-9])/g, (_m, d: string) => toUnicodeSubscript(d))
    .replace(/\\[,;! ]/g, ' ')
    .replace(/[ \t]{2,}/g, ' ');

  return out.trim();
}
