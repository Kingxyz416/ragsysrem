import { useState, useRef } from 'react'

export default function Sidebar({ stats, uploadedFiles, onFileUploaded, onClear }) {
  const [dragOver, setDragOver] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [localFiles, setLocalFiles] = useState([])
  const fileInputRef = useRef()

  const uploadFile = async (file) => {
    if (!file.name.endsWith('.pdf')) {
      alert('Only PDF files are supported!')
      return
    }

    // Add to local list as "loading"
    const fileEntry = { name: file.name, status: 'loading', chunks: 0, pages: 0 }
    setLocalFiles(prev => [...prev, fileEntry])
    setUploading(true)

    try {
      const formData = new FormData()
      formData.append('file', file)

      const res = await fetch('/api/upload', { method: 'POST', body: formData })
      const data = await res.json()

      if (res.ok) {
        // Update to "ok" with stats
        setLocalFiles(prev =>
          prev.map(f =>
            f.name === file.name
              ? { ...f, status: 'ok', chunks: data.chunks_created, pages: data.pages_extracted }
              : f
          )
        )
        onFileUploaded(data)
      } else {
        setLocalFiles(prev => prev.map(f =>
          f.name === file.name ? { ...f, status: 'error' } : f
        ))
      }
    } catch (e) {
      console.error(e)
    } finally {
      setUploading(false)
    }
  }

  const handleDrop = (e) => {
    e.preventDefault()
    setDragOver(false)
    const files = Array.from(e.dataTransfer.files)
    files.forEach(uploadFile)
  }

  const handleFileInput = (e) => {
    const files = Array.from(e.target.files)
    files.forEach(uploadFile)
    e.target.value = '' // reset so same file can be re-uploaded
  }

  const handleClear = async () => {
    if (!confirm('Clear the entire knowledge base?')) return
    await fetch('/api/clear', { method: 'DELETE' })
    setLocalFiles([])
    onClear()
  }

  return (
    <aside className="sidebar">
      {/* Upload section */}
      <div className="sidebar-section">
        <div className="sidebar-label">📤 Upload Material</div>

        <div
          className={`upload-zone ${dragOver ? 'drag-over' : ''}`}
          onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
          onDragLeave={() => setDragOver(false)}
          onDrop={handleDrop}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf"
            multiple
            onChange={handleFileInput}
          />
          <div className="upload-icon">{uploading ? '⏳' : '📄'}</div>
          <div className="upload-text">
            {uploading
              ? <span>Processing<span className="loading-dots" /></span>
              : <><span>Click or drag</span> PDF files here</>
            }
          </div>
        </div>

        {/* Uploaded file chips */}
        {localFiles.length > 0 && (
          <div style={{ marginTop: 12 }}>
            {localFiles.map((f, i) => (
              <div key={i} className="file-chip">
                <span className="file-chip-icon">📄</span>
                <div className="file-chip-info">
                  <span className="file-chip-name">{f.name}</span>
                  {f.status === 'ok' && (
                    <span className="file-chip-meta">
                      {f.pages}p · {f.chunks} chunks
                    </span>
                  )}
                  {f.status === 'loading' && (
                    <span className="file-chip-meta">Indexing...</span>
                  )}
                </div>
                <div className={`file-chip-status ${f.status === 'loading' ? 'loading' : 'ok'}`} />
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Stats section */}
      <div className="sidebar-section">
        <div className="sidebar-label">📊 Knowledge Base</div>

        <div className="stat-card">
          <span className="stat-label">Total Chunks</span>
          <span className="stat-value">{stats.total_chunks}</span>
        </div>

        <div className="stat-card">
          <span className="stat-label">Documents</span>
          <span className="stat-value">{stats.sources?.length ?? 0}</span>
        </div>
      </div>

      {/* Context slider */}
      <div className="sidebar-section">
        <div className="sidebar-label">⚙️ Retrieval</div>
        <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: 6 }}>
          More context = better answers, slower response
        </div>
        <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
          Using top <strong style={{ color: 'var(--violet-light)' }}>5</strong> chunks per query
        </div>
      </div>

      {/* Actions */}
      <div className="sidebar-section" style={{ marginTop: 'auto' }}>
        <div className="sidebar-label">⚡ Actions</div>
        <button className="sidebar-btn danger" onClick={handleClear}>
          🗑️ Clear Knowledge Base
        </button>
      </div>
    </aside>
  )
}
