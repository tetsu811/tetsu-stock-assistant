import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { num, signed } from "./format.js";

test("千分位與小數和內建格式一致", () => {
  for (const n of [0, 5, 999, 1000, 1085.5, -27700, 104500, 1234567.8912, 12345.6789, 0.1 + 0.2, -0.56, 100000000]) {
    assert.equal(num(n), n.toLocaleString("en-US", { maximumFractionDigits: 4 }), String(n));
  }
  assert.deepEqual([signed(5903), signed(-1794), signed(0)], ["+5,903", "-1,794", "0"]);
});

test("Worker 程式不使用耗 CPU 的 toLocaleString", () => {
  const folder = new URL("./", import.meta.url);
  const files = readdirSync(folder).filter((f) => f.endsWith(".js") && !f.endsWith(".test.js"));
  for (const file of files) assert.ok(!/\.toLocaleString\(/.test(readFileSync(new URL(file, folder), "utf8")), file);
});
