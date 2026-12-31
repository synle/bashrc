import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "fs";
import http from "http";
import os from "os";
import path from "path";
import { createRequire } from "module";
import { fileURLToPath } from "url";
import { createTextServerHarness } from "./textServer.helpers.js";

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { STYLESHEET_TAG_PATTERN, SCRIPT_TAG_PATTERN } = createRequire(import.meta.url)(
  path.join(ROOT_DIR, "software/tools/build-text-server.js"),
);
const IS_ROOT = typeof process.getuid === "function" && process.getuid() === 0;
const serverHarness = createTextServerHarness();
let sandbox = "";

beforeAll(() => {
  sandbox = fs.mkdtempSync(path.join(os.tmpdir(), "text-server-spec-"));
  fs.mkdirSync(path.join(sandbox, "root"));
  fs.mkdirSync(path.join(sandbox, "root", "existing"));
  fs.mkdirSync(path.join(sandbox, "root", "locked"));
  fs.writeFileSync(path.join(sandbox, "root", "a.txt"), "hello");
  fs.writeFileSync(path.join(sandbox, "outside.txt"), "secret");
  fs.symlinkSync(path.join(sandbox, "outside.txt"), path.join(sandbox, "root", "escape.txt"));
  fs.chmodSync(path.join(sandbox, "root", "locked"), 0o000);
});

afterAll(async () => {
  try {
    await serverHarness.stop();
  } finally {
    fs.chmodSync(path.join(sandbox, "root", "locked"), 0o755);
    fs.rmSync(sandbox, { recursive: true, force: true });
  }
});

describe("text-server path confinement", () => {
  let port;
  beforeAll(async () => {
    ({ port } = await serverHarness.start(path.join(sandbox, "root"), await serverHarness.freePort(), "1"));
  });

  it("serves a file inside the root", async () => {
    expect(await serverHarness.call(port, "/api/file?path=a.txt")).toMatchInlineSnapshot(`
      {
        "body": {
          "content": "hello",
          "path": "a.txt",
        },
        "status": 200,
      }
    `);
  });

  it("rejects a .. escape with 403", async () => {
    expect(await serverHarness.call(port, "/api/file?path=" + encodeURIComponent("../outside.txt"))).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "path outside root",
        },
        "status": 403,
      }
    `);
  });

  it("rejects an absolute path with 403", async () => {
    expect(await serverHarness.call(port, "/api/file?path=" + encodeURIComponent(path.join(sandbox, "outside.txt"))))
      .toMatchInlineSnapshot(`
      {
        "body": {
          "error": "path outside root",
        },
        "status": 403,
      }
    `);
  });

  it("rejects a symlink that points outside the root with 403", async () => {
    expect(await serverHarness.call(port, "/api/file?path=escape.txt")).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "path outside root",
        },
        "status": 403,
      }
    `);
  });
});

