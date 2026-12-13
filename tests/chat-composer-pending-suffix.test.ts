import assert from "node:assert/strict";
import { after, test, type TestContext } from "node:test";
import { Window } from "happy-dom";
import { act, createElement } from "react";

let onCommand: (text: string) => Promise<boolean>;
const win = new Window({
  url: "https://flowplan.test/",
  settings: { fetch: { interceptor: {
    async beforeAsyncRequest({ request, window }) {
      const route = new URL(request.url).pathname;
      if (route === "/api/command") {
        const command: { text: string } = JSON.parse(await request.text());
        return window.Response.json({}, { status: await onCommand(command.text) ? 200 : 400 });
      }
      assert.equal(route, "/api/chat/messages");
      return window.Response.json({ channel: { mayPost: true }, messages: [] });
    },
  } } },
});
win.document.documentElement.lang = "en";
const globals = {
  fetch: win.fetch.bind(win), localStorage: win.localStorage, sessionStorage: win.sessionStorage,
  window: win, document: win.document, location: win.location, Node: win.Node, Element: win.Element,
  HTMLElement: win.HTMLElement, HTMLTextAreaElement: win.HTMLTextAreaElement, HTMLInputElement: win.HTMLInputElement,
  Event: win.Event, InputEvent: win.InputEvent, CustomEvent: win.CustomEvent, IS_REACT_ACT_ENVIRONMENT: true,
};
for (const [key, value] of Object.entries(globals)) {
  const original = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { configurable: true, value });
  after(() => {
    if (original) Object.defineProperty(globalThis, key, original);
    else Reflect.deleteProperty(globalThis, key);
  });
}
after(() => win.close());

const { createRoot } = await import("react-dom/client");
const { ChatComposer } = await import("../modules/chat/ui/chat-composer");
const { ConversationCallChat } = await import("../modules/chat/ui/call-conversation-chat");

async function mount(t: TestContext, kind: "chat" | "call") {
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const pending = Promise.withResolvers<boolean>();
  const sent: string[] = [];
  const scheduled: string[] = [];
  const send = (text: string) => {
    sent.push(text);
    return pending.promise;
  };
  onCommand = send;
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  const render = async (channelId: string) => {
    await act(async () => root.render(kind === "call"
      ? createElement(ConversationCallChat, { channelId, self: { id: "me", name: "Me" }, mayWrite: true })
      : createElement(ChatComposer, {
        draftKey: t.name + channelId, label: "Chat", placeholder: "", workspaceId: "ws", attach: false,
        people: [{ id: "ada", name: "Ada" }], channelMention: false,
        pages: [{ id: "p", title: "Plan", icon: "", kind: "page" }], onSend: send,
        schedule: (text) => { scheduled.push(text); return pending.promise; },
      })));
    const field = container.querySelector("textarea");
    assert.ok(field);
    return field;
  };
  const field = await render("one");
  return { field, container, render, sent, scheduled, pending };
}

function input(field: HTMLTextAreaElement, data: string, isComposing = false) {
  const { selectionStart: start, selectionEnd: end } = field;
  const inputType = isComposing ? "insertCompositionText" : data ? "insertText" : "deleteContentBackward";
  const init = { bubbles: true, data, inputType, isComposing };
  field.dispatchEvent(new InputEvent("beforeinput", init));
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
  assert.ok(setter);
  setter.call(field, field.value.slice(0, start) + data + field.value.slice(end));
  field.setSelectionRange(start + data.length, start + data.length);
  field.dispatchEvent(new InputEvent("input", init));
}

async function edit(field: HTMLTextAreaElement, data: string, start = field.value.length, end = start) {
  await act(async () => {
    field.focus();
    field.setSelectionRange(start, end);
    input(field, data);
  });
}

function composition(field: HTMLTextAreaElement, type: "compositionstart" | "compositionupdate" | "compositionend", data: string) {
  field.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { data }));
  if (type === "compositionupdate") input(field, data, true);
}

