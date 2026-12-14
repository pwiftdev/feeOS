import assert from "node:assert/strict";
import { test } from "node:test";
import { serializeCsv } from "../src/lib/csv.ts";
import { projectSocialLink, projectWebsite } from "../src/lib/project-links.ts";

test("project links require HTTPS and reject credentials, other protocols and relative paths", () => {
  assert.equal(
    projectWebsite("https://example.com/roadmap")?.href,
    "https://example.com/roadmap",
  );
  for (const address of [
    "javascript:alert(1)",
    "data:text/html,Hello",
    "//example.com",
    "http://example.com",
    "https://user:pass@example.com",
  ]) {
    assert.equal(projectWebsite(address), null);
  }
  assert.equal(projectSocialLink("feeOS_app"), "https://x.com/feeOS_app");
  assert.equal(projectSocialLink("/../../intent/post"), null);
});

test("CSV treats formula-like cells as text and preserves numeric amounts", () => {
  assert.equal(
    serializeCsv(
      ["label", "amount"],
      [
        [" =1+1", -1.25],
        ["＝a", 2],
        ["quote\rline", 3],
        ['hello,"=4', 4],
        ["\t@SUM(A1)", 5],
      ],
    ),
    `label,amount\n"' =1+1",-1.25\n"'＝a",2\n"quote\rline",3\n"hello,""=4",4\n"'\t@SUM(A1)",5`,
  );
});
