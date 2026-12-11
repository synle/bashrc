import { describe, it, expect } from "vitest";

import buildIncludeModule from "../tools/build-include.js";

const {
  getCommentStyle,
  stripShebang,
  isFilePath,
  autoTransform,
  findMarkers,
  cleanBlock,
  replaceBlock,
  getRawBlockContent,
  toJsonLiteral,
  processInlineMarkers,
  cleanInlineMarkers,
  processSCSSInlineMarkers,
  cleanSCSSInlineMarkers,
  COLOR_MAP,
  COMMENT_STYLES,
  DEFAULT_COMMENT_STYLE,
  CODE_FENCE_LANGUAGES,
  INLINE_MARKER_REGEX,
  SCSS_INLINE_MARKER_REGEX,
} = buildIncludeModule;

function relativeLuminance(hex) {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(a, b) {
  const [l1, l2] = [relativeLuminance(a), relativeLuminance(b)];
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

const FILL_KEYS = ["background", "surface", "activeLine", "gray", "pressed", "selection", "matchHighlight"];

const FILL_LADDER = ["surface", "gray", "pressed"];

const STROKE_KEYS = ["brightGray", "guide"];

const FAINT_STROKE_BAND = { key: "guide", min: 1.7, max: 3 };

const CONTRAST_EXEMPT_KEYS = new Set([
  ...FILL_KEYS,
  ...STROKE_KEYS,
  "black",
  "white",
  "brightWhite",
  "cursorColor",
  "textDisabled",
  "themeName",
]);

const WARM_HUE_KEYS = new Set(["yellow", "brightYellow"]);

describe("getCommentStyle", () => {
  it("should return HTML comment style for .md files", () => {
    expect(getCommentStyle("README.md")).toMatchInlineSnapshot(`
      {
        "prefix": "<!--",
        "suffix": " -->",
      }
    `);
  });

  it("should return // style for .js files", () => {
    expect(getCommentStyle("index.js")).toMatchInlineSnapshot(`
      {
        "prefix": "//",
        "suffix": "",
      }
    `);
  });

  it("should return // style for .jsonc files", () => {
    expect(getCommentStyle("theme.jsonc")).toMatchInlineSnapshot(`
      {
        "prefix": "//",
        "suffix": "",
      }
    `);
  });

  it("should return # style for unknown extensions", () => {
    expect(getCommentStyle("script.sh")).toEqual(DEFAULT_COMMENT_STYLE);
  });
});

describe("stripShebang", () => {
  it("should remove shebang line", () => {
    expect(stripShebang("#!/usr/bin/env bash\necho hello")).toMatchInlineSnapshot(`"echo hello"`);
  });

  it("should leave content without shebang unchanged", () => {
    expect(stripShebang("echo hello")).toMatchInlineSnapshot(`"echo hello"`);
  });
});

describe("isFilePath", () => {
  it("should return true for paths with /", () => {
    expect(isFilePath("path/to/file")).toMatchInlineSnapshot(`true`);
  });

  it("should return true for paths with .", () => {
    expect(isFilePath("file.sh")).toMatchInlineSnapshot(`true`);
  });

  it("should return false for plain keys", () => {
    expect(isFilePath("some-key")).toMatchInlineSnapshot(`false`);
  });
});

describe("autoTransform", () => {
  it("should strip shebang from shell scripts", () => {
    const result = autoTransform("#!/bin/bash\necho hi", "test.sh", "target.sh");
    expect(result).toMatchInlineSnapshot(`"echo hi"`);
  });

  it("should wrap shell content in code fence for markdown targets", () => {
    const result = autoTransform("echo hi\necho bye", "test.sh", "README.md");
    expect(result).toMatchInlineSnapshot(`
      "
      \`\`\`bash
      echo hi
      echo bye
      \`\`\`
      "
    `);
  });

  it("should pass through non-shell content for non-markdown targets", () => {
    const result = autoTransform("const x = 1;", "test.js", "target.js");
    expect(result).toMatchInlineSnapshot(`"const x = 1;"`);
  });
});

describe("replaceBlock", () => {
  it("should replace content between BEGIN/END markers", () => {
    const content = "# BEGIN key\nold content\n# END key";
    const result = replaceBlock(content, "key", "new content", "#", "");
    expect(result).toMatchInlineSnapshot(`
      "# BEGIN key
      new content
      # END key"
    `);
  });

  it("should return original content when markers not found", () => {
    expect(replaceBlock("no markers", "key", "content", "#", "")).toMatchInlineSnapshot(`"no markers"`);
  });

  it("should preserve content before and after markers", () => {
    const content = "before\n# BEGIN key\nold\n# END key\nafter";
    const result = replaceBlock(content, "key", "new", "#", "");
    expect(result).toMatchInlineSnapshot(`
      "before
      # BEGIN key
      new
      # END key
      after"
    `);
  });

  it("should expand short-form BEGIN/END marker and replace", () => {
    const content = "# BEGIN/END key";
    const result = replaceBlock(content, "key", "new content", "#", "");
    expect(result).toMatchInlineSnapshot(`
      "# BEGIN key
      new content
      # END key"
    `);
  });

  it("should expand short-form with dash separator", () => {
    const content = "# BEGIN/END - key";
    const result = replaceBlock(content, "key", "new content", "#", "");
    expect(result).toMatchInlineSnapshot(`
      "# BEGIN key
      new content
      # END key"
    `);
  });
});

describe("cleanBlock", () => {
  it("should empty content between markers", () => {
    const content = "# BEGIN key\nold content\n# END key";
    const result = cleanBlock(content, "key", "#", "");
    expect(result).toMatchInlineSnapshot(`
      "# BEGIN key

      # END key"
    `);
  });

  it("should empty content with HTML comment markers", () => {
    const content = "<!-- BEGIN key -->\nold content\n<!-- END key -->";
    const result = cleanBlock(content, "key", "<!--", " -->");
    expect(result).toMatchInlineSnapshot(`
      "<!-- BEGIN key -->

      <!-- END key -->"
    `);
  });

  it("should empty content with // markers", () => {
    const content = "// BEGIN key\nold content\n// END key";
    const result = cleanBlock(content, "key", "//", "");
    expect(result).toMatchInlineSnapshot(`
      "// BEGIN key

      // END key"
    `);
  });

  it("should preserve surrounding content when cleaning", () => {
    const content = "header\n# BEGIN key\nold content\n# END key\nfooter";
    const result = cleanBlock(content, "key", "#", "");
    expect(result).toMatchInlineSnapshot(`
      "header
      # BEGIN key

      # END key
      footer"
    `);
  });

  it("should return original content when markers not found", () => {
    expect(cleanBlock("no markers", "key", "#", "")).toMatchInlineSnapshot(`"no markers"`);
  });
});

describe("cleanInlineMarkers", () => {
  it("should replace double-quoted strings with empty string", () => {
    const input = '"background": "#000000", // {{dark.background}}';
    const { content, changed } = cleanInlineMarkers(input);
    expect(changed).toMatchInlineSnapshot(`true`);
    expect(content).toMatchInlineSnapshot(`""background": "", // {{dark.background}}"`);
  });

  it("should replace single-quoted strings with empty string preserving quotes", () => {
    const input = "const bg = '#000000'; // {{dark.background}}";
    const { content, changed } = cleanInlineMarkers(input);
    expect(changed).toMatchInlineSnapshot(`true`);
    expect(content).toMatchInlineSnapshot(`"const bg = ''; // {{dark.background}}"`);
  });

  it("should replace booleans with false", () => {
    const input = '"enabled": true, // {{config.enabled}}';
    const { content, changed } = cleanInlineMarkers(input);
    expect(changed).toMatchInlineSnapshot(`true`);
    expect(content).toMatchInlineSnapshot(`""enabled": false, // {{config.enabled}}"`);
  });

  it("should not mark changed when boolean is already false", () => {
    const input = '"enabled": false, // {{config.enabled}}';
    const { changed } = cleanInlineMarkers(input);
    expect(changed).toMatchInlineSnapshot(`false`);
  });

  it("should replace numbers with 0", () => {
    const input = '"count": 42, // {{config.count}}';
    const { content, changed } = cleanInlineMarkers(input);
    expect(changed).toMatchInlineSnapshot(`true`);
    expect(content).toMatchInlineSnapshot(`""count": 0, // {{config.count}}"`);
  });

  it("should not mark changed when number is already 0", () => {
    const input = '"count": 0, // {{config.count}}';
    const { changed } = cleanInlineMarkers(input);
    expect(changed).toMatchInlineSnapshot(`false`);
  });

  it("should keep null as null", () => {
    const input = '"value": null, // {{config.value}}';
    const { changed } = cleanInlineMarkers(input);
    expect(changed).toMatchInlineSnapshot(`false`);
  });

  it("should not mark changed when string is already empty", () => {
    const input = '"background": "", // {{dark.background}}';
    const { changed } = cleanInlineMarkers(input);
    expect(changed).toMatchInlineSnapshot(`false`);
  });

  it("should clean multiple markers in one content block", () => {
    const input = [
      '"background": "#000000", // {{dark.background}}',
      '"enabled": true, // {{config.enabled}}',
      '"count": 42, // {{config.count}}',
    ].join("\n");
    const { content, changed } = cleanInlineMarkers(input);
    expect(changed).toMatchInlineSnapshot(`true`);
    expect(content).toContain('"", // {{dark.background}}');
    expect(content).toContain("false, // {{config.enabled}}");
    expect(content).toContain("0, // {{config.count}}");
  });

  it("should preserve trailing punctuation and whitespace", () => {
    const input = '"background": "#000000",  // {{dark.background}}';
    const { content } = cleanInlineMarkers(input);
    expect(content).toMatchInlineSnapshot(`""background": "",  // {{dark.background}}"`);
  });
});
