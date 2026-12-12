import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Link } from "react-router-dom";
import {
  ArrowDown, ArrowRight, ArrowUpRight, Braces, Bug, Check, ChevronRight,
  Code2, CodeXml, Command, Cpu, Database, FileCode2, FolderGit2, GitBranch,
  Lightbulb, Menu, MessageSquareText, Network, PanelLeft, Sparkles, X,
  Zap,
} from "lucide-react";
import "./LandingPage.css";

type PreviewTab = "ide" | "nexus" | "repository";

const featureCards = [
  {
    id: "nexus",
    icon: MessageSquareText,
    title: "NEXUS AI",
    description: "Ask questions, get explanations, and work through code with an assistant that can use the project context you provide.",
    label: "A thoughtful coding partner",
  },
  {
    id: "repository",
    icon: GitBranch,
    title: "Repository intelligence",
    description: "Connect a GitHub repository and explore its files, structure, and relationships from one workspace.",
    label: "Your code, in context",
  },
  {
    id: "ide",
    icon: Code2,
    title: "A professional IDE",
    description: "Open standalone workspaces or GitHub projects in NEXUS IDE, with Monaco, coding assistance, diagnostics, formatting, file operations, and a sandbox terminal.",
    label: "Build in one place",
  },
  {
    id: "ai-development",
    icon: Bug,
    title: "AI-assisted development",
    description: "Get help explaining code, exploring a project, and thinking through debugging and implementation work.",
    label: "Move from question to code",
  },
  {
    id: "workspace",
    icon: FolderGit2,
    title: "A workspace that stays yours",
    description: "Keep project files, editor tabs, and workspace state together, with support for multiple independent projects.",
    label: "Pick up where you left off",
  },
  {
    id: "flexible-ai",
    icon: Cpu,
    title: "Flexible AI options",
    description: "CODEMIND supports Ollama and Google Gemini. The provider and required credentials are configured by the deployment.",
    label: "Local or cloud, configured by your deployment",
  },
];

const previewTabs: Array<{ id: PreviewTab; label: string }> = [
  { id: "ide", label: "NEXUS IDE" },
  { id: "nexus", label: "NEXUS AI" },
  { id: "repository", label: "Repository" },
];