describe("text-server upload (drag and drop)", () => {
  let port;
  beforeAll(async () => {
    ({ port } = await serverHarness.start(path.join(sandbox, "root"), await serverHarness.freePort(), "1"));
  });

  /**
   * POST a body to /api/upload.
   * @param {string} rel Target relative path.
   * @param {string} content File content.
   * @returns {Promise<{status: number, body: any}>} Status and JSON body.
   */
  async function upload(rel, content) {
    const res = await fetch(`http://127.0.0.1:${port}/api/upload?path=${encodeURIComponent(rel)}`, { method: "POST", body: content });
    return { status: res.status, body: await res.json() };
  }

  it("creates a new file with the dropped content", async () => {
    expect(await upload("dropped.txt", "one")).toEqual({ status: 200, body: { path: "dropped.txt" } });
    expect(fs.readFileSync(path.join(sandbox, "root", "dropped.txt"), "utf8")).toMatchInlineSnapshot(`"one"`);
  });

  it("stores binary bytes unchanged (no utf8 round-trip)", async () => {
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0xfe, 0x80]);
    const res = await fetch(`http://127.0.0.1:${port}/api/upload?path=img.png`, { method: "POST", body: bytes });
    expect(await res.json()).toMatchInlineSnapshot(`
      {
        "path": "img.png",
      }
    `);
    expect(fs.readFileSync(path.join(sandbox, "root", "img.png")).equals(bytes)).toMatchInlineSnapshot(`true`);
  });

  it("saves a clashing name as <name>.<timestamp> and leaves the original untouched", async () => {
    const { status, body } = await upload("a.txt", "two");
    expect(status).toMatchInlineSnapshot(`200`);
    expect(body.duplicate).toMatchInlineSnapshot(`true`);
    expect(body.path).toMatch(/^a\.txt\.\d{2}-\d{2}-\d{4}_\d{2}-\d{2}(-\d+)?$/);
    expect(fs.readFileSync(path.join(sandbox, "root", body.path), "utf8")).toMatchInlineSnapshot(`"two"`);
    expect(fs.readFileSync(path.join(sandbox, "root", "a.txt"), "utf8")).toMatchInlineSnapshot(`"hello"`);
  });

  it("gives a second clash in the same minute its own -N name instead of failing", async () => {
    fs.writeFileSync(path.join(sandbox, "root", "burst.txt"), "orig");
    const first = await upload("burst.txt", "x");
    const second = await upload("burst.txt", "y");
    expect(second.status).toMatchInlineSnapshot(`200`);
    expect(second.body.path).not.toBe(first.body.path);
    expect(fs.readFileSync(path.join(sandbox, "root", first.body.path), "utf8")).toMatchInlineSnapshot(`"x"`);
    expect(fs.readFileSync(path.join(sandbox, "root", second.body.path), "utf8")).toMatchInlineSnapshot(`"y"`);
  });

  it("onclash=suffix inserts -1, -2 right after the stamp, keeping the extension last", async () => {
    const rel = "Clipboard.Pasted.09-30-2026_14-44.png";
    const suffix = async (content) => {
      const res = await fetch(`http://127.0.0.1:${port}/api/upload?path=${encodeURIComponent(rel)}&onclash=suffix`, {
        method: "POST",
        body: content,
      });
      return res.json();
    };
    expect(await suffix("p0")).toMatchInlineSnapshot(`
      {
        "path": "Clipboard.Pasted.09-30-2026_14-44.png",
      }
    `);
    expect(await suffix("p1")).toMatchInlineSnapshot(`
      {
        "duplicate": true,
        "path": "Clipboard.Pasted.09-30-2026_14-44-1.png",
      }
    `);
    expect(await suffix("p2")).toMatchInlineSnapshot(`
      {
        "duplicate": true,
        "path": "Clipboard.Pasted.09-30-2026_14-44-2.png",
      }
    `);
    expect(fs.readFileSync(path.join(sandbox, "root", "Clipboard.Pasted.09-30-2026_14-44-2.png"), "utf8")).toMatchInlineSnapshot(`"p2"`);
  });

  it("answers an over-limit upload with a 413 JSON reply, not a connection reset", async () => {
    // Declare 301 MiB (over the 300 MiB cap) but send only a few bytes: the server must refuse from
    // Content-Length alone and still deliver the 413 body.
    const declared = 301 * 1024 * 1024;
    const reply = await new Promise((resolve, reject) => {
      const req = http.request(
        { host: "127.0.0.1", port, method: "POST", path: "/api/upload?path=huge.bin", headers: { "Content-Length": declared } },
        (res) => {
          let body = "";
          res.on("data", (c) => (body += c));
          res.on("end", () => {
            req.destroy();
            resolve({ status: res.statusCode, connection: res.headers.connection, body: JSON.parse(body) });
          });
        },
      );
      req.on("error", () => {}); // the socket is torn down after the reply; that is expected
      req.write("tiny");
    });
    expect(reply).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "body too large (max 300 MiB)",
        },
        "connection": "close",
        "status": 413,
      }
    `);
    expect(fs.existsSync(path.join(sandbox, "root", "huge.bin"))).toMatchInlineSnapshot(`false`);
  });

  it("rejects an unknown onclash mode with 400", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/upload?path=x.txt&onclash=overwrite`, { method: "POST", body: "z" });
    expect({ status: res.status, body: await res.json() }).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "invalid onclash",
        },
        "status": 400,
      }
    `);
  });
});

describe("text-server raw media and download", () => {
  let port;
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff]);
  beforeAll(async () => {
    fs.writeFileSync(path.join(sandbox, "root", "pic.png"), PNG);
    fs.writeFileSync(path.join(sandbox, "root", "notes.txt"), "text body");
    ({ port } = await serverHarness.start(path.join(sandbox, "root"), await serverHarness.freePort(), "1"));
  });

  it("serves an image's exact bytes with its content type", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/raw?path=pic.png`);
    expect(res.status).toMatchInlineSnapshot(`200`);
    expect(res.headers.get("content-type")).toMatchInlineSnapshot(`"image/png"`);
    expect(Buffer.from(await res.arrayBuffer()).equals(PNG)).toMatchInlineSnapshot(`true`);
  });

  it("answers a byte range with 206 and only that slice (video seeking)", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/raw?path=pic.png`, { headers: { Range: "bytes=1-3" } });
    expect(res.status).toMatchInlineSnapshot(`206`);
    expect(res.headers.get("content-range")).toMatchInlineSnapshot(`"bytes 1-3/10"`);
    expect(Buffer.from(await res.arrayBuffer()).equals(Buffer.from([0x50, 0x4e, 0x47]))).toMatchInlineSnapshot(`true`);
  });

  it("rejects an unsatisfiable range with 416", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/raw?path=pic.png`, { headers: { Range: "bytes=50-60" } });
    expect(res.status).toMatchInlineSnapshot(`416`);
  });

  it("refuses to view a non-media file inline with 415", async () => {
    expect(await serverHarness.call(port, "/api/raw?path=notes.txt")).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "not a viewable media type",
        },
        "status": 415,
      }
    `);
  });

  it("downloads any file as an attachment named after it", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/raw?path=notes.txt&download=1`);
    expect(res.status).toMatchInlineSnapshot(`200`);
    expect(res.headers.get("content-type")).toMatchInlineSnapshot(`"application/octet-stream"`);
    expect(res.headers.get("content-disposition")).toMatchInlineSnapshot(`"attachment; filename="notes.txt"; filename*=UTF-8''notes.txt"`);
    expect(await res.text()).toMatchInlineSnapshot(`"text body"`);
  });
});

