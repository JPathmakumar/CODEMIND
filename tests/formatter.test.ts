import assert from "node:assert/strict";
import { test } from "node:test";
import { formatCode, supportsFormatting } from "../apps/web/src/utils/formatter.ts";

test("formats JavaScript, TypeScript, JSX, TSX, JSON, HTML, and CSS", async () => {
  const examples = [
    ["sample.js", "const value={answer:42}", "const value = { answer: 42 };\n"],
    ["sample.ts", "const value:number=42", "const value: number = 42;\n"],
    ["sample.jsx", "const view=<div><span>Hi</span></div>", "const view = (\n  <div>\n    <span>Hi</span>\n  </div>\n);\n"],
    ["sample.tsx", "const view=<div>{42}</div>", "const view = <div>{42}</div>;\n"],
    ["sample.json", "{\"answer\":42,\"ok\":true}", '{ "answer": 42, "ok": true }\n'],
    [
      "sample.html",
      "<main><section><p>This is a longer line that should wrap with HTML formatting.</p></section></main>",
      "<main>\n  <section>\n    <p>This is a longer line that should wrap with HTML formatting.</p>\n  </section>\n</main>\n",
    ],
    ["sample.css", ".card{color:red;margin:0}", ".card {\n  color: red;\n  margin: 0;\n}\n"],
  ] as const;

  for (const [filePath, source, expected] of examples) {
    assert.equal(await formatCode(source, filePath), expected, filePath);
  }
});

test("reports unsupported files and propagates parse errors", async () => {
  assert.equal(supportsFormatting("README.md"), false);
  assert.equal(supportsFormatting("src/App.tsx"), true);
  await assert.rejects(formatCode("x", "sample.py"), /Unsupported formatter file extension/);
  await assert.rejects(formatCode("const =", "sample.js"));
});

test("respects indentation preferences and formats only the requested range", async () => {
  assert.equal(
    await formatCode('const value={answer:"a very long value that causes wrap and line breaks in the object",other:"another long value that should wrap when printed"}', "sample.js", { tabWidth: 4 }),
    'const value = {\n    answer: "a very long value that causes wrap and line breaks in the object",\n    other: "another long value that should wrap when printed",\n};\n',
  );
  const source = "const untouched={a:1};\nconst target={b:2};";
  assert.equal(
    await formatCode(source, "sample.js", {
      rangeStart: source.indexOf("target"),
      rangeEnd: source.length,
    }),
    "const untouched={a:1};\nconst target = { b: 2 };",
  );
  await assert.rejects(formatCode("const value=1", "sample.js", { tabWidth: 0 }), /tab width/);
});
