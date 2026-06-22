"""
main.py — FastAPI Backend
==========================
This is the API server. React frontend talks to this via HTTP.

ENDPOINTS:
  POST /upload          → index a PDF
  POST /chat            → ask a question (streaming SSE response)
  POST /summarize       → summarize a document
  GET  /stats           → knowledge base stats
  DELETE /clear         → wipe knowledge base
  GET/POST /stickies    → load/save sticky notes
  DELETE /stickies/{id} → delete one note

WHY FASTAPI?
- Async by default (handles many requests without blocking)
- Auto-generates docs at http://localhost:8000/docs
- SSE streaming built-in (words stream to the browser in real time)
- Type validation via Pydantic (catches bugs early)
"""

from fastapi import FastAPI, UploadFile, File, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
import ollama
import json
import os
import uuid
import asyncio
from rag import index_document, retrieve, get_stats, clear_collection

# ─────────────────────────────────────────────────────────────
# APP SETUP
# ─────────────────────────────────────────────────────────────
app = FastAPI(title="Study Pal API", version="2.0")

# CORS = Cross-Origin Resource Sharing
# Browser security blocks requests from localhost:5173 (React)
# to localhost:8000 (FastAPI) unless we explicitly allow it.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://localhost:3000"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

OLLAMA_MODEL  = "llama3.2"
STICKIES_FILE = "stickies.json"


# ─────────────────────────────────────────────────────────────
# PYDANTIC MODELS — define the shape of request/response data
# TEACHING NOTE: Pydantic validates data automatically.
# If frontend sends wrong types, FastAPI returns a clear error.
# ─────────────────────────────────────────────────────────────
class ChatRequest(BaseModel):
    question: str
    n_context: int = 5   # how many chunks to retrieve

class StickyNote(BaseModel):
    id: str = ""
    text: str
    color: str = "yellow"
    x: float = 100
    y: float = 100
    rotation: float = 0


# ─────────────────────────────────────────────────────────────
# STICKY NOTES HELPERS
# ─────────────────────────────────────────────────────────────
def load_stickies() -> list:
    if os.path.exists(STICKIES_FILE):
        with open(STICKIES_FILE) as f:
            return json.load(f)
    return []

def save_stickies(notes: list):
    with open(STICKIES_FILE, "w") as f:
        json.dump(notes, f, indent=2)


# ─────────────────────────────────────────────────────────────
# ENDPOINT: HEALTH CHECK
# ─────────────────────────────────────────────────────────────
@app.get("/")
def root():
    return {"status": "Study Pal API running 🚀"}


# ─────────────────────────────────────────────────────────────
# ENDPOINT: UPLOAD PDF
# ─────────────────────────────────────────────────────────────
@app.post("/upload")
async def upload_pdf(file: UploadFile = File(...)):
    """
    Receives a PDF file, runs full RAG indexing pipeline,
    returns stats about what was indexed.
    """
    if not file.filename.endswith(".pdf"):
        raise HTTPException(400, "Only PDF files are supported.")

    pdf_bytes = await file.read()   # await = non-blocking read
    result = index_document(pdf_bytes, file.filename)

    if "error" in result:
        raise HTTPException(422, result["error"])

    return result


