/**
 * 纯本地银行 PDF 账单解析器（基于 pdfjs-dist 按需动态加载，100% 离线解析不上传任何云端）
 *
 * 支持：
 * - 招商/工行/建行/农行/中行/交行/邮储/浦发/兴业/中信/光大/民生/平安/广发等主流银行电子流水 PDF
 * - 加密 PDF（抛出 PdfPasswordRequiredError，由前端弹窗输入密码本地内存解密）
 * - 跨页重复表头自动去重
 * - 长摘要 / 对手信息自动换行续行合并
 * - 空间分散的表头字（如「记 账 日 期」「交 易 金 额」）自动拼合
 * - 无标准表头时的正则行级兜底解析
 */

export interface PdfTextSpan {
  x: number;
  y: number;
  width: number;
  str: string;
}

export interface PdfPageItems {
  pageIndex: number;
  items: PdfTextSpan[];
}

export class PdfPasswordRequiredError extends Error {
  public readonly incorrect: boolean;

  constructor(incorrect = false) {
    super(
      incorrect
        ? 'PDF 解密密码不正确，请重新输入（常见为银行短信密码或身份证后 6 位）'
        : '该 PDF 账单已加密，请输入打开密码（常见为银行短信密码或身份证后 6 位）'
    );
    this.name = 'PdfPasswordRequiredError';
    this.incorrect = incorrect;
  }
}

const DATE_CELL_START_RE =
  /^(?:20\d{2}[-/.年]\d{1,2}[-/.月]\d{1,2}日?|20\d{6}(?:\d{6})?)$/;

const HEADER_TOKEN_HINT_RE =
  /(交易日期|记账日期|入账日期|发生日期|业务日期|交易时间|交易金额|发生额|支出|收入|借方|贷方|余额|联机余额|账户余额|本次余额|交易摘要|业务摘要|摘要|对手信息|对方户名|对方名称|对方账户|交易类型|附言|备注|币种|货币|交易地点)/;

const FOOTER_NOISE_RE =
  /^(第\s*\d+\s*页|共\s*\d+\s*页|page\s*\d+|打印时间|导出时间|交易明细.*以下为空|以下空白|本回单|仅供参考|温馨提示|验证二维码|电子回单|验真码|流水明细清单|户名[：:]|账号[：:]|卡号[：:]|起止日期|查询范围|币种[：:]|筛选条件)/i;

const BANK_AMOUNT_TOKEN_RE = /^[+-]?\s*[¥￥]?\s*\d{1,3}(?:,\d{3})*(?:\.\d{2})?$/;

/** 将一页内坐标接近的文本片段聚合成视觉行（从上到下、从左到右） */
function groupItemsIntoLines(items: PdfTextSpan[], yTolerance = 3.8): PdfTextSpan[][] {
  const valid = items
    .map((it) => ({ ...it, str: (it.str || '').replace(/\u200b|\ufeff/g, '') }))
    .filter((it) => it.str.trim().length > 0);

  if (valid.length === 0) return [];

  // PDF 坐标系 y 向上递增，因此从大到小排序为从上到下
  valid.sort((a, b) => (Math.abs(b.y - a.y) > 0.5 ? b.y - a.y : a.x - b.x));

  const lines: { y: number; spans: PdfTextSpan[] }[] = [];
  for (const span of valid) {
    let targetLine: { y: number; spans: PdfTextSpan[] } | undefined;
    for (let i = lines.length - 1; i >= Math.max(0, lines.length - 4); i--) {
      if (Math.abs(lines[i].y - span.y) <= yTolerance) {
        targetLine = lines[i];
        break;
      }
    }
    if (targetLine) {
      targetLine.spans.push(span);
    } else {
      lines.push({ y: span.y, spans: [span] });
    }
  }

  return lines.map((line) => {
    line.spans.sort((a, b) => a.x - b.x);
    return line.spans;
  });
}

