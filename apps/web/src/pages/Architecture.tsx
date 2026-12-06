
import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  ArrowDownUp,
  Boxes,
  CheckCircle2,
  Code2,
  FileCode2,
  GitBranch,
  Layers3,
  LoaderCircle,
  Network,
  Package,
  RefreshCw,
  Search,
  ShieldCheck,
  Workflow,
  XCircle,
} from "lucide-react";

const API_URL = import.meta.env.VITE_API_URL || (import.meta.env.DEV ? "http://localhost:4000/api" : "");

interface Repository {
  id: string;
  fullName: string;
  description?: string | null;
  language?: string | null;
}

interface GraphNode {
  id: string;
  name: string;
  extension: string;
  importsCount: number;
  importedByCount: number;
}

interface GraphEdge {
  id: string;
  source: string;
  target: string;
  importSource: string;
}

interface ImportRecord {
  importerPath: string;
  source: string;
  resolvedPath?: string | null;
  reason: string | null;
}

interface GraphStatistics {
  totalFiles: number;
  totalEdges: number;
  unresolvedImports: number;
  externalImports: number;
  assetImports: number;
  generatedImports: number;
  analysisErrors: number;
  mostImportedFiles: { path: string; count: number }[];
  filesWithMostImports: { path: string; count: number }[];
}

interface DependencyGraph {
  repositoryId: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  unresolved: ImportRecord[];
  externalDependencies: ImportRecord[];
  assetDependencies: ImportRecord[];
  generatedDependencies: ImportRecord[];
  statistics: GraphStatistics;
  truncated: boolean;
}

interface CircularGroup {
  id: string;
  files: string[];
  size: number;
}

interface CircularAnalysis {
  circularDependencyGroups: number;
  filesInCycles: number;
  groups: CircularGroup[];
}

interface GraphResponse {
  success: boolean;
  repository: string;
  graph: DependencyGraph;
  architecture: {
    circularDependencies: CircularAnalysis;
  };
  message?: string;
}

type ViewTab =
  | "overview"
  | "dependencies"
  | "cycles"
  | "external"
  | "assets"
  | "unresolved";

const emptyStats: GraphStatistics = {
  totalFiles: 0,
  totalEdges: 0,
  unresolvedImports: 0,
  externalImports: 0,
  assetImports: 0,
  generatedImports: 0,
  analysisErrors: 0,
  mostImportedFiles: [],
  filesWithMostImports: [],
};

