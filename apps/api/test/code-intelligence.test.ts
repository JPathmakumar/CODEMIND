
import test from "node:test";
import assert from "node:assert/strict";

import {
  analyzeCodeIntelligence,
} from "../src/services/code-intelligence.service.js";

test("detects regular and asynchronous functions", () => {
  const source = `
export function greet() {
  return "Hello";
}

async function loadData() {
  return [];
}
`;

  const result = analyzeCodeIntelligence(
    source,
    "functions.ts"
  );

  assert.equal(result.totalFunctions, 2);

  assert.ok(
    result.symbols.some(
      (symbol) => symbol.name === "greet" && symbol.exported
    )
  );

  assert.ok(
    result.symbols.some(
      (symbol) => symbol.name === "loadData" && symbol.async
    )
  );
});

test("detects arrow functions", () => {
  const source = `
const calculateTotal = (price: number) => price * 2;
`;

  const result = analyzeCodeIntelligence(
    source,
    "calculations.ts"
  );

  assert.equal(result.totalFunctions, 1);

  assert.ok(
    result.symbols.some(
      (symbol) => symbol.name === "calculateTotal"
    )
  );
});

test("detects classes and methods", () => {
  const source = `
class User {
  login() {}

  logout() {}
}
`;

  const result = analyzeCodeIntelligence(
    source,
    "user.ts"
  );

  assert.equal(result.totalClasses, 1);
  assert.equal(result.totalMethods, 2);
});

test("detects React components", () => {
  const source = `
export default function Dashboard() {
  return <main>Welcome</main>;
}
`;

  const result = analyzeCodeIntelligence(
    source,
    "Dashboard.tsx"
  );

  assert.equal(result.language, "tsx");
  assert.equal(result.totalComponents, 1);

  assert.ok(
    result.symbols.some(
      (symbol) =>
        symbol.name === "Dashboard" &&
        symbol.kind === "component" &&
        symbol.exported
    )
  );
});

test("detects custom React hooks", () => {
  const source = `
function useCounter() {
  return 10;
}
`;

  const result = analyzeCodeIntelligence(
    source,
    "useCounter.ts"
  );

  assert.equal(result.totalHooks, 1);

  assert.ok(
    result.symbols.some(
      (symbol) =>
        symbol.name === "useCounter" &&
        symbol.kind === "hook"
    )
  );
});

test("detects imports and imported aliases", () => {
  const source = `
import React, { useState as useStateHook } from "react";
import * as Utils from "./utils";
import "./styles.css";
`;

  const result = analyzeCodeIntelligence(
    source,
    "imports.tsx"
  );

  assert.equal(result.totalImports, 3);

  assert.ok(
    result.imports.some(
      (item) => item.source === "react"
    )
  );

  assert.ok(
    result.imports.some(
      (item) =>
        item.symbols.some(
          (symbol) =>
            symbol.imported === "useState" &&
            symbol.local === "useStateHook"
        )
    )
  );
});

test("detects named and default exports", () => {
  const source = `
export const version = "1.0";

export function startApp() {}

export default function MainApp() {
  return null;
}
`;

  const result = analyzeCodeIntelligence(
    source,
    "exports.ts"
  );

  assert.ok(result.totalExports >= 3);

  assert.ok(
    result.exports.some(
      (item) => item.name === "version"
    )
  );

  assert.ok(
    result.exports.some(
      (item) => item.type === "default"
    )
  );
});

test("detects re-exports", () => {
  const source = `
export { loginUser } from "./auth";
export * from "./utils";
`;

  const result = analyzeCodeIntelligence(
    source,
    "index.ts"
  );

  assert.ok(
    result.exports.some(
      (item) => item.type === "re-export"
    )
  );

  assert.ok(
    result.exports.some(
      (item) => item.type === "export-all"
    )
  );
});

test("preserves source line numbers", () => {
  const source = `
const first = 1;

function second() {
  return first;
}
`;

  const result = analyzeCodeIntelligence(
    source,
    "lines.ts"
  );

  const second = result.symbols.find(
    (symbol) => symbol.name === "second"
  );

  assert.ok(second);
  assert.equal(second.line, 4);
});

test("rejects invalid source code", () => {
  const source = `
function broken( {
`;

  assert.throws(() => {
    analyzeCodeIntelligence(source, "broken.ts");
  });
});
