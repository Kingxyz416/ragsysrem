import { useState, useEffect, useRef } from 'react'

const COLORS = [
  { id: 'yellow', hex: '#fef08a', label: 'Yellow' },
  { id: 'pink',   hex: '#fbcfe8', label: 'Pink' },
  { id: 'green',  hex: '#a7f3d0', label: 'Green' },
  { id: 'blue',   hex: '#bfdbfe', label: 'Blue' },
  { id: 'orange', hex: '#fed7aa', label: 'Orange' },
  { id: 'purple', hex: '#ddd6fe', label: 'Purple' },
]

const PINS = ['📌', '🖇️', '📎', '🔴', '🟡', '🟣']

export default function StickyBoard() {
  const [notes, setNotes] = useState([])
  const [selectedColor, setSelectedColor] = useState('yellow')
  const boardRef = useRef()

  // Load notes from backend on mount
  useEffect(() => {
    fetch('/api/stickies')
      .then(r => r.json())
      .then(setNotes)
      .catch(() => {})
  }, [])

  const addNote = () => {
    const board = boardRef.current?.getBoundingClientRect()
    const x = 80 + Math.random() * (board ? board.width - 280 : 400)
    const y = 60 + Math.random() * (board ? board.height - 200 : 300)
    const rotation = (Math.random() - 0.5) * 6  // -3 to +3 degrees

    const newNote = {
      text: '',
      color: selectedColor,
      x, y, rotation,
      pin: PINS[Math.floor(Math.random() * PINS.length)]
    }

    fetch('/api/stickies', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newNote)
    })
      .then(r => r.json())
      .then(created => setNotes(prev => [...prev, created]))
  }

  const deleteNote = async (id) => {
    await fetch(`/api/stickies/${id}`, { method: 'DELETE' })
    setNotes(prev => prev.filter(n => n.id !== id))
  }

  const updateText = async (id, text) => {
    setNotes(prev => prev.map(n => n.id === id ? { ...n, text } : n))
    // Debounced save
    clearTimeout(window._stickyTimeout)
    window._stickyTimeout = setTimeout(async () => {
      const note = notes.find(n => n.id === id)
      if (note) {
        await fetch(`/api/stickies/${id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...note, text })
        })
      }
    }, 800)
  }

  // ── Drag logic ──
  // WHY MANUAL DRAG? HTML5 drag-and-drop doesn't give precise pixel control.
  // We use mousedown → mousemove → mouseup to implement free-position dragging.
  const startDrag = (e, noteId) => {
    if (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'BUTTON') return
    e.preventDefault()

    const note = notes.find(n => n.id === noteId)
    const startX = e.clientX - note.x
    const startY = e.clientY - note.y

    // Bring to front
    setNotes(prev => prev.map(n => ({
      ...n,
      zIndex: n.id === noteId ? 999 : (n.zIndex || 10)
    })))

    const onMove = (e) => {
      const board = boardRef.current?.getBoundingClientRect()
      let newX = e.clientX - startX
      let newY = e.clientY - startY

      // Clamp to board bounds
      if (board) {
        newX = Math.max(0, Math.min(newX, board.width - 200))
        newY = Math.max(0, Math.min(newY, board.height - 150))
      }

      setNotes(prev => prev.map(n =>
        n.id === noteId ? { ...n, x: newX, y: newY } : n
      ))
    }

    const onUp = () => {
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', onUp)

      // Save position to backend
      const updated = notes.find(n => n.id === noteId)
      if (updated) {
        fetch(`/api/stickies/${noteId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(updated)
        })
      }
    }

    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
  }

  return (
    <div className="sticky-view" ref={boardRef}>
      {/* Empty state */}
      {notes.length === 0 && (
        <div className="sticky-empty">
          <div className="sticky-empty-icon">📋</div>
          <div className="sticky-empty-text">
            No notes yet.<br />Pick a color and hit + Add Note
          </div>
        </div>
      )}

      {/* Render each note */}
      {notes.map(note => (
        <div
          key={note.id}
          className={`sticky-note ${note.color}`}
          style={{
            left: note.x,
            top: note.y,
            transform: `rotate(${note.rotation || 0}deg)`,
            zIndex: note.zIndex || 10,
          }}
          onMouseDown={(e) => startDrag(e, note.id)}
        >
          <div className="sticky-pin">{note.pin || '📌'}</div>
          <button
            className="sticky-delete"
            onClick={() => deleteNote(note.id)}
            title="Delete note"
          >
            ✕
          </button>
          <textarea
            className="sticky-textarea"
            value={note.text}
            onChange={(e) => updateText(note.id, e.target.value)}
            placeholder="Type your note..."
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      ))}

      {/* Toolbar */}
      <div className="sticky-toolbar">
        <span className="toolbar-label">COLOR</span>

        {COLORS.map(c => (
          <div
            key={c.id}
            className={`color-swatch ${selectedColor === c.id ? 'selected' : ''}`}
            style={{ background: c.hex }}
            title={c.label}
            onClick={() => setSelectedColor(c.id)}
          />
        ))}

        <button className="add-note-btn" onClick={addNote}>
          + Add Note
        </button>
      </div>
    </div>
  )
}
