import assert from "node:assert/strict";
import test from "node:test";
import persistent from "./extensions/persistent.ts";

function load() {
  const hooks = {};
  persistent({
    on: (name, handler) => { hooks[name] = handler; },
    registerCommand: (name, command) => { hooks[name] = command.handler; },
  });
  return hooks;
}

test("persistent animates only while active in the terminal", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const hooks = load();
  const frames = [];
  const theme = { style: (text, { fg }) => fg ? `${fg.h}:${text}` : text };
  const ui = { theme, setStatus: (_, text) => frames.push(text), notify() {} };
  const ctx = { mode: "tui", model: { id: "gpt-6.3-astra" }, ui };
  await hooks.persistent("on", ctx);
  t.mock.timers.tick(100);
  if (process.env.NO_COLOR) assert.deepEqual(frames, ["persistent"]);
  else {
    assert.equal(frames.length, 2);
    assert.notEqual(frames[0], frames[1]);
    assert.equal(frames[1].replace(/\d+:/g, "").trim(), "persistent");
  }
  await hooks.persistent("off", ctx);
  t.mock.timers.tick(500);
  assert.equal(frames.at(-1), undefined);
  await hooks.persistent("on", ctx);
  hooks.session_shutdown({}, ctx);
  t.mock.timers.tick(500);
  assert.equal(frames.at(-1), undefined);
});

test("/persistent applies only to Astra requests and refreshes the task deadline", async (t) => {
  const hour = 3_600_000;
  t.mock.timers.enable({ apis: ["Date"], now: 0 });
  const hooks = load();
  const model = { id: "gpt-6.3-astra" };
  const ctx = { model, ui: { setStatus() {}, notify() {} } };
  const head = { role: "system", sections: { rules: "keep" }, toolsAdded: [{ name: "bash" }] };
  const user = { role: "user", content: "task" };
  const messages = [head, { role: "user", content: "old" }, { role: "assistant", content: [] }, user];
  const request = () => hooks.context_with_system({ messages }, ctx);
  const prompt = () => request().messages.at(-2).content;

  assert.equal(request(), undefined);
  await hooks.persistent("", ctx);
  const first = prompt();
  assert.match(first, /You are now in persistent mode/);
  assert.match(first, /24-hour time budget/);
  assert.match(first, /1970-01-02T00:00:00.000Z/);
  assert.equal(messages.length, 4);
  assert.deepEqual(request().messages, messages.toSpliced(3, 0, { role: "system", content: first, timestamp: 0 }));
  t.mock.timers.tick(12 * hour - 1);
  assert.equal(prompt(), first);
  t.mock.timers.tick(1);
  assert.match(prompt(), /1970-01-02T12:00:00.000Z/);
  t.mock.timers.tick(hour);
  hooks.before_agent_start();
  assert.match(prompt(), /1970-01-02T13:00:00.000Z/);
  await hooks.persistent("off", ctx);
  assert.equal(request(), undefined);
  await hooks.persistent("on", ctx);
  hooks.model_select({ model: { id: "other" } }, ctx);
  assert.equal(request(), undefined);
});