function ProductPreview({ active, showcasePanel = false }: { active: PreviewTab; showcasePanel?: boolean }) {
  const panelAttributes = showcasePanel
    ? { id: "showcase-preview", role: "tabpanel" as const, "aria-labelledby": `preview-tab-${active}`, tabIndex: 0 }
    : {};
  if (active === "nexus") {
    return (
      <div className="preview-panel preview-chat" {...panelAttributes}>
        <div className="preview-panel-heading"><span className="preview-icon preview-icon-blue"><Sparkles size={16} /></span><div><strong>NEXUS</strong><small>Repository-aware coding assistant</small></div>        <span className="preview-online"><i /> Preview</span></div>
        <div className="preview-conversation">
          <div className="preview-message preview-user-message">Can you help me understand where this module gets its configuration?</div>
          <div className="preview-message preview-ai-message"><span className="preview-ai-mark"><Sparkles size={13} /></span><div><strong>Let’s trace it together.</strong><p>I can follow the imports and point you to the relevant files. Open a project or share the code you want to explore.</p><div className="preview-citation"><FileCode2 size={13} /> src/config/index.ts <span>project context</span></div></div></div>
        </div>
        <div className="preview-composer"><span>Ask about your code…</span><span className="preview-composer-send" aria-hidden="true"><ArrowUpRight size={15} /></span></div>
      </div>
    );
  }

  if (active === "repository") {
    return (
      <div className="preview-panel preview-repository" {...panelAttributes}>
        <div className="preview-panel-heading"><span className="preview-icon preview-icon-dark"><GitBranch size={16} /></span><div><strong>Repository workspace</strong><small>Illustrative project view</small></div><span className="preview-sync"><GitBranch size={12} /> GitHub integration</span></div>
        <div className="preview-repo-banner"><div className="preview-repo-avatar"><CodeXml size={19} /></div><div><strong>acme / storefront</strong><small>TypeScript · main branch</small></div><span><FolderGit2 size={15} /> Project files</span></div>
        <div className="preview-repo-content">
          <div className="preview-file-tree"><span className="preview-tree-label">EXPLORER</span><p><ChevronRight size={13} /> <FolderGit2 size={14} /> .github</p><p><ChevronRight size={13} /> <FolderGit2 size={14} /> src</p><p className="preview-tree-file"><FileCode2 size={14} /> App.tsx</p><p className="preview-tree-file"><FileCode2 size={14} /> package.json</p><p className="preview-tree-file"><FileCode2 size={14} /> README.md</p></div>
          <div className="preview-repo-insight"><div className="preview-insight-icon"><Network size={18} /></div><span className="preview-tree-label">PROJECT OVERVIEW</span><strong>Explore the shape of your codebase.</strong><p>Browse repository files, open source in the editor, and use project context with NEXUS.</p><div className="preview-insight-stats"><span><b>01</b> workspace</span><span><b>Git</b> connected</span></div></div>
        </div>
      </div>
    );
  }

  return (
    <div className="preview-panel preview-ide" {...panelAttributes}>
      <div className="preview-ide-topbar"><div className="preview-traffic-lights"><i /><i /><i /></div><span>CODEMIND <b>/</b> NEXUS IDE</span><div className="preview-ide-top-actions"><span><Command size={12} /> Search</span><span><PanelLeft size={13} /></span></div></div>
      <div className="preview-ide-body">
        <aside className="preview-ide-sidebar"><div className="preview-sidebar-heading"><span>EXPLORER</span><PanelLeft size={13} /></div><div className="preview-workspace-name"><FolderGit2 size={14} /> storefront</div><p className="preview-folder"><ChevronRight size={12} /><FolderGit2 size={14} /> src</p><p className="preview-file selected"><FileCode2 size={13} /> App.tsx</p><p className="preview-file"><FileCode2 size={13} /> api.ts</p><p className="preview-folder"><ChevronRight size={12} /><FolderGit2 size={14} /> components</p><p className="preview-file"><FileCode2 size={13} /> package.json</p><p className="preview-file"><FileCode2 size={13} /> README.md</p><div className="preview-sidebar-bottom"><FolderGit2 size={13} /> WORKSPACES <ChevronRight size={12} /></div></aside>
        <div className="preview-editor-area"><div className="preview-tabs"><span className="preview-tab-active"><FileCode2 size={13} /> App.tsx <i /></span><span><FileCode2 size={13} /> api.ts</span><span className="preview-tab-spacer" /><span className="preview-small-action"><Zap size={13} /> NEXUS</span></div><div className="preview-code"><div className="preview-line"><span>1</span><code><em>import</em> {'{'} Workspace {'}'} <em>from</em> <mark>"./Workspace"</mark>;</code></div><div className="preview-line"><span>2</span><code /></div><div className="preview-line"><span>3</span><code><em>type</em> <b>Project</b> = {'{'}</code></div><div className="preview-line"><span>4</span><code>&nbsp;&nbsp;name: <strong>string</strong>;</code></div><div className="preview-line"><span>5</span><code>&nbsp;&nbsp;files: <strong>string</strong>[];</code></div><div className="preview-line"><span>6</span><code>{'}'};</code></div><div className="preview-line"><span>7</span><code /></div><div className="preview-line"><span>8</span><code><em>export function</em> <b>ProjectView</b>({'{'} project {'}'}: {'{'} project: Project {'}'}) {'{'}</code></div><div className="preview-line preview-line-active"><span>9</span><code>&nbsp;&nbsp;<em>return</em> <strong>&lt;Workspace</strong> project={'{'}project{'}'} <strong>/&gt;</strong>;</code></div><div className="preview-line"><span>10</span><code>{'}'}</code></div><div className="preview-completion"><span className="preview-completion-icon"><Braces size={14} /></span><span><b>Workspace</b><small>IntelliSense · imported symbol</small></span><kbd>Tab</kbd></div></div><div className="preview-problems"><span><Bug size={13} /> PROBLEMS</span><span><Check size={13} /> TypeScript diagnostics</span><span>TypeScript</span></div></div>
      </div>
      <div className="preview-ide-status"><span>main</span><span>TypeScript React</span><span>Spaces: 2</span><span>UTF-8</span></div>
    </div>
  );
}