# ─────────────────────────────────────────────────────────────
# ENDPOINT: CHAT (STREAMING SSE)
# ─────────────────────────────────────────────────────────────
@app.post("/chat")
async def chat(req: ChatRequest):
    """
    RAG + Ollama streaming chat.

    WHAT IS SSE (Server-Sent Events)?
    Instead of waiting for the full answer then sending it,
    we stream each word/token as it's generated.
    The frontend receives a stream of small "events" and
    displays them one by one — like watching someone type.

    SSE format:
      data: {"token": "The"}\\n\\n
      data: {"token": " answer"}\\n\\n
      data: {"token": " is..."}\\n\\n
      data: [DONE]\\n\\n
    """
    # Retrieve relevant chunks
    chunks = retrieve(req.question, req.n_context)

    if not chunks:
        async def no_docs():
            yield 'data: {"token": "No documents loaded yet. Upload a PDF first!"}\n\n'
            yield 'data: [DONE]\n\n'
        return StreamingResponse(no_docs(), media_type="text/event-stream")

    # Build context string with source citations
    context_parts = []
    for c in chunks:
        context_parts.append(
            f"[Source: {c['source']}, Page {c['page']}]\n{c['text']}"
        )
    context = "\n\n---\n\n".join(context_parts)

    # Sources for the frontend to display
    sources = [
        {"file": c["source"], "page": c["page"], "relevance": c["relevance"]}
        for c in chunks
    ]

    # Prompt engineering — how you frame this matters a lot!
    system_prompt = """You are an enthusiastic, clear study tutor.
Answer ONLY using the provided context from the student's notes.
If the answer isn't in the context, say exactly: "I couldn't find that in your uploaded notes."
Use clear formatting: headers, bullet points, examples where helpful.
At the end, mention which page(s) the information came from."""

    user_prompt = f"""CONTEXT FROM STUDENT'S NOTES:
{context}

STUDENT'S QUESTION: {req.question}"""

    # Streaming generator
    async def stream_response():
        # First send the sources metadata
        yield f'data: {json.dumps({"sources": sources})}\n\n'

        try:
            # ollama.chat with stream=True yields tokens one by one
            stream = ollama.chat(
                model=OLLAMA_MODEL,
                messages=[
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": user_prompt}
                ],
                stream=True
            )

            for chunk in stream:
                token = chunk["message"]["content"]
                if token:
                    yield f'data: {json.dumps({"token": token})}\n\n'
                    await asyncio.sleep(0)  # yield control to event loop

        except Exception as e:
            yield f'data: {json.dumps({"error": str(e)})}\n\n'

        yield 'data: [DONE]\n\n'

    return StreamingResponse(
        stream_response(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no"  # disables nginx buffering if deployed
        }
    )


# ─────────────────────────────────────────────────────────────
# ENDPOINT: SUMMARIZE
# ─────────────────────────────────────────────────────────────
@app.post("/summarize")
async def summarize(file: UploadFile = File(...)):
    """Summarize a PDF without indexing it."""
    import fitz
    pdf_bytes = await file.read()
    doc = fitz.open(stream=pdf_bytes, filetype="pdf")

    # Extract first 5000 chars (enough for a good summary)
    text = ""
    for page in doc:
        text += page.get_text()
        if len(text) > 5000:
            break
    doc.close()

    prompt = f"""Create a structured study summary of this material.
Include:
- 📌 Main Topic
- 🔑 Key Concepts (bullet points)
- 📝 Important Details
- ❓ Likely Exam Questions

MATERIAL:
{text[:5000]}"""

    async def stream_summary():
        stream = ollama.chat(
            model=OLLAMA_MODEL,
            messages=[{"role": "user", "content": prompt}],
            stream=True
        )
        for chunk in stream:
            token = chunk["message"]["content"]
            if token:
                yield f'data: {json.dumps({"token": token})}\n\n'
                await asyncio.sleep(0)
        yield 'data: [DONE]\n\n'

    return StreamingResponse(stream_summary(), media_type="text/event-stream")


# ─────────────────────────────────────────────────────────────
# ENDPOINT: STATS
# ─────────────────────────────────────────────────────────────
@app.get("/stats")
def stats():
    return get_stats()


# ─────────────────────────────────────────────────────────────
# ENDPOINT: CLEAR KNOWLEDGE BASE
# ─────────────────────────────────────────────────────────────
@app.delete("/clear")
def clear():
    clear_collection()
    return {"message": "Knowledge base cleared."}


# ─────────────────────────────────────────────────────────────
# ENDPOINTS: STICKY NOTES CRUD
# CRUD = Create, Read, Update, Delete
# ─────────────────────────────────────────────────────────────
@app.get("/stickies")
def get_stickies():
    return load_stickies()

@app.post("/stickies")
def create_sticky(note: StickyNote):
    notes = load_stickies()
    note.id = str(uuid.uuid4())  # unique ID
    notes.append(note.dict())
    save_stickies(notes)
    return note

@app.patch("/stickies/{note_id}")
def update_sticky(note_id: str, note: StickyNote):
    notes = load_stickies()
    for i, n in enumerate(notes):
        if n["id"] == note_id:
            updated = {**n, **note.dict(exclude_unset=True), "id": note_id}
            notes[i] = updated
            save_stickies(notes)
            return updated
    raise HTTPException(404, "Note not found")

@app.delete("/stickies/{note_id}")
def delete_sticky(note_id: str):
    notes = load_stickies()
    notes = [n for n in notes if n["id"] != note_id]
    save_stickies(notes)
    return {"message": "Deleted"}
