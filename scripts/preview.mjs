import { context } from "esbuild";
const service = await context({});
await service.serve({ host: "127.0.0.1", port: 4173, servedir: "dist" });
console.log("http://127.0.0.1:4173/taskpane.html");