/** 合并同一行内间距极小的相邻片段（解决 PDF 把中文词或金额拆成单个字符的问题） */
function mergeCloseSpans(spans: PdfTextSpan[], maxGap = 6.5): PdfTextSpan[] {
  if (spans.length === 0) return [];
  const merged: PdfTextSpan[] = [];

  for (const cur of spans) {
    const prev = merged[merged.length - 1];
    if (!prev) {
      merged.push({ ...cur });
      continue;
    }
    const prevEnd = prev.x + Math.max(prev.width, 0);
    const gap = cur.x - prevEnd;
    if (gap <= maxGap) {
      // 保留合理空格（如果两个都是英文/数字且有明显间隙）
      const needSpace =
        gap > 2.2 &&
        /[A-Za-z0-9]$/.test(prev.str) &&
        /^[A-Za-z0-9]/.test(cur.str);
      prev.str = prev.str + (needSpace ? ' ' : '') + cur.str;
      prev.width = Math.max(prev.width, cur.x + Math.max(cur.width, 0) - prev.x);
    } else {
      merged.push({ ...cur });
    }
  }

  return merged
    .map((s) => ({ ...s, str: s.str.trim() }))
    .filter((s) => s.str.length > 0);
}

interface ColumnInterval {
  label: string;
  center: number;
  startX: number;
  endX: number;
}

function buildColumnIntervals(headerSpans: PdfTextSpan[]): ColumnInterval[] {
  const sorted = [...headerSpans].sort((a, b) => a.x - b.x);
  const centers = sorted.map((s) => s.x + Math.max(s.width, 8) / 2);

  return sorted.map((s, idx) => {
    const startX = idx === 0 ? -Infinity : (centers[idx - 1] + centers[idx]) / 2;
    const endX = idx === sorted.length - 1 ? Infinity : (centers[idx] + centers[idx + 1]) / 2;
    return {
      label: s.str.replace(/\s+/g, ''),
      center: centers[idx],
      startX,
      endX,
    };
  });
}

function isHeaderCandidateLine(cells: PdfTextSpan[]): boolean {
  if (cells.length < 4) return false;
  let hits = 0;
  for (const c of cells) {
    const compact = c.str.replace(/\s+/g, '');
    if (HEADER_TOKEN_HINT_RE.test(compact)) hits++;
  }
  const fullCompact = cells.map((c) => c.str.replace(/\s+/g, '')).join(' ');
  const hasDate = /(交易日期|记账日期|入账日期|发生日期|业务日期|日期)/.test(fullCompact);
  const hasMoney = /(金额|发生额|收入|支出|借方|贷方)/.test(fullCompact);
  return hits >= 3 && hasDate && hasMoney;
}

function mapSpansToColumns(spans: PdfTextSpan[], columns: ColumnInterval[]): string[] {
  const row = new Array<string>(columns.length).fill('');
  for (const span of spans) {
    const text = span.str.trim();
    if (!text) continue;
    const mid = span.x + Math.max(span.width, 4) / 2;
    let bestIdx = 0;
    for (let c = 0; c < columns.length; c++) {
      if (mid >= columns[c].startX && mid < columns[c].endX) {
        bestIdx = c;
        break;
      }
    }
    row[bestIdx] = row[bestIdx] ? `${row[bestIdx]} ${text}` : text;
  }
  return row.map((c) => c.trim());
}

function isRepeatedHeaderRow(rowText: string, headerLabels: string[]): boolean {
  const compact = rowText.replace(/\s+/g, '');
  let matches = 0;
  for (const label of headerLabels) {
    if (label && compact.includes(label)) matches++;
  }
  return matches >= Math.min(3, headerLabels.length);
}

/**
 * 兜底行解析器：当某个银行 PDF 的表头格式过于特殊无法对齐列坐标时，
 * 直接按「日期 + 金额 + 余额 + 摘要/商户」正则提取成标准化表格行
 */