export default function LandingPage() {
  const [activePreview, setActivePreview] = useState<PreviewTab>("ide");
  const [menuOpen, setMenuOpen] = useState(false);
  const previewTabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    document.title = "CODEMIND — Your Code. Your Intelligence. Your Future.";
    const description = "Meet CODEMIND: AI-powered coding, repository intelligence, and a complete development environment in one platform.";
    let meta = document.querySelector<HTMLMetaElement>('meta[name="description"]');
    if (!meta) {
      meta = document.createElement("meta");
      meta.name = "description";
      document.head.append(meta);
    }
    meta.content = description;
  }, []);

  return (
    <div className="landing-page">
      <a className="landing-skip-link" href="#main-content">Skip to content</a>
      <header className="landing-header">
        <div className="landing-header-inner">
          <Link className="landing-brand" to="/" aria-label="CODEMIND home">
            <span className="landing-brand-mark"><CodeXml size={20} strokeWidth={2.2} /></span>
            <span>CODEMIND</span><i>DEVELOPER PLATFORM</i>
          </Link>
          <button className="landing-menu-toggle" type="button" aria-label={menuOpen ? "Close navigation" : "Open navigation"} aria-expanded={menuOpen} aria-controls="landing-navigation" onClick={() => setMenuOpen((open) => !open)}>
            {menuOpen ? <X size={20} /> : <Menu size={20} />}
          </button>
          <nav id="landing-navigation" className={`landing-navigation ${menuOpen ? "is-open" : ""}`} aria-label="Main navigation">
            <a href="#features" onClick={() => setMenuOpen(false)}>Features</a>
            <a href="#nexus" onClick={() => setMenuOpen(false)}>NEXUS AI</a>
            <a href="#ide" onClick={() => setMenuOpen(false)}>IDE</a>
            <a href="#developers" onClick={() => setMenuOpen(false)}>Developers</a>
            <a href="#about" onClick={() => setMenuOpen(false)}>About</a>
            <div className="landing-mobile-actions">
              <Link className="landing-signin" to="/login" onClick={() => setMenuOpen(false)}>Sign in</Link>
              <Link className="landing-nav-cta" to="/signup" onClick={() => setMenuOpen(false)}>Get started <ArrowRight size={15} /></Link>
            </div>
          </nav>
          <div className="landing-header-actions">
            <Link className="landing-signin" to="/login">Sign in</Link>
            <Link className="landing-nav-cta" to="/signup">Get started <ArrowRight size={15} /></Link>
          </div>
        </div>
      </header>

      <main id="main-content">
        <section className="landing-hero">
          <div className="landing-hero-grid">
            <div className="landing-hero-copy">
              <p className="landing-eyebrow"><span /> THE INTELLIGENT DEVELOPMENT PLATFORM</p>
              <h1>Your Code.<br /><span>Your Intelligence.</span><br />Your Future.</h1>
              <p className="landing-hero-description">Meet CODEMIND — an intelligent development platform that brings AI-powered coding, repository intelligence, and a complete development environment together.</p>
              <div className="landing-hero-actions">
                <Link className="landing-button landing-button-primary" to="/signup">Get started <ArrowRight size={17} /></Link>
                <a className="landing-button landing-button-quiet" href="#features">Explore CODEMIND <ArrowDown size={16} /></a>
              </div>
              <div className="landing-hero-proof"><span><Check size={14} /> Standalone workspaces</span><i /><span><Check size={14} /> Optional GitHub connection</span></div>
            </div>
            <div className="landing-hero-art" role="img" aria-label="Illustrative, non-interactive preview of the CODEMIND NEXUS IDE">
              <div className="landing-art-glow" />
              <div className="landing-orbit landing-orbit-one" /><div className="landing-orbit landing-orbit-two" />
              <div className="landing-float-card landing-float-ai"><span className="landing-float-icon"><Sparkles size={15} /></span><span><small>YOUR CODING PARTNER</small><b>NEXUS AI</b></span><span className="landing-float-dot" /></div>
              <div className="landing-hero-window"><ProductPreview active="ide" /></div>
              <div className="landing-float-card landing-float-check"><span className="landing-check-icon"><Check size={14} /></span><span><b>NEXUS workspace</b><small>Explorer · Editor · Diagnostics</small></span></div>
              <div className="landing-hero-caption"><span className="landing-caption-bars"><i /><i /><i /></span><span>Illustrative NEXUS IDE interface</span></div>
            </div>
          </div>
          <div className="landing-scroll-hint"><span /> BUILT FOR THE WAY YOU BUILD</div>
        </section>

        <section className="landing-showcase section-wrap" id="ide" aria-labelledby="showcase-title">
          <div className="landing-section-heading landing-section-heading-center">
            <p className="landing-eyebrow">A WORKSPACE, NOT JUST A CHAT WINDOW</p>
            <h2 id="showcase-title">The whole development loop,<br /><span>working together.</span></h2>
            <p>Move from a question about your code to a place where you can explore, edit, and build.</p>
          </div>
          <div className="landing-showcase-frame">
            <div className="landing-showcase-top"><div><span className="landing-showcase-dot" /><span className="landing-showcase-dot" /><span className="landing-showcase-dot" /></div><span>CODEMIND / PRODUCT PREVIEW</span><span><Command size={13} /> NEXUS</span></div>
            <div className="landing-showcase-tabs" role="tablist" aria-label="Product preview">
              {previewTabs.map((tab, index) => <button key={tab.id} ref={(element) => { previewTabRefs.current[index] = element; }} id={`preview-tab-${tab.id}`} type="button" role="tab" aria-selected={activePreview === tab.id} aria-controls="showcase-preview" tabIndex={activePreview === tab.id ? 0 : -1} onClick={() => setActivePreview(tab.id)} onKeyDown={(event: KeyboardEvent<HTMLButtonElement>) => {
                const nextIndex = event.key === "ArrowRight" ? (index + 1) % previewTabs.length
                  : event.key === "ArrowLeft" ? (index - 1 + previewTabs.length) % previewTabs.length
                  : event.key === "Home" ? 0
                  : event.key === "End" ? previewTabs.length - 1
                  : -1;
                if (nextIndex < 0) return;
                event.preventDefault();
                previewTabRefs.current[nextIndex]?.focus();
                setActivePreview(previewTabs[nextIndex].id);
              }}>{tab.label}</button>)}
              <span className="landing-showcase-note">An illustration of CODEMIND product workflows</span>
            </div>
            <ProductPreview active={activePreview} showcasePanel />
          </div>
        </section>

        <section className="landing-features section-wrap" id="features" aria-labelledby="features-title">
          <div className="landing-section-heading">
            <p className="landing-eyebrow">TOOLS THAT WORK BETTER TOGETHER</p>
            <h2 id="features-title">Everything around<br />your next good idea.</h2>
            <p>Thoughtful tools for understanding a project and doing the work that follows.</p>
          </div>
          <div className="landing-feature-grid">
            {featureCards.map((feature) => {
              const Icon = feature.icon;
              return <article className={`landing-feature-card landing-feature-${feature.id}`} id={feature.id === "nexus" ? "nexus" : undefined} key={feature.id}>
                <div className="landing-feature-top"><span className="landing-feature-icon"><Icon size={20} /></span><span className="landing-feature-arrow"><ArrowUpRight size={16} /></span></div>
                <p className="landing-feature-label">{feature.label}</p><h3>{feature.title}</h3><p className="landing-feature-description">{feature.description}</p>
                <span className="landing-feature-line" />
              </article>;
            })}
          </div>
        </section>

        <section className="landing-developers" id="developers" aria-labelledby="developers-title">
          <div className="section-wrap landing-developers-inner">
            <div className="landing-section-heading">
              <p className="landing-eyebrow">A CLEARER WAY INTO YOUR CODE</p>
              <h2 id="developers-title">From first connection<br />to better decisions.</h2>
              <p>Bring your project into a focused workspace and let CODEMIND help you work through what comes next.</p>
              <Link className="landing-text-link" to="/signup">Start building with CODEMIND <ArrowRight size={16} /></Link>
            </div>
            <div className="landing-steps">
              <article className="landing-step"><div className="landing-step-number">01<span><GitBranch size={17} /></span></div><div><h3>Connect a repository</h3><p>Bring in a GitHub codebase, or start with a standalone workspace. GitHub is optional.</p></div><span className="landing-step-connector" /></article>
              <article className="landing-step"><div className="landing-step-number">02<span><Network size={17} /></span></div><div><h3>Get oriented</h3><p>Explore project files and structure. Ask NEXUS questions using the context available to it.</p></div><span className="landing-step-connector" /></article>
              <article className="landing-step"><div className="landing-step-number">03<span><Lightbulb size={17} /></span></div><div><h3>Build with focus</h3><p>Edit in NEXUS IDE, review diagnostics, format code, and work through your next change.</p></div></article>
            </div>
          </div>
        </section>

        <section className="landing-why section-wrap" id="about" aria-labelledby="why-title">
          <div className="landing-why-visual" aria-hidden="true">
            <div className="landing-why-grid-lines" />
            <div className="landing-why-center"><CodeXml size={33} /><span>CODEMIND</span></div>
            <div className="landing-why-node landing-why-node-one"><MessageSquareText size={17} /><span>NEXUS</span></div>
            <div className="landing-why-node landing-why-node-two"><FolderGit2 size={17} /><span>PROJECT</span></div>
            <div className="landing-why-node landing-why-node-three"><Braces size={17} /><span>IDE</span></div>
            <span className="landing-why-link landing-why-link-one" /><span className="landing-why-link landing-why-link-two" /><span className="landing-why-link landing-why-link-three" />
          </div>
          <div className="landing-why-copy">
            <p className="landing-eyebrow">WHY CODEMIND</p>
            <h2 id="why-title">Less context switching.<br /><span>More room to think.</span></h2>
            <p className="landing-why-description">Your assistant, project files, and editor belong in the same development workflow. CODEMIND brings those tools together while keeping your workspace and repository access under your control.</p>
            <ul className="landing-why-list"><li><Check size={16} /> One integrated development environment</li><li><Check size={16} /> AI assistance alongside real project files</li><li><Check size={16} /> GitHub integration when you need it</li><li><Check size={16} /> Workspace state that stays with your project</li></ul>
          </div>
        </section>

        <section className="landing-ai-options" aria-labelledby="ai-options-title">
          <div className="section-wrap landing-ai-options-inner">
            <div className="landing-ai-options-copy"><p className="landing-eyebrow">FLEXIBLE BY DESIGN</p><h2 id="ai-options-title">Choose the AI setup<br />that fits your environment.</h2><p>CODEMIND can use Ollama or Google Gemini. Availability depends on how your CODEMIND deployment is configured.</p></div>
            <div className="landing-provider-cards"><article><span className="landing-provider-icon"><Cpu size={19} /></span><div><h3>Ollama</h3><p>Use a configured Ollama service and model. The service runs in your deployment environment.</p></div><span className="landing-provider-tag">LOCAL RUNTIME</span></article><article><span className="landing-provider-icon landing-provider-icon-blue"><Zap size={19} /></span><div><h3>Google Gemini</h3><p>Use Gemini when a deployment has its provider credentials configured on the server.</p></div><span className="landing-provider-tag">CLOUD PROVIDER</span></article><p className="landing-provider-note"><Database size={14} /> Provider credentials stay in server configuration — never in browser code.</p></div>
          </div>
        </section>

        <section className="landing-final-cta section-wrap" aria-labelledby="cta-title">
          <div className="landing-cta-decoration" aria-hidden="true"><span /><span /><span /></div>
          <div className="landing-cta-content"><p className="landing-eyebrow">YOUR NEXT CHAPTER STARTS HERE</p><h2 id="cta-title">Build Something<br /><span>Extraordinary.</span></h2><p>Your next great project starts here.</p><Link className="landing-button landing-button-primary landing-cta-button" to="/signup">Get started <ArrowRight size={17} /></Link></div>
          <div className="landing-cta-mark" aria-hidden="true"><CodeXml size={82} strokeWidth={1.1} /></div>
        </section>
      </main>

      <footer className="landing-footer">
        <div className="section-wrap">
          <div className="landing-footer-main">
            <div className="landing-footer-brand"><Link className="landing-brand" to="/"><span className="landing-brand-mark"><CodeXml size={20} strokeWidth={2.2} /></span><span>CODEMIND</span></Link><p>Intelligence for the work of building software.</p><a className="landing-github-link" href="https://github.com/JPathmakumar/CODEMIND" target="_blank" rel="noreferrer"><GitBranch size={15} /> View the project on GitHub <ArrowUpRight size={14} /></a></div>
            <div className="landing-footer-column"><h3>Product</h3><a href="#features">Features</a><a href="#nexus">NEXUS AI</a><a href="#ide">NEXUS IDE</a><a href="#developers">How it works</a></div>
            <div className="landing-footer-column"><h3>Get started</h3><Link to="/login">Sign in</Link><Link to="/signup">Create an account</Link><a href="https://github.com/JPathmakumar/CODEMIND" target="_blank" rel="noreferrer">Source code <ArrowUpRight size={13} /></a></div>
          </div>
          <div className="landing-footer-bottom"><span>© {new Date().getFullYear()} CODEMIND. Built for developers.</span><a href="#main-content">Back to top <ArrowUpRight size={13} /></a></div>
        </div>
      </footer>
    </div>
  );
}
