/**
 * 独立轻量错误类（零 pdfjs-dist 依赖），确保 ImportView 捕获加密 PDF 时不会破坏 pdfBillParser 的按需懒加载拆包
 */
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