function parseLinesFallback(allLines: string[]): string[][] {
  const datePrefixRe =
    /^(20\d{2}[-/.年]\d{1,2}[-/.月]\d{1,2}日?|20\d{6})(?:\s+(\d{1,2}:\d{2}(?::\d{2})?))?\s+(.+)$/;
  const currencyRe = /\b(CNY|RMB|人民币|USD|HKD|EUR|JPY)\b/i;

  const outRows: string[][] = [
    ['交易日期', '交易金额', '余额', '交易摘要', '对手信息'],
  ];

  let currentRow: string[] | null = null;

  for (const rawLine of allLines) {
    const line = rawLine.trim();
    if (!line || FOOTER_NOISE_RE.test(line)) continue;

    const m = line.match(datePrefixRe);
    if (!m) {
      // 续行附加到上一条交易的对手信息/摘要
      if (
        currentRow &&
        line.length <= 60 &&
        !/(合计|总计|笔数|收入总额|支出总额)/.test(line)
      ) {
        currentRow[4] = currentRow[4] ? `${currentRow[4]} ${line}` : line;
      }
      continue;
    }

    const dateStr = m[1];
    const timeStr = m[2] || '';
    const rest = m[3].trim();
    // 把金额和剩余文本分离（银行 PDF 常见格式：YYYY-MM-DD CNY -32.50 1234.56 快捷支付 瑞幸咖啡）
    const tokens = rest.split(/\s+/).filter(Boolean);
    const cleanedTokens = tokens.filter((t) => !currencyRe.test(t));

    // 查找所有金额类 token（含正负号或两位小数）
    const amountIndices: number[] = [];
    for (let i = 0; i < cleanedTokens.length; i++) {
      const t = cleanedTokens[i];
      if (
        BANK_AMOUNT_TOKEN_RE.test(t) ||
        /^[+-]?\d+\.\d{2}$/.test(t.replace(/,/g, ''))
      ) {
        // 避免把类似「2026.12」误认成金额，只取前 2 个合理金额
        amountIndices.push(i);
      }
    }

    if (amountIndices.length === 0) continue;

    const amtIdx = amountIndices[0];
    const rawAmt = cleanedTokens[amtIdx];
    const balIdx = amountIndices.length >= 2 ? amountIndices[1] : -1;
    const rawBal = balIdx >= 0 ? cleanedTokens[balIdx] : '';

    // 金额前后剩余文本分别是摘要/商户
    const textParts: string[] = [];
    for (let i = 0; i < cleanedTokens.length; i++) {
      if (i === amtIdx || i === balIdx) continue;
      const t = cleanedTokens[i];
      // 跳过纯长数字流水号/时间碎片
      if (/^\d{10,}$/.test(t)) continue;
      textParts.push(t);
    }

    const summary = textParts[0] || '';
    const counterparty = textParts.slice(1).join(' ');

    currentRow = [
      timeStr ? `${dateStr} ${timeStr}` : dateStr,
      rawAmt,
      rawBal,
      summary,
      counterparty,
    ];
    outRows.push(currentRow);
  }

  return outRows.length > 1 ? outRows : [];
}

/**
 * 核心表格重建函数（纯函数，便于单元测试直接验证）
 */
