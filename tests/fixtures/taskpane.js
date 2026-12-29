const { test: base, expect } = require("@playwright/test");
const { access } = require("node:fs/promises");
const { resolve } = require("node:path");
const esbuild = require("esbuild");

// Serve one build per worker. Each test still gets a fresh browser context.
const test = base.extend({
  taskpaneOrigin: [async ({}, use) => {
    const servedir = resolve(process.env.SLIDES_TEST_DIST || "dist");
    await access(resolve(servedir, "taskpane.html"));
    const server = await esbuild.context({});
    try {
      const { port } = await server.serve({ host: "127.0.0.1", port: 0, servedir });
      await use("http://127.0.0.1:" + port);
    } finally {
      await server.dispose();
    }
  }, { scope: "worker" }],

  baseURL: async ({ taskpaneOrigin }, use) => use(taskpaneOrigin),
});

module.exports = { test, expect };
