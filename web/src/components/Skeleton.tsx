import "./skeleton.css";

type Shape = "shell" | "dashboard" | "table" | "list" | "form" | "detail" | "line" | "report" | "branding" | "chart";

function Lines({ count = 5, columns = 4 }: { count?: number; columns?: number }) {
  return <span className="sk-lines">{Array.from({ length: count }, (_, i) =>
    <span key={i}>{Array.from({ length: columns }, (_, j) => <i key={j}/>)}</span>
  )}</span>;
}

function Summary() {
  return <span className="sk-summary">{[0, 1, 2, 3].map(n =>
    <span key={n}><i/><i/><i/></span>
  )}</span>;
}

function FieldSet() {
  return <span className="sk-fields">{[0, 1, 2, 3].map(n => <span key={n}><i/><i/></span>)}</span>;
}

function Graph() {
  return <span className="sk-panel"><span className="sk-title"><i/><i/></span><i className="sk-plot"/></span>;
}

function Home() {
  return <>
    <Summary/>
    <span className="sk-split">
      <Graph/>
      <span className="sk-panel"><span className="sk-title"><i/></span><Lines count={4} columns={2}/></span>
    </span>
    <span className="sk-panel"><Lines count={3}/></span>
  </>;
}

function Placeholder({ shape }: { shape: Shape }) {
  switch (shape) {
    case "shell": return <span className="sk-shell">
      <span className="sk-bar"><i/><i/><i/></span>
      <span className="sk-nav">{Array.from({length: 11}, (_, i) => <i key={i}/>)}</span>
      <span className="sk-content">
        <span className="sk-heading"><i/><i/></span>
        <span className="sk-tabs"><i/><i/></span>
        <Home/>
      </span>
    </span>;
    case "dashboard": return <Home/>;
    case "table": return <Lines count={6}/>;
    case "list": return <Lines count={4} columns={2}/>;
    case "form": return <FieldSet/>;
    case "branding": return <span className="sk-split"><FieldSet/><i className="sk-preview"/></span>;
    case "detail": return <><span className="sk-heading"><i/><i/></span><Lines count={4} columns={2}/></>;
    case "line": return <i/>;
    case "report": return <><Summary/><Graph/></>;
    case "chart": return <Graph/>;
  }
}

// Keep the status message accessible without announcing each decorative line.
export function Loading({ error, shape = "table", label = "불러오는 중" }: {
  error?: string; shape?: Shape; label?: string;
}) {
  if (error) return <span className="notice error sk-error" role="alert">{error}</span>;
  return <span className="loading mp-skeleton" data-shape={shape} role="status" aria-label={label}>
    <span aria-hidden="true" className="sk-body"><Placeholder shape={shape}/></span>
  </span>;
}