describe("text-server error mapping", () => {
  let port;
  beforeAll(async () => {
    ({ port } = await serverHarness.start(path.join(sandbox, "root"), await serverHarness.freePort(), "1"));
  });

  it("returns 404 not found for a missing file", async () => {
    expect(await serverHarness.call(port, "/api/file?path=missing.txt")).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "not found",
        },
        "status": 404,
      }
    `);
  });

  it.skipIf(IS_ROOT)("returns 403 permission denied for an unreadable folder", async () => {
    expect(await serverHarness.call(port, "/api/list?path=locked")).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "permission denied (EACCES)",
        },
        "status": 403,
      }
    `);
  });

  it("returns 409 already exists when creating an existing folder", async () => {
    expect(await serverHarness.call(port, "/api/folder?path=existing", "POST")).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "already exists (EEXIST)",
        },
        "status": 409,
      }
    `);
  });

  it("returns 404 unknown route for an unknown API path", async () => {
    expect(await serverHarness.call(port, "/api/bogus")).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "unknown route",
        },
        "status": 404,
      }
    `);
  });

  it("answers the deep-link lookup on /api/info, not the ad-blocked /api/stat", async () => {
    expect(await serverHarness.call(port, "/api/info?path=a.txt")).toMatchInlineSnapshot(`
      {
        "body": {
          "folder": false,
          "path": "a.txt",
          "size": 5,
        },
        "status": 200,
      }
    `);
  });

  it("omits size for a folder in /api/info", async () => {
    expect(await serverHarness.call(port, "/api/info?path=existing")).toMatchInlineSnapshot(`
      {
        "body": {
          "folder": true,
          "path": "existing",
        },
        "status": 200,
      }
    `);
    expect((await serverHarness.call(port, "/api/stat?path=a.txt")).status).toMatchInlineSnapshot(`404`);
  });
});
