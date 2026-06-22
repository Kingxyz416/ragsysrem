import { useState, useEffect } from 'react'
import Sidebar from './components/Sidebar.jsx'
import ChatView from './components/ChatView.jsx'
import StickyBoard from './components/StickyBoard.jsx'
import LibraryView from './components/LibraryView.jsx'

export default function App() {
  const [activeTab, setActiveTab] = useState('chat')
  const [stats, setStats] = useState({ total_chunks: 0, sources: [] })
  const [uploadedFiles, setUploadedFiles] = useState([])

  // Fetch knowledge base stats on load and after uploads
  const refreshStats = async () => {
    try {
      const res = await fetch('/api/stats')
      const data = await res.json()
      setStats(data)
    } catch (e) {
      console.error('Stats fetch failed:', e)
    }
  }

  useEffect(() => { refreshStats() }, [])

  const handleFileUploaded = (fileInfo) => {
    setUploadedFiles(prev => [...prev, fileInfo])
    refreshStats()
  }

  const tabs = [
    { id: 'chat',    label: '💬 Chat' },
    { id: 'sticky',  label: '📌 Board' },
    { id: 'library', label: '📂 Library' },
  ]

  return (
    <div className="app">
      {/* ── Topbar ── */}
      <header className="topbar">
        <div className="topbar-logo">
          <span className="topbar-logo-icon">📚</span>
          Study Pal
        </div>

        <nav className="topbar-tabs">
          {tabs.map(t => (
            <button
              key={t.id}
              className={`tab-btn ${activeTab === t.id ? 'active' : ''}`}
              onClick={() => setActiveTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </nav>

        <div className="topbar-status">
          <div className="status-dot" />
          <span>Ollama · llama3.2</span>
        </div>
      </header>

      {/* ── Sidebar ── */}
      <Sidebar
        stats={stats}
        uploadedFiles={uploadedFiles}
        onFileUploaded={handleFileUploaded}
        onClear={refreshStats}
      />

      {/* ── Main content ── */}
      <main className="main-content">
        {activeTab === 'chat'    && <ChatView />}
        {activeTab === 'sticky'  && <StickyBoard />}
        {activeTab === 'library' && <LibraryView stats={stats} />}
      </main>
    </div>
  )
}
