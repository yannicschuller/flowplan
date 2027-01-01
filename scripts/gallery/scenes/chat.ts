import { randomUUID } from "node:crypto";
import { button, chatChannel } from "../helpers";
import type { Scene } from "../types";

// The chat's messages.
// A part of SCENES (scripts/gallery/scenes.ts), written the same way.

export const chatScenes: Scene[] = [
  // A page's comments show the same reactions.
  {
    id: "chat-reactions",
    group: "Pages",
    title: "Chat – a message's reactions, the emojis open",
    covers: ["components/reactions.tsx", "app/chat.css"],
    steps: async (page, ctx) => {
      const { id } = await chatChannel(ctx, "team-lunch", "Who eats where on Fridays", async (channelId) => {
        for (const text of ["The canteen is closed this week.", "Then the fish place at the harbour?"]) await ctx.command({ action: "chat.send", channelId, text });
        const messageId = randomUUID();
        await ctx.command({ action: "chat.send", channelId, messageId, text: "Friday at noon, I book a table. Who is in?" });
        for (const emoji of ["👍", "🎉", "👀"]) await ctx.command({ action: "chat.react", messageId, emoji, on: true });
      });
      await ctx.open(`#chat/${id}`);
      const message = page.locator("[data-chat-message]").filter({ hasText: "Who is in?" });
      await button(message, "Add reaction").click();
      await message.getByRole("group", { name: "Choose emoji" }).waitFor();
    },
  },
];
