"use strict";

/** Parser requirements for every supported MarkItDown format. */
const _MARKITDOWN_FORMATS = Object.freeze([
  Object.freeze({
    extension: ".pdf",
    label: "PDF",
    parserPackages: Object.freeze(["pdfminer.six", "pdfplumber"]),
    signature: "%PDF-",
  }),
  Object.freeze({
    extension: ".docx",
    label: "DOCX",
    parserPackages: Object.freeze(["mammoth", "lxml"]),
  }),
  Object.freeze({
    extension: ".pptx",
    label: "PPTX",
    parserPackages: Object.freeze(["python-pptx"]),
  }),
  Object.freeze({
    extension: ".xlsx",
    label: "XLSX",
    parserPackages: Object.freeze(["pandas", "openpyxl"]),
  }),
  Object.freeze({
    extension: ".xls",
    label: "XLS",
    parserPackages: Object.freeze(["pandas", "xlrd"]),
  }),
  Object.freeze({
    extension: ".msg",
    label: "Outlook MSG",
    parserPackages: Object.freeze(["olefile"]),
  }),
]);

/**
 * Returns a copy of the supported MarkItDown formats and parser package metadata.
 * @returns {Array<{extension: string, label: string, parserPackages: string[], signature?: string}>} Format metadata.
 */
function getMarkItDownFormats() {
  return _MARKITDOWN_FORMATS.map(({ extension, label, parserPackages, signature }) => ({
    extension,
    label,
    parserPackages: [...parserPackages],
    ...(signature ? { signature } : {}),
  }));
}

module.exports = { getMarkItDownFormats };
