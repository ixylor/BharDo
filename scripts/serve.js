import { fixtureServer } from "../test/fixtures/server.js";
import { path } from "../test/fixtures/form.js";

const { server } = fixtureServer();
server.listen(5180, "127.0.0.1", () => {
  console.log("Imitation form at http://localhost:5180" + path);
  console.log("Use ?failure=once, persistent, options or lost with a fresh ?sid= value to try recovery.");
});
