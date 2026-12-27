import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "wxt";

export default defineConfig({
  srcDir: "src",
  publicDir: "public",
  outDir: "dist",
  modules: ["@wxt-dev/module-svelte"],
  vite: () => ({
    plugins: [tailwindcss()],
  }),
  manifest: {
    default_locale: "zh_CN",
    name: "__MSG_extName__",
    short_name: "__MSG_extShortName__",
    description: "__MSG_extDescription__",
    permissions: ["storage", "contextMenus", "activeTab", "scripting"],
    host_permissions: ["<all_urls>"],
    icons: {
      "16": "icon/16.png",
      "32": "icon/32.png",
      "48": "icon/48.png",
      "128": "icon/128.png",
    },
    commands: {
      "toggle-bilingual": {
        suggested_key: {
          default: "Alt+T",
          mac: "Alt+T",
        },
        description: "__MSG_cmdToggleBilingual__",
      },
    },
  },
});
