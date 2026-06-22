import { useState, useRef, useEffect } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

const SUGGESTIONS = [
  "Summarize the key topics from my notes",
  "What are the most important concepts?",
  "Create 5 quiz questions from my material",
  "Explain the main ideas in simple terms",
]

export default function ChatView() {
  const [messages, setMessages] = useState([])
  const [input, setInput] = useState('')
  const [streaming, setStreaming] = useState(false)
  const bottomRef = useRef()
  const textareaRef = useRef()

  // Auto-scroll to bottom on new messages
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  // Auto-resize textarea
  useEffect(() => {
    const ta = textareaRef.current
    if (!ta) return
    ta.style.height = 'auto'
    ta.style.height = Math.min(ta.scrollHeight, 120) + 'px'
  }, [input])

  const sendMessage = async (question) => {
    const q = (question || input).trim()
    if (!q || streaming) return

    setInput('')
    setStreaming(true)

    // Add user message
    setMessages(prev => [...prev, { role: 'user', content: q }])

    // Add empty AI message (will be filled by stream)
    const aiMsgId = Date.now()
    setMessages(prev => [...prev, {
      id: aiMsgId,
      role: 'ai',
      content: '',
      sources: [],
      streaming: true
    }])

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: q, n_context: 5 })
      })

      // SSE parsing
      // WHY NOT USE EventSource? EventSource doesn't support POST requests.
      // We manually read the response stream and parse SSE events.
      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''

      while (true) {
        const { done, value } = await reader.read()
        if (done) break

        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() // keep incomplete line in buffer

        for (const line of lines) {
          if (!line.startsWith('data: ')) continue
          const data = line.slice(6).trim()
          if (data === '[DONE]') break

          try {
            const parsed = JSON.parse(data)

            if (parsed.sources) {
              // Sources metadata arrives first
              setMessages(prev => prev.map(m =>
                m.id === aiMsgId ? { ...m, sources: parsed.sources } : m
              ))
            } else if (parsed.token) {
              // Append each token to the message
              setMessages(prev => prev.map(m =>
                m.id === aiMsgId
                  ? { ...m, content: m.content + parsed.token }
                  : m
              ))
            } else if (parsed.error) {
              setMessages(prev => prev.map(m =>
                m.id === aiMsgId
                  ? { ...m, content: `Error: ${parsed.error}`, streaming: false }
                  : m
              ))
            }
          } catch {
            // Ignore malformed SSE lines
          }
        }
      }
    } catch (e) {
      setMessages(prev => prev.map(m =>
        m.id === aiMsgId
          ? { ...m, content: 'Connection error. Is the backend running?', streaming: false }
          : m
      ))
    } finally {
      // Mark streaming as done
      setMessages(prev => prev.map(m =>
        m.id ? { ...m, streaming: false } : m
      ))
      setStreaming(false)
    }
  }

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      sendMessage()
    }
  }

  const clearChat = () => setMessages([])

  return (
    <div className="chat-view">
      {/* Messages area */}
      <div className="chat-messages">

        {messages.length === 0 ? (
          /* Empty state */
          <div className="chat-empty">
            <div className="chat-empty-icon">🔮</div>
            <div className="chat-empty-title">Ask your notes anything</div>
            <div className="chat-empty-sub">
              Upload a PDF in the sidebar, then ask questions, request summaries, or generate quiz questions.
            </div>
            <div className="suggestions">
              {SUGGESTIONS.map((s, i) => (
                <button
                  key={i}
                  className="suggestion-pill"
                  onClick={() => sendMessage(s)}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg, i) => (
            <div key={i} className={`message ${msg.role}`}>
              <div className={`msg-avatar ${msg.role}`}>
                {msg.role === 'user' ? '👤' : '🤖'}
              </div>

              <div className={`msg-bubble ${msg.role} ${msg.streaming ? 'typing-cursor' : ''}`}>
                {msg.role === 'ai' ? (
                  <>
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>
                      {msg.content || (msg.streaming ? ' ' : '')}
                    </ReactMarkdown>

                    {/* Sources */}
                    {msg.sources?.length > 0 && !msg.streaming && (
                      <div className="sources-bar">
                        {msg.sources.map((s, si) => (
                          <span key={si} className="source-chip">
                            📄 {s.file} · p{s.page} · {Math.round(s.relevance * 100)}%
                          </span>
                        ))}
                      </div>
                    )}
                  </>
                ) : (
                  msg.content
                )}
              </div>
            </div>
          ))
        )}

        {/* Clear button */}
        {messages.length > 0 && !streaming && (
          <div style={{ textAlign: 'center', marginTop: 8 }}>
            <button
              onClick={clearChat}
              style={{
                background: 'none',
                border: '1px solid var(--border)',
                color: 'var(--text-muted)',
                borderRadius: '999px',
                padding: '4px 14px',
                fontSize: '0.72rem',
                cursor: 'pointer',
                fontFamily: 'var(--font-mono)',
                transition: 'all 0.2s'
              }}
            >
              clear chat
            </button>
          </div>
        )}

        <div ref={bottomRef} />
      </div>

      {/* Input area */}
      <div className="chat-input-area">
        <div className="chat-input-row">
          <textarea
            ref={textareaRef}
            className="chat-textarea"
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Ask anything about your uploaded notes… (Enter to send, Shift+Enter for newline)"
            disabled={streaming}
            rows={1}
          />
          <button
            className="send-btn"
            onClick={() => sendMessage()}
            disabled={!input.trim() || streaming}
            title="Send (Enter)"
          >
            {streaming ? '⏳' : '↑'}
          </button>
        </div>
      </div>
    </div>
  )
}
