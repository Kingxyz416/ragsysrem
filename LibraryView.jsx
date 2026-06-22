export default function LibraryView({ stats }) {
  return (
    <div className="library-view">
      <div className="library-title">Knowledge Base</div>
      <div className="library-sub">
        {stats.total_chunks} chunks indexed across {stats.sources?.length ?? 0} document(s)
      </div>

      {stats.sources?.length === 0 ? (
        <div style={{
          textAlign: 'center',
          padding: '80px 0',
          opacity: 0.4,
          fontFamily: 'var(--font-mono)',
          fontSize: '0.85rem',
          color: 'var(--text-muted)'
        }}>
          <div style={{ fontSize: '3rem', marginBottom: 16 }}>📭</div>
          No documents indexed yet.<br />Upload PDFs in the sidebar.
        </div>
      ) : (
        <div className="library-grid">
          {stats.sources.map((s, i) => (
            <div key={i} className="doc-card">
              <div className="doc-card-icon">📄</div>
              <div className="doc-card-name" title={s.filename}>{s.filename}</div>
              <div className="doc-card-meta">
                <span>📑 {s.pages} pages</span>
                <span>🔍 {s.chunks} chunks</span>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* How RAG works */}
      <div style={{ marginTop: 40 }}>
        <div style={{
          fontFamily: 'var(--font-display)',
          fontSize: '1rem',
          fontWeight: 700,
          color: 'var(--violet-light)',
          marginBottom: 14
        }}>
          How your Study Pal works
        </div>

        <div style={{
          background: 'var(--bg-surface)',
          border: '1px solid var(--border)',
          borderRadius: 'var(--r-md)',
          padding: '20px 24px',
          fontFamily: 'var(--font-mono)',
          fontSize: '0.75rem',
          color: 'var(--text-secondary)',
          lineHeight: 2
        }}>
          <div style={{ color: 'var(--emerald-light)', marginBottom: 8 }}>// RAG Pipeline</div>
          <div><span style={{ color: 'var(--violet-light)' }}>upload</span>  → extract text page-by-page (PyMuPDF)</div>
          <div><span style={{ color: 'var(--violet-light)' }}>       </span> → sentence-aware chunking (~1000 chars)</div>
          <div><span style={{ color: 'var(--violet-light)' }}>       </span> → embed each chunk (all-MiniLM-L6-v2)</div>
          <div><span style={{ color: 'var(--violet-light)' }}>       </span> → store vectors in ChromaDB</div>
          <br />
          <div><span style={{ color: 'var(--pink-light)' }}>question</span> → embed the question</div>
          <div><span style={{ color: 'var(--pink-light)' }}>        </span> → cosine similarity search in ChromaDB</div>
          <div><span style={{ color: 'var(--pink-light)' }}>        </span> → retrieve top 5 most relevant chunks</div>
          <div><span style={{ color: 'var(--pink-light)' }}>        </span> → send context + question to Ollama</div>
          <div><span style={{ color: 'var(--pink-light)' }}>        </span> → stream answer token by token → you</div>
        </div>
      </div>
    </div>
  )
}