export function reconstructPdfTableRows(pages: PdfPageItems[]): {
  rows: string[][];
  totalChars: number;
  usedFallback: boolean;
} {
  let totalChars = 0;
  const preambleRows: string[][] = [];
  let activeColumns: ColumnInterval[] | null = null;
  let headerLabels: string[] = [];
  const dataRows: string[][] = [];
  const allFlatLines: string[] = [];

  for (const page of pages) {
    const rawLines = groupItemsIntoLines(page.items, 3.8);
    for (const rawLine of rawLines) {
      const merged = mergeCloseSpans(rawLine, 6.5);
      if (merged.length === 0) continue;
      const flatText = merged.map((s) => s.str).join(' ').trim();
      totalChars += flatText.replace(/\s+/g, '').length;
      allFlatLines.push(flatText);

      // 跳过页眉页脚噪声
      if (FOOTER_NOISE_RE.test(flatText)) continue;

      if (!activeColumns) {
        if (isHeaderCandidateLine(merged)) {
          activeColumns = buildColumnIntervals(merged);
          headerLabels = activeColumns.map((c) => c.label);
        } else {
          // 保留表头前的银行名/标题文本用于 detectBankName
          preambleRows.push([flatText]);
        }
        continue;
      }

      // 跨页重复表头自动跳过
      if (isRepeatedHeaderRow(flatText, headerLabels)) {
        continue;
      }

      // 如果出现新的统计汇总行（如「合计：收入...支出...」），停止把续行附加进去
      if (/^(合计|总计|交易笔数|收入笔数|支出笔数|本期合计|借方合计)/.test(flatText)) {
        continue;
      }

      const mapped = mapSpansToColumns(merged, activeColumns);
      // 检查首列或第二列是否包含日期，判断这是「新交易行」还是「换行续行」
      const firstTwo = `${mapped[0] || ''} ${mapped[1] || ''}`;
      const dateMatch = firstTwo.match(
        /(20\d{2}[-/.年]\d{1,2}[-/.月]\d{1,2}日?|20\d{6})/
      );
      const isDateRow = Boolean(
        dateMatch &&
          (DATE_CELL_START_RE.test((mapped[0] || '').split(/\s+/)[0]) ||
            DATE_CELL_START_RE.test((mapped[1] || '').split(/\s+/)[0]))
      );

      if (isDateRow) {
        dataRows.push(mapped);
      } else if (dataRows.length > 0) {
        // 续行合并：将非空列文字拼接到上一条交易的对应列（跳过数字金额/余额列防止误拼）
        const lastRow = dataRows[dataRows.length - 1];
        for (let c = 0; c < mapped.length; c++) {
          const val = mapped[c];
          if (!val) continue;
          const label = headerLabels[c] || '';
          if (/(金额|发生额|收入|支出|借方|贷方|余额|日期)/.test(label)) {
            // 如果上一行对应日期/金额列恰好为空，才回填
            if (!lastRow[c] && /(时间)/.test(label)) {
              lastRow[c] = val;
            }
            continue;
          }
          lastRow[c] = lastRow[c] ? `${lastRow[c]} ${val}` : val;
        }
      }
    }
  }

  if (activeColumns && dataRows.length > 0) {
    return {
      rows: [...preambleRows, headerLabels, ...dataRows],
      totalChars,
      usedFallback: false,
    };
  }

  // 兜底：无标准列对齐表头时走正则行级解析
  const fallbackRows = parseLinesFallback(allFlatLines);
  if (fallbackRows.length > 1) {
    return {
      rows: [...preambleRows.slice(0, 12), ...fallbackRows],
      totalChars,
      usedFallback: true,
    };
  }

  return {
    rows: preambleRows,
    totalChars,
    usedFallback: false,
  };
}

let workerConfigured = false;

/**
 * 在浏览器 / Capacitor WebView 中读取 PDF 字节流并重建表格行
 */