function Architecture() {
  const [repositories, setRepositories] = useState<Repository[]>([]);
  const [selectedRepository, setSelectedRepository] = useState("");
  const [graph, setGraph] = useState<DependencyGraph | null>(null);
  const [cycles, setCycles] = useState<CircularAnalysis | null>(null);
  const [activeTab, setActiveTab] = useState<ViewTab>("overview");
  const [selectedNode, setSelectedNode] = useState<GraphNode | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [loadingRepositories, setLoadingRepositories] = useState(true);
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    async function loadRepositories() {
      try {
        const response = await fetch(`${API_URL}/repositories`, { credentials: "include" });
        const data = await response.json();

        if (!response.ok || !data.success) {
          throw new Error(data.message || "Unable to load repositories.");
        }

        const items: Repository[] = data.repositories ?? [];
        setRepositories(items);

        if (items.length > 0) {
          setSelectedRepository(items[0].id);
        }
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "Unable to load repositories."
        );
      } finally {
        setLoadingRepositories(false);
      }
    }

    loadRepositories();
  }, []);

  async function runAnalysis() {
    if (!selectedRepository) return;

    setAnalyzing(true);
    setError("");
    setGraph(null);
    setCycles(null);
    setSelectedNode(null);

    try {
      const response = await fetch(
        `${API_URL}/analysis/${selectedRepository}/graph`,
        { method: "POST", credentials: "include" }
      );

      const data: GraphResponse = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.message || "Architecture analysis failed.");
      }

      setGraph(data.graph);
      setCycles(data.architecture.circularDependencies);
      setActiveTab("overview");
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to analyze this repository."
      );
    } finally {
      setAnalyzing(false);
    }
  }

  const selectedRepositoryInfo = repositories.find(
    (repo) => repo.id === selectedRepository
  );

  const stats = graph?.statistics ?? emptyStats;

  const filteredNodes = useMemo(() => {
    if (!graph) return [];

    const query = searchTerm.trim().toLowerCase();

    if (!query) return graph.nodes;

    return graph.nodes.filter((node) =>
      `${node.name} ${node.id}`.toLowerCase().includes(query)
    );
  }, [graph, searchTerm]);

  const graphPositions = useMemo(() => {
    const positions = new Map<string, { x: number; y: number }>();
    const columns = 4;
    const horizontalGap = 300;
    const verticalGap = 135;

    filteredNodes.forEach((node, index) => {
      positions.set(node.id, {
        x: 135 + (index % columns) * horizontalGap,
        y: 75 + Math.floor(index / columns) * verticalGap,
      });
    });

    return positions;
  }, [filteredNodes]);

  const graphHeight = Math.max(
    300,
    Math.ceil(filteredNodes.length / 4) * 135 + 100
  );

  const tabs: { id: ViewTab; label: string; count?: number }[] = [
    { id: "overview", label: "Overview" },
    { id: "dependencies", label: "Internal links", count: stats.totalEdges },
    {
      id: "cycles",
      label: "Circular cycles",
      count: cycles?.circularDependencyGroups ?? 0,
    },
    { id: "external", label: "External", count: stats.externalImports },
    { id: "assets", label: "Assets", count: stats.assetImports },
    { id: "unresolved", label: "Unresolved", count: stats.unresolvedImports },
  ];

  function renderImportList(items: ImportRecord[], emptyMessage: string) {
    if (items.length === 0) {
      return (
        <div className="architecture-empty-list">
          <CheckCircle2 size={24} />
          <p>{emptyMessage}</p>
        </div>
      );
    }

    return (
      <div className="architecture-record-list">
        {items.map((item, index) => (
          <div className="architecture-record" key={`${item.importerPath}-${item.source}-${index}`}>
            <div className="architecture-record-icon">
              <FileCode2 size={17} />
            </div>
            <div className="architecture-record-main">
              <strong>{item.source}</strong>
              <span>Imported by {item.importerPath}</span>
              {item.resolvedPath && <small>Resolved: {item.resolvedPath}</small>}
            </div>
            {item.reason && (
              <span className="architecture-reason">{item.reason}</span>
            )}
          </div>
        ))}
      </div>
    );
  }

  return (
    <section className="architecture-page">
      <div className="architecture-heading">
        <div>
          <div className="architecture-eyebrow">
            <Network size={14} />
            CODEBASE INTELLIGENCE
          </div>
          <h1>Architecture Intelligence</h1>
          <p>
            Explore how your files connect, discover architectural risks,
            and understand your repository structure.
          </p>
        </div>

        <div className="architecture-controls">
          <select
            value={selectedRepository}
            onChange={(event) => {
              setSelectedRepository(event.target.value);
              setGraph(null);
              setCycles(null);
              setError("");
            }}
            disabled={loadingRepositories || analyzing}
            aria-label="Select repository"
          >
            <option value="">Select a repository</option>
            {repositories.map((repo) => (
              <option key={repo.id} value={repo.id}>
                {repo.fullName}
              </option>
            ))}
          </select>

          <button
            className="architecture-analyze-button"
            onClick={runAnalysis}
            disabled={!selectedRepository || analyzing || loadingRepositories}
          >
            {analyzing ? (
              <LoaderCircle size={17} className="architecture-spin" />
            ) : graph ? (
              <RefreshCw size={16} />
            ) : (
              <Activity size={16} />
            )}
            {analyzing ? "Analyzing..." : graph ? "Refresh analysis" : "Analyze repository"}
          </button>
        </div>
      </div>

      {error && (
        <div className="architecture-error">
          <AlertCircle size={18} />
          <span>{error}</span>
        </div>
      )}

      {!loadingRepositories && repositories.length === 0 && (
        <div className="architecture-placeholder">
          <div className="architecture-placeholder-icon">
            <GitBranch size={30} />
          </div>
          <h2>No repositories connected</h2>
          <p>Import a GitHub repository first to analyze its architecture.</p>
        </div>
      )}

      {loadingRepositories && (
        <div className="architecture-placeholder">
          <LoaderCircle size={28} className="architecture-spin" />
          <p>Loading your repositories...</p>
        </div>
      )}

      {repositories.length > 0 && !graph && !analyzing && (
        <div className="architecture-placeholder">
          <div className="architecture-placeholder-icon">
            <Workflow size={30} />
          </div>
          <h2>Ready to map your architecture</h2>
          <p>
            {selectedRepositoryInfo
              ? `Analyze ${selectedRepositoryInfo.fullName} to generate its live dependency map.`
              : "Choose a repository to get started."}
          </p>
          <button
            className="architecture-analyze-button"
            onClick={runAnalysis}
            disabled={!selectedRepository}
          >
            <Network size={17} />
            Generate architecture map
          </button>
        </div>
      )}

      {analyzing && (
        <div className="architecture-placeholder">
          <LoaderCircle size={32} className="architecture-spin" />
          <h2>Mapping your codebase...</h2>
          <p>Scanning source files and resolving dependencies.</p>
        </div>
      )}

      {graph && (
        <>
          <div className="architecture-repository-strip">
            <div className="architecture-repo-identity">
              <div className="architecture-repo-icon">
                <Code2 size={19} />
              </div>
              <div>
                <strong>{selectedRepositoryInfo?.fullName ?? "Repository"}</strong>
                <span>
                  {selectedRepositoryInfo?.language || "Source code"} · Live analysis
                </span>
              </div>
            </div>
            <div className="architecture-scan-status">
              <span />
              Analysis complete
            </div>
          </div>

          <div className="architecture-stats-grid">
            <div className="architecture-stat-card">
              <div className="architecture-stat-top">
                <span>Source files</span>
                <FileCode2 size={18} />
              </div>
              <strong>{stats.totalFiles.toLocaleString()}</strong>
              <small>Files in dependency graph</small>
            </div>

            <div className="architecture-stat-card">
              <div className="architecture-stat-top">
                <span>Internal dependencies</span>
                <GitBranch size={18} />
              </div>
              <strong>{stats.totalEdges.toLocaleString()}</strong>
              <small>Resolved file-to-file links</small>
            </div>

            <div className="architecture-stat-card">
              <div className="architecture-stat-top">
                <span>Circular groups</span>
                <AlertTriangle size={18} />
              </div>
              <strong>{cycles?.circularDependencyGroups ?? 0}</strong>
              <small>{cycles?.filesInCycles ?? 0} files involved in cycles</small>
            </div>

            <div className="architecture-stat-card">
              <div className="architecture-stat-top">
                <span>Unresolved imports</span>
                <AlertCircle size={18} />
              </div>
              <strong>{stats.unresolvedImports}</strong>
              <small>Imports not mapped to files</small>
            </div>
          </div>

          <div className="architecture-health-row">
            <div className="architecture-health-icon">
              {stats.unresolvedImports === 0 && stats.analysisErrors === 0 ? (
                <ShieldCheck size={20} />
              ) : (
                <AlertTriangle size={20} />
              )}
            </div>
            <div>
              <strong>
                {stats.unresolvedImports === 0 && stats.analysisErrors === 0
                  ? "Dependency resolution looks clean"
                  : "Architecture review recommended"}
              </strong>
              <span>
                {stats.analysisErrors} analysis errors · {stats.unresolvedImports} unresolved imports
                {graph.truncated ? " · Graph was truncated by scan limits" : ""}
              </span>
            </div>
            <div className="architecture-health-badge">
              {stats.unresolvedImports === 0 && stats.analysisErrors === 0
                ? "No detected issues"
                : "Review needed"}
            </div>
          </div>

          <div className="architecture-workspace">
            <div className="architecture-workspace-header">
              <div>
                <h2>Dependency intelligence</h2>
                <p>Explore the structure and relationships inside your repository.</p>
              </div>
              <div className="architecture-view-label">
                <Layers3 size={15} />
                Interactive explorer
              </div>
            </div>

            <div className="architecture-tabs">
              {tabs.map((tab) => (
                <button
                  key={tab.id}
                  className={activeTab === tab.id ? "active" : ""}
                  onClick={() => setActiveTab(tab.id)}
                >
                  {tab.label}
                  {tab.count !== undefined && <span>{tab.count}</span>}
                </button>
              ))}
            </div>

            {activeTab === "overview" && (
              <div className="architecture-graph-section">
                <div className="architecture-graph-toolbar">
                  <div className="architecture-search">
                    <Search size={16} />
                    <input
                      value={searchTerm}
                      onChange={(event) => setSearchTerm(event.target.value)}
                      placeholder="Search files in graph..."
                    />
                  </div>
                  <span>{filteredNodes.length} visible files</span>
                </div>

                <div className="architecture-graph-legend">
                  <span><i className="legend-file" /> Source file</span>
                  <span><i className="legend-edge" /> Dependency link</span>
                  <span><i className="legend-selected" /> Selected file</span>
                </div>

                {filteredNodes.length === 0 ? (
                  <div className="architecture-empty-list">
                    <Search size={23} />
                    <p>No files match your search.</p>
                  </div>
                ) : (
                  <div className="architecture-graph-canvas">
                    <svg
                      viewBox={`0 0 1250 ${graphHeight}`}
                      role="img"
                      aria-label="Repository file dependency graph"
                    >
                      <defs>
                        <marker
                          id="architecture-arrow"
                          viewBox="0 0 10 10"
                          refX="9"
                          refY="5"
                          markerWidth="5"
                          markerHeight="5"
                          orient="auto-start-reverse"
                        >
                          <path d="M 0 0 L 10 5 L 0 10 z" fill="#9BA5B5" />
                        </marker>
                      </defs>

                      {graph.edges.map((edge) => {
                        const source = graphPositions.get(edge.source);
                        const target = graphPositions.get(edge.target);

                        if (!source || !target) return null;

                        return (
                          <line
                            key={edge.id}
                            x1={source.x + 110}
                            y1={source.y + 25}
                            x2={target.x + 110}
                            y2={target.y + 25}
                            stroke="#AAB4C3"
                            strokeWidth="1.5"
                            opacity="0.65"
                            markerEnd="url(#architecture-arrow)"
                          />
                        );
                      })}

                      {filteredNodes.map((node) => {
                        const position = graphPositions.get(node.id)!;
                        const selected = selectedNode?.id === node.id;

                        return (
                          <g
                            key={node.id}
                            transform={`translate(${position.x}, ${position.y})`}
                            className="architecture-graph-node"
                            onClick={() => setSelectedNode(node)}
                            role="button"
                            tabIndex={0}
                            onKeyDown={(event) => {
                              if (event.key === "Enter" || event.key === " ") {
                                setSelectedNode(node);
                              }
                            }}
                          >
                            <rect
                              width="220"
                              height="58"
                              rx="9"
                              fill={selected ? "#EEF2FF" : "#FFFFFF"}
                              stroke={selected ? "#426BFF" : "#DDE2EA"}
                              strokeWidth={selected ? "2" : "1"}
                            />
                            <rect
                              x="12"
                              y="13"
                              width="31"
                              height="31"
                              rx="7"
                              fill={selected ? "#DCE5FF" : "#F1F4F9"}
                            />
                            <text x="27.5" y="33" textAnchor="middle" fontSize="13" fill="#426BFF">
                              {node.extension.replace(".", "").slice(0, 3).toUpperCase() || "FILE"}
                            </text>
                            <text x="53" y="25" fontSize="11" fontWeight="600" fill="#202633">
                              {node.name.length > 22 ? `${node.name.slice(0, 20)}...` : node.name}
                            </text>
                            <text x="53" y="41" fontSize="9" fill="#778194">
                              {node.importsCount} imports · {node.importedByCount} dependents
                            </text>
                          </g>
                        );
                      })}
                    </svg>
                  </div>
                )}

                {selectedNode && (
                  <div className="architecture-selected-node">
                    <div>
                      <span>SELECTED FILE</span>
                      <strong>{selectedNode.name}</strong>
                      <small>{selectedNode.id}</small>
                    </div>
                    <div className="architecture-selected-metrics">
                      <span>{selectedNode.importsCount} imports</span>
                      <span>{selectedNode.importedByCount} dependents</span>
                    </div>
                    <button
                      onClick={() => setSelectedNode(null)}
                      aria-label="Close selected file details"
                    >
                      <XCircle size={18} />
                    </button>
                  </div>
                )}
              </div>
            )}

            {activeTab === "dependencies" && (
              <div className="architecture-detail-panel">
                <div className="architecture-detail-heading">
                  <GitBranch size={19} />
                  <div>
                    <h3>Internal file dependencies</h3>
                    <p>Resolved connections between files in this repository.</p>
                  </div>
                </div>
                {graph.edges.length === 0 ? (
                  <div className="architecture-empty-list">
                    <p>No internal dependency links were found.</p>
                  </div>
                ) : (
                  <div className="architecture-record-list">
                    {graph.edges.map((edge) => (
                      <div className="architecture-record" key={edge.id}>
                        <div className="architecture-record-icon">
                          <ArrowDownUp size={17} />
                        </div>
                        <div className="architecture-record-main">
                          <strong>{edge.source}</strong>
                          <span>Depends on {edge.target}</span>
                          <small>Import: {edge.importSource}</small>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {activeTab === "cycles" && (
              <div className="architecture-detail-panel">
                <div className="architecture-detail-heading">
                  <AlertTriangle size={19} />
                  <div>
                    <h3>Circular dependency analysis</h3>
                    <p>Strongly connected groups detected by Tarjan's algorithm.</p>
                  </div>
                </div>

                {!cycles || cycles.groups.length === 0 ? (
                  <div className="architecture-empty-list">
                    <CheckCircle2 size={25} />
                    <p>No circular dependency groups detected.</p>
                  </div>
                ) : (
                  <div className="architecture-cycle-list">
                    {cycles.groups.map((group, index) => (
                      <div className="architecture-cycle-card" key={group.id}>
                        <div className="architecture-cycle-heading">
                          <strong>Cycle group {index + 1}</strong>
                          <span>{group.size} files</span>
                        </div>
                        {group.files.map((file) => (
                          <div className="architecture-cycle-file" key={file}>
                            <FileCode2 size={15} />
                            {file}
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {activeTab === "external" && (
              <div className="architecture-detail-panel">
                <div className="architecture-detail-heading">
                  <Package size={19} />
                  <div>
                    <h3>External dependencies</h3>
                    <p>Third-party packages and runtime modules imported by source files.</p>
                  </div>
                </div>
                {renderImportList(
                  graph.externalDependencies,
                  "No external dependencies were detected."
                )}
              </div>
            )}

            {activeTab === "assets" && (
              <div className="architecture-detail-panel">
                <div className="architecture-detail-heading">
                  <Boxes size={19} />
                  <div>
                    <h3>Static assets and generated code</h3>
                    <p>Non-source assets are classified separately from file dependencies.</p>
                  </div>
                </div>
                {renderImportList(
                  graph.assetDependencies,
                  "No static asset imports were detected."
                )}

                <div className="architecture-subsection-heading">
                  <Package size={17} />
                  Generated imports ({graph.generatedDependencies.length})
                </div>
                {renderImportList(
                  graph.generatedDependencies,
                  "No generated-code imports were detected."
                )}
              </div>
            )}

            {activeTab === "unresolved" && (
              <div className="architecture-detail-panel">
                <div className="architecture-detail-heading">
                  <AlertCircle size={19} />
                  <div>
                    <h3>Unresolved imports</h3>
                    <p>Imports that could not be connected to a repository file.</p>
                  </div>
                </div>
                {renderImportList(
                  graph.unresolved,
                  "All detected imports were resolved or classified."
                )}
              </div>
            )}
          </div>

          <div className="architecture-insights-grid">
            <div className="architecture-insight-card">
              <div className="architecture-insight-heading">
                <Network size={18} />
                <h3>Most imported files</h3>
              </div>
              {stats.mostImportedFiles.length === 0 ? (
                <p className="architecture-muted">No ranking available.</p>
              ) : (
                stats.mostImportedFiles.slice(0, 5).map((item) => (
                  <div className="architecture-ranking" key={item.path}>
                    <span title={item.path}>{item.path}</span>
                    <strong>{item.count}</strong>
                  </div>
                ))
              )}
            </div>

            <div className="architecture-insight-card">
              <div className="architecture-insight-heading">
                <Activity size={18} />
                <h3>Files with most imports</h3>
              </div>
              {stats.filesWithMostImports.length === 0 ? (
                <p className="architecture-muted">No ranking available.</p>
              ) : (
                stats.filesWithMostImports.slice(0, 5).map((item) => (
                  <div className="architecture-ranking" key={item.path}>
                    <span title={item.path}>{item.path}</span>
                    <strong>{item.count}</strong>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="architecture-footer-note">
            <CheckCircle2 size={15} />
            Generated from the repository snapshot currently stored by CODEMIND.
          </div>
        </>
      )}
    </section>
  );
}

export default Architecture;
