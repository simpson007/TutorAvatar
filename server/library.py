"""Local single-course store. Short transactions never span generation or speech."""

import hashlib
import json
from threading import Semaphore

import psycopg
import redis
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from materials import ROOT, SEED, Encoder, rerank, split, terms

SCHEMA = """
CREATE EXTENSION IF NOT EXISTS vector;
CREATE TABLE IF NOT EXISTS documents(
 id text PRIMARY KEY, title text NOT NULL, builtin boolean NOT NULL,
 created timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS chunks(
 document_id text REFERENCES documents ON DELETE CASCADE,
 part integer, locator text NOT NULL, quote text NOT NULL, terms text[] NOT NULL,
 embedding vector(512) NOT NULL, PRIMARY KEY(document_id,part));
CREATE INDEX IF NOT EXISTS terms_idx ON chunks USING gin(terms);
CREATE TABLE IF NOT EXISTS turns(
 session_id uuid NOT NULL, turn_id uuid NOT NULL, question text NOT NULL,
 response jsonb NOT NULL, created timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(session_id,turn_id));
CREATE INDEX IF NOT EXISTS recent_turns ON turns(session_id,created DESC);
"""
SEARCH = """
WITH dense AS (
 SELECT document_id,part FROM chunks ORDER BY embedding <=> %(v)s::vector LIMIT 16
), sparse AS (
 SELECT document_id,part FROM chunks WHERE terms && %(keys)s::text[]
 ORDER BY cardinality(ARRAY(SELECT unnest(terms) INTERSECT SELECT unnest(%(keys)s::text[]))) DESC LIMIT 16
)
SELECT document_id,title,locator,quote,terms,1-(embedding <=> %(v)s::vector) AS similarity
FROM (SELECT * FROM dense UNION SELECT * FROM sparse) candidates
JOIN chunks USING(document_id,part) JOIN documents ON id=document_id
ORDER BY created DESC,part
"""


class Library:
    ready = False

    def __init__(self):
        self.import_slot = Semaphore(1)

    def connect(self):
        return psycopg.connect(
            host="127.0.0.1",
            port=55477,
            dbname="tutor",
            user="tutor",
            password=self.password,
            connect_timeout=3,
            options="-c statement_timeout=5000",
            row_factory=dict_row,
        )

    def start(self):
        config = ROOT / ".runtime/library.env"
        if not config.exists():
            return
        self.password = config.read_text().strip().split("=", 1)[1]
        with self.connect() as conn:
            conn.execute(SCHEMA)
        self.encoder = Encoder()
        self.cache = redis.Redis(
            host="127.0.0.1",
            port=56377,
            password=self.password,
            socket_timeout=0.2,
            socket_connect_timeout=0.2,
            decode_responses=True,
            retry_on_error=[],
        )
        self.add(SEED.name, SEED.read_bytes(), True)
        self.ready = True

    def add(self, title, raw, builtin=False):
        key = hashlib.sha256(raw).hexdigest()
        with self.import_slot:
            with self.connect() as conn:
                if conn.execute("SELECT 1 FROM documents WHERE id=%s", (key,)).fetchone():
                    return dict(id=key, duplicate=True)
            parts = split(title, raw)
            inputs = [f"{loc} {quote}" for loc, quote in parts]
            embeddings = self.encoder.encode(inputs)
            with self.connect() as conn:
                if builtin:
                    conn.execute("DELETE FROM documents WHERE builtin")
                conn.execute(
                    "INSERT INTO documents(id,title,builtin) VALUES(%s,%s,%s)",
                    (key, title, builtin),
                )
                with conn.cursor() as cur:
                    cur.executemany(
                        "INSERT INTO chunks VALUES(%s,%s,%s,%s,%s,%s::vector)",
                        [
                            (
                                key,
                                i,
                                loc,
                                quote,
                                sorted(terms(inputs[i])),
                                json.dumps(embeddings[i]),
                            )
                            for i, (loc, quote) in enumerate(parts)
                        ],
                    )
        return dict(id=key, duplicate=False, parts=len(parts))

    def catalog(self):
        with self.connect() as conn:
            return conn.execute("""SELECT id,title,builtin,count(*) AS parts FROM documents
                JOIN chunks ON document_id=id GROUP BY id ORDER BY created DESC""").fetchall()

    def delete(self, key):
        with self.connect() as conn:
            return bool(
                conn.execute("DELETE FROM documents WHERE id=%s AND NOT builtin", (key,)).rowcount
            )

    def vector(self, text):
        key = "bge-zh-v1:" + hashlib.sha256(text.encode()).hexdigest()
        try:
            cached = self.cache.get(key)
            if cached:
                return cached
        except redis.RedisError:
            pass
        data = json.dumps(self.encoder.encode(["为这个句子生成表示以用于检索相关文章：" + text])[0])
        try:
            self.cache.setex(key, 900, data)
        except redis.RedisError:
            pass
        return data

    def search(self, text):
        params = dict(v=self.vector(text), keys=sorted(terms(text)))
        with self.connect() as conn:
            rows = conn.execute(SEARCH, params).fetchall()
        return rerank(text, rows)

    def save(self, session, turn, question, reply):
        with self.connect() as conn:
            conn.execute(
                "INSERT INTO turns(session_id,turn_id,question,response) VALUES(%s,%s,%s,%s)",
                (session, turn, question, Jsonb(reply)),
            )
            conn.execute(
                """DELETE FROM turns WHERE session_id=%s AND turn_id IN
                (SELECT turn_id FROM turns WHERE session_id=%s ORDER BY created DESC OFFSET 30)""",
                (session, session),
            )

    def history(self, session):
        with self.connect() as conn:
            return conn.execute(
                "SELECT question,response FROM turns WHERE session_id=%s ORDER BY created",
                (session,),
            ).fetchall()

    def clear(self, session):
        with self.connect() as conn:
            conn.execute("DELETE FROM turns WHERE session_id=%s", (session,))


library = Library()