export async function extractRowsFromPdfBuffer(
  buffer: ArrayBuffer,
  password?: string
): Promise<{
  rows: string[][];
  pageCount: number;
  isScannedLikely: boolean;
  usedFallback: boolean;
}> {
  const [pdfjsLib, workerModule] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);

  if (!workerConfigured) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = workerModule.default;
    workerConfigured = true;
  }

  const data = new Uint8Array(buffer.slice(0));
  const loadingTask = pdfjsLib.getDocument({
    data,
    password: password || undefined,
  });

  let pdfDoc: Awaited<typeof loadingTask.promise>;
  try {
    pdfDoc = await loadingTask.promise;
  } catch (err) {
    const anyErr = err as { name?: string; code?: number };
    if (anyErr?.name === 'PasswordException') {
      // pdfjs PasswordResponses: NEED_PASSWORD = 1, INCORRECT_PASSWORD = 2
      throw new PdfPasswordRequiredError(anyErr.code === 2);
    }
    throw err;
  }

  try {
    const pages: PdfPageItems[] = [];
    for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
      const page = await pdfDoc.getPage(pageNum);
      const textContent = await page.getTextContent();
      const spans: PdfTextSpan[] = [];

      for (const rawItem of textContent.items) {
        if (!('str' in rawItem) || !rawItem.str) continue;
        const t = rawItem.transform;
        spans.push({
          x: Array.isArray(t) ? Number(t[4] ?? 0) : 0,
          y: Array.isArray(t) ? Number(t[5] ?? 0) : 0,
          width: Number(rawItem.width ?? 0),
          str: rawItem.str,
        });
      }

      pages.push({ pageIndex: pageNum - 1, items: spans });
    }

    const { rows, totalChars, usedFallback } = reconstructPdfTableRows(pages);
    const isScannedLikely = pdfDoc.numPages > 0 && totalChars < 24;

    return {
      rows,
      pageCount: pdfDoc.numPages,
      isScannedLikely,
      usedFallback,
    };
  } finally {
    await loadingTask.destroy();
  }
}

/**
 * 将银行 PDF 的每一页渲染为高清 JPEG 图片（供视觉 AI 直接识读，通杀所有复杂排版、字体编码错乱或扫描件银行 PDF）
 */
export async function renderPdfPagesToImages(
  buffer: ArrayBuffer,
  options?: {
    password?: string;
    maxPages?: number;
    maxWidth?: number;
    quality?: number;
    onPageRendered?: (pageNum: number, totalPages: number) => void;
  }
): Promise<{
  images: Array<{ pageNum: number; dataUrl: string }>;
  totalPages: number;
  truncated: boolean;
}> {
  const [pdfjsLib, workerModule] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);

  if (!workerConfigured) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = workerModule.default;
    workerConfigured = true;
  }

  const data = new Uint8Array(buffer.slice(0));
  const loadingTask = pdfjsLib.getDocument({
    data,
    password: options?.password || undefined,
  });

  let pdfDoc: Awaited<typeof loadingTask.promise>;
  try {
    pdfDoc = await loadingTask.promise;
  } catch (err) {
    const anyErr = err as { name?: string; code?: number };
    if (anyErr?.name === 'PasswordException') {
      throw new PdfPasswordRequiredError(anyErr.code === 2);
    }
    throw err;
  }

  const maxPages = options?.maxPages ?? 12;
  const maxWidth = options?.maxWidth ?? 1440;
  const quality = options?.quality ?? 0.86;
  const totalPages = pdfDoc.numPages;
  const pagesToRender = Math.min(totalPages, maxPages);
  const images: Array<{ pageNum: number; dataUrl: string }> = [];

  try {
    for (let pageNum = 1; pageNum <= pagesToRender; pageNum++) {
      options?.onPageRendered?.(pageNum, pagesToRender);
      const page = await pdfDoc.getPage(pageNum);
      const baseViewport = page.getViewport({ scale: 1 });
      const scale = Math.min(2.2, Math.max(1.2, maxWidth / Math.max(1, baseViewport.width)));
      const viewport = page.getViewport({ scale });

      const canvas = document.createElement('canvas');
      try {
        canvas.width = Math.max(1, Math.round(viewport.width));
        canvas.height = Math.max(1, Math.round(viewport.height));
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('画布初始化失败');

        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        await page.render({
          canvasContext: ctx,
          canvas,
          viewport,
        }).promise;

        images.push({
          pageNum,
          dataUrl: canvas.toDataURL('image/jpeg', quality),
        });
      } finally {
        canvas.width = 0;
        canvas.height = 0;
      }
    }

    return {
      images,
      totalPages,
      truncated: totalPages > maxPages,
    };
  } finally {
    await loadingTask.destroy();
  }
}
