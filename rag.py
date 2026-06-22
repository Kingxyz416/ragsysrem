"""
rag.py — The Brain of Study Pal
================================
RAG = Retrieval Augmented Generation

FLOW:
  PDF bytes
    → extract text page by page (PyMuPDF)
    → split into smart sentence-aware chunks
    → embed each chunk (sentence-transformers)
    → store in ChromaDB (persistent vector DB)

QUERY FLOW:
  User question
    → embed question
    → find top-K similar chunks in ChromaDB
    → return chunks as context for Ollama
"""

import fitz  # PyMuPDF
import hashlib
import re
from sentence_transformers import SentenceTransformer
import chromadb
from chromadb.config import Settings

# ─────────────────────────────────────────────────────────────
# CONFIG
# ─────────────────────────────────────────────────────────────
EMBED_MODEL   = "all-MiniLM-L6-v2"
CHROMA_PATH   = "./chroma_db"
COLLECTION    = "study_pal_v2"

# Chunking config
# Too large  → AI gets confused, answer quality drops
# Too small  → chunks lose context, bad retrieval
# Sweet spot → 800-1200 chars with sentence boundaries
CHUNK_TARGET  = 1000
CHUNK_OVERLAP = 150


# ─────────────────────────────────────────────────────────────
# SINGLETONS — load once at startup, reuse for every request
# ─────────────────────────────────────────────────────────────
print("⚙️  Loading embedding model...")
_embed_model = SentenceTransformer(EMBED_MODEL)

_chroma_client = chromadb.PersistentClient(
    path=CHROMA_PATH,
    settings=Settings(anonymized_telemetry=False)
)
_collection = _chroma_client.get_or_create_collection(
    name=COLLECTION,
    metadata={"hnsw:space": "cosine"}
)
print("✅ RAG engine ready.")


# ─────────────────────────────────────────────────────────────
# STEP 1: EXTRACT TEXT FROM PDF — page by page
# ─────────────────────────────────────────────────────────────
def extract_text_from_pdf(pdf_bytes: bytes) -> list[dict]:
    """
    Extracts text from every page. Returns:
      [{"page": 1, "text": "..."}, ...]

    Uses block-based extraction which preserves paragraph structure
    and sorts blocks top→bottom, left→right (handles multi-column layouts).
    """
    doc = fitz.open(stream=pdf_bytes, filetype="pdf")
    pages = []

    for i, page in enumerate(doc):
        blocks = page.get_text("blocks")
        # block structure: (x0, y0, x1, y1, text, block_no, block_type)
        # block_type 0 = text, 1 = image
        page_text = "\n".join(
            b[4].strip()
            for b in sorted(blocks, key=lambda b: (b[1], b[0]))
            if b[6] == 0 and b[4].strip()
        )
        if page_text.strip():
            pages.append({"page": i + 1, "text": page_text})

    doc.close()
    return pages


# ─────────────────────────────────────────────────────────────
# STEP 2: SMART SENTENCE-AWARE CHUNKING
# ─────────────────────────────────────────────────────────────
def chunk_pages(pages: list[dict]) -> list[dict]:
    """
    Splits pages into overlapping chunks that respect sentence boundaries.

    WHY NOT JUST CUT EVERY N CHARS?
    Naive: "...the mitochondria is the powerhou" / "se of the cell..."
    Smart: complete sentences, overlap preserves cross-boundary context.

    Algorithm:
    1. Split text into sentences via regex
    2. Greedily fill chunks up to CHUNK_TARGET chars
    3. When full → save chunk, start new one with last N overlap sentences
    """
    chunks = []

    for page_data in pages:
        page_num = page_data["page"]
        text = page_data["text"]

        # Split on sentence boundaries: .!? followed by space + capital
        sentences = re.split(r'(?<=[.!?])\s+(?=[A-Z])', text)
        sentences = [s.strip() for s in sentences if s.strip()]

        if not sentences:
            continue

        current_sentences = []
        current_len = 0

        for sentence in sentences:
            s_len = len(sentence)

            if current_len + s_len > CHUNK_TARGET and current_sentences:
                # Save current chunk
                chunk_text = " ".join(current_sentences)
                chunks.append({
                    "text": chunk_text,
                    "page": page_num,
                    "char_count": len(chunk_text)
                })

                # Build overlap from tail of current chunk
                overlap_sents = []
                overlap_len = 0
                for s in reversed(current_sentences):
                    if overlap_len + len(s) <= CHUNK_OVERLAP:
                        overlap_sents.insert(0, s)
                        overlap_len += len(s)
                    else:
                        break

                current_sentences = overlap_sents
                current_len = overlap_len

            current_sentences.append(sentence)
            current_len += s_len

        # Flush last chunk
        if current_sentences:
            chunk_text = " ".join(current_sentences)
            chunks.append({
                "text": chunk_text,
                "page": page_num,
                "char_count": len(chunk_text)
            })

    return chunks


