
import type {
  DependencyGraphEdge,
} from "./dependency-graph.service.js";

export interface CircularDependencyGroup {
  id: string;
  files: string[];
  size: number;
}

export interface CircularDependencyAnalysis {
  circularDependencyGroups: number;
  filesInCycles: number;
  groups: CircularDependencyGroup[];
}

/**
 * Detects circular dependencies using Tarjan's strongly
 * connected components algorithm.
 *
 * A group containing multiple files represents a cycle.
 * A single-file group is included only when that file
 * imports itself.
 */
export function analyzeCircularDependencies(
  edges: DependencyGraphEdge[]
): CircularDependencyAnalysis {
  const adjacency = new Map<string, Set<string>>();

  for (const edge of edges) {
    if (!adjacency.has(edge.source)) {
      adjacency.set(edge.source, new Set());
    }

    if (!adjacency.has(edge.target)) {
      adjacency.set(edge.target, new Set());
    }

    adjacency.get(edge.source)!.add(edge.target);
  }

  const vertices = Array.from(adjacency.keys()).sort();

  const indices = new Map<string, number>();
  const lowLinks = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();

  const groups: CircularDependencyGroup[] = [];

  let nextIndex = 0;

  function strongConnect(vertex: string): void {
    indices.set(vertex, nextIndex);
    lowLinks.set(vertex, nextIndex);
    nextIndex++;

    stack.push(vertex);
    onStack.add(vertex);

    const neighbors = Array.from(
      adjacency.get(vertex) ?? []
    ).sort();

    for (const neighbor of neighbors) {
      if (!indices.has(neighbor)) {
        strongConnect(neighbor);

        lowLinks.set(
          vertex,
          Math.min(
            lowLinks.get(vertex)!,
            lowLinks.get(neighbor)!
          )
        );
      } else if (onStack.has(neighbor)) {
        lowLinks.set(
          vertex,
          Math.min(
            lowLinks.get(vertex)!,
            indices.get(neighbor)!
          )
        );
      }
    }

    if (
      lowLinks.get(vertex) !== indices.get(vertex)
    ) {
      return;
    }

    const component: string[] = [];

    while (stack.length > 0) {
      const member = stack.pop()!;

      onStack.delete(member);
      component.push(member);

      if (member === vertex) {
        break;
      }
    }

    component.sort();

    const isSelfLoop =
      component.length === 1 &&
      adjacency.get(component[0]!)?.has(component[0]!) === true;

    if (component.length > 1 || isSelfLoop) {
      groups.push({
        id: `cycle:${component.join("|")}`,
        files: component,
        size: component.length,
      });
    }
  }

  for (const vertex of vertices) {
    if (!indices.has(vertex)) {
      strongConnect(vertex);
    }
  }

  groups.sort((a, b) =>
    a.files[0]!.localeCompare(b.files[0]!)
  );

  const filesInCycles = new Set(
    groups.flatMap((group) => group.files)
  );

  return {
    circularDependencyGroups: groups.length,
    filesInCycles: filesInCycles.size,
    groups,
  };
}