async function enter(field: HTMLTextAreaElement) {
  await act(async () => {
    field.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
}

for (const kind of ["chat", "call"] as const) {
  test(`${kind} sends only the appended text next and keeps the selection inside it`, async (t) => {
    const { field, pending, sent } = await mount(t, kind);
    await edit(field, "hello");
    await enter(field);
    assert.deepEqual(sent, ["hello"]);
    await edit(field, " world");
    field.setSelectionRange(6, 9);
    await act(async () => pending.resolve(true));
    assert.equal(field.value, " world");
    assert.deepEqual([field.selectionStart, field.selectionEnd], [1, 4]);
    await enter(field);
    assert.deepEqual(sent, ["hello", "world"]);
    assert.equal(field.value, "");
  });

  for (const outcome of ["commit", "cancel"]) {
    test(`${kind} leaves Japanese composition untouched until ${outcome} after send success`, async (t) => {
      const { field, pending, sent } = await mount(t, kind);
      await edit(field, "hello");
      await enter(field);
      assert.deepEqual(sent, ["hello"]);
      await edit(field, " !");
      await act(async () => {
        field.setSelectionRange(6, 6);
        composition(field, "compositionstart", "");
        composition(field, "compositionupdate", "せかい");
      });
      await act(async () => pending.resolve(true));
      assert.equal(field.value, "hello せかい!");
      assert.deepEqual([field.selectionStart, field.selectionEnd], [9, 9]);

      const converted = outcome === "commit" ? "世界" : "";
      await act(async () => {
        field.setSelectionRange(6, field.selectionEnd);
        composition(field, "compositionupdate", converted);
      });
      assert.equal(field.value, `hello ${converted}!`);
      assert.deepEqual([field.selectionStart, field.selectionEnd], [6 + converted.length, 6 + converted.length]);
      await act(async () => composition(field, "compositionend", converted));
      assert.equal(field.value, ` ${converted}!`);
      assert.deepEqual([field.selectionStart, field.selectionEnd], [1 + converted.length, 1 + converted.length]);
      await enter(field);
      assert.deepEqual(sent, ["hello", `${converted}!`]);
    });
  }

  test(`${kind} keeps a Japanese composition replacing the sent prefix`, async (t) => {
    const { field, pending, sent } = await mount(t, kind);
    await edit(field, "hello");
    await enter(field);
    await edit(field, "!");
    await act(async () => {
      field.setSelectionRange(0, 5);
      composition(field, "compositionstart", "");
      composition(field, "compositionupdate", "せかい");
    });
    await act(async () => pending.resolve(true));
    assert.equal(field.value, "せかい!");
    await act(async () => {
      field.setSelectionRange(0, field.selectionEnd);
      composition(field, "compositionupdate", "世界");
      composition(field, "compositionend", "世界");
    });
    assert.equal(field.value, "世界!");
    assert.deepEqual([field.selectionStart, field.selectionEnd], [2, 2]);
    await enter(field);
    assert.deepEqual(sent, ["hello", "世界!"]);
  });

  for (const replacement of ["hello again", "hello", "retyped", "edited"]) {
    test(`${kind} preserves a pending replacement (${replacement})`, async (t) => {
      const { field, pending } = await mount(t, kind);
      await edit(field, "hello");
      await enter(field);
      if (replacement === "retyped") {
        await edit(field, "", 0, 5);
        await edit(field, "hello");
      } else if (replacement === "edited") {
        await edit(field, "a", 1, 2);
      } else {
        await edit(field, replacement, 0, 5);
      }
      await act(async () => pending.resolve(true));
      assert.equal(field.value, replacement === "retyped" ? "hello" : replacement === "edited" ? "hallo" : replacement);
    });
  }

  for (const outcome of ["failure", "rejection"]) {
    test(`${kind} keeps the full draft on ${outcome}`, async (t) => {
      const { field, pending, sent } = await mount(t, kind);
      await edit(field, "hello");
      await enter(field);
      await edit(field, " world");
      await act(async () => {
        if (outcome === "failure") pending.resolve(false);
        else pending.reject(new Error("send failed"));
      });
      assert.deepEqual(sent, ["hello"]);
      assert.equal(field.value, "hello world");
      assert.equal(field.disabled, false);
    });
  }

  test(`${kind} preserves replacement text when the browser only fires input`, async (t) => {
    const { field, pending } = await mount(t, kind);
    await edit(field, "hello");
    await enter(field);
    await act(async () => {
      field.select();
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
      assert.ok(setter);
      setter.call(field, "hello again");
      field.dispatchEvent(new InputEvent("input", { bubbles: true, data: "hello again", inputType: "insertReplacementText" }));
    });
    await act(async () => pending.resolve(true));
    assert.equal(field.value, "hello again");
  });

  test(`${kind} clears an unchanged draft on success`, async (t) => {
    const { field, pending, sent } = await mount(t, kind);
    await edit(field, "hello");
    await enter(field);
    await act(async () => pending.resolve(true));
    assert.deepEqual(sent, ["hello"]);
    assert.equal(field.value, "");
  });

  test(`${kind} late success stays in its own room`, async (t) => {
    const { field, pending, render } = await mount(t, kind);
    await edit(field, "hello");
    await enter(field);
    await edit(field, " world");
    const other = await render("two");
    assert.equal(other.value, "");
    await edit(other, "hello there");
    await act(async () => pending.resolve(true));
    assert.equal(other.value, "hello there");
    if (kind === "chat") assert.equal((await render("one")).value, " world");
  });
}

test("chat keeps input typed between send success and the next render at the live caret", async (t) => {
  const { field, pending, sent } = await mount(t, "chat");
  await edit(field, "hello");
  await enter(field);
  assert.deepEqual(sent, ["hello"]);
  await edit(field, " wrld");
  field.setSelectionRange(7, 7);
  await act(async () => {
    pending.resolve(true);
    await pending.promise;
    input(field, "o");
  });
  assert.equal(field.value, " world");
  assert.deepEqual([field.selectionStart, field.selectionEnd], [3, 3]);
  await enter(field);
  assert.deepEqual(sent, ["hello", "world"]);
});

test("a scheduled send keeps new and reused references in the saved suffix", async (t) => {
  const { field, container, pending, render, scheduled, sent } = await mount(t, "chat");
  await edit(field, "  hello @Ad");
  await enter(field);
  const later = container.querySelector<HTMLButtonElement>("button[aria-pressed]");
  assert.ok(later);
  await act(async () => later.click());
  const submit = container.querySelector<HTMLButtonElement>("button.primary");
  assert.ok(submit);
  await act(async () => submit.click());
  assert.deepEqual(scheduled, ["hello <@ada>"]);
  await edit(field, " @Ada and #Pl");
  await enter(field);
  await act(async () => pending.resolve(true));
  assert.equal(field.value, " @Ada and #Plan ");
  await render("two");
  const restored = await render("one");
  assert.equal(restored.value, " @Ada and #Plan ");
  await enter(restored);
  assert.deepEqual(sent, ["<@ada> and <#page:p>"]);
});

test("late success cannot update a reopened draft with the same text", async (t) => {
  const { field, pending, render } = await mount(t, "chat");
  await edit(field, "hello");
  await enter(field);
  await render("two");
  const reopened = await render("one");
  await edit(reopened, "hello", 0, 5);
  await act(async () => pending.resolve(true));
  assert.equal(reopened.value, "hello");
  await render("two");
  assert.equal((await render("one")).value, "hello");
});

test("an open picker inserts at the adjusted caret after success", async (t) => {
  const { field, pending, sent } = await mount(t, "chat");
  await edit(field, "hello");
  await enter(field);
  await edit(field, " @Ad");
  await act(async () => pending.resolve(true));
  assert.equal(field.value, " @Ad");
  await enter(field);
  assert.equal(field.value, " @Ada ");
  assert.deepEqual(sent, ["hello"]);
});