# ─────────────────────────────────────────────────────────────
# STEP 3: EMBED + STORE IN CHROMADB
# ─────────────────────────────────────────────────────────────
def index_document(pdf_bytes: bytes, filename: str) -> dict:
    """Full pipeline: PDF → extract → chunk → embed → store."""
    pages = extract_text_from_pdf(pdf_bytes)
    if not pages:
        return {"error": "No text found. PDF may be scanned/image-only."}

    chunks = chunk_pages(pages)
    if not chunks:
        return {"error": "Chunking failed."}

    texts = [c["text"] for c in chunks]

    # Batch embed — much faster than encoding one by one
    embeddings = _embed_model.encode(
        texts,
        batch_size=32,
        show_progress_bar=False,
        normalize_embeddings=True  # required for cosine similarity
    ).tolist()

    ids = [
        hashlib.md5(f"{filename}::chunk::{i}".encode()).hexdigest()
        for i in range(len(chunks))
    ]

    metadatas = [
        {
            "source": filename,
            "page": c["page"],
            "chunk_index": i,
            "char_count": c["char_count"]
        }
        for i, c in enumerate(chunks)
    ]

    # upsert = safe re-upload (no duplicates)
    _collection.upsert(
        ids=ids,
        documents=texts,
        embeddings=embeddings,
        metadatas=metadatas
    )

    return {
        "filename": filename,
        "pages_extracted": len(pages),
        "chunks_created": len(chunks),
        "avg_chunk_size": int(sum(c["char_count"] for c in chunks) / len(chunks)),
    }


# ─────────────────────────────────────────────────────────────
# STEP 4: SEMANTIC SEARCH
# ─────────────────────────────────────────────────────────────
def retrieve(query: str, n_results: int = 5) -> list[dict]:
    """
    Embeds the query then finds most semantically similar chunks.

    Semantic search works by meaning, not keywords:
    "What is photosynthesis?" finds "Plants convert sunlight to energy"
    even though they share zero words.
    """
    if _collection.count() == 0:
        return []

    query_embedding = _embed_model.encode(
        query, normalize_embeddings=True
    ).tolist()

    results = _collection.query(
        query_embeddings=[query_embedding],
        n_results=min(n_results, _collection.count()),
        include=["documents", "metadatas", "distances"]
    )

    chunks = []
    for doc, meta, dist in zip(
        results["documents"][0],
        results["metadatas"][0],
        results["distances"][0]
    ):
        chunks.append({
            "text": doc,
            "source": meta["source"],
            "page": meta["page"],
            "relevance": round(1 - dist, 3)
        })

    chunks.sort(key=lambda x: x["relevance"], reverse=True)
    return chunks


# ─────────────────────────────────────────────────────────────
# UTILS
# ─────────────────────────────────────────────────────────────
def get_stats() -> dict:
    count = _collection.count()
    if count == 0:
        return {"total_chunks": 0, "sources": []}

    all_meta = _collection.get(include=["metadatas"])["metadatas"]
    sources = {}
    for m in all_meta:
        src = m["source"]
        if src not in sources:
            sources[src] = {"chunks": 0, "pages": set()}
        sources[src]["chunks"] += 1
        sources[src]["pages"].add(m["page"])

    return {
        "total_chunks": count,
        "sources": [
            {"filename": k, "chunks": v["chunks"], "pages": len(v["pages"])}
            for k, v in sources.items()
        ]
    }


def clear_collection():
    global _collection
    _chroma_client.delete_collection(COLLECTION)
    _collection = _chroma_client.get_or_create_collection(
        name=COLLECTION,
        metadata={"hnsw:space": "cosine"}
    )
