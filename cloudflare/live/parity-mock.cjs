// Preloaded into the ORIGINAL live-odds.js: fixed clock and a fake Odds API (no network).
const fs = require("fs");
const NOW = +process.env.MOCK_NOW; Date.now = () => NOW;
globalThis.fetch = async () => {
  const status = +(process.env.MOCK_STATUS || 200);
  return new Response(status === 200 ? fs.readFileSync(process.env.MOCK_API, "utf8") : "upstream error", { status, headers: { "x-requests-remaining": process.env.MOCK_REM || "28000" } });
};
