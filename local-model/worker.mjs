// Local inference process. stdin/stdout carry JSON Lines, never listen on a port.
import { createInterface } from "node:readline";
import { getLlama, LlamaChatSession, LlamaLogLevel } from "node-llama-cpp";
import { fileURLToPath } from "node:url";

const llama = await getLlama({ build: "never", logLevel: LlamaLogLevel.error });
const model = await llama.loadModel({
  modelPath: fileURLToPath(new URL("../.runtime/tutor.gguf", import.meta.url)),
});
const context = await model.createContext({ contextSize: 4096, sequences: 1 });
const send = (value) =>
  process.stdout.write(JSON.stringify(value) + String.fromCharCode(10));
let active,
  chain = Promise.resolve();
async function run({ id, history, prompt, question }, signal) {
  if (signal.aborted) return;
  const sequence = context.getSequence();
  const chat = new LlamaChatSession({
    contextSequence: sequence,
    systemPrompt: prompt,
  });
  try {
    chat.setChatHistory([
      { type: "system", text: prompt },
      ...history.flatMap(({ q, a }) => [
        { type: "user", text: q },
        { type: "model", response: [a] },
      ]),
    ]);
    await chat.prompt(question, {
      signal,
      temperature: 0.15,
      maxTokens: 240,
      onTextChunk(text) {
        if (!signal.aborted) send({ id, text });
      },
    });
    send({ id, done: true });
  } finally {
    chat.dispose({ disposeSequence: true });
  }
}
send({ ready: true });
for await (const line of createInterface({ input: process.stdin })) {
  const data = JSON.parse(line);
  if (data.cancel) {
    if (active?.id === data.id) active.abort();
    continue;
  }
  const ctl = new AbortController();
  active = Object.assign(ctl, { id: data.id });
  chain = chain
    .then(() => run(data, ctl.signal))
    .catch((err) => {
      if (!ctl.signal.aborted) {
        console.error("Inference:", err.name);
        send({ id: data.id, error: true });
      }
    });
}
active?.abort();
await chain;
await context.dispose();
await model.dispose();
