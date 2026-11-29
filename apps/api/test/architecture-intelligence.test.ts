
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  analyzeCircularDependencies,
} from "../src/services/architecture-intelligence.service.js";

import type {
  DependencyGraphEdge,
} from "../src/services/dependency-graph.service.js";

function createEdge(
  source: string,
  target: string
): DependencyGraphEdge {
  return {
    id: `${source}->${target}`,
    source,
    target,
    importSource: target,
  };
}

test(
  "detects a circular dependency between two files",
  () => {
    const edges = [
      createEdge("a.ts", "b.ts"),
      createEdge("b.ts", "a.ts"),
    ];

    const result =
      analyzeCircularDependencies(edges);

    assert.equal(result.circularDependencyGroups, 1);
    assert.equal(result.filesInCycles, 2);
    assert.deepEqual(result.groups[0]?.files, [
      "a.ts",
      "b.ts",
    ]);
  }
);

test(
  "detects a circular dependency across three files",
  () => {
    const edges = [
      createEdge("a.ts", "b.ts"),
      createEdge("b.ts", "c.ts"),
      createEdge("c.ts", "a.ts"),
    ];

    const result =
      analyzeCircularDependencies(edges);

    assert.equal(result.circularDependencyGroups, 1);
    assert.equal(result.filesInCycles, 3);
    assert.deepEqual(result.groups[0]?.files, [
      "a.ts",
      "b.ts",
      "c.ts",
    ]);
  }
);

test(
  "does not report a normal one-way dependency",
  () => {
    const edges = [
      createEdge("a.ts", "b.ts"),
      createEdge("b.ts", "c.ts"),
    ];

    const result =
      analyzeCircularDependencies(edges);

    assert.equal(result.circularDependencyGroups, 0);
    assert.equal(result.filesInCycles, 0);
    assert.equal(result.groups.length, 0);
  }
);

test(
  "detects a file importing itself",
  () => {
    const edges = [
      createEdge("a.ts", "a.ts"),
    ];

    const result =
      analyzeCircularDependencies(edges);

    assert.equal(result.circularDependencyGroups, 1);
    assert.equal(result.filesInCycles, 1);
    assert.deepEqual(result.groups[0]?.files, [
      "a.ts",
    ]);
  }
);

test(
  "detects separate circular dependency groups",
  () => {
    const edges = [
      createEdge("a.ts", "b.ts"),
      createEdge("b.ts", "a.ts"),
      createEdge("x.ts", "y.ts"),
      createEdge("y.ts", "x.ts"),
    ];

    const result =
      analyzeCircularDependencies(edges);

    assert.equal(result.circularDependencyGroups, 2);
    assert.equal(result.filesInCycles, 4);
  }
);

test(
  "does not report unrelated files as circular dependencies",
  () => {
    const edges = [
      createEdge("a.ts", "b.ts"),
      createEdge("b.ts", "a.ts"),
      createEdge("x.ts", "y.ts"),
    ];

    const result =
      analyzeCircularDependencies(edges);

    assert.equal(result.circularDependencyGroups, 1);
    assert.equal(result.filesInCycles, 2);
    assert.deepEqual(result.groups[0]?.files, [
      "a.ts",
      "b.ts",
    ]);
  }
);

test(
  "returns an empty result for an empty graph",
  () => {
    const result =
      analyzeCircularDependencies([]);

    assert.equal(result.circularDependencyGroups, 0);
    assert.equal(result.filesInCycles, 0);
    assert.deepEqual(result.groups, []);
  }
);
