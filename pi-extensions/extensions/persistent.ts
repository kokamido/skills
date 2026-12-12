import { readFileSync } from "node:fs";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

const MODEL = "gpt-6.3-astra";
const STATUS = "01-persistent";
const HOUR = 3_600_000;
const template = readFileSync(new URL("./persistent.md", import.meta.url), "utf8").trim();

export default function (pi: ExtensionAPI) {
  let enabled = false;
  let refreshedAt: number | undefined;
  let animation: ReturnType<typeof setInterval> | undefined;

  function updateStatus(ctx: ExtensionContext) {
    clearInterval(animation);
    if (!enabled || ctx.mode !== "tui" || process.env.NO_COLOR) {
      ctx.ui.setStatus(STATUS, enabled ? "persistent" : undefined);
      return;
    }

    let phase = 0;
    const draw = () => {
      const { theme } = ctx.ui;
      const text = [..."persistent"].map((letter, i) => {
        const hue = (i * 30 + 360 - phase) % 360;
        return theme.style(letter, { fg: { kind: "oklch", l: 0.86, c: 0.16, h: hue } });
      }).join("");
      ctx.ui.setStatus(STATUS, theme.style(` ${text} `, { bold: true }));
      phase = (phase + 8) % 360;
    };
    draw();
    animation = setInterval(draw, 100);
    animation.unref();
  }

  function setEnabled(ctx: ExtensionContext, value: boolean) {
    if (enabled !== value) refreshedAt = undefined;
    enabled = value;
    updateStatus(ctx);
    ctx.ui.notify(`Persistent Mode ${enabled ? "включён" : "выключен"}`, "info");
  }

  pi.registerCommand("persistent", {
    description: `Переключить Persistent Mode для ${MODEL} [on|off]`,
    handler: async (args, ctx) => {
      const action = args.trim();
      if (action && action !== "on" && action !== "off") {
        return ctx.ui.notify("Использование: /persistent [on|off]", "warning");
      }
      const value = action ? action === "on" : !enabled;
      if (value && ctx.model?.id !== MODEL) {
        return ctx.ui.notify(`Сначала выберите ${MODEL} через /model`, "warning");
      }
      setEnabled(ctx, value);
    },
  });

  pi.on("model_select", ({ model }, ctx) => {
    if (enabled && model.id !== MODEL) setEnabled(ctx, false);
  });

  pi.on("session_shutdown", (_event, ctx) => {
    clearInterval(animation);
    if (enabled) ctx.ui.setStatus(STATUS, undefined);
  });

  pi.on("before_agent_start", () => {
    refreshedAt = undefined;
  });

  // Request-only: neither instructions nor expired deadlines belong in session history.
  pi.on("context_with_system", ({ messages }, ctx) => {
    if (!enabled || ctx.model?.id !== MODEL) return;
    const now = Date.now();
    if (refreshedAt === undefined || now - refreshedAt >= 12 * HOUR) refreshedAt = now;
    const deadline = new Date(refreshedAt + 24 * HOUR).toISOString();
    const prompt = template.replace("{{ deadline }}", deadline);
    // Keep the cached prefix intact, including Pi's leading system message after compaction.
    const index = Math.max(1, messages.findLastIndex((message) => message.role === "user"));
    return {
      messages: messages.toSpliced(index, 0, {
        role: "system",
        content: `<persistent_mode>\n${prompt}\n</persistent_mode>`,
        timestamp: refreshedAt,
      }),
    };
  });
}
